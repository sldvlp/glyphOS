/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "gx_text.h"

#include <string.h>

struct gx_coord gx_mx(const struct gx_move *m, int x)
{
	if (!m || !m->active || m->dx0 == m->dx1) {
		return gx_px(x + (m ? m->dx1 : 0));
	}
	return gx_anim(m->timing, m->curve, x + m->dx0, x + m->dx1);
}

struct gx_coord gx_my(const struct gx_move *m, int y)
{
	if (!m || !m->active || m->dy0 == m->dy1) {
		return gx_px(y + (m ? m->dy1 : 0));
	}
	return gx_anim(m->timing, m->curve, y + m->dy0, y + m->dy1);
}

void gx_glyphs_init(struct gx_glyphs *g, struct gx_ctx *c, uint16_t first, uint16_t count)
{
	memset(g, 0, sizeof *g);
	g->ctx = c;
	g->first = first;
	g->count = count > 128 ? 128 : count;
}

void gx_glyphs_reset(struct gx_glyphs *g)
{
	for (uint16_t i = 0; i < g->used; i++) {
		gx_evict(g->ctx, (uint16_t)(g->first + i));
	}
	g->used = 0;
}

/* The resource id of a glyph, registering it on first use; -1 if there is none or no room. */
static int glyph_id(struct gx_glyphs *g, const struct gx_font *f, uint16_t code, int *w)
{
	int gw = 0, gh = 0;
	const uint8_t *px = f->lookup(code, &gw, &gh);
	*w = gw;
	if (!px || gw <= 0 || gh <= 0) {
		return -1;
	}
	uint32_t key = ((uint32_t)f->id << 16) | code;
	for (uint16_t i = 0; i < g->used; i++) {
		if (g->key[i] == key) {
			return g->first + i;
		}
	}
	if (g->used >= g->count) {
		return -1;
	}
	uint16_t id = (uint16_t)(g->first + g->used);
	if (!gx_upload_pixels_ref(g->ctx, id, px, (uint16_t)gw, (uint16_t)gh)) {
		return -1;
	}
	g->key[g->used++] = key;
	return id;
}

uint16_t gx_next_char(const char **s)
{
	const unsigned char *p = (const unsigned char *)*s;
	/* UTF-8 for what is not ASCII (two bytes, C2..DF then a continuation): the letter it
	 * stands for, Latin-1 (è, «) or Cyrillic (П, ё), as text from the phone's notifications comes. */
	if (p[0] >= 0xC2 && p[0] <= 0xDF && (p[1] & 0xC0) == 0x80) {
		*s += 2;
		return (uint16_t)(((p[0] & 0x1F) << 6) | (p[1] & 0x3F));
	}
	*s += 1;
	return p[0];
}

int gx_text_width(const struct gx_font *f, const char *s)
{
	int x = 0, n = 0;
	while (*s) {
		uint16_t code = gx_next_char(&s);
		int w = 0, h = 0;
		if (f->lookup(code, &w, &h)) {
			x += w + f->spacing;
			n++;
		}
	}
	return n ? x - f->spacing : 0;
}

int gx_dl_text(struct gx_dl *d, struct gx_glyphs *g, const struct gx_font *f, const char *s, int x, int y,
	       const struct gx_move *m, uint8_t brightness, const struct gx_opts *o)
{
	int x0 = x;
	while (*s) {
		uint16_t code = gx_next_char(&s);
		int w = 0;
		int id = glyph_id(g, f, code, &w);
		if (id >= 0 && code != ' ') {
			gx_dl_image(d, (uint16_t)id, gx_mx(m, x), gx_my(m, y), brightness, true, false, o);
		}
		if (w > 0) {
			x += w + f->spacing;
		}
	}
	return x - x0 - (x > x0 ? f->spacing : 0);
}
