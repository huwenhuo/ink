/**
 * Bottom command bar (Claude-Code-style): type a command, Enter runs it,
 * Up/Down walks history. Commands dispatch through the provided context —
 * the bar knows no editor internals, so modules can register verbs later.
 */

export interface CommandCtx {
  fit(): void;
  zoom(factor: number): void;
  setZoomPercent(percent: number): void;
  undo(): void;
  redo(): void;
  del(): void;
  duplicate(): void;
  group(): void;
  ungroup(): void;
  raise(): void;
  lower(): void;
  selectAll(): void;
  clearSelection(): void;
  openPath(path: string): void;
  save(): void;
  status(text: string): void;
}

const HELP = [
  'fit · zoom in · zoom out · zoom 200(%)',
  'undo · redo · delete · dup · group · ungroup · raise · lower',
  'select all · clear · save · open /abs/path.svg · help',
].join('  |  ');

export class CommandBar {
  private input: HTMLInputElement;
  private history: string[] = [];
  private histIdx = -1;

  constructor(private ctx: CommandCtx) {
    this.input = document.getElementById('cmd-input') as HTMLInputElement;
    this.input.addEventListener('keydown', (e) => this.onKey(e));
  }

  focus(): void {
    this.input.focus();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter') {
      const line = this.input.value.trim();
      if (line) {
        this.history.push(line);
        this.histIdx = this.history.length;
        this.run(line);
      }
      this.input.value = '';
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.histIdx > 0) this.input.value = this.history[--this.histIdx];
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (this.histIdx < this.history.length - 1) this.input.value = this.history[++this.histIdx];
      else {
        this.histIdx = this.history.length;
        this.input.value = '';
      }
    } else if (e.key === 'Escape') {
      this.input.value = '';
      this.input.blur();
    }
  }

  private run(line: string): void {
    const c = this.ctx;
    const lower = line.toLowerCase();
    const arg = line.slice(lower.split(' ')[0].length).trim();

    switch (lower) {
      case 'help': case '?': c.status(HELP); return;
      case 'fit': return c.fit();
      case 'zoom in': return c.zoom(1.25);
      case 'zoom out': return c.zoom(1 / 1.25);
      case 'undo': return c.undo();
      case 'redo': return c.redo();
      case 'delete': case 'del': return c.del();
      case 'dup': case 'duplicate': return c.duplicate();
      case 'group': return c.group();
      case 'ungroup': return c.ungroup();
      case 'raise': return c.raise();
      case 'lower': return c.lower();
      case 'select all': return c.selectAll();
      case 'clear': case 'deselect': return c.clearSelection();
      case 'save': return c.save();
    }
    if (lower.startsWith('zoom ')) {
      const pct = parseFloat(arg.replace('%', ''));
      if (Number.isFinite(pct) && pct > 0) return c.setZoomPercent(pct);
    }
    if (lower.startsWith('open ')) return c.openPath(arg);

    c.status(`unknown command: ${line} — type "help"`);
  }
}
