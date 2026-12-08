/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef GLYPHOS_G1_H_
#define GLYPHOS_G1_H_

#include <stdint.h>

struct GlassesState;
struct jbd_panel_context;

/* Plays the glyphOS boot splash on this lens for at most `max_ms`, then clears the panel. */
int glyphos_boot_splash(struct GlassesState *s, uint32_t max_ms);

/* The glyphOS shell, in place of the firmware's dashboard (screen 6). Only posts events. */
int glyphos_screen_task(struct jbd_panel_context *panel, void *arg, int event);

#endif
