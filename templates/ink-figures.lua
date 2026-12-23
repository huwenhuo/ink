-- Ink figure placement: a figure written as
--   ![caption](../figure/x.svg){width=42% placement=left}
-- becomes #ink-wrap(figure, prose) — real text wrap (vendored wrap-it):
-- prose flows beside the figure for its height, then resumes full width
-- below. The text absorbs the blocks that follow the figure until the next
-- Heading or Figure. placement=right mirrors it. Figures without a
-- placement attribute pass through to pandoc's typst writer untouched
-- (native full-width #figure).

local function placedImage(block)
  if block.t ~= 'Figure' then return nil end
  local b = block.content[1]
  local img = nil
  if b and (b.t == 'Plain' or b.t == 'Para') and b.content[1] and b.content[1].t == 'Image' then
    img = b.content[1]
  end
  if img == nil then return nil end
  local pl = img.attributes['placement']
  if pl ~= 'left' and pl ~= 'right' then return nil end
  return img, pl
end

local function esc(s)
  return (s:gsub('([#@\\])', '\\%1'))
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

function Pandoc(doc)
  doc.blocks = doc.blocks:walk({ Str = Str })
  local blocks = doc.blocks
  local out = {}
  local i = 1
  while i <= #blocks do
    local img, pl = placedImage(blocks[i])
    if img == nil then
      out[#out + 1] = blocks[i]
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
      local w = img.attributes['width'] or '42%'
      local cap = pandoc.utils.stringify(blocks[i].caption.long)
      local id = blocks[i].attr and blocks[i].attr.identifier
      if #cell == 0 then
        -- placement but nothing follows to wrap: standalone at its width
        out[#out + 1] = pandoc.RawBlock('typst', figureCode(img, cap, w, id))
      else
        local text = pandoc.write(pandoc.Pandoc(cell), 'typst')
        out[#out + 1] = pandoc.RawBlock('typst',
          string.format('#ink-wrap(side: "%s", width: %s,\n%s,\n[\n%s\n])',
            pl, w, figureCode(img, cap, '100%', id), text))
      end
      i = j
    end
  end
  doc.blocks = out
  return doc
end
