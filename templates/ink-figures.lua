-- Ink figure placement: a figure written as
--   ![caption](../figure/x.svg){width=42% placement=left}
-- becomes #ink-wrap(figure, prose) — real text wrap (vendored wrap-it):
-- prose flows beside the figure for its height, then resumes full width
-- below. The text absorbs the blocks that follow the figure until the next
-- Heading or Figure. placement=right mirrors it. Figures without a
-- placement attribute pass through to pandoc's typst writer untouched
-- (native full-width #figure).
--
-- Document stylesheet defaults (ink-style.ts -> ink-compile.ts) arrive as
-- INK_FIG_WIDTH / INK_FIG_PLACEMENT env and apply wherever the braces omit
-- that attribute; an explicit brace always wins, and placement=none pins a
-- figure full-width even when the stylesheet sets a default side.

local defW = os.getenv('INK_FIG_WIDTH')
local defPl = os.getenv('INK_FIG_PLACEMENT')

-- L1/L2 layout mode: per-figure rules from the stylesheet's `figure#label`
-- blocks, serialized by ink-compile as `label=at=width=wrap;…`. A corner
-- `at` (top/bottom + optional side) becomes #place(<align>, float: true) —
-- the float flag makes typst RESERVE the figure's band in the flow, so prose
-- stops above it (and the figure defers to the next page when the band
-- would collide: LaTeX-style, no overlap, single pass). A side `at`
-- (left/right) stays the L0 ink-wrap grid (text flows beside it).
local layouts = {}
local raw = os.getenv('INK_FIG_LAYOUT')
if raw then
  for spec in raw:gmatch('[^;]+') do
    local label, at, w, wr = spec:match('^([^=]*)=([^=]*)=([^=]*)=?(.*)$')
    if label then
      layouts[label] = {
        at = #at > 0 and at or nil,
        width = #w > 0 and w or nil,
        wrap = wr == 'w',
      }
    end
  end
end

-- L2b wrap solver state (INK_FIG_WRAP): `label=wordIndex=heightPt;…`, set
-- by ink-compile's multi-pass solver AFTER it measured the figure's height
-- from a band pass. With state for a label: the anchor paragraph is split
-- at wordIndex — its tail flows in a narrow box on the figure's free side
-- while #place (WITHOUT float, so no band is reserved) overlays the figure
-- in the corner. Without state: a wrap figure still renders as the safe
-- reserved band (that pass is how the solver measures the height).
local wraps = {}
local wraw = os.getenv('INK_FIG_WRAP')
if wraw then
  for spec in wraw:gmatch('[^;]+') do
    local label, s, h = spec:match('^([^=]*)=([^=]*)=([^;]+)$')
    if label then wraps[label] = { s = tonumber(s), h = tonumber(h) } end
  end
end

local function sideOf(v)
  if not v then return nil end
  if v:find('left') then return 'left' end
  if v:find('right') then return 'right' end
  return nil
end

-- 'top-left' -> 'top + left'; bare 'top'/'bottom' center horizontally;
-- anything else (sides, middle-*) is not a corner.
local function cornerOf(v)
  if not v then return nil end
  local vert = v:match('^top') or v:match('^bottom')
  if not vert then return nil end
  local horiz = v:find('left') and 'left' or (v:find('right') and 'right' or 'center')
  return vert .. ' + ' .. horiz
end

local function placedImage(block)
  if block.t ~= 'Figure' then return nil end
  local b = block.content[1]
  local img = nil
  if b and (b.t == 'Plain' or b.t == 'Para') and b.content[1] and b.content[1].t == 'Image' then
    img = b.content[1]
  end
  if img == nil then return nil end
  local id = block.attr and block.attr.identifier
  local lay = id and layouts[id]
  -- precedence: inline braces > figure#label > document defaults
  local pl = img.attributes['placement'] or sideOf(img.attributes['pos'])
    or sideOf(lay and lay.at) or defPl
  -- a corner wins over side-wrap, but only from the winning source: braces
  -- pos=…, else the rule's at (unless braces already set placement/pos)
  local corner = cornerOf(img.attributes['pos'])
  if not corner and not img.attributes['placement'] and not img.attributes['pos'] then
    corner = cornerOf(lay and lay.at)
  end
  if pl ~= 'left' and pl ~= 'right' then pl = nil end
  if pl == nil and corner == nil then return nil end
  return img, pl, lay, corner
end

local function esc(s)
  return (s:gsub('([#@\\])', '\\%1'))
end

-- Split a paragraph's inlines after word #s (Str nodes are words; the
-- split point snaps before the (s+1)-th word so both halves stay valid
-- markup). Returns part1, part2, total words.
local function splitInlines(inl, s)
  local p1, p2, n = {}, {}, 0
  local i = 1
  while i <= #inl do
    local x = inl[i]
    if x.t == 'Str' and n + 1 > s then break end
    if x.t == 'Str' then n = n + 1 end
    p1[#p1 + 1] = x
    i = i + 1
  end
  while i <= #inl do
    local x = inl[i]
    if #p2 == 0 and (x.t == 'Space' or x.t == 'SoftBreak') then
      i = i + 1
    else
      p2[#p2 + 1] = x
      i = i + 1
    end
  end
  return p1, p2, n
end

-- emitted INSIDE the #grid(...) call. A markup cell ([ ... ]) so the label
-- can attach the usual way: #figure(...) <fig:x> (code mode rejects a
-- trailing <label> argument).
local function figureCode(img, caption, width, id)
  local label = (id and id ~= '') and ('<' .. id .. '>') or ''
  return string.format('[\n#figure(image("%s", width: %s), caption: [%s]) %s\n]',
    img.src, width, esc(caption), label)
end

-- inline cross-references: #fig:x / #sec:x / #tab:x / #eq:x -> typst @x
-- (typst's own reference syntax; pandoc's typst writer already emits
-- <label> for Figure/Header ids, so @resolves to "Figure 1", "2", ...)
local REF_KINDS = { fig = true, sec = true, tab = true, eq = true }
function Str(s)
  local kind, name = s.text:match('^#(%a+):([%w%.%-_]+)$')
  if kind and REF_KINDS[kind] then
    return pandoc.RawInline('typst', '@' .. kind .. ':' .. name)
  end
end

-- figure manifest for the server (INK_FIG_MANIFEST): typst numbers figures
-- in anchor order, so the Nth image-Figure block IS "Figure N". The compile
-- step matches these captions back against the PDF (scripts/ink_figloc.py)
-- to report which PAGE each labeled figure landed on.
local function escjson(s)
  return (s:gsub('["\\]', '\\%0'):gsub('%c', ' '))
end

local function writeManifest(figs)
  local path = os.getenv('INK_FIG_MANIFEST')
  if not path then return end
  local parts = {}
  for _, e in ipairs(figs) do
    parts[#parts + 1] = string.format('{"n":%d,"label":"%s","caption":"%s"}',
      e.n, escjson(e.label or ''), escjson((e.caption or ''):sub(1, 60)))
  end
  local f = io.open(path, 'w')
  if f then f:write('[' .. table.concat(parts, ',') .. ']'); f:close() end
end

local function imageFigure(b)
  if b.t ~= 'Figure' then return false end
  local c = b.content[1]
  return c and (c.t == 'Plain' or c.t == 'Para') and c.content[1] and c.content[1].t == 'Image'
end

function Pandoc(doc)
  doc.blocks = doc.blocks:walk({ Str = Str })
  local figs, n = {}, 0
  for _, b in ipairs(doc.blocks) do
    if imageFigure(b) then
      n = n + 1
      figs[#figs + 1] = {
        n = n,
        label = b.attr and b.attr.identifier or '',
        caption = b.caption and pandoc.utils.stringify(b.caption.long) or '',
      }
    elseif (b.t == 'Para' or b.t == 'Plain') and b.content[1]
      and b.content[1].t == 'Image' then
      -- captionless image (empty alt): pandoc makes no Figure block and
      -- typst never numbers it, so n = 0 — the locator pairs these with
      -- the images the captioned pass left over, in reading order
      figs[#figs + 1] = { n = 0, label = '', caption = '' }
    end
  end
  writeManifest(figs)
  local blocks = doc.blocks
  local out = {}
  local i = 1
  while i <= #blocks do
    local img, pl, lay, corner = placedImage(blocks[i])
    if img == nil then
      out[#out + 1] = blocks[i]
      i = i + 1
    elseif corner then
      -- L2: pinned to a page corner; float:true reserves the band so the
      -- prose around it never collides. Nothing is absorbed — the text
      -- flows (and page-breaks) around the reservation on its own.
      local w = img.attributes['width'] or (lay and lay.width) or defW or '42%'
      local cap = pandoc.utils.stringify(blocks[i].caption.long)
      local id = blocks[i].attr and blocks[i].attr.identifier
      -- the figure block is full-width by default (caption wraps at the
      -- column), so place(bottom+right) would center the image instead of
      -- hugging the corner: shrink the whole box to the figure width first
      local label = (id and id ~= '') and ('<' .. id .. '>') or ''
      -- L2b: wrap: true on a BOTTOM corner, with solver state for this
      -- label → split the anchor paragraph and overlay (float:false) the
      -- figure beside its tail. Any other state renders the safe reserved
      -- band — including the solver's own height-measurement pass.
      local ws = id and lay and lay.wrap
        and corner:find('bottom') and (corner:find('left') or corner:find('right'))
        and wraps[id] or nil
      local anchor = ws and blocks[i - 1]
      if ws and (not anchor or (anchor.t ~= 'Para' and anchor.t ~= 'Plain') or out[#out] ~= anchor) then
        ws = nil -- nothing to split beside: keep the band
        -- tell the solver (it passes wrap state for every wrap label when
        -- measuring): probing splits for this figure can never help
        out[#out + 1] = pandoc.RawBlock('typst', '-- ink-wrap-band ' .. id)
      end
      if ws then
        -- order matters: part1, then the OVERLAY (its "current page" is
        -- where part1 ends — before any tail overflow moves to the next
        -- page), then the auto-height narrow box. Auto height so the tail
        -- can split across pages; the solver's job is the largest split
        -- whose tail still reaches the page bottom (else the blocks after
        -- it flow into the figure — ink_figloc's overlap check catches it).
        out[#out] = nil
        local p1, p2 = splitInlines(anchor.content, ws.s)
        if #p1 > 0 then out[#out + 1] = pandoc.Para(p1) end
        out[#out + 1] = pandoc.RawBlock('typst',
          string.format('#place(%s)[\n#box(width: %s)[\n#figure(image("%s", width: 100%%), caption: [%s]) %s\n]\n]',
            corner, w, img.src, esc(cap), label))
        if #p2 > 0 then
          -- #block, not #box: a box is atomic and would hop the whole tail
          -- to the next page; a block splits across pages and fills the band
          -- no first-line indent: the tail continues part1's sentence
          -- inner align(left): the outer align(right) (which slides the
          -- column to the figure's free side) would otherwise right-align
          -- every text line in it
          -- open/close raw, tail stays AST: an inner pandoc.write of the
          -- tail would re-render citeproc's resolved Cite nodes as raw
          -- @keys (no citeproc context in a nested write)
          local open = string.format('#block(width: 100%% - %s - 12pt)[\n#align(left)[\n', w)
          local close = ']\n]'
          -- a bottom-LEFT figure leaves the narrow column on the right:
          -- slide the whole box to the right margin (beside the figure)
          if corner:find('left') then
            open = '#align(right)[\n' .. open
            close = close .. '\n]'
          end
          out[#out + 1] = pandoc.RawBlock('typst', open)
          out[#out + 1] = pandoc.Para(p2)
          out[#out + 1] = pandoc.RawBlock('typst', close)
        end
      else
        out[#out + 1] = pandoc.RawBlock('typst',
          string.format('#place(%s, float: true)[\n#box(width: %s)[\n#figure(image("%s", width: 100%%), caption: [%s]) %s\n]\n]',
              corner, w, img.src, esc(cap), label))
      end
      i = i + 1
    else
      local cell = {}
      local j = i + 1
      local function stop(b)
        if b.t == 'Figure' or b.t == 'Header' or b.t == 'Heading' then return true end
        -- citeproc (runs before lua filters) appends the refs Div; never absorb it
        return b.t == 'Div' and b.attr and b.attr.identifier == 'refs'
      end
      while j <= #blocks and not stop(blocks[j]) do
        cell[#cell + 1] = blocks[j]
        j = j + 1
      end
      local w = img.attributes['width'] or (lay and lay.width) or defW or '42%'
      local cap = pandoc.utils.stringify(blocks[i].caption.long)
      local id = blocks[i].attr and blocks[i].attr.identifier
      if #cell == 0 then
        -- placement but nothing follows to wrap: standalone at its width
        out[#out + 1] = pandoc.RawBlock('typst', figureCode(img, cap, w, id))
      else
        -- open the macro raw, keep the cell as AST, close after it: an
        -- inner pandoc.write of the cell would re-render citeproc's
        -- resolved Cite nodes as raw @keys (no citeproc in a nested write)
        out[#out + 1] = pandoc.RawBlock('typst',
          string.format('#ink-wrap(side: "%s", width: %s,\n%s,\n[', pl, w, figureCode(img, cap, '100%', id)))
        for _, b in ipairs(cell) do out[#out + 1] = b end
        out[#out + 1] = pandoc.RawBlock('typst', '])')
      end
      i = j
    end
  end
  doc.blocks = out
  return doc
end
