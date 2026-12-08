/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the shell: the screens you see when you look up.
 *
 * Pages in a row (Clock, Status, Motion, System, About); a tap slides to the next.
 * Every screen is one display list: the shell builds it when something
 * changes, the display server plays it, frame by frame, until it stops moving.
 */
#ifndef GLYPHOS_SHELL_H_
#define GLYPHOS_SHELL_H_

#include <stdbool.h>
#include <stdint.h>

#include "gx_text.h"

/* Numbers for the System page. */
struct glyphos_stats {
	uint32_t uptime_s;
	uint32_t frames;        /* frames in the last animation */
	uint32_t frame_us;      /* average time to draw and send one of them */
	int32_t heap_free;      /* the system heap glyphOS borrows from, bytes; -1 unknown */
	int32_t libc_free;      /* the firmware's own (newlib) heap, bytes; -1 unknown */
	uint32_t link_messages; /* draw-protocol messages from the phone */
};

/* What the shell needs from the glasses. */
struct glyphos_sys {
	uint32_t (*now)(void);       /* local time, seconds since 1970 */
	int (*battery)(void);        /* 0..100, or -1 */
	bool (*phone)(void);         /* a phone is connected */
	bool (*is_right)(void);      /* this lens is the right one */
	const struct gx_font *text;  /* ~26 px */
	const struct gx_font *digits;/* large digits and ':' */
	void (*stats)(struct glyphos_stats *out); /* may be NULL */
};

enum shell_event { SHELL_TAP = 1, SHELL_DOUBLE_TAP = 2 };

void shell_init(struct gx_ctx *c, const struct glyphos_sys *sys);
/* Each returns true if it presented a new list: the display server restarts its clock. */
bool shell_enter(void);
bool shell_input(enum shell_event e);
bool shell_tick(void);
bool shell_redraw(void); /* the current page, still */
/* Bytes the last list took, and the most it may take. */
uint32_t shell_list_bytes(void);
uint32_t shell_list_capacity(void);

#endif
