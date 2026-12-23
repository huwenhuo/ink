/**
 * CodeMirror 6 wrapper with vim mode, markdown highlighting, and built-in
 * search/replace — replaces the doc-mode <textarea>. Exposes a small
 * textarea-shaped API (value / insertAtCursor / selectRange / focus) so
 * DocModule call sites barely change. Positions are UTF-16 offsets, same
 * convention as the old textarea, so indexOf-based jumps keep working.
 */

import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { getCM, vim } from '@replit/codemirror-vim';
import { basicSetup } from 'codemirror';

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
});

export class CodeEditor {
  readonly element: HTMLDivElement;
  readonly view: EditorView;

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
          basicSetup,
          darkTheme,
          syntaxHighlighting(mdHighlight),
          markdown(),
          vim(),
          keymap.of([
            {
              key: 'Tab',
              preventDefault: true,
              run: () => this.insertText('  '),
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
