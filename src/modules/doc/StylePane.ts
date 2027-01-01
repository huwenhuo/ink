/**
 * A CodeMirror pane for a `.style` (or, since the text tabs, any `.bib`) file:
 * either docked over the source editor showing the doc's `stylesheet:`, or the
 * whole canvas when the file is open as a text tab. Line numbers and vim, like
 * the `.md` source pane.
 * L4 reveal-in-stylesheet: the rule that governs
 * whatever the source caret is on lights up (figure#label rules win over
 * the bare figure rule; headings match heading.level-N then heading;
 * prose matches text). Vim here too (same mode reporting as CodeEditor);
 * Ctrl+S writes the file and recompiles the preview.
 *
 * parseStyle lives in plugins/ (server code) but is pure — the client
 * re-parses the sheet for spans/highlighting; the server remains the
 * compiler of record.
 */

import { Compartment, EditorState, RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { autocompletion } from '@codemirror/autocomplete';
import { lintGutter } from '@codemirror/lint';
import { getCM, vim } from '@replit/codemirror-vim';
import { attachExTab, registerExHost } from '../../ui/CodeEditor';
import { parseStyle, type StyleRule } from '../../../plugins/ink-style';
import { CHEATSHEET, styleComplete, styleLinter } from './styleHints';

const paneTheme = EditorView.theme({
  '&': { color: 'var(--chrome-fg)', backgroundColor: 'transparent', height: '100%', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { fontFamily: 'ui-monospace, monospace', caretColor: 'var(--fg-bright)', padding: '4px 0' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--fg-dim)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px' },
  '.cm-activeLine': { backgroundColor: 'var(--hover-soft)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover-soft)', color: 'var(--fg-mid3)' },
  '.ink-rule-on': { backgroundColor: 'rgba(217,124,52,0.20)', boxShadow: 'inset 2px 0 0 var(--accent2)' },
});

/** Which stylesheet rules govern the source line under the caret,
 *  most specific first. */
export function selectorsForLine(line: string): string[] {
  const t = line.trim();
  const img = /!\[[^\]]*\]\([^)]*\)(\s*\{[^}]*\})?/.exec(t);
  if (img) {
    const lab = /#((?:fig|tab):[\w.-]+)/.exec(img[1] ?? '');
    return lab ? [`figure#${lab[1]}`, 'figure'] : ['figure'];
  }
  const head = /^(#{1,6})\s/.exec(t);
  if (head) return [`heading.level-${head[1].length}`, 'heading'];
  if (/^>\s/.test(t)) return ['quote'];
  return ['text'];
}

/** The `.style`-dialect helpers. A `.bib` on the same pane gets none of
 *  them: the dialect linter reads every `@entry{…}` as an unknown selector
 *  and squiggles the whole file red, and the completions would offer style
 *  properties inside BibTeX. */
const styleTools = () => [
  autocompletion({ override: [styleComplete], activateOnTyping: true }),
  styleLinter,
  lintGutter(),
];

/** Rules to highlight for a caret context: first rule per candidate
 *  selector, label-specific before generic. */
export function matchRules(rules: StyleRule[], selectors: string[]): StyleRule[] {
  const out: StyleRule[] = [];
  for (const sel of selectors) {
    const hit = rules.find((r) => r.selector === sel);
    if (hit) out.push(hit);
  }
  return out;
}

export interface StylePaneDeps {
  onSave: (text: string) => Promise<void>;
  onDirty: (dirty: boolean) => void;
  status: (t: string) => void;
  /** vim NORMAL/INSERT/VISUAL for the status bar (same channel as the doc editor). */
  onMode?: (m: 'NORMAL' | 'INSERT' | 'VISUAL') => void;
  /** "Table" on a `.bib`: show the same file in the reference manager. */
  onOpenTable?: () => void;
  /** `:q` on a text tab: put that file away (the tab's ✕ path). */
  onQuit?: () => void;
  /** `:open <arg>` from the ex line (App resolves relative paths + opens) */
  openEx?: (arg: string) => void;
  /** Tab completion for the `:open` arg */
  completeEx?: (arg: string) => Promise<string | null>;
}

export class StylePane {
  readonly element: HTMLDivElement;
  private view: EditorView;
  private head: HTMLDivElement;
  private dirtyMark: HTMLSpanElement;
  private tableBtn: HTMLButtonElement;
  private dirty = false;
  private savedText = '';
  private rules: StyleRule[] = [];
  private text = '';
  private highlight: [number, number][] = [];
  private hlComp = new Compartment();
  private toolsComp = new Compartment();
  private isBib = false;

  constructor(private deps: StylePaneDeps) {
    this.element = document.createElement('div');
    this.element.className = 'doc-style';
    this.element.hidden = true;

    // no filename here: the tab strip already says which file this is. The
    // row is the .style file's own little toolbar: cheat sheet, Save, dirty.
    this.head = document.createElement('div');
    this.head.className = 'doc-style-head';
    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.textContent = '?';
    helpBtn.title = 'the .style dialect — selectors, properties, values';
    const help = document.createElement('pre');
    help.className = 'doc-style-help';
    help.hidden = true;
    help.textContent = CHEATSHEET;
    helpBtn.addEventListener('click', () => {
      help.hidden = !help.hidden;
    });
    this.dirtyMark = document.createElement('span');
    this.dirtyMark.className = 'doc-style-dirty';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    // not "Save style": this pane edits whatever text file is on it, .bib too
    saveBtn.textContent = 'Save';
    saveBtn.title = 'write the file — and re-render the preview if a document is open (Ctrl+S)';
    saveBtn.addEventListener('click', () => void this.save());
    // the other view of a .bib: shown only when load() gets a bib file
    this.tableBtn = document.createElement('button');
    this.tableBtn.type = 'button';
    this.tableBtn.textContent = 'Table';
    this.tableBtn.title = 'show this library in the reference manager';
    this.tableBtn.hidden = true;
    this.tableBtn.addEventListener('click', () => this.deps.onOpenTable?.());
    // left-packed: ? Save Table — the dirty dot alone floats right (its
    // margin-left: auto would drag anything behind it along)
    this.head.append(helpBtn, saveBtn, this.tableBtn, this.dirtyMark);

    this.view = new EditorView({
      parent: this.element,
      state: EditorState.create({
        doc: '',
        extensions: [
          // the same editor furniture as the .md source pane: this pane edits a
          // real file now (a .style or .bib of its own, not just a docked
          // overlay), so it gets the line numbers people quote rules by
          lineNumbers(),
          highlightActiveLineGutter(),
          this.hlComp.of([]),
          history(),
          bracketMatching(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          EditorView.lineWrapping,
          this.toolsComp.of(styleTools()),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          vim(),
          paneTheme,
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                void this.save();
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((u) => {
            const cm5 = getCM(u.view);
            registerExHost(cm5 as unknown as object | undefined, () => this.save(), () => this.deps.onQuit?.(), (a) => this.deps.openEx?.(a));
            const vimState = cm5?.state?.vim as
              | { insertMode?: boolean; visualMode?: boolean }
              | undefined;
            if (vimState && this.deps.onMode) {
              this.deps.onMode(vimState.insertMode ? 'INSERT' : vimState.visualMode ? 'VISUAL' : 'NORMAL');
            }
            if (!u.docChanged) return;
            this.text = u.state.doc.toString();
            this.rules = parseStyle(this.text).rules;
            this.highlight = []; // spans are stale after edits; re-reveal on caret move
            this.setDirty(this.text !== this.savedText);
          }),
        ],
      }),
    });
    // `:w`/`:q` from the start (the updateListener re-binds in case the
    // CM wrapper attaches late)
    registerExHost(getCM(this.view) as unknown as object | undefined, () => this.save(), () => this.deps.onQuit?.(), (a) => this.deps.openEx?.(a));
    attachExTab(this.element, () => (a) => this.deps.completeEx?.(a) ?? Promise.resolve(null));
    this.element.append(this.head, help, this.view.dom);
  }

  get shown(): boolean {
    return !this.element.hidden;
  }

  get unsaved(): boolean {
    return this.dirty;
  }

  /** Current pane text (may differ from the file while unsaved). */
  get current(): string {
    return this.text;
  }

  /** Replace the whole text as an unsaved draft (L3 Place panel writes
   *  rules here; the normal save path then persists them). */
  setDraft(text: string): void {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
  }

  /** Load sheet text (from disk); resets dirty + highlight. */
  load(name: string, text: string): void {
    this.text = text;
    this.savedText = text;
    this.element.title = name; // the tab strip shows the name; this is the tooltip
    const bib = /\.bib$/i.test(name);
    this.tableBtn.hidden = !(bib && !!this.deps.onOpenTable);
    if (bib !== this.isBib) {
      this.isBib = bib;
      // reconfigure, not rebuild: the doc and undo history stay untouched
      this.view.dispatch({ effects: this.toolsComp.reconfigure(bib ? [] : styleTools()) });
    }
    this.rules = parseStyle(text).rules;
    this.highlight = [];
    this.setDirty(false);
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
  }

  clear(): void {
    this.load('', '');
  }

  show(): void {
    this.element.hidden = false;
    this.view.focus();
  }

  hide(): void {
    this.element.hidden = true;
  }

  toggle(): void {
    if (this.element.hidden) this.show();
    else this.hide();
  }

  async save(): Promise<void> {
    try {
      await this.deps.onSave(this.text);
      this.savedText = this.text;
      this.setDirty(false);
    } catch (err) {
      this.deps.status(`style save failed: ${String(err)}`);
    }
  }

  /** Highlight the pane's rules that govern the source caret's line. */
  reveal(selectors: string[]): void {
    this.highlight = matchRules(this.rules, selectors).map((r) => [r.start, r.end]);
    this.paintHighlight();
  }

  private setDirty(d: boolean): void {
    this.dirty = d;
    this.dirtyMark.textContent = d ? '● unsaved' : '';
    this.deps.onDirty(d);
  }

  private paintHighlight(): void {
    const len = this.view.state.doc.length;
    const b = new RangeSetBuilder<Decoration>();
    let last = 0;
    for (const [a, z] of [...this.highlight].sort((x, y) => x[0] - y[0])) {
      if (a >= last && z <= len && a < z) {
        b.add(a, z, Decoration.mark({ class: 'ink-rule-on' }));
        last = z;
      }
    }
    const set = b.finish();
    this.view.dispatch({
      effects: this.hlComp.reconfigure(EditorView.decorations.of(set)),
    });
  }
}
