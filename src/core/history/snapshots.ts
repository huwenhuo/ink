import type { History } from './History';

/**
 * Full-document innerHTML snapshot payloads. Simple, correct for every
 * operation, zero per-command bug surface; subtree payloads can replace
 * this behind the same History API later.
 */

export function captureSnapshot(svg: SVGSVGElement): string {
  return svg.innerHTML;
}

/**
 * Call BEFORE a mutation batch. Returns a commit function that records one
 * history entry with the after-state.
 */
export function snapshotTransaction(
  history: History,
  svg: SVGSVGElement,
  label: string,
): (commit?: boolean) => void {
  const before = captureSnapshot(svg);
  let done = false;
  return (commit = true) => {
    if (done || !commit) return;
    done = true;
    const after = captureSnapshot(svg);
    if (after === before) return;
    history.push({
      label,
      undo: () => {
        svg.innerHTML = before;
      },
      redo: () => {
        svg.innerHTML = after;
      },
    });
  };
}
