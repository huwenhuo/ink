/**
 * jsdom has no layout engine, so `Range.prototype.getClientRects` and
 * `getBoundingClientRect` simply do not exist — and CodeMirror calls the
 * first one the moment a view measures text, throwing inside its rAF
 * measure pass (vitest then reports an unhandled exception per mount, even
 * though every test passes). Import this from any jsdom suite that mounts
 * an EditorView. Empty rect lists are what CodeMirror's own code treats as
 * "no metrics here" (`rects.length != 1` → measure with defaults), so the
 * shim reports the truth of a layout-less DOM instead of faking geometry.
 */

const zeroRect = () =>
  ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  }) as DOMRect;

const noRects = () => [] as unknown as DOMRectList;

if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = noRects;
  Range.prototype.getBoundingClientRect = zeroRect;
}
