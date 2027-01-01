/**
 * The floating ＋ ↑ ↓ ⌫ bar shared by the Page view (rects over the raster)
 * and the Edit view (HtmlEdit blocks). Pure DOM builder; positioning and
 * the action policy stay with whoever owns the buffer.
 */

import type { PageAction } from './PagePreview';

export function buildGestureBar(
  onAct: (a: PageAction) => void,
  blurFirst = false,
): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className = 'pv-bar';
  bar.hidden = true;
  const btn = (label: string, title: string, act: PageAction): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    // On the Page view, mousedown must not steal focus (the click belongs
    // to the rect). On the Edit view it must: blurring the block commits
    // the in-flight inline edit before the gesture splices.
    if (!blurFirst) b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onAct(act);
    });
    bar.append(b);
  };
  btn('＋', 'new empty paragraph after this block (caret goes to the source)', 'add');
  btn('↑', 'move this block up past its neighbor (Ctrl+Z undoes)', 'up');
  btn('↓', 'move this block down past its neighbor (Ctrl+Z undoes)', 'down');
  btn('⌫', 'delete this block (Ctrl+Z undoes)', 'del');
  return bar;
}
