/**
 * CodeMirror 6 wrapper with vim mode, markdown highlighting, and built-in
 * search/replace — replaces the doc-mode <textarea>. Exposes a small
 * textarea-shaped API (value / insertAtCursor / selectRange / focus) so
 * DocModule call sites barely change. Positions are UTF-16 offsets, same
 * convention as the old textarea, so indexOf-based jumps keep working.
 */

import { Compartment, EditorState, Prec } from '@codemirror/state';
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
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionStatus,
  moveCompletionSelection,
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
import { getCM, Vim, vim } from '@replit/codemirror-vim';

/**
 * `:w`/`:q` on vim's ex line know no files or windows — the host defines
 * them (the library ships defineEx for exactly this). Each editor binds
 * its save/close under the CM5 wrapper the ex function receives; Ctrl+S
 * (the Mod-s keymap) runs the same save path, and the host's status line
 * is the "written" report. Hosts outside this class (StylePane) call
 * registerExHost too — defineEx is global to the vim engine, the maps
 * decide which pane answers.
 */
const exWriters = new WeakMap<object, () => void | Promise<void>>();
const exQuitters = new WeakMap<object, () => void>();
const exOpeners = new WeakMap<object, (arg: string) => void>();
let exDefined = false;
export function registerExHost(
  cm: object | undefined,
  save: () => void | Promise<void>,
  quit?: () => void,
  open?: (arg: string) => void,
): void {
  if (!cm) return;
  if (!exDefined) {
    exDefined = true;
    const vimGlobal = Vim as unknown as {
      defineEx?: (name: string, prefix: string, fn: (cm: unknown, params: unknown) => void) => void;
    };
    vimGlobal.defineEx?.('write', 'w', (c) => void exWriters.get(c as object)?.());
    vimGlobal.defineEx?.('quit', 'q', (c) => exQuitters.get(c as object)?.());
    // `:wq` awaits the write before closing — the close paths check dirty
    // state, and a still-in-flight save would trip their confirm prompt
    vimGlobal.defineEx?.('wq', 'wq', (c) => {
      void (async () => {
        try {
          await exWriters.get(c as object)?.();
        } catch {
          /* save() reports; closing anyway matches ✕ behavior */
        }
        exQuitters.get(c as object)?.();
      })();
    });
    // `:open <path>` — arg resolution (relative to the open file's folder)
    // is the App's business; the ex line just hands the typed text over.
    // Registered under both keys: the engine's matcher only knows exact
    // registered names, so the vim abbreviation `:o` needs its own entry.
    const openFn = (c: unknown, params: unknown) => {
      const arg = (params as { argString?: string } | undefined)?.argString?.trim() ?? '';
      if (arg) exOpeners.get(c as object)?.(arg);
    };
    vimGlobal.defineEx?.('open', 'open', openFn);
    vimGlobal.defineEx?.('open', 'o', openFn);
  }
  exWriters.set(cm, save);
  if (quit) exQuitters.set(cm, quit);
  if (open) exOpeners.set(cm, open);
}

/**
 * Tab on vim's ex line: the engine leaves it unclaimed, so we complete the
 * command word and `:open <path>` args (the prompt input is a child of
 * `element`; capture phase runs before the prompt's own handler). Shared
 * by CodeEditor and StylePane.
 */
export function attachExTab(
  element: HTMLElement,
  complete: () => ((arg: string) => Promise<string | null>) | null,
): void {
  element.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab' || e.shiftKey) return;
      const inp = e.target as HTMLElement | null;
      if (!(inp instanceof HTMLInputElement) || !element.contains(inp)) return;
      e.preventDefault();
      const typed = inp.value;
      // `:o` is vim's abbreviation — complete it the same way
      const m = /^o(?:pen)?\s+(.*)$/i.exec(typed);
      void (async () => {
        if (!m) {
          const hit = ['w', 'q', 'wq', 'open'].filter((w) => w.startsWith(typed));
          if (hit.length === 1) inp.value = hit[0];
          return;
        }
        const done = await complete()?.(m[1]);
        if (done) inp.value = `open ${done}`;
      })();
    },
    true,
  );
}

const mdHighlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.45em', fontWeight: '700', color: 'var(--fg-bright)' },
  { tag: t.heading2, fontSize: '1.22em', fontWeight: '700', color: 'var(--fg-bright)' },
  { tag: t.heading3, fontSize: '1.08em', fontWeight: '600', color: 'var(--fg-bright)' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '600', color: 'var(--fg-soft)' },
  { tag: t.strong, fontWeight: '700', color: 'var(--fg-bright)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--link-fg)' },
  { tag: t.monospace, color: 'var(--ok-fg)' },
  { tag: t.quote, color: 'var(--fg-mid3)', fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--fg-mid)' },
]);

const darkTheme = EditorView.theme({
  '&': { color: 'var(--chrome-fg)', backgroundColor: 'transparent', height: '100%' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: 'var(--fg-bright)', fontFamily: 'ui-monospace, monospace', fontSize: '14px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg-bright)' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--fg-dim)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--hover-soft)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover-soft)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px' },
  '.cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--sel-bg) !important' },
  '.cm-panels': { backgroundColor: 'var(--chrome-bg)', color: 'var(--chrome-fg)', borderColor: 'var(--ctl-border)' },
  '.cm-textfield, .cm-button': { backgroundColor: 'var(--ctl-bg)', color: 'var(--chrome-fg)', borderColor: 'var(--ctl-border)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(76, 141, 255, 0.35)', outline: '1px solid var(--accent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(76, 141, 255, 0.6)' },
  '.cm-tooltip': { backgroundColor: 'var(--chrome-bg)', color: 'var(--chrome-fg)', border: '1px solid var(--ctl-border)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'ui-monospace, monospace',
    fontSize: '12px',
    maxHeight: '16em',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--sel-bg)', color: 'var(--fg-bright)' },
  '.cm-completionDetail': { color: 'var(--fg-mid3)', fontStyle: 'normal', marginLeft: '0.8em' },
  '.cm-tooltip.cm-completionInfo': { backgroundColor: 'var(--input-bg)', maxWidth: '26em' },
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

  /** Labels defined in the doc (`{#fig:x}`/`{#sec:x}`/…) offered when
   *  typing `#…` inline refs, and .md files offered inside `!INCLUDE[…`. */
  setRefOptions(list: CiteOption[]): void {
    this.refOptions = list;
  }

  setIncludeOptions(files: string[]): void {
    this.includeFiles = files;
  }

  /** Image paths relative to the open doc, offered inside `![cap](…`. */
  setFigureOptions(files: string[]): void {
    this.figureFiles = files;
  }

  private refOptions: CiteOption[] = [];
  private includeFiles: string[] = [];
  private figureFiles: string[] = [];

  /** `#fig:x` cross-refs: typing `#` lists every label defined in the doc;
   *  `#fig:` narrows to figures. Skipped at line start (that's a heading). */
  private refSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/#[\w:.-]*$/);
    if (!hit) return null;
    const line = this.view.state.doc.lineAt(hit.from);
    if (/^\s*#/.test(line.text.slice(0, hit.from - line.from + 1))) return null;
    // inside {…} braces the # defines a label ({#fig:x}), it doesn't
    // reference one — no popup while the user is naming the id
    if (/\{[^}]*$/.test(this.view.state.sliceDoc(Math.max(0, hit.from - 200), hit.from)))
      return null;
    const partial = hit.text.slice(1).toLowerCase();
    const scored = this.refOptions
      .map((e) => ({ e, rank: e.key.toLowerCase().startsWith(partial) ? 0 : partial ? 1 : 0 }))
      .filter((s) => !partial || s.e.key.toLowerCase().includes(partial))
      .sort((a, b) => a.rank - b.rank);
    const options: Completion[] = scored.map(({ e }) => ({
      label: e.key,
      detail: e.detail,
      info: e.info,
      type: 'text',
      apply: `${e.key}`,
    }));
    if (!options.length) return null;
    return { from: hit.from + 1, options, validFor: /^[\w:.-]*$/ };
  };

  /** `!INCLUDE[…`: bare `!` reminds of the syntax; inside the bracket,
   *  list the doc's sibling .md files (accept adds the closing `]`). */
  private includeSource = (context: CompletionContext): CompletionResult | null => {
    const open = context.matchBefore(/!INCLUDE\[[^\]]*$/);
    if (open) {
      const partial = open.text.slice('!INCLUDE['.length).toLowerCase();
      const options: Completion[] = this.includeFiles
        .filter((f) => !partial || f.toLowerCase().includes(partial))
        .slice(0, 100)
        .map((f) => ({
          label: f,
          detail: 'include at render time',
          type: 'text',
          apply: (view: EditorView, _c: Completion, from: number, to: number) => {
            const closed = view.state.sliceDoc(to, to + 1) === ']';
            const insert = `${f}${closed ? '' : ']'}`;
            view.dispatch({
              changes: { from, to, insert },
              selection: { anchor: from + insert.length },
              scrollIntoView: true,
            });
          },
        }));
      if (!options.length) return null;
      return { from: open.from + '!INCLUDE['.length, options, validFor: /^[^\]]*$/ };
    }
    return null;
  };

  /** Bare `!`: the two things a bang starts in this dialect — a figure
   *  (`![…`) and an include (`!INCLUDE[…`). Span starts after the `!`. */
  private bangSource = (context: CompletionContext): CompletionResult | null => {
    const bang = context.matchBefore(/!$/);
    if (!bang) return null;
    const options: Completion[] = [
      {
        label: '![caption](path){width=42% placement=left}',
        detail: 'figure, floated beside text',
        type: 'text',
        apply: '[caption](figure.svg){width=42% placement=left}',
      },
      {
        label: '![caption](path){#fig:id width=60%}',
        detail: 'figure, full-width and referenceable',
        type: 'text',
        apply: '[caption](figure.svg){#fig:id width=60%}',
      },
    ];
    if (this.includeFiles.length) {
      options.push({
        label: '!INCLUDE[other.md]',
        detail: 'splice another .md in at render time',
        type: 'text',
        apply: 'INCLUDE[]',
      });
    }
    return { from: bang.from + 1, options, validFor: /^$/ };
  };

  /** `![cap](…`: complete real image paths (the host lists the doc's
   *  folder plus the inkwell figure folder, as paths relative to the doc). */
  private imgPathSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/\[[^\]]*\]\([^)\n]*$/);
    if (!hit || !this.figureFiles.length) return null;
    const openAt = hit.text.lastIndexOf('(');
    const partial = hit.text.slice(openAt + 1).toLowerCase();
    const options: Completion[] = this.figureFiles
      .filter((f) => !partial || f.toLowerCase().includes(partial))
      .slice(0, 100)
      .map((f) => ({
        label: f,
        detail: 'figure file',
        type: 'text',
        apply: (view: EditorView, _c: Completion, from: number, to: number) => {
          const closed = view.state.sliceDoc(to, to + 1) === ')';
          const insert = `${f}${closed ? '' : ')'}`;
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + insert.length },
            scrollIntoView: true,
          });
        },
      }));
    if (!options.length) return null;
    return { from: hit.from + openAt + 1, options, validFor: /[^)\n]*$/ };
  };

  /** Bare `{` on a figure line: the attribute braces people forget. */
  private braceSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/\{$/);
    if (!hit) return null;
    const line = context.state.doc.lineAt(hit.from).text;
    if (!/\]\(/.test(line)) return null; // only figure lines get the menu
    return {
      from: hit.from + 1,
      options: [
        { label: '{#fig:id width=60%}', detail: 'referenceable, full-width', type: 'text', apply: '#fig:id width=60%}' },
        { label: '{width=42% placement=left}', detail: 'float beside text', type: 'text', apply: 'width=42% placement=left}' },
        { label: '{width=100%}', detail: 'full-width, no id', type: 'text', apply: 'width=100%}' },
      ],
      validFor: /^$/,
    };
  };

  /** `![` reminds of the figure syntax (the common case in this app). */
  private figureSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/!\[$/);
    if (!hit) return null;
    return {
      from: hit.from + 2,
      options: [
        {
          label: 'figure: ![cap](path){width=42% placement=left}',
          detail: 'side-by-side figure',
          type: 'text',
          apply: 'caption](../figure/figure.svg){width=42% placement=left}',
        },
        {
          label: 'figure: ![cap](path){#fig:id width=60%}',
          detail: 'full-width, referenceable',
          type: 'text',
          apply: 'caption](../figure/figure.svg){#fig:id width=60%}',
        },
      ],
      validFor: /^$/,
    };
  };

  /** Writing-assistant hook (DocModule wires it to /ink-api/ask). */
  setAssistant(
    call: (action: string, text: string) => Promise<string>,
    status: (msg: string) => void,
  ): void {
    this.assistant = call;
    this.assistantStatus = status;
  }

  private assistant: ((action: string, text: string) => Promise<string>) | null = null;
  private assistantStatus: (msg: string) => void = () => {};

  /** `$$` assistant trigger: continue / rewrite / shorten the paragraph
   *  around the marker. Span starts AFTER the `$$` (same fuzzy-filter trap
   *  as citeSource); accept removes the marker, calls the model, and swaps
   *  text in when the reply lands — the doc just goes dirty, no save
   *  needed up front. */
  private askSource = (context: CompletionContext): CompletionResult | null => {
    const hit = context.matchBefore(/\$\$$/);
    if (!hit || !this.assistant) return null;
    const mk = (action: string, detail: string): Completion => ({
      label: `ai: ${action}`,
      detail,
      type: 'text',
      apply: (view: EditorView) => {
        void this.runAssistant(view, action, hit.from);
      },
    });
    return {
      from: hit.from + 2,
      options: [
        mk('continue', 'write on from here'),
        mk('rewrite', 'clearer journal prose'),
        mk('shorten', 'trim ~a third'),
      ],
      validFor: /^$/,
    };
  };

  /** Paragraph = blank-line-delimited block containing the marker. The
   *  reply is placed by re-finding the paragraph text (the user may have
   *  typed while the model thought); if it moved or changed, fall back to
   *  the cursor. */
  private async runAssistant(view: EditorView, action: string, markerFrom: number): Promise<void> {
    const text = view.state.doc.toString();
    const cut1 = text.lastIndexOf('\n\n', Math.max(0, markerFrom - 1));
    const from = cut1 < 0 ? 0 : cut1 + 2;
    const cut2 = text.indexOf('\n\n', markerFrom + 2);
    const to = cut2 < 0 ? text.length : cut2;
    const para = text.slice(from, to).replace(/\$\$/, '').trim();
    // drop the $$ marker right away so it never leaks into the doc
    view.dispatch({ changes: { from: markerFrom, to: markerFrom + 2 } });
    if (!para) {
      this.assistantStatus('assistant: type a paragraph first, then $$');
      return;
    }
    this.assistantStatus(`assistant: ${action}… (ycrc-local)`);
    try {
      const reply = await this.assistant!(action, para);
      const cur = view.state.doc.toString();
      const at = cur.indexOf(para);
      let changes;
      if (action === 'continue') {
        const pos = at < 0 ? view.state.selection.main.head : at + para.length;
        changes = { from: pos, insert: (at < 0 || cur[pos - 1] === '\n' ? '\n\n' : ' ') + reply };
      } else if (at >= 0) {
        changes = { from: at, to: at + para.length, insert: reply };
      } else {
        changes = { from: view.state.selection.main.head, insert: reply };
      }
      view.dispatch({
        changes,
        selection: { anchor: changes.from + (typeof changes.insert === 'string' ? changes.insert.length : 0) },
        scrollIntoView: true,
        userEvent: 'input',
      });
      this.assistantStatus(`assistant: ${action} done — Ctrl+Z to undo, Ctrl+S to keep`);
    } catch (e) {
      this.assistantStatus(`assistant: ${String(e)}`);
    }
  }

  /** Fired on doc changes and cursor moves (L4 reveal-in-stylesheet). */
  onCursor: (() => void) | null = null;

  /** `:q` — what "close this pane's file" means is the host's business
   *  (doc editor: close the tab; unset: `:q` does nothing). */
  onQuit: (() => void) | null = null;

  /** `:open <path>` — App resolves the arg (relative to the open file) and opens. */
  onOpen: ((arg: string) => void) | null = null;

  /** Tab completion for the `:open` arg; resolves to the completed arg or null. */
  onComplete: ((arg: string) => Promise<string | null>) | null = null;

  constructor(
    private onChange: () => void,
    /** may return a promise — `:wq` awaits it before closing */
    private onSave?: () => void | Promise<void>,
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
          EditorView.lineWrapping, // prose = one long line per paragraph; never scroll sideways
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
          ]),
          autocompletion({
            override: [
              this.citeSource,
              this.refSource,
              this.includeSource,
              this.bangSource,
              this.figureSource,
              this.imgPathSource,
              this.braceSource,
              this.askSource,
            ],
            icons: false,
            defaultKeymap: false,
          }),
          this.lockCompartment.of([]),
          darkTheme,
          syntaxHighlighting(mdHighlight),
          markdown(),
          vim(),
          // vim hooks keydown as a DOM handler, which runs before EVERY
          // keymap — so while the popup is open, its Tab/↑/↓/Esc must be
          // claimed at that same DOM level, ahead of vim's own handler.
          Prec.highest(
            EditorView.domEventHandlers({
              keydown(event, view) {
                if (completionStatus(view.state) !== 'active') return false;
                if (event.key === 'Tab') {
                  if (!acceptCompletion(view)) return false;
                } else if (event.key === 'ArrowDown') {
                  moveCompletionSelection(true)(view);
                } else if (event.key === 'ArrowUp') {
                  moveCompletionSelection(false)(view);
                } else if (event.key === 'Escape') {
                  closeCompletion(view);
                } else {
                  return false;
                }
                event.preventDefault();
                return true;
              },
            }),
          ),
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
            if ((u.selectionSet || u.docChanged) && this.onCursor) this.onCursor();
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
            const cm5 = getCM(u.view);
            if (cm5) {
              registerExHost(
                cm5 as unknown as object,
                () => this.onSave?.(),
                () => this.onQuit?.(),
                (arg) => this.onOpen?.(arg),
              );
            }
            const vimState = cm5?.state?.vim as
              | { insertMode?: boolean; visualMode?: boolean }
              | undefined;
            if (vimState && this.onMode) {
              this.onMode(vimState.insertMode ? 'INSERT' : vimState.visualMode ? 'VISUAL' : 'NORMAL');
            }
          }),
        ],
      }),
    });
    // `:w`/`:q`/`:open` from the first moment the editor exists (the
    // updateListener re-registers in case the CM wrapper attaches late)
    registerExHost(
      getCM(this.view) as unknown as object | undefined,
      () => this.onSave?.(),
      () => this.onQuit?.(),
      (arg) => this.onOpen?.(arg),
    );
    attachExTab(this.element, () => this.onComplete);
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

  /** Lock/unlock typing here while the Edit view holds the caret — readOnly
   *  stops vim commands too, editable=false stops the DOM caret. The host's
   *  own programmatic dispatches (the commit splice) still get through. */
  setEditable(on: boolean): void {
    this.view.dispatch({
      effects: this.lockCompartment.reconfigure([
        EditorState.readOnly.of(!on),
        EditorView.editable.of(on),
      ]),
    });
  }

  private lockCompartment = new Compartment();

  /** Insert at the caret (replacing any selection); returns true for keymap use. */
  insertText(text: string): boolean {
    const r = this.view.state.selection.main;
    this.view.dispatch({
      changes: { from: r.from, to: r.to, insert: text },
      selection: { anchor: r.from + text.length },
    });
    return true;
  }

  /** One replace + caret, as a single undo entry (the page view's
   *  structural gestures: delete/move/add land here as byte splices). */
  applySplice(from: number, to: number, insert: string, sel: number): void {
    this.view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: sel },
      effects: EditorView.scrollIntoView(Math.min(sel, from), { y: 'center' }),
      userEvent: 'input',
    });
  }

  /** Several non-overlapping splices (all in original coordinates) as ONE
   *  undo entry — the figure drag deletes the block and re-inserts it. */
  applySplices(changes: { from: number; to: number; insert: string }[]): void {
    this.view.dispatch({
      changes: [...changes].sort((a, b) => a.from - b.from),
      userEvent: 'input',
    });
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
