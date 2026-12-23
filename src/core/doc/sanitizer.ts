/**
 * Import sanitizer: strip active content and external references so a
 * dropped SVG can neither execute code nor taint later canvas exports.
 * Plot exports (svglite/matplotlib) never contain any of this, so removal
 * is lossless for real input.
 */

const BLOCKED_TAGS = new Set(['script', 'foreignObject', 'iframe', 'embed']);

/** Absolute (scheme:) or protocol-relative URLs leave the document sandbox. */
function isExternalUrl(url: string): boolean {
  if (url === '') return false;
  if (url.startsWith('#')) return false; // internal fragment (clip paths etc.)
  if (url.startsWith('data:')) return false; // self-contained payload
  return /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//');
}

export function sanitize(root: Element): void {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (BLOCKED_TAGS.has(el.tagName)) {
      el.remove();
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'xlink:href') && isExternalUrl(value)) {
        el.removeAttribute(attr.name);
      } else if (name === 'style' && /url\(\s*['"]?https?:/i.test(value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}
