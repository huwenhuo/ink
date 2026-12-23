import { Emitter } from '../../util/events';

export interface HistoryEntry {
  label: string;
  undo(): void;
  redo(): void;
}

/**
 * Undo/redo stack of opaque entries. v1 payloads are full-document
 * innerHTML snapshots (see snapshots.ts) capped at `maxEntries`; a drag
 * pushes ONE entry (before at pointerdown, after at pointerup).
 */
export class History extends Emitter {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(private maxEntries = 25) {
    super();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  push(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    while (this.undoStack.length > this.maxEntries) this.undoStack.shift();
    this.redoStack = [];
    this.emit('change');
  }

  undo(): string | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    entry.undo();
    this.redoStack.push(entry);
    this.emit('change');
    return entry.label;
  }

  redo(): string | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    entry.redo();
    this.undoStack.push(entry);
    this.emit('change');
    return entry.label;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.emit('change');
  }
}
