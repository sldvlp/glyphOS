/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the JBD013VGA micro-LED display.
 *
 * The panel is 640 x 480 at 4 bits a pixel; what the wearer sees is a band
 * of 640 x 200 of it, glyphOS's canvas. Pixels go two to a byte, the left one
 * in the high nibble, 320 bytes a row.
 */
#ifndef GLYPHOS_DISPLAY_H_
#define GLYPHOS_DISPLAY_H_
#include <stdbool.h>
#include <stdint.h>

#define DISPLAY_W 640
#define DISPLAY_H 200
#define DISPLAY_STRIDE (DISPLAY_W / 2)

/* Powers the panel up and brings it to a blank, lit screen. */
int display_init(void);

/* Sends rows [first, last] of a 640 x 200 canvas `fb` to the panel and shows them. */
int display_rows(const uint8_t *fb, int first, int last);

/* The last display_init()'s result (0: fine) and the ID the panel answered with. */
int display_status(uint16_t *id);
/* Whether the panel answered with its ID the last time it was brought up. */
bool display_answers(void);
/* Brightness, 0..42 (Even's levels; 21 is its default). */
#define DISPLAY_LEVEL_MAX 42
#define DISPLAY_LEVEL_DEFAULT 21
int display_brightness(uint8_t level);

/* Blanks the whole panel. */
int display_clear(void);

/*
 * The panel's power off while the lens shows nothing, and on again (black, the same brightness,
 * about a tenth of a second). Asleep, display_rows() does nothing: wake it first.
 */
void display_sleep(void);
int display_wake(void);
bool display_asleep(void);

#endif
