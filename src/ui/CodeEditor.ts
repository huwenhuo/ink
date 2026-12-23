/**
 * CodeMirror 6 wrapper with vim mode, markdown highlighting, and built-in
 * search/replace — replaces the doc-mode <textarea>. Exposes a small
 * textarea-shaped API (value / insertAtCursor / selectRange / focus) so
 * DocModule call sites barely change. Positions are UTF-16 offsets, same
 * convention as the old textarea, so indexOf-based jumps keep working.
 */

import { EditorState } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { markdown } from '@codemirror/lang-markdown';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { getCM, vim } from '@replit/codemirror-vim';

const mdHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.45em', fontWeight: '700', color: '#ffffff' },
  { tag: t.heading2, fontSize: '1.22em', fontWeight: '700', color: '#eef1f6' },
  { tag: t.heading3, fontSize: '1.08em', fontWeight: '600', color: '#e3e8f0' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '600', color: '#d8dde6' },
  { tag: t.strong, fontWeight: '700', color: '#f0f2f6' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#7aa2ff' },
  { tag: t.monospace, color: '#9ece8f' },
  { tag: t.quote, color: '#9aa1ab', fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: '#8a919b' },
]);

const darkTheme = EditorView.theme({
  '&': { color: '#d7dae0', backgroundColor: 'transparent', height: '100%' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: '#fff', fontFamily: 'ui-monospace, monospace', fontSize: '13px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#fff' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#697079', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.035)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(255, 255, 255, 0.05)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px' },
  '.cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#3a4655 !important' },
  '.cm-panels': { backgroundColor: '#2b2e33', color: '#d7dae0', borderColor: '#464b53' },
  '.cm-textfield, .cm-button': { backgroundColor: '#3a3e45', color: '#d7dae0', borderColor: '#464b53' },
  '.cm-searchMatch': { backgroundColor: 'rgba(76, 141, 255, 0.35)', outline: '1px solid #4c8dff' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(76, 141, 255, 0.6)' },
  '.cm-tooltip': { backgroundColor: '#2b2e33', color: '#d7dae0', border: '1px solid #464b53' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'ui-monospace, monospace',
    fontSize: '12px',
    maxHeight: '16em',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#3a4655', color: '#fff' },
  '.cm-completionDetail': { color: '#9aa1ab', fontStyle: 'normal', marginLeft: '0.8em' },
  '.cm-tooltip.cm-completionInfo': { backgroundColor: '#23262a', maxWidth: '26em' },
});

export interface CiteOption {
  key: string;
  /** shown grey after the key in the popup, e.g. "Pardoll 2012" */
  detail: string;
  /** shown in the side info box, e.g. the title */
  info: string;
}

export class CodeEditor {
  readonly element: HTMLDivElement;
  readonly view: EditorView;
  private citeOptions: CiteOption[] = [];

  /** BibTeX keys offered when typing `[@partial…` (DocModule feeds this
   *  after loading the frontmatter bibliography). */
  setCiteOptions(list: CiteOption[]): void {
    this.citeOptions = list;
  }

  /** Completion inside an open `[@…` citation: filter keys by substring
   *  (starts-with first), accept inserts `key` plus the closing `]` when
   *  the user hasn't typed one. The span starts AFTER the `@` — including
   *  it would make CM's fuzzy filter match "@" against the labels and
   *  silently drop every option. */
  private citeSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/@[^\]\s]*/);
    if (!hit) return null;
    const before = this.view.state.sliceDoc(Math.max(0, hit.from - 120), hit.from);
    if (!/\[[^\]]*$/.test(before)) return null; // only inside [@…
    const partial = hit.text.slice(1).toLowerCase();
    const scored = this.citeOptions
      .map((e) => ({ e, rank: e.key.toLowerCase().startsWith(partial) ? 0 : partial ? 1 : 0 }))
      .filter((s) => !partial || s.e.key.toLowerCase().includes(partial))
      .sort((a, b) => a.rank - b.rank);
    const options: Completion[] = scored.slice(0, 150).map(({ e }) => ({
      label: e.key,
      detail: e.detail,
      info: e.info,
      type: 'text',
      apply: (view: EditorView, _c: Completion, from: number, to: number) => {
        const closed = view.state.sliceDoc(to, to + 1) === ']';
        const insert = `${e.key}${closed ? '' : ']'}`;
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
        });
      },
    }));
    if (!options.length) return null;
    return { from: hit.from + 1, options, validFor: /^[^\]\s]*$/ };
  };

  constructor(
    private onChange: () => void,
    private onSave?: () => void,
    private onMode?: (mode: 'NORMAL' | 'INSERT' | 'VISUAL') => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'code-editor'; // 'doc-editor' belongs to the doc-mode root
    this.view = new EditorView({
      parent: this.element,
      state: EditorState.create({
        doc: '',
        extensions: [
          // basicSetup minus its autocompletion() — ours is cite-key only
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          rectangularSelection(),
          crosshairCursor(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...completionKeymap,
          ]),
          autocompletion({ override: [this.citeSource], icons: false, defaultKeymap: false }),
          darkTheme,
          syntaxHighlighting(mdHighlight),
          markdown(),
          vim(),
          keymap.of([
            {
              key: 'Tab',
              preventDefault: true,
              // with the cite popup open, Tab accepts it instead of indenting
              run: () => (completionStatus(this.view.state) === 'active' ? false : this.insertText('  ')),
            },
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                this.onSave?.();
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !this.silent) this.onChange();
            // vim's insert mode tags typed text userEvent "input", but CM's
            // activateOnTyping only wakes for "input.type" — so with vim on,
            // typing never opens the popup. Kick the query ourselves; the
            // cite source still decides whether anything is offerable.
            if (
              u.transactions.some(
                (tr) => tr.docChanged && tr.isUserEvent('input') && !tr.isUserEvent('input.type'),
              )
            ) {
              setTimeout(() => startCompletion(this.view), 0);
            }
            const vimState = getCM(u.view)?.state?.vim as
              | { insertMode?: boolean; visualMode?: boolean }
              | undefined;
            if (vimState && this.onMode) {
              this.onMode(vimState.insertMode ? 'INSERT' : vimState.visualMode ? 'VISUAL' : 'NORMAL');
            }
          }),
        ],
      }),
    });
  }

  get value(): string {
    return this.view.state.doc.toString();
  }

  /** Replace the whole document without firing onChange (reload/apply paths
   *  manage dirty state and recompiles themselves). */
  set value(text: string) {
    this.silent = true;
    try {
      this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
    } finally {
      this.silent = false;
    }
  }

  private silent = false;

  get selectionStart(): number {
    return this.view.state.selection.main.from;
  }

  get selectionEnd(): number {
    return this.view.state.selection.main.to;
  }

  /** Insert at the caret (replacing any selection); returns true for keymap use. */
  insertText(text: string): boolean {
    const r = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from: r.from, to: r.to, insert: text },
      selection: { anchor: r.from + text.length },
    });
    return true;
  }

  selectRange(from: number, to: number): void {
    this.view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: 'center' }),
    });
    this.focus();
  }

  focus(): void {
    this.view.focus();
  }
}
