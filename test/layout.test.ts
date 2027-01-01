// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Where the chrome goes, pinned. Both editing modes put their tool row above
 * the thing it drives, starting just right of the folder panel: svg's
 * `#mode-bar` and doc mode's `.doc-toolbar` must share that left edge, or
 * switching modes slides the tools across the screen. Aligning with the
 * canvas instead would shift the row by the element tree's width, which doc
 * mode hides — so the row sits above the panes, not above the canvas.
 */
// vitest runs from the project root; under jsdom `import.meta.url` is an
// http: URL, so resolve from cwd rather than from this file
const doc = new DOMParser().parseFromString(
  readFileSync(resolve(process.cwd(), 'index.html'), 'utf8'),
  'text/html',
);
const ids = (el: Element | null): string[] => [...(el?.children ?? [])].map((c) => c.id);
const parentOf = (id: string): string => doc.getElementById(id)?.parentElement?.id ?? '(none)';

describe('app chrome layout', () => {
  it('nests workspace as [folder panel, stage column, edit panel]', () => {
    expect(ids(doc.getElementById('workspace'))).toEqual(['file-panel', 'stage-col', 'edit-panel']);
  });

  it('puts the svg tool row in the stage column, above the panes', () => {
    expect(parentOf('mode-bar')).toBe('stage-col');
    expect(ids(doc.getElementById('stage-col'))).toEqual(['mode-bar', 'panes']);
  });

  it('keeps the element tree beside the canvas, under the tool row', () => {
    expect(ids(doc.getElementById('panes'))).toEqual(['tree-panel', 'stage-host']);
  });

  it('leads the svg tool row with both panel toggles, out of the app toolbar', () => {
    // the side panels are svg-only chrome (doc/refs modes hide them outright),
    // so their toggles belong to the svg row — which applyMode gates to mode svg
    const bar = ids(doc.getElementById('mode-bar'));
    expect(bar.slice(0, 2)).toEqual(['btn-tree', 'btn-edit']);
    expect(bar[3]).toBe('btn-text'); // sep between chrome and tools
    expect(doc.getElementById('toolbar')?.querySelector('#btn-tree, #btn-edit')).toBeNull();
  });

  it('gives every kind of open file its own tab host in the strip', () => {
    // four owners: App (the figure), DocModule (the markdown docs), App (a
    // .style/.bib text view) and App (the last gel/csv/plot station). A kind
    // without a host is what makes the strip claim nothing is open while a
    // station fills the canvas.
    const strip = ids(doc.getElementById('toolbar')).filter((id) => id.endsWith('-tab'));
    expect(strip).toEqual(['svg-tab', 'text-tab', 'station-tab']);
    expect(doc.getElementById('doc-tabs')).not.toBeNull();
  });

  it('has a hide rule for every *-off class App toggles', () => {
    // App.togglePanel's argument and these selectors are the same name written
    // in two languages — nothing but this check connects them
    const css = readFileSync(resolve(process.cwd(), 'styles/app.css'), 'utf8');
    for (const [cls, sel] of [
      ['files-off', '#file-panel'],
      ['tree-off', '#tree-panel'],
      ['edit-off', '#edit-panel'],
    ]) {
      expect(css).toContain(`#app.${cls} ${sel}`);
    }
  });

  it('hides the figure chrome in every mode that is not the figure', () => {
    // the tree lists the figure's elements and the edit panel edits its
    // selection: over a doc, the library or a .style text file they describe a
    // figure that is not on screen. One :not(.svg-mode) rule covers all three
    // views; the per-mode classes it replaced each missed the newest one, which
    // is how an element tree ended up beside a stylesheet.
    const css = readFileSync(resolve(process.cwd(), 'styles/app.css'), 'utf8');
    const app = readFileSync(resolve(process.cwd(), 'src/app/App.ts'), 'utf8');
    for (const sel of ['#stage', '#tree-panel', '#edit-panel']) {
      expect(css).toContain(`#app:not(.svg-mode) ${sel}`);
    }
    expect(css).not.toMatch(/\.(doc|refs)-mode #tree-panel/);
    expect(app).toContain("classList.toggle('svg-mode', mode === 'svg')");
  });

  it('lets a pan in progress override the held-key grab cursor', () => {
    // SelectTool toggles `grab-ready` from its key handlers; both cursor rules
    // are #stage + class, so nothing but their order makes a drag under a held
    // key read as grabbing rather than grab
    const css = readFileSync(resolve(process.cwd(), 'styles/app.css'), 'utf8');
    const held = css.indexOf('#stage.grab-ready');
    expect(held).toBeGreaterThan(-1);
    expect(held).toBeLessThan(css.indexOf('#stage.panning'));
  });

  it('defines every chrome token in both palettes', () => {
    // the light theme is a second full token block, not a diff — a token
    // defined only in :root silently keeps its dark value under light
    const css = readFileSync(resolve(process.cwd(), 'styles/app.css'), 'utf8');
    const block = (sel: string): Map<string, string> => {
      const body = css.slice(css.indexOf(sel + ' {'), css.indexOf('}', css.indexOf(sel + ' {')));
      const m = new Map<string, string>();
      for (const [, name, val] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) m.set(name, val.trim());
      return m;
    };
    const dark = block(':root');
    const light = block('html[data-theme="light"]');
    expect(dark.size).toBeGreaterThan(30);
    expect([...light.keys()].sort()).toEqual([...dark.keys()].sort());
    // every var(--x) used anywhere in the file must exist in :root
    const cssNoDefs = css.replace(/:root\s*\{[^}]*\}/, '').replace(/html\[data-theme="light"\]\s*\{[^}]*\}/, '');
    for (const [, name] of cssNoDefs.matchAll(/var\((--[\w-]+)/g)) {
      expect(dark.has(name), `token ${name} used but not defined in :root`).toBe(true);
    }
    // no raw dark hex survived the tokenization (whitelist: the document
    // page is white, slides backdrop dark, update-bar amber, accents)
    const allowed = new Set(['#fff', '#ffffff', '#000', '#0a0b0d', '#4c8dff', '#ff5a3c', '#e06c75', '#a33', '#8a1c1c', '#2f5d3f', '#2f5f8f', '#3d76ad', '#7f98b8', '#4a9eff', '#fff0f0', '#3a2f1b', '#f0d9a8', '#8a6d2f']);
    for (const m of cssNoDefs.matchAll(/#[0-9a-fA-F]{3,6}\b/g)) {
      const hex = m[0].toLowerCase();
      expect(allowed.has(hex), `raw ${hex} left in app.css`).toBe(true);
    }
  });
});
