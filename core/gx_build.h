/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - building display lists on the glasses.
 *
 * The same bytes Glyph CFW builds on the phone (src/cfw/list.ts, expr.ts),
 * built in C, so system screens (boot, launcher, notifications) are display
 * lists like everything else and move on their own, frame by frame.
 *
 *   uint8_t buf[2048];
 *   struct gx_dl d;
 *   gx_dl_begin(&d, buf, sizeof buf);
 *   struct gx_coord x = gx_anim(gx_progress(600, 0), GX_EASE_OUT_CUBIC, 0, 320);
 *   gx_dl_round_rect(&d, x, gx_px(80), 120, 40, &(struct gx_rr){.fill = 4, .border = 15, .radius = 12}, NULL);
 *   gx_upload(ctx, id, buf, gx_dl_end(&d));
 */
#ifndef GX_BUILD_H_
#define GX_BUILD_H_

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "gx_expr.h"

#define GX_COORD_MAX 56 /* the longest the shell builds (a delayed tween, a ping-pong) is about 49 */

/* A coordinate: a plain number, or a small program of time. */
struct gx_coord {
	bool animated;
	int32_t value;
	uint8_t len;
	uint8_t code[GX_COORD_MAX];
};

enum gx_curve {
	GX_LINEAR = 0, GX_SMOOTHSTEP = GX_OP_SMOOTHSTEP, GX_EASE_IN_QUAD = GX_OP_EASE_IN_QUAD,
	GX_EASE_OUT_QUAD = GX_OP_EASE_OUT_QUAD, GX_EASE_IN_OUT_QUAD = GX_OP_EASE_IN_OUT_QUAD,
	GX_EASE_IN_CUBIC = GX_OP_EASE_IN_CUBIC, GX_EASE_OUT_CUBIC = GX_OP_EASE_OUT_CUBIC,
	GX_EASE_IN_OUT_CUBIC = GX_OP_EASE_IN_OUT_CUBIC,
};

/* A timing: 0 until `delay_ms`, rising evenly to 1 over `duration_ms`. */
struct gx_timing {
	uint32_t duration_ms;
	uint32_t delay_ms;
};

static inline struct gx_timing gx_progress(uint32_t duration_ms, uint32_t delay_ms)
{
	return (struct gx_timing){duration_ms ? duration_ms : 1, delay_ms};
}

struct gx_coord gx_px(int32_t value);
/* from + (to - from) * curve(progress), rounded to a pixel: Glyph's Tween. */
struct gx_coord gx_anim(struct gx_timing t, enum gx_curve curve, int32_t from, int32_t to);
/* Repeats `from -> to -> from` every `period_ms` for `length_ms` (a pulse, a breathing glow). */
struct gx_coord gx_pingpong(uint32_t period_ms, uint32_t length_ms, enum gx_curve curve, int32_t from, int32_t to);

struct gx_rr {
	uint8_t fill;    /* 0..15, max-blended */
	int8_t border;   /* 0..15, or -1 for none */
	uint16_t radius;
	int8_t outside;  /* 0..15, or -1 for none */
};

struct gx_opts {
	bool has_clip;
	struct gx_coord cx, cy, cw, ch; /* clip; animated or not */
	int8_t depth;                   /* stereo depth in px, 0 = none */
	int32_t into;                   /* draw into this image resource, or -1 */
};

static inline struct gx_opts gx_clip(struct gx_coord x, struct gx_coord y, struct gx_coord w, struct gx_coord h)
{
	return (struct gx_opts){true, x, y, w, h, 0, -1};
}

struct gx_dl {
	uint8_t *buf;
	size_t cap, len;
	uint16_t count;
	bool overflow;
};

void gx_dl_begin(struct gx_dl *d, uint8_t *buf, size_t cap);
/* Finishes the list resource; returns its length, or 0 if it did not fit. */
size_t gx_dl_end(struct gx_dl *d);

void gx_dl_clear(struct gx_dl *d, uint8_t level, const struct gx_opts *o);
void gx_dl_fill(struct gx_dl *d, struct gx_coord x, struct gx_coord y, struct gx_coord w, struct gx_coord h, uint8_t level);
void gx_dl_round_rect(struct gx_dl *d, struct gx_coord x, struct gx_coord y, uint16_t w, uint16_t h,
		      const struct gx_rr *style, const struct gx_opts *o);
void gx_dl_line(struct gx_dl *d, struct gx_coord x0, struct gx_coord y0, struct gx_coord x1, struct gx_coord y1,
		uint8_t level, const struct gx_opts *o);
void gx_dl_image(struct gx_dl *d, uint16_t id, struct gx_coord x, struct gx_coord y, uint8_t brightness,
		 bool transparent, bool inverse, const struct gx_opts *o);
void gx_dl_copy(struct gx_dl *d, uint16_t source, struct gx_coord sx, struct gx_coord sy, uint16_t w, uint16_t h,
		struct gx_coord dx, struct gx_coord dy, const struct gx_opts *o);
void gx_dl_list(struct gx_dl *d, uint16_t id, const struct gx_opts *o);

/* An image resource from levels 0..15, one per byte. Returns its length, 0 if it did not fit. */
size_t gx_image_resource(uint8_t *out, size_t cap, const uint8_t *levels, uint16_t w, uint16_t h);

#endif /* GX_BUILD_H_ */
