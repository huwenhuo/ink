/**
 * The inline markdown subset the surface renders, and its exact inverse.
 *
 * Subset: strong, em (`*` or `_`), code spans, links, inline images with
 * attrs, [@citations], $math$, {#labels} / {.classes} chips. Everything
 * else survives as literal text. The round-trip rule — what the tests pin —
 * is `serializeInline(renderInline(x)) === x` for the subset, so editing one
 * paragraph never reformats its markup in the git diff.
 */

export const IMG_RE = /^!\[([^\]]*)\]\(([^)\s]+)([^)]*)\)(\{[^}]*\})?/;

/** md text (one block's worth) → DOM nodes for the inline subset. */
export function renderInline(text: string, imgSrc: (rel: string) => string): Node[] {
  const out: Node[] = [];
  let buf = '';
  const flush = (): void => {
    if (buf) out.push(document.createTextNode(buf));
    buf = '';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    const rest = text.slice(i);
    // strong: ** or __
    const two = text.slice(i, i + 2);
    if (two === '**' || two === '__') {
      const close = text.indexOf(two, i + 2);
      if (close > i + 1) {
        flush();
        const el = document.createElement('strong');
        el.dataset.mark = two;
        el.append(...renderInline(text.slice(i + 2, close), imgSrc));
        out.push(el);
        i = close + 2;
        continue;
      }
    }
    // em: * or _ (underscore only at word boundaries, CommonMark-ish, so
    // snake_case identifiers stay literal)
    if (c === '*' || c === '_') {
      const free = c === '*';
      if (free || !/\w/.test(text[i - 1] ?? ' ')) {
        let close = -1;
        for (let j = i + 1; j < text.length; j++) {
          if (text[j] !== c || text[j - 1] === c) continue;
          if (free || !/\w/.test(text[j + 1] ?? ' ')) {
            close = j;
            break;
          }
        }
        if (close > 0) {
          flush();
          const el = document.createElement('em');
          el.dataset.mark = c;
          el.append(...renderInline(text.slice(i + 1, close), imgSrc));
          out.push(el);
          i = close + 1;
          continue;
        }
      }
    }
    // code span
    if (c === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i) {
        flush();
        const el = document.createElement('code');
        el.textContent = text.slice(i + 1, close);
        out.push(el);
        i = close + 1;
        continue;
      }
    }
    // inline image (figure blocks are handled block-level; this covers the
    // rare inline one) — kept raw so attrs/src survive untouched
    if (c === '!') {
      const m = IMG_RE.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('img');
        el.dataset.raw = m[0];
        const src = m[2] ?? '';
        if (/^(https?:|data:)/.test(src)) el.src = src;
        else {
          const u = imgSrc(src);
          if (u) el.src = u;
        }
        el.alt = m[1] ?? '';
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // citation [@key; @key2]
    if (c === '[' && text[i + 1] === '@') {
      const m = /^\[@[^\]]*\]/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-cite';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // link [text](url){attrs?}
    if (c === '[') {
      const m = /^\[([^\]]*)\]\(([^)]*)\)(\{[^}]*\})?/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('a');
        el.href = m[2] ?? '';
        if (m[3]) el.dataset.suffix = m[3];
        el.append(...renderInline(m[1] ?? '', imgSrc));
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // inline math $…$
    if (c === '$') {
      const m = /^\$[^$\n]+\$/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-math';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    // attribute chip {#label} {.class} — dim, kept verbatim
    if (c === '{' && /^\{[#.]/.test(rest)) {
      const m = /^\{[^}]*\}/.exec(rest);
      if (m) {
        flush();
        const el = document.createElement('span');
        el.className = 'he-attr';
        el.dataset.raw = m[0];
        el.textContent = m[0];
        out.push(el);
        i += m[0].length;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** contenteditable DOM → the markdown it was rendered from (plus edits). */
export function serializeInline(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType !== 1) return '';
  const el = node as HTMLElement;
  const inner = (): string => serializeChildren(el);
  switch (el.tagName) {
    case 'BR':
      return '\n';
    case 'IMG':
      return el.dataset.raw ?? '';
    case 'CODE':
      return '`' + inner() + '`';
    case 'STRONG':
    case 'EM': {
      const m = el.dataset.mark ?? (el.tagName === 'STRONG' ? '**' : '*');
      return m + inner() + m;
    }
    case 'A':
      return `[${inner()}](${el.getAttribute('href') ?? ''})${el.dataset.suffix ?? ''}`;
    default:
      // spans (cite/math/attr) and anything the browser synthesized: their
      // text content IS the md (raw spans display verbatim)
      return inner();
  }
}

function serializeChildren(el: HTMLElement): string {
  let out = '';
  for (const n of Array.from(el.childNodes)) {
    const s = serializeInline(n);
    if (!s) continue;
    // Enter in a contenteditable div makes sibling <div>s — those are newlines
    const block = n.nodeType === 1 && /^(DIV|P)$/.test((n as HTMLElement).tagName);
    if (block && out && !out.endsWith('\n')) out += '\n';
    out += s;
  }
  return out;
}
