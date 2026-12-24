/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS's own fonts (tools/mkfont.py): Inter, SIL Open Font License 1.1. */
#ifndef GLYPHOS_FONTS_H_
#define GLYPHOS_FONTS_H_
#include "gx_text.h"
extern const struct gx_font glyphos_font_text;   /* 26 px rows, Latin-1 and Cyrillic */
extern const struct gx_font glyphos_font_digits; /* 39 px rows: digits : - . space % */
extern const struct gx_font glyphos_font_small;  /* 16 px rows, Latin-1 and Cyrillic: labels, in capitals */
extern const struct gx_font glyphos_font_clock;  /* 76 px rows: digits and : */
extern const struct gx_font glyphos_font_read;   /* 19 px rows, Latin-1 and Cyrillic: Juno's words */
#endif
