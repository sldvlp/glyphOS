/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - building display lists on the glasses. See gx_build.h.
 */
#include "gx_build.h"
#include "gx_list.h"

#include <string.h>

/* ── expressions ───────────────────────────────────────────────────────── */

struct eb {
	uint8_t *code;
	uint8_t len;
	bool bad;
};

static void eb_u8(struct eb *e, uint8_t v)
{
	if (e->len >= GX_COORD_MAX) {
		e->bad = true;
		return;
	}
	e->code[e->len++] = v;
}

static void eb_ext(struct eb *e, int32_t v)
{
	if (v >= -64 && v < 64) {
		eb_u8(e, (uint8_t)(v & 0x7f));
	} else if (v >= -8192 && v < 8192) {
		uint32_t r = (uint32_t)v & 0x3fff;
		eb_u8(e, (uint8_t)(0x80 | (r >> 8)));
		eb_u8(e, (uint8_t)r);
	} else if (v >= -1048576 && v < 1048576) {
		uint32_t r = (uint32_t)v & 0x1fffff;
		eb_u8(e, (uint8_t)(0xc0 | (r >> 16)));
		eb_u8(e, (uint8_t)(r >> 8));
		eb_u8(e, (uint8_t)r);
	} else if (v >= -134217728 && v < 134217728) {
		uint32_t r = (uint32_t)v & 0xfffffff;
		eb_u8(e, (uint8_t)(0xe0 | (r >> 24)));
		eb_u8(e, (uint8_t)(r >> 16));
		eb_u8(e, (uint8_t)(r >> 8));
		eb_u8(e, (uint8_t)r);
	} else {
		uint32_t r = (uint32_t)v;
		eb_u8(e, 0xf0);
		eb_u8(e, (uint8_t)(r >> 24));
		eb_u8(e, (uint8_t)(r >> 16));
		eb_u8(e, (uint8_t)(r >> 8));
		eb_u8(e, (uint8_t)r);
	}
}

static void eb_i32(struct eb *e, int32_t v) { eb_u8(e, GX_OP_PUSH_I32); eb_ext(e, v); }

static void eb_f32(struct eb *e, float v)
{
	uint32_t u;
	memcpy(&u, &v, 4);
	eb_u8(e, GX_OP_PUSH_F32);
	eb_u8(e, (uint8_t)u);
	eb_u8(e, (uint8_t)(u >> 8));
	eb_u8(e, (uint8_t)(u >> 16));
	eb_u8(e, (uint8_t)(u >> 24));
}

/*
 * Leaves progress (f32) on the stack, as Glyph's E.progress. With `clamp`
 * false the clamp to 0..1 is left to the curve that follows (they all clamp).
 */
static void eb_progress(struct eb *e, struct gx_timing t, bool clamp)
{
	uint32_t span = t.duration_ms ? t.duration_ms : 1;
	eb_i32(e, (int32_t)(t.delay_ms + span));
	eb_u8(e, GX_OP_TIME);
	eb_u8(e, GX_OP_I2F);
	if (t.delay_ms) {
		eb_f32(e, (float)t.delay_ms);
		eb_u8(e, GX_OP_FSUB);
	}
	eb_f32(e, 1.0f / (float)span);
	eb_u8(e, GX_OP_FMUL);
	if (!clamp) {
		return;
	}
	eb_f32(e, 0.0f);
	eb_u8(e, GX_OP_FMAX);
	eb_f32(e, 1.0f);
	eb_u8(e, GX_OP_FMIN);
}

/*
 * To the nearest pixel: + 0.5, truncated. Exact for anything at or right of
 * -0.5; further left (off screen) it can be a pixel out, which nobody sees,
 * and it takes 7 bytes where Glyph's symmetric round() takes 20.
 */
static void eb_round(struct eb *e)
{
	eb_f32(e, 0.5f);
	eb_u8(e, GX_OP_FADD);
	eb_u8(e, GX_OP_F2I);
}

/* Glyph's round(): halves away from zero, exact everywhere (20 bytes). */
__attribute__((unused)) static void eb_round_exact(struct eb *e)
{
	/* x.max(0).add(0.5).toInt().sub(x.neg().max(0).add(0.5).toInt()) */
	eb_u8(e, GX_OP_DUP);
	eb_f32(e, 0.0f); eb_u8(e, GX_OP_FMAX);
	eb_f32(e, 0.5f); eb_u8(e, GX_OP_FADD);
	eb_u8(e, GX_OP_F2I);
	eb_u8(e, GX_OP_SWAP);
	eb_u8(e, GX_OP_FNEG);
	eb_f32(e, 0.0f); eb_u8(e, GX_OP_FMAX);
	eb_f32(e, 0.5f); eb_u8(e, GX_OP_FADD);
	eb_u8(e, GX_OP_F2I);
	eb_u8(e, GX_OP_ISUB);
}

struct gx_coord gx_px(int32_t value)
{
	struct gx_coord c;
	memset(&c, 0, sizeof c);
	c.value = value;
	return c;
}

struct gx_coord gx_anim(struct gx_timing t, enum gx_curve curve, int32_t from, int32_t to)
{
	struct gx_coord c;
	memset(&c, 0, sizeof c);
	c.animated = true;
	struct eb e = {c.code, 0, false};
	eb_f32(&e, (float)from);
	eb_f32(&e, (float)to);
	eb_progress(&e, t, curve == GX_LINEAR);
	if (curve != GX_LINEAR) {
		eb_u8(&e, (uint8_t)curve);
	}
	eb_u8(&e, GX_OP_LERP);
	eb_round(&e);
	c.len = e.len;
	if (e.bad) {
		return gx_px(to);
	}
	return c;
}

struct gx_coord gx_pingpong(uint32_t period_ms, uint32_t length_ms, enum gx_curve curve, int32_t from, int32_t to)
{
	struct gx_coord c;
	memset(&c, 0, sizeof c);
	c.animated = true;
	struct eb e = {c.code, 0, false};
	uint32_t half = period_ms / 2 ? period_ms / 2 : 1;
	/* phase = time % period; tri = |phase - half| ... built as min(phase, period - phase) / half */
	eb_f32(&e, (float)from);
	eb_f32(&e, (float)to);
	eb_i32(&e, (int32_t)length_ms);
	eb_u8(&e, GX_OP_TIME);
	eb_i32(&e, (int32_t)(half * 2));
	eb_u8(&e, GX_OP_IMOD);
	eb_u8(&e, GX_OP_DUP);
	eb_i32(&e, (int32_t)(half * 2));
	eb_u8(&e, GX_OP_SWAP);
	eb_u8(&e, GX_OP_ISUB);
	eb_u8(&e, GX_OP_IMIN);
	eb_u8(&e, GX_OP_I2F);
	eb_f32(&e, 1.0f / (float)half);
	eb_u8(&e, GX_OP_FMUL);
	if (curve != GX_LINEAR) {
		eb_u8(&e, (uint8_t)curve);
	}
	eb_u8(&e, GX_OP_LERP);
	eb_round(&e);
	c.len = e.len;
	if (e.bad) {
		return gx_px(from);
	}
	return c;
}

/* ── lists ─────────────────────────────────────────────────────────────── */

static void put(struct gx_dl *d, const void *src, size_t n)
{
	if (d->overflow || d->len + n > d->cap) {
		d->overflow = true;
		return;
	}
	memcpy(d->buf + d->len, src, n);
	d->len += n;
}
static void put_u8(struct gx_dl *d, uint8_t v) { put(d, &v, 1); }
static void put_u16(struct gx_dl *d, uint16_t v) { uint8_t b[2] = {(uint8_t)v, (uint8_t)(v >> 8)}; put(d, b, 2); }

static void put_ext(struct gx_dl *d, int32_t v, bool is_signed)
{
	uint8_t tmp[8];
	struct eb e = {tmp, 0, false};
	if (!is_signed && v >= 64 && v < 128) {
		eb_u8(&e, (uint8_t)v); /* an unsigned 7-bit value */
	} else if (!is_signed && v >= 8192 && v < 16384) {
		eb_u8(&e, (uint8_t)(0x80 | ((uint32_t)v >> 8)));
		eb_u8(&e, (uint8_t)v);
	} else {
		eb_ext(&e, v);
	}
	put(d, tmp, e.len);
}

static void put_coord(struct gx_dl *d, const struct gx_coord *c)
{
	if (!c->animated) {
		put_ext(d, c->value, true);
		return;
	}
	put_u8(d, 0xff);
	put_ext(d, c->len, false);
	put(d, c->code, c->len);
}

void gx_dl_begin(struct gx_dl *d, uint8_t *buf, size_t cap)
{
	d->buf = buf;
	d->cap = cap;
	d->len = 0;
	d->count = 0;
	d->overflow = false;
	put_u8(d, GX_RES_DISPLAY_LIST);
	put_u16(d, 0);
}

size_t gx_dl_end(struct gx_dl *d)
{
	if (d->overflow) {
		return 0;
	}
	d->buf[1] = (uint8_t)d->count;
	d->buf[2] = (uint8_t)(d->count >> 8);
	return d->len;
}

/* Opens a call: [len16][op][flags][target][depth][clip]; returns the length's offset. */
static size_t call_open(struct gx_dl *d, uint8_t op, const struct gx_opts *o)
{
	size_t at = d->len;
	put_u16(d, 0);
	uint8_t flags = 0;
	bool moving_clip = o && o->has_clip && (o->cx.animated || o->cy.animated || o->cw.animated || o->ch.animated);
	if (o && o->into >= 0) flags |= GX_FLAG_RESOURCE_TARGET;
	if (o && o->depth) flags |= GX_FLAG_DEPTH;
	if (o && o->has_clip) flags |= moving_clip ? GX_FLAG_CLIP_ANIMATED : GX_FLAG_CLIP;
	put_u8(d, op);
	put_u8(d, flags);
	if (flags & GX_FLAG_RESOURCE_TARGET) put_u16(d, (uint16_t)o->into);
	if (flags & GX_FLAG_DEPTH) put_u8(d, (uint8_t)o->depth);
	if (moving_clip) {
		put_coord(d, &o->cx); put_coord(d, &o->cy); put_coord(d, &o->cw); put_coord(d, &o->ch);
	} else if (flags & GX_FLAG_CLIP) {
		put_u16(d, (uint16_t)(int16_t)o->cx.value);
		put_u16(d, (uint16_t)(int16_t)o->cy.value);
		put_u16(d, (uint16_t)(o->cw.value < 0 ? 0 : o->cw.value));
		put_u16(d, (uint16_t)(o->ch.value < 0 ? 0 : o->ch.value));
	}
	return at;
}

static void call_close(struct gx_dl *d, size_t at)
{
	if (d->overflow) {
		return;
	}
	size_t n = d->len - at - 2;
	d->buf[at] = (uint8_t)n;
	d->buf[at + 1] = (uint8_t)(n >> 8);
	d->count++;
}

void gx_dl_clear(struct gx_dl *d, uint8_t level, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_CLEAR, o);
	put_u8(d, level & 15);
	call_close(d, at);
}

void gx_dl_fill(struct gx_dl *d, struct gx_coord x, struct gx_coord y, struct gx_coord w, struct gx_coord h, uint8_t level)
{
	struct gx_opts o = gx_clip(x, y, w, h);
	gx_dl_clear(d, level, &o);
}

void gx_dl_round_rect(struct gx_dl *d, struct gx_coord x, struct gx_coord y, uint16_t w, uint16_t h,
		      const struct gx_rr *s, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_ROUNDED_RECT, o);
	put_coord(d, &x);
	put_coord(d, &y);
	put_u16(d, w);
	put_u16(d, h);
	put_u16(d, s->radius);
	put_u8(d, s->fill & 15);
	put_u8(d, s->border < 0 ? 16 : (uint8_t)(s->border & 15));
	if (s->outside >= 0) {
		put_u8(d, (uint8_t)(s->outside & 15));
	}
	call_close(d, at);
}

void gx_dl_line(struct gx_dl *d, struct gx_coord x0, struct gx_coord y0, struct gx_coord x1, struct gx_coord y1,
		uint8_t level, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_LINE, o);
	put_coord(d, &x0); put_coord(d, &y0); put_coord(d, &x1); put_coord(d, &y1);
	put_u8(d, level & 15);
	call_close(d, at);
}

void gx_dl_image(struct gx_dl *d, uint16_t id, struct gx_coord x, struct gx_coord y, uint8_t brightness,
		 bool transparent, bool inverse, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_IMAGE, o);
	put_u16(d, id);
	put_coord(d, &x);
	put_coord(d, &y);
	put_u8(d, (uint8_t)((brightness & 15) | (transparent ? 16 : 0) | (inverse ? 32 : 0)));
	call_close(d, at);
}

void gx_dl_copy(struct gx_dl *d, uint16_t source, struct gx_coord sx, struct gx_coord sy, uint16_t w, uint16_t h,
		struct gx_coord dx, struct gx_coord dy, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_RECT_COPY, o);
	put_u16(d, source);
	put_coord(d, &sx); put_coord(d, &sy);
	put_u16(d, w); put_u16(d, h);
	put_coord(d, &dx); put_coord(d, &dy);
	call_close(d, at);
}

void gx_dl_list(struct gx_dl *d, uint16_t id, const struct gx_opts *o)
{
	size_t at = call_open(d, GX_DRAW_DISPLAY_LIST, o);
	put_u16(d, id);
	call_close(d, at);
}

size_t gx_image_resource(uint8_t *out, size_t cap, const uint8_t *levels, uint16_t w, uint16_t h)
{
	bool large = w > 255 || h > 255;
	size_t stride = ((size_t)w + 1) >> 1;
	size_t need = 1 + (large ? 4 : 2) + stride * h;
	if (need > cap || need > GX_MAX_RESOURCE_BYTES) {
		return 0;
	}
	size_t i = 0;
	out[i++] = (uint8_t)(GX_RES_IMAGE | (large ? GX_RES_LARGE : 0));
	if (large) {
		out[i++] = (uint8_t)w; out[i++] = (uint8_t)(w >> 8);
		out[i++] = (uint8_t)h; out[i++] = (uint8_t)(h >> 8);
	} else {
		out[i++] = (uint8_t)w;
		out[i++] = (uint8_t)h;
	}
	memset(out + i, 0, stride * h);
	for (uint16_t y = 0; y < h; y++) {
		for (uint16_t x = 0; x < w; x++) {
			uint8_t v = levels[(size_t)y * w + x] & 15;
			out[i + y * stride + (x >> 1)] |= (x & 1) ? v : (uint8_t)(v << 4);
		}
	}
	return need;
}
