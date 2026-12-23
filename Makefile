# Makefile: Convert this repo's experiment records (experiments/*.md) to PDF.
# Engine: Typst (auto-sized table columns, native Unicode — no glyph hacks).
# pandoc comes from the py310 conda env; typst binary is looked up in PATH,
# ./tools/typst*/, or ~/repos/utils/typst. Usage:
#   make              # PDF for each experiments/*.md into pdf_files/
#   make force        # rebuild everything
#   make clean        # remove pdf_files/
# The LAB_NOTEBOOK.md itself is not converted — only experiment files.

CONDA_BIN := $(HOME)/.conda/envs/py310/bin
PANDOC := $(shell command -v pandoc 2>/dev/null || echo $(CONDA_BIN)/pandoc)
TYPST := $(firstword $(shell command -v typst 2>/dev/null) \
	$(wildcard tools/typst-*/typst) $(HOME)/repos/utils/typst)

# Page margin for the PDFs.
MARGIN ?= 0.5in

# Per-repo text — edit this line when copying this Makefile to a repo.
FOOTER ?= ink — SVG plot editor, lab record

PDF_DIR := pdf_files

MD_FILES := $(sort $(wildcard experiments/*.md))
PDF_FILES := $(patsubst %.md,$(PDF_DIR)/%.pdf,$(MD_FILES))

.PHONY: all clean list force

.DEFAULT_GOAL := all

all: $(PDF_FILES)

$(PDF_DIR)/%.pdf: %.md Makefile
	@mkdir -p "$(@D)"
	@echo "Converting $< -> $@"

	@printf 'margin:\n  x: $(MARGIN)\n  y: $(MARGIN)\n' > "$(@D)/margin.yaml"

	@footer_file="$(@:.pdf=.footer.typ)"; \
	printf '%s\n' \
		'#set page(footer: context grid(' \
		'  columns: (1fr, auto, 1fr),' \
		'  align(left, text(8pt, gray)[Generated: #datetime.today().display("[year]-[month]-[day]")]),' \
		'  align(center, text(8pt, gray)[$(FOOTER)]),' \
		'  align(right, text(8pt, gray)[Page #counter(page).display("1") of #counter(page).final().first()]),' \
		'))' \
		> "$$footer_file"

	$(PANDOC) "$<" \
		-o "$@" \
		--pdf-engine=$(TYPST) \
		--metadata-file="$(@D)/margin.yaml" \
		--include-in-header="$(@:.pdf=.footer.typ)"

list:
	@echo "Experiment records:"
	@printf '%s\n' $(MD_FILES)
	@echo ""
	@echo "PDFs:"
	@printf '%s\n' $(PDF_FILES)

force:
	$(MAKE) -B all

clean:
	rm -rf "$(PDF_DIR)"
