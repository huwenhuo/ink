/**
 * The editing surface package — layer 3 of the content/presentation split
 * (`2026-12-28_content-vocabulary.md`). Copy this folder out and it still
 * compiles: nothing inside imports Ink, npm, or the DOM-less world beyond
 * `document`. The host's whole interface is `new HtmlEdit(deps)` plus the
 * `Surface` methods; everything it reads arrives through `render`, and
 * every write leaves through `SurfaceDeps`.
 */

export { HtmlEdit } from './HtmlEdit';
export { buildCss, CHROME_CSS, cssWidth, ROOT_CLASS } from './css';
export { renderInline, serializeInline, IMG_RE } from './inline';
export type { HtmlStyle, RenderOpts, Surface, SurfaceBlock, SurfaceDeps, TextStyleProps } from './types';
