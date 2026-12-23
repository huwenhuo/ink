# Ink — project instructions for Claude Code

Modular browser-based SVG plot editor (Inkscape-lite for R/ggplot2 and
matplotlib figures) + a planned lab-centralized reference service.
Full design: `2026-12-23_design.md`. Running log: `LAB_NOTEBOOK.md`
(lab conventions in `~/repos/CLAUDE.md` also apply).

## Commands

```bash
npm_config_cache=/tmp/npm-cache npm install   # cache MUST be outside the 64 MB container home
npm run dev -- --host                          # dev server; add INK_FILE_ROOTS=... for open-by-path
INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523 npm run dev
npm test                                       # vitest, node env; jsdom via per-file docblock
npx tsc --noEmit && npm run build              # typecheck + production build
node scripts/gen_stress.mjs                    # regenerate 20k-element fixture
```

## Architecture invariants (do not break)

1. **The document `<svg>` is sacred.** Editor chrome (outlines, handles,
   marquee, text editor) lives only in the `#overlay` svg or HTML siblings.
   Pan/zoom transforms the `#doc-wrap` div, never the doc svg. No `data-*`
   or id attributes written into the document — editor metadata goes in
   WeakMaps. This is what makes clean export trivial; `test/sanitizer.test.ts`
   and future export tests enforce it.
2. **Edits are transform-list prepends** (`prependTokens` in
   `src/core/edit/transforms.ts`), never geometry rewrites. Leftmost token
   applies last in parent space.
3. **Module separation.** `src/core/` knows nothing about `src/modules/`
   (text, images, publish, refs, caption). Modules touch the document only
   through core APIs and register via the module interface.
4. **Pure math is unit-tested**: `core/view/coords.ts` (screen↔doc↔user
   spaces) and `core/doc/units.ts` are DOM-free — extend tests there first
   when touching coordinate code.
5. **Undo v1 = full-doc innerHTML snapshots** (`core/history/`), cap 25,
   one entry per gesture. Subtree payloads must keep the same History API.

## Layout

`src/app/App.ts` orchestrator (only module that knows everyone) ·
`src/core/{doc,view,edit,history,export,style}` · `src/ui/` chrome panels ·
`src/modules/` feature modules · `plugins/ink-files.ts` dev-server file API
(`/ink-api` stat/read/write under `INK_FILE_ROOTS`; powers live reload +
save-back) · `services/refs/` separate deployable (planned) ·
`test/fixtures/` ggplot-style, matplotlib-style, dirty (XSS), stress.

## Environment (Bouchet agent container)

- `node_modules` persists on the repo NFS mount; npm cache does not —
  always pass `npm_config_cache=/tmp/npm-cache`.
- Container home is a 64 MB tmpfs; project/scratch binds are read-only
  here. Only the repo dir is writable (save-back works only under it;
  live-reload *reading* works from any readable root).
- Dev server: port 5173, user port-forwards from their laptop.

## Status & next steps

Done: M0 viewer, live file link + reload + save-back, M1 selection /
structural edits / undo / element tree. Next: M2 resize handles + style
panel, then M3 text module. See the milestone list in `2026-12-23_design.md`.
