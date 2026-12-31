/**
 * Draggable vertical divider between two flex panes: dragging resizes the
 * target pane; the width survives reloads via localStorage.
 */

export function makeSplitter(opts: {
  handle: HTMLElement;
  target: HTMLElement; // pane being resized
  prop: 'width' | 'flexBasis';
  min: number;
  storageKey?: string;
  /** panel sits RIGHT of the handle (drag left grows it) */
  invert?: boolean;
}): void {
  const { handle, target, prop, min, storageKey, invert } = opts;
  handle.classList.add('splitter');
  const saved = storageKey ? Number(localStorage.getItem(storageKey)) : 0;
  if (saved >= min) target.style[prop] = `${saved}px`;
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = target.getBoundingClientRect().width;
    const set = (w: number) => {
      target.style[prop] = `${Math.max(min, w)}px`;
    };
    const move = (ev: PointerEvent) =>
      set(startW + (invert ? -1 : 1) * (ev.clientX - startX));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      if (storageKey) localStorage.setItem(storageKey, String(Math.round(target.getBoundingClientRect().width)));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
}
