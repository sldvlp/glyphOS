/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The G1's own fonts, for the shell: the firmware's font tables stay where
 * they are in flash; these only describe them.
 */
#include "fonts_g1.h"

/* The firmware's lookups (gui/resource_manager.c), or the host copies in tools/host_fonts.c. */
const uint8_t *font26_lookup(uint16_t code, int *w, int *h);
const uint8_t *font39_lookup(uint16_t code, int *w, int *h);
const uint8_t *font_c_lookup(uint16_t code, int *w, int *h);

const struct gx_font g1_font_text = {font26_lookup, 1, 26, 2};
const struct gx_font g1_font_digits = {font39_lookup, 2, 39, 4};
const struct gx_font g1_font_digits_bold = {font_c_lookup, 3, 32, 4};
