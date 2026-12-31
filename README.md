# Ink

**Research writing on the cluster — no Word, no local installs.** Ink is a
browser app for the whole figure-and-manuscript loop: fix the SVG a
ggplot2/matplotlib export got wrong, write the paper in markdown with a
live compiled PDF preview, cut the deck from the same figures, and keep
one BibTeX library that cites into all of it. Files stay where your data
already is — open them by path, edit, save back; the editor watches the
file and reloads when your analysis script re-exports it.

## What's in the box

- **Figures** — an Inkscape-lite for SVGs: select/transform/group, resize
  handles, style panel, shape tools, path-node editor, inline text edit,
  drop-in fonts, and outline-text recovery (`A⇝`) that OCRs the
  converted-to-curves text of PDF-imported figures back into editable
  `<text>`. Live file link: R re-exports, the tab refreshes, Ctrl+S saves
  back.
- **Documents** — markdown with a real PDF preview (pandoc → typst),
  true page counts, a Nature-style preset, figures placed beside text
  (`![cap](fig.svg){width=42% placement=left}`), `[@cite]` keys linted
  against your library, export to PDF/DOCX, a fit-to-N-pages solver, and
  a self-contained `.tar.gz` bundle that rebuilds anywhere.
- **Slides** — `style: slides`: a 16:9 deck, one slide per `#` heading,
  export to PPTX with figures embedded natively.
- **References** — a BibTeX manager over one canonical `library.bib`:
  search, `keywords` tags, DOI and PubMed import, surgical per-entry
  edits (your git diffs stay clean), and a used-references sidebar while
  writing (jump to citation, flag unknown keys).
- Everywhere: a file explorer, a command bar (`` ` `` → `help`), undo,
  and a toolbar that only shows what the current file type needs.

## Quick start

```bash
git clone git@github.com:huwenhuo/ink.git && cd ink
npm install            # Node 20+
./start.sh             # builds, serves, prints the browser URL
```

Plain SVG editing needs nothing else. Doc/slides/refs modes compile
server-side and additionally need **pandoc 3.x**, **typst**, and
**pymupdf** (page counts) — point at them with `INK_PANDOC`,
`INK_TYPST`, `INK_PY` if they're not on `PATH`.

On Yale Bouchet, `./start.sh` prints an Open OnDemand URL
(`https://ood-bouchet.ycrc.yale.edu/node/<host>/<port>/`) — open it in
any browser with your Yale login, no SSH tunnel. To expose server files
to *Open path…* and live reload, run it with
`INK_FILE_ROOTS=/path/to/your/project` (the repo's own folder is always
included). Dev mode with hot reload: `npm run dev -- --host`.

## On your own laptop

The cluster is where the data happens to be, not a requirement — Ink is
just Node. On macOS:

```bash
brew install node pandoc typst python3
pip3 install pymupdf python-pptx
cp public/fonts/*.otf ~/Library/Fonts/   # so typst sees the browser's faces
INK_FILE_ROOTS=~/Documents/myproject \
INK_PANDOC=pandoc INK_TYPST=typst INK_PY=python3 \
npm run dev                              # http://localhost:5173
```

The `INK_*` variables are **required** off-cluster: the compile code
defaults to the cluster's conda paths and does not search `PATH` — the
bare names above select the Homebrew ones. Match typst to the cluster's
0.15.x for byte-identical PDFs. `start.sh` is only the cluster wrapper
(build + OOD URL); `npm run dev` is the app everywhere. Your documents
are plain text: keep them in a git repo (or any folder sync) and the
file watcher reloads when the other copy changes.

### Share it with your household

Ink has no login — whoever reaches the port can read and write
everything under `INK_FILE_ROOTS`, so keep that folder small and
deliberate.

- Same WiFi: add `--host` (`npm run dev -- --host`, allow the macOS
  firewall prompt once) and hand out `http://<your-mac's-ip>:5173`.
- Anywhere: [Tailscale](https://tailscale.com) on each device — a
  private mesh, no router port-forwarding, each person their own tailnet
  account: `http://<mac-name>.tailscale-ts.net:5173`.
- Keep the Mac awake while serving (`caffeinate -s`).

Everyone else just opens the URL — nothing to install or clone on their
machines. Never port-forward the router at this app: an unauthenticated
read/write file API on a public IP gets found within hours.

## Built with — and for — AI coding agents

Ink is written *with* Claude Code, and its repo is deliberately easy for
an agent (or a new human) to extend: `CLAUDE.md` states the architecture
invariants ("the document `<svg>` is sacred", edits are transform
prepends, core never imports modules), the risky math is pure and
unit-tested (`npm test`, 272 tests), and one gate proves any change —
`npx tsc --noEmit && npm test && npm run build`. Every feature here
started as a sentence in a chat. If you use agents, point them at the
repo and go.

## Layout

`src/app/App.ts` orchestrator · `src/core/` doc/view/edit/history/export ·
`src/modules/` text, text-recovery, doc, cite, refs · `src/ui/` chrome ·
`plugins/` dev/preview-server file API + pandoc/typst/fit/bundle/refs
endpoints · `tm/` demo project (figure, report, slides, library).

Design doc: `2026-12-23_design.md` · running log: `LAB_NOTEBOOK.md` ·
browser test script: `docs/manual-checklist.md` ·
`npm test` (vitest) · `npx tsc --noEmit && npm run build`.
