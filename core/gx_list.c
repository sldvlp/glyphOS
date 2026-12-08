/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - display lists and the resource cache. See gx_list.h.
 *
 * Follows Glyph CFW's reference renderer (src/cfw/glasses.ts) call for call:
 * rounded rectangles' scanline insets, max-blended fills, the line's stepping,
 * images and their brightness tables, copies, clips, nested lists, refusals.
 */
#include "gx_list.h"
#include "gx_expr.h"

#include <stdlib.h>
#include <string.h>


#ifndef GX_CUSTOM_ALLOC
void *gx_alloc(size_t size) { return malloc(size); }
void gx_free(void *p) { free(p); }
#endif

/* ── reading ───────────────────────────────────────────────────────────── */

struct rd {
	const uint8_t *p, *end;
	bool bad;
};

static uint8_t rd_u8(struct rd *r)
{
	if (r->bad || r->p >= r->end) {
		r->bad = true;
		return 0;
	}
	return *r->p++;
}
static int8_t rd_s8(struct rd *r) { return (int8_t)rd_u8(r); }
static uint16_t rd_u16(struct rd *r) { uint16_t lo = rd_u8(r); return (uint16_t)(lo | (rd_u8(r) << 8)); }
static int16_t rd_s16(struct rd *r) { return (int16_t)rd_u16(r); }
static size_t rd_left(const struct rd *r) { return r->bad ? 0 : (size_t)(r->end - r->p); }

static int64_t rd_ext(struct rd *r, bool is_signed)
{
	int64_t v = 0;
	if (r->bad || !gx_read_extended(&r->p, r->end, is_signed, &v)) {
		r->bad = true;
		return 0;
	}
	return v;
}

static const uint8_t *rd_take(struct rd *r, size_t n)
{
	if (r->bad || (size_t)(r->end - r->p) < n) {
		r->bad = true;
		return NULL;
	}
	const uint8_t *at = r->p;
	r->p += n;
	return at;
}

static void refuse(struct gx_ctx *c, const char *why)
{
	if (!c->refused) {
		c->refused = true;
		c->why = why;
	}
}

/* A coordinate: an extended integer, or 0xff, a length and an expression. */
static int32_t rd_value(struct gx_ctx *c, struct rd *r)
{
	uint8_t first = rd_u8(r);
	if (r->bad) {
		return 0;
	}
	if (first != 0xff) {
		r->p--;
		return (int32_t)rd_ext(r, true);
	}
	int64_t len = rd_ext(r, false);
	const uint8_t *prog = rd_take(r, (size_t)len);
	if (r->bad) {
		return 0;
	}
	struct gx_eval e = gx_expr_eval(prog, (size_t)len, c->elapsed, c->fade, c->fade_moving);
	if (e.pending) {
		c->pending = true;
	}
	return e.value;
}

/* ── resources ─────────────────────────────────────────────────────────── */

void gx_init(struct gx_ctx *c, uint16_t width, uint16_t height, uint8_t *screen, uint32_t cache_limit)
{
	memset(c, 0, sizeof *c);
	c->width = width;
	c->height = height;
	c->screen = screen;
	c->cache_limit = cache_limit;
	c->root = GX_SCREEN;
	c->fade = 1.0f;
	if (screen) {
		memset(screen, 0, (size_t)((width + 1) >> 1) * height);
	}
}

static void drop(struct gx_resource *res)
{
	if (!res->borrowed) {
		gx_free(res->data);
	}
	memset(res, 0, sizeof *res);
}

void gx_evict(struct gx_ctx *c, uint16_t id)
{
	if (id < GX_MAX_RESOURCES) {
		drop(&c->res[id]);
	}
}

void gx_reset(struct gx_ctx *c)
{
	for (int i = 0; i <= GX_MAX_RESOURCES; i++) {
		drop(&c->res[i]);
	}
	for (int i = 0; i < GX_MAX_RESOURCES; i++) {
		gx_free(c->partial[i].data);
		c->partial[i].data = NULL;
	}
	c->root = GX_SCREEN;
}

uint32_t gx_cache_bytes(const struct gx_ctx *c)
{
	uint32_t total = 0;
	for (int i = 0; i < GX_MAX_RESOURCES; i++) {
		if (c->res[i].data) {
			total += 16 + ((c->res[i].length + 15) & ~15u);
		}
	}
	return total;
}

static bool store(struct gx_resource *res, const uint8_t *data, uint32_t length)
{
	uint8_t *copy = gx_alloc(length ? length : 1);
	if (!copy) {
		return false;
	}
	memcpy(copy, data, length);
	drop(res);
	res->data = copy;
	res->length = length;
	return true;
}

bool gx_upload_ref(struct gx_ctx *c, uint16_t id, const uint8_t *data, uint32_t length)
{
	if (id >= GX_MAX_RESOURCES || length > GX_MAX_RESOURCE_BYTES) {
		return false;
	}
	struct gx_resource *res = &c->res[id];
	drop(res);
	res->data = (uint8_t *)data;
	res->length = length;
	res->borrowed = true;
	return true;
}

bool gx_upload_pixels_ref(struct gx_ctx *c, uint16_t id, const uint8_t *pixels, uint16_t w, uint16_t h)
{
	if (id >= GX_MAX_RESOURCES || !pixels || !w || !h) {
		return false;
	}
	struct gx_resource *res = &c->res[id];
	drop(res);
	res->data = (uint8_t *)pixels; /* no header: `pixels` is set, so it is never parsed */
	res->length = (uint32_t)((w + 1) >> 1) * h;
	res->pixels = (uint8_t *)pixels;
	res->width = w;
	res->height = h;
	res->borrowed = true;
	return true;
}

bool gx_upload(struct gx_ctx *c, uint16_t id, const uint8_t *data, uint32_t length)
{
	if (id >= GX_MAX_RESOURCES || length > GX_MAX_RESOURCE_BYTES) {
		return false;
	}
	struct gx_resource *res = &c->res[id];
	uint32_t old = res->data ? 16 + ((res->length + 15) & ~15u) : 0;
	if (gx_cache_bytes(c) - old + 16 + ((length + 15) & ~15u) > c->cache_limit) {
		return false;
	}
	return store(res, data, length);
}

/* An image resource: its pixels are the uploaded bytes themselves (4 bits a pixel). */
static struct gx_resource *image_of(struct gx_ctx *c, uint16_t id)
{
	if (id > GX_MAX_RESOURCES || !c->res[id].data) {
		refuse(c, "no such resource");
		return NULL;
	}
	struct gx_resource *res = &c->res[id];
	if (res->pixels) {
		return res;
	}
	const uint8_t *d = res->data;
	if (res->length < 1 || (d[0] & (GX_RES_DISPLAY_LIST | GX_RES_FONT))) {
		refuse(c, "resource is not an image");
		return NULL;
	}
	if (d[0] & GX_RES_RLE) {
		refuse(c, "run-length images are not supported yet");
		return NULL;
	}
	struct rd r = {d + 1, d + res->length, false};
	bool large = (d[0] & GX_RES_LARGE) != 0;
	uint16_t w = large ? rd_u16(&r) : rd_u8(&r);
	uint16_t h = large ? rd_u16(&r) : rd_u8(&r);
	size_t stride = ((size_t)w + 1) >> 1;
	if (r.bad || !w || !h || rd_left(&r) < stride * h) {
		refuse(c, "image resource is short");
		return NULL;
	}
	res->pixels = (uint8_t *)r.p;
	res->width = w;
	res->height = h;
	return res;
}

/* ── pixels ────────────────────────────────────────────────────────────
 *
 * Every target is 4 bits a pixel, two to a byte, high nibble first, each row
 * starting on a byte: the panel's own format and the image resources' format,
 * so the core draws straight into the panel buffer and into images as they
 * were uploaded, with no copies.
 */

struct target {
	uint8_t *px;
	int w, h, stride;
	int shift;
	bool has_clip;
	int cx0, cy0, cx1, cy1;
};

struct bounds { int x0, y0, x1, y1; };

static int imax(int a, int b) { return a > b ? a : b; }
static int imin(int a, int b) { return a < b ? a : b; }

static inline uint8_t px_get(const uint8_t *row, int x)
{
	uint8_t b = row[x >> 1];
	return (x & 1) ? (b & 15) : (b >> 4);
}

static inline void px_set(uint8_t *row, int x, uint8_t v)
{
	uint8_t *b = &row[x >> 1];
	*b = (x & 1) ? (uint8_t)((*b & 0xf0) | v) : (uint8_t)((*b & 0x0f) | (v << 4));
}

static struct bounds bounds_of(const struct target *t)
{
	struct bounds b = {0, 0, t->w, t->h};
	if (t->has_clip) {
		b.x0 = imax(0, t->cx0); b.y0 = imax(0, t->cy0);
		b.x1 = imin(t->w, t->cx1); b.y1 = imin(t->h, t->cy1);
	}
	return b;
}

/* A run of one level along a row; `blend` keeps the brighter of the two. */
static void span(struct target *t, int y, int lo, int hi, int left, int right, int value, bool blend)
{
	left = imax(left, lo);
	right = imin(right, hi);
	if (left >= right || (blend && value == 0)) {
		return;
	}
	if (value == 15) {
		blend = false;
	}
	uint8_t *row = t->px + (size_t)y * t->stride;
	if (blend) {
		for (int x = left; x < right; x++) {
			if (px_get(row, x) < value) {
				px_set(row, x, (uint8_t)value);
			}
		}
		return;
	}
	int x = left;
	if (x & 1) {
		px_set(row, x++, (uint8_t)value);
	}
	int whole = (right - x) >> 1;
	if (whole > 0) {
		memset(row + (x >> 1), value * 0x11, (size_t)whole);
		x += whole * 2;
	}
	if (x < right) {
		px_set(row, x, (uint8_t)value);
	}
}

/* Firmware's scanline test against a circle through pixel centres. */
static int rounded_inset(int row, int height, int radius, int inset)
{
	int edge = imin(row, height - 1 - row);
	int dy = 2 * radius - (2 * edge + 1);
	if (dy <= 0) {
		return 0;
	}
	int limit = 4 * radius * radius - dy * dy;
	int dx = 2 * (radius - inset) - 1;
	while (dx > 0 && dx * dx > limit) {
		inset++;
		dx -= 2;
	}
	while (inset > 0 && (dx + 2) * (dx + 2) <= limit) {
		inset--;
		dx += 2;
	}
	return inset;
}

static void do_clear(struct gx_ctx *c, struct rd *r, struct target *t)
{
	int color = rd_u8(r);
	if (r->bad || rd_left(r) || color > 15) {
		refuse(c, "clear");
		return;
	}
	struct bounds b = bounds_of(t);
	for (int y = b.y0; y < b.y1; y++) {
		span(t, y, b.x0, b.x1, b.x0, b.x1, color, false);
	}
}

static void do_round_rect(struct gx_ctx *c, struct rd *r, struct target *t)
{
	int x = rd_value(c, r);
	int y = rd_value(c, r);
	int w = rd_u16(r), h = rd_u16(r);
	int radius = rd_u16(r);
	int fill = rd_u8(r), border = rd_u8(r);
	int outside = 16;
	if (rd_left(r) == 1) {
		outside = rd_u8(r);
	}
	if (r->bad || rd_left(r) || !w || !h || w > 640 || h > 480 || fill > 15 || border > 16 || outside > 16) {
		refuse(c, "rounded rectangle");
		return;
	}
	if (x < -w - t->shift || x >= t->w - t->shift || y < -h || y >= t->h) {
		return;
	}
	x += t->shift;
	struct bounds b = bounds_of(t);
	radius = imin(radius, imin(w >> 1, h >> 1));
	int inner_radius = radius ? radius - 1 : 0;
	int top = y < b.y0 ? b.y0 - y : 0;
	int bottom = imin(b.y1 - y, h);
	int outer_inset = 0, inner_inset = 0;
	for (int yy = top; yy < bottom; yy++) {
		outer_inset = rounded_inset(yy, h, radius, outer_inset);
		int left = x + outer_inset, right = x + w - outer_inset;
		int row = y + yy;
		if (outside != 16) {
			span(t, row, b.x0, b.x1, x, left, outside, false);
			span(t, row, b.x0, b.x1, right, x + w, outside, false);
		}
		if (border == 16) {
			span(t, row, b.x0, b.x1, left, right, fill, true);
		} else if (w <= 2 || h <= 2 || yy == 0 || yy == h - 1) {
			span(t, row, b.x0, b.x1, left, right, border, false);
		} else {
			inner_inset = rounded_inset(yy - 1, h - 2, inner_radius, inner_inset);
			int il = x + 1 + inner_inset, ir = x + w - 1 - inner_inset;
			span(t, row, b.x0, b.x1, left, il, border, false);
			span(t, row, b.x0, b.x1, il, ir, fill, true);
			span(t, row, b.x0, b.x1, ir, right, border, false);
		}
	}
}

static void do_line(struct gx_ctx *c, struct rd *r, struct target *t)
{
	int x0 = rd_value(c, r), y0 = rd_value(c, r);
	int x1 = rd_value(c, r), y1 = rd_value(c, r);
	int color = rd_u8(r);
	if (r->bad || rd_left(r) || color > 15) {
		refuse(c, "line");
		return;
	}
	const int limit = 4096;
	if (x0 < -limit || x0 > limit || y0 < -limit || y0 > limit ||
	    x1 < -limit || x1 > limit || y1 < -limit || y1 > limit) {
		return;
	}
	x0 += t->shift;
	x1 += t->shift;
	struct bounds b = bounds_of(t);
	int dx = abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
	int dy = -abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
	int err = dx + dy;
	for (;;) {
		if (x0 >= b.x0 && x0 < b.x1 && y0 >= b.y0 && y0 < b.y1) {
			px_set(t->px + (size_t)y0 * t->stride, x0, (uint8_t)color);
		}
		if (x0 == x1 && y0 == y1) {
			return;
		}
		int e2 = 2 * err;
		if (e2 >= dy) { err += dy; x0 += sx; }
		if (e2 <= dx) { err += dx; y0 += sy; }
	}
}

static void do_image(struct gx_ctx *c, struct rd *r, struct target *t)
{
	uint16_t id = rd_u16(r);
	if (r->bad) {
		refuse(c, "image");
		return;
	}
	struct gx_resource *img = image_of(c, id);
	if (!img) {
		return;
	}
	int x = rd_value(c, r) + t->shift, y = rd_value(c, r);
	int options = rd_u8(r);
	if (r->bad || rd_left(r)) {
		refuse(c, "image");
		return;
	}
	int top = options & 15;
	bool transparent = (options & 16) != 0, inverse = (options & 32) != 0;
	uint8_t lut[16];
	for (int i = 0; i < 16; i++) {
		lut[i] = (uint8_t)(((inverse ? 15 - i : i) * top) / 15);
	}
	int sstride = (img->width + 1) >> 1;
	struct bounds b = bounds_of(t);
	int sx0 = imax(0, b.x0 - x), sx1 = imin(img->width, b.x1 - x);
	for (int sy = 0; sy < img->height; sy++) {
		int dy = y + sy;
		if (dy < b.y0 || dy >= b.y1) {
			continue;
		}
		const uint8_t *src = img->pixels + (size_t)sy * sstride;
		uint8_t *dst = t->px + (size_t)dy * t->stride;
		for (int sx = sx0; sx < sx1; sx++) {
			uint8_t v = px_get(src, sx);
			if (transparent && v == 0) {
				continue;
			}
			px_set(dst, x + sx, lut[v]);
		}
	}
}

static uint8_t row_tmp[(GX_MAX_WIDTH + 1) / 2 + 1];

static void do_copy(struct gx_ctx *c, struct rd *r, struct target *t)
{
	uint16_t id = rd_u16(r);
	int sx = rd_value(c, r), sy = rd_value(c, r);
	int w = rd_u16(r), h = rd_u16(r);
	int dx = rd_value(c, r), dy = rd_value(c, r);
	if (r->bad || rd_left(r) || sx < 0 || sy < 0) {
		refuse(c, "copy");
		return;
	}
	const uint8_t *spx;
	int sw, sh, sstride;
	if (id == GX_SCREEN) {
		spx = c->screen; sw = c->width; sh = c->height; sstride = (c->width + 1) >> 1;
	} else if (id == GX_CURRENT) {
		spx = t->px; sw = t->w; sh = t->h; sstride = t->stride;
	} else {
		struct gx_resource *img = image_of(c, id);
		if (!img) {
			return;
		}
		spx = img->pixels; sw = img->width; sh = img->height; sstride = (img->width + 1) >> 1;
	}
	if (!w || !h || sx > sw || w > sw - sx || sy > sh || h > sh - sy) {
		refuse(c, "a copy from outside its source");
		return;
	}
	if (dx < -65536 || dx > 65536) {
		return;
	}
	dx += t->shift;
	struct bounds b = bounds_of(t);
	if (b.x0 >= b.x1 || b.y0 >= b.y1 || dx >= b.x1 || dy >= b.y1 || dx <= b.x0 - w || dy <= b.y0 - h) {
		return;
	}
	if (dx < b.x0) { sx += b.x0 - dx; w -= b.x0 - dx; dx = b.x0; }
	if (dy < b.y0) { sy += b.y0 - dy; h -= b.y0 - dy; dy = b.y0; }
	w = imin(w, b.x1 - dx);
	h = imin(h, b.y1 - dy);
	bool same = spx == t->px;
	/* Rows in the order that keeps a region moved over itself whole; each row through a copy. */
	for (int k = 0; k < h; k++) {
		int i = (same && dy > sy) ? h - 1 - k : k;
		const uint8_t *src = spx ? spx + (size_t)(sy + i) * sstride : NULL;
		uint8_t *dst = t->px + (size_t)(dy + i) * t->stride;
		if (!src) {
			span(t, dy + i, dx, dx + w, dx, dx + w, 0, false); /* no screen buffer: black */
			continue;
		}
		if (!same && ((sx ^ dx) & 1) == 0) {
			/* Same nibble phase: whole bytes in the middle. */
			int x = 0;
			if (sx & 1) {
				px_set(dst, dx, px_get(src, sx));
				x = 1;
			}
			int bytes = (w - x) >> 1;
			if (bytes > 0) {
				memmove(dst + ((dx + x) >> 1), src + ((sx + x) >> 1), (size_t)bytes);
				x += bytes * 2;
			}
			if (x < w) {
				px_set(dst, dx + x, px_get(src, sx + x));
			}
		} else {
			for (int x = 0; x < w; x++) {
				px_set(row_tmp, x, px_get(src, sx + x));
			}
			for (int x = 0; x < w; x++) {
				px_set(dst, dx + x, px_get(row_tmp, x));
			}
		}
	}
}

/* ── the walk ──────────────────────────────────────────────────────────── */

static void draw_list(struct gx_ctx *c, uint16_t id, const struct target *t, uint16_t *anc, int depth);

static void draw_call(struct gx_ctx *c, const uint8_t *call, size_t len, const struct target *outer,
		      uint16_t *anc, int depth)
{
	if (c->calls-- <= 0) {
		refuse(c, "too many calls");
		return;
	}
	struct rd r = {call, call + len, false};
	int op = rd_u8(&r);
	int flags = rd_u8(&r);
	if (r.bad || (flags & ~15)) {
		refuse(c, "flags");
		return;
	}
	struct target t = *outer;
	if (flags & GX_FLAG_RESOURCE_TARGET) {
		struct gx_resource *img = image_of(c, rd_u16(&r));
		if (!img) {
			return;
		}
		if (img->borrowed) {
			refuse(c, "drawing into read-only art");
			return;
		}
		t.px = img->pixels; t.w = img->width; t.h = img->height; t.stride = (img->width + 1) >> 1;
		t.has_clip = false;
	}
	if (flags & GX_FLAG_DEPTH) {
		int d = rd_s8(&r);
		if (c->lens == 1) {
			d = -d;
		}
		t.shift += d < 0 ? (d - 1) / 2 : d / 2;
	}
	if (flags & (GX_FLAG_CLIP | GX_FLAG_CLIP_ANIMATED)) {
		int x, y, w, h;
		if (flags & GX_FLAG_CLIP_ANIMATED) {
			if (flags & GX_FLAG_CLIP) {
				refuse(c, "two clips");
				return;
			}
			x = rd_value(c, &r); y = rd_value(c, &r); w = rd_value(c, &r); h = rd_value(c, &r);
			if (x + 32768 < 0 || x + 32768 > 65535 || y + 32768 < 0 || y + 32768 > 65535 ||
			    w < 0 || w > 65535 || h < 0 || h > 65535) {
				x = y = w = h = 0;
			}
		} else {
			x = rd_s16(&r); y = rd_s16(&r); w = rd_u16(&r); h = rd_u16(&r);
		}
		if (r.bad) {
			refuse(c, "clip");
			return;
		}
		x += t.shift;
		int x0 = x, y0 = y, x1 = x + w, y1 = y + h;
		if (t.has_clip) {
			x0 = imax(x0, t.cx0); y0 = imax(y0, t.cy0);
			x1 = imin(x1, t.cx1); y1 = imin(y1, t.cy1);
		}
		t.has_clip = true;
		t.cx0 = x0; t.cy0 = y0; t.cx1 = x1; t.cy1 = y1;
	}
	if (c->refused) {
		return;
	}
	switch (op) {
	case GX_DRAW_CLEAR: do_clear(c, &r, &t); break;
	case GX_DRAW_ROUNDED_RECT: do_round_rect(c, &r, &t); break;
	case GX_DRAW_LINE: do_line(c, &r, &t); break;
	case GX_DRAW_IMAGE: do_image(c, &r, &t); break;
	case GX_DRAW_RECT_COPY: do_copy(c, &r, &t); break;
	case GX_DRAW_DISPLAY_LIST: {
		uint16_t id = rd_u16(&r);
		if (r.bad || rd_left(&r)) {
			refuse(c, "list call");
			return;
		}
		draw_list(c, id, &t, anc, depth);
		break;
	}
	default:
		refuse(c, "draw call not supported");
		break;
	}
}

static void draw_list(struct gx_ctx *c, uint16_t id, const struct target *t, uint16_t *anc, int depth)
{
	if (depth >= GX_MAX_DEPTH) {
		refuse(c, "list nesting");
		return;
	}
	for (int i = 0; i < depth; i++) {
		if (anc[i] == id) {
			refuse(c, "list nesting");
			return;
		}
	}
	if (id > GX_MAX_RESOURCES) {
		refuse(c, "no such list");
		return;
	}
	const struct gx_resource *res = &c->res[id];
	if (!res->data || res->length < 3 || res->data[0] != GX_RES_DISPLAY_LIST) {
		refuse(c, "no such list");
		return;
	}
	anc[depth] = id;
	struct rd r = {res->data + 1, res->data + res->length, false};
	int count = rd_u16(&r);
	for (int i = 0; i < count && !c->refused; i++) {
		int len = rd_u16(&r);
		const uint8_t *call = rd_take(&r, (size_t)len);
		if (r.bad) {
			refuse(c, "truncated list");
			return;
		}
		draw_call(c, call, (size_t)len, t, anc, depth + 1);
	}
	if (!c->refused && rd_left(&r)) {
		refuse(c, "trailing bytes");
	}
}

bool gx_frame(struct gx_ctx *c, double elapsed_ms, uint8_t *out)
{
	size_t size = (size_t)((c->width + 1) >> 1) * c->height;
	c->pending = false;
	c->refused = false;
	c->why = NULL;
	c->elapsed = elapsed_ms;
	if (c->root == GX_SCREEN) {
		if (c->screen) {
			memcpy(out, c->screen, size);
		} else {
			memset(out, 0, size);
		}
		return false;
	}
	memset(out, 0, size);
	c->calls = GX_MAX_CALLS;
	struct target t = {out, c->width, c->height, (c->width + 1) >> 1, 0, false, 0, 0, 0, 0};
	uint16_t anc[GX_MAX_DEPTH];
	draw_list(c, c->root, &t, anc, 0);
	if (c->refused) {
		if (c->screen) {
			memcpy(out, c->screen, size);
		} else {
			memset(out, 0, size);
		}
		return false;
	}
	return c->pending;
}

/* ── protocol messages ─────────────────────────────────────────────────── */

bool gx_apply(struct gx_ctx *c, const uint8_t *msg, size_t length)
{
	struct rd r = {msg, msg + length, false};
	int type = rd_u8(&r) & 127;
	if (r.bad) {
		return false;
	}
	switch (type) {
	case GX_MSG_UPLOAD: {
		int count = rd_u16(&r);
		for (int i = 0; i < count; i++) {
			uint16_t id = rd_u16(&r);
			uint32_t total = rd_u16(&r);
			total |= (uint32_t)rd_u16(&r) << 16;
			uint32_t offset = rd_u16(&r), size = rd_u16(&r);
			const uint8_t *chunk = rd_take(&r, size);
			if (r.bad || id >= GX_MAX_RESOURCES || offset + size > total || total > GX_MAX_RESOURCE_BYTES) {
				return false;
			}
			struct gx_partial *pt = &c->partial[id];
			if (!pt->data || pt->total != total || offset == 0) {
				gx_free(pt->data);
				pt->data = gx_alloc(total ? total : 1);
				pt->total = total;
				if (!pt->data) {
					return false;
				}
				memset(pt->data, 0, total);
			}
			memcpy(pt->data + offset, chunk, size);
			if (offset + size == total) {
				bool ok = gx_upload(c, id, pt->data, total);
				gx_free(pt->data);
				pt->data = NULL;
				if (!ok) {
					return false;
				}
			}
		}
		return true;
	}
	case GX_MSG_EVICT: {
		int count = rd_u16(&r);
		for (int i = 0; i < count; i++) {
			uint16_t id = rd_u16(&r);
			if (r.bad) {
				return false;
			}
			gx_evict(c, id);
		}
		return true;
	}
	case GX_MSG_DRAW_SCREEN: {
		/* The calls, walked as a list straight into the screen buffer. */
		struct gx_resource *tmp = &c->res[GX_MAX_RESOURCES];
		uint8_t *seq = gx_alloc(length);
		if (!seq) {
			return false;
		}
		seq[0] = GX_RES_DISPLAY_LIST;
		memcpy(seq + 1, msg + 1, length - 1);
		drop(tmp);
		tmp->data = seq;
		tmp->length = (uint32_t)length;
		c->calls = GX_MAX_CALLS;
		c->refused = false;
		c->elapsed = 0;
		if (!c->screen) {
			drop(tmp);
			return false;
		}
		struct target t = {c->screen, c->width, c->height, (c->width + 1) >> 1, 0, false, 0, 0, 0, 0};
		uint16_t anc[GX_MAX_DEPTH];
		draw_list(c, GX_MAX_RESOURCES, &t, anc, 0);
		drop(tmp);
		return !c->refused;
	}
	case GX_MSG_SET_ROOT:
		c->root = rd_u16(&r);
		return !r.bad;
	case GX_MSG_PRESENT:
		return true; /* the caller restarts its clock */
	default:
		return false;
	}
}
