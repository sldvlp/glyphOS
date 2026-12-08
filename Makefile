# Host tools: run the core on the computer, exactly as the glasses do.
CFLAGS = -O2 -std=c11 -Wall -Wextra -ffp-contract=off
CORE = core/gx_expr.c core/gx_list.c core/gx_build.c

all: tools/preview tests/check_golden tests/test_link

tools/preview: tools/preview.c shell/splash.c shell/buffers.c $(CORE)
	$(CC) $(CFLAGS) -o $@ $^ -lm

tests/check_golden: tests/check_golden.c $(CORE)
	$(CC) $(CFLAGS) -o $@ $^ -lm

# The link (Bluetooth writes -> messages -> frames), on the computer.
tests/test_link: tests/test_link.c port/g1/link.c $(CORE)
	$(CC) $(CFLAGS) -DGX_MAX_RESOURCES=80 -o $@ $^ -lm

test-link: tests/test_link
	./tests/test_link

# Same values and pixels as Glyph CFW's reference (needs ../glyph next to this repo, and Node).
test: tests/check_golden
	cd tests && npm install --silent && npm run golden --silent && ./check_golden golden.bin

# The boot splash as an animated GIF.
splash: tools/preview
	./tools/preview splash 3200 /tmp/splash.raw && python3 tools/film.py /tmp/splash.raw docs/splash.gif --sheet docs/splash-frames.png

# The shell, scripted (look up, tap, tap...), with the G1's own fonts from the firmware tree.
# The firmware tree, for the G1's own fonts (glyphOS lives in it as glyphos/).
FW ?= ..
tools/shell_preview: tools/shell_preview.c shell/shell.c shell/gx_text.c shell/buffers.c port/g1/fonts_g1.c tools/host_fonts.c $(CORE) /tmp/glyphos_gui_fonts.c
	$(CC) $(CFLAGS) -DGX_MAX_RESOURCES=80 -o $@ $^ -lm

/tmp/glyphos_gui_fonts.c: $(FW)/src/fonts/gui_fonts.c
	{ echo '#include <stdint.h>'; echo 'struct font_glyph_idx { uint16_t code; uint8_t width; uint8_t pad; };'; \
	  grep -v '#include "../gui/gui.h"' $<; } > $@

shell: tools/shell_preview
	./tools/shell_preview /tmp/shell.raw && python3 tools/film.py /tmp/shell.raw docs/shell.gif --every 2

.PHONY: all test test-link splash shell
