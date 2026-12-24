# Host tools: run the core on the computer, exactly as the glasses do.
CFLAGS = -O2 -std=c11 -Wall -Wextra -ffp-contract=off
CORE = core/gx_expr.c core/gx_list.c core/gx_build.c

all: tools/preview tests/check_golden tests/test_link tests/test_text

tools/preview: tools/preview.c shell/splash.c shell/buffers.c shell/gx_text.c shell/fonts_inter.c $(CORE)
	$(CC) $(CFLAGS) -o $@ $^ -lm

tests/check_golden: tests/check_golden.c $(CORE)
	$(CC) $(CFLAGS) -o $@ $^ -lm

# Text: what gx_next_char reads (UTF-8, Cyrillic) and the glyphs the fonts hold.
tests/test_text: tests/test_text.c shell/gx_text.c shell/fonts_inter.c $(CORE)
	$(CC) $(CFLAGS) -o $@ $^ -lm

test-text: tests/test_text
	./tests/test_text

# The two font outputs (fonts_inter.c, inter.json) agree, and hold the Cyrillic letters.
check-fonts:
	node tests/check_fonts.mjs

# The link (Bluetooth writes -> messages -> frames), on the computer.
tests/test_link: tests/test_link.c firmware/src/link.c $(CORE)
	$(CC) $(CFLAGS) -DGX_MAX_RESOURCES=256 -o $@ $^ -lm

test-link: tests/test_link
	./tests/test_link

# Same values and pixels as Glyph CFW's reference (needs ../glyph next to this repo, and Node).
test: tests/check_golden test-text check-fonts
	cd tests && npm install --silent && npm run golden --silent && ./check_golden golden.bin

# The boot splash as an animated GIF.
splash: tools/preview
	./tools/preview splash 3400 /tmp/splash.raw && python3 tools/film.py /tmp/splash.raw docs/splash.gif --sheet docs/splash-frames.png

# The shell, scripted (look up, tap, tap...), with glyphOS's fonts.
tools/shell_preview: tools/shell_preview.c shell/shell.c shell/lang.c shell/gx_text.c shell/buffers.c shell/fonts_inter.c shell/gesture.c $(CORE)
	$(CC) $(CFLAGS) -DGX_MAX_RESOURCES=256 -o $@ $^ -lm

# glyphsim: both lenses in real time, in a browser (http://127.0.0.1:8341).
SIM_SRC = tools/glyphsim.c shell/system.c shell/lang.c shell/shell.c shell/splash.c shell/gx_text.c shell/buffers.c shell/fonts_inter.c shell/gesture.c $(CORE)
tools/glyphsim: $(SIM_SRC) shell/*.h core/*.h
	$(CC) $(CFLAGS) -DGX_MAX_RESOURCES=256 -DSHELL_INSTANCES=2 -DGX_CUSTOM_ALLOC -o $@ $(SIM_SRC) -lm

sim: tools/glyphsim
	./tools/glyphsim

# glyphOS's fonts, from Inter.
fonts:
	python3 tools/mkfont.py shell/fonts_inter.c runtime/fonts/inter.json

shell: tools/shell_preview
	./tools/shell_preview /tmp/shell.raw && python3 tools/film.py /tmp/shell.raw docs/shell.gif --every 2

.PHONY: all test test-link test-text check-fonts check-cyrillic splash shell fonts sim

# Taps through the Home pages on both simulated lenses: no lens may go black.
check-paging: tools/glyphsim
	./tools/glyphsim --check-paging | grep -v "^tap on"

# The 3 s hold (back to the Dashboard) and the carousel choosing when let go.
check-home: tools/glyphsim
	./tools/glyphsim --check-home | grep -v "^tap on\|^long press\|^release\|^home\|^head"

# Cyrillic: what the host says in UTF-8 is kept whole and drawn (the Dashboard, app names, Juno).
check-cyrillic: tools/glyphsim
	./tools/glyphsim --check-cyrillic

# Every text of the phone app has its translation in the five other languages.
check-i18n:
	node tools/check_i18n.mjs
