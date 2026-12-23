import { Emitter } from '../../util/events';

/**
 * The selected set of document elements. Chrome and panels subscribe to
 * 'change'; tools mutate through these methods only.
 */
export class Selection extends Emitter {
  private items: Element[] = [];

  get elements(): readonly Element[] {
    return this.items;
  }

  get size(): number {
    return this.items.length;
  }

  get primary(): Element | null {
    return this.items[this.items.length - 1] ?? null;
  }

  contains(el: Element): boolean {
    return this.items.includes(el);
  }

  set(elements: Element[], primary?: Element): void {
    const next = [...new Set(elements)];
    if (primary) {
      const i = next.indexOf(primary);
      if (i >= 0) {
        next.splice(i, 1);
        next.push(primary);
      }
    }
    if (this.sameAs(next)) return;
    this.items = next;
    this.emit('change');
  }

  toggle(el: Element): void {
    const next = this.items.includes(el)
      ? this.items.filter((e) => e !== el)
      : [...this.items, el];
    this.set(next);
  }

  clear(): void {
    this.set([]);
  }

  /** Drop references removed from the document (after undo/edits). */
  prune(isConnected: (el: Element) => boolean): void {
    const next = this.items.filter(isConnected);
    if (next.length !== this.items.length) this.set(next);
  }

  private sameAs(other: Element[]): boolean {
    return (
      other.length === this.items.length && other.every((el, i) => el === this.items[i])
    );
  }
}
