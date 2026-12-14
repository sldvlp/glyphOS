/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the boot splash: the name and the version, and nothing else.
 *
 * Two display lists, uploaded once; the glasses play the rest:
 *
 * The same as the phone app's splash (companion/static/style.css, #splash):
 *
 *  100- 750 ms  glyphOS's sign: its open ring, uncovered from the left
 *  620-1240 ms  the four bars of sound in it, each growing from its middle
 * 1100-1800 ms  the wordmark under them rises into place as it unfolds from the centre, dim
 * 1450-2350 ms  a light runs across it and leaves it lit behind
 * 2700-3300 ms  everything folds into a line across the middle, and the line
 *               shrinks to nothing: the screen is black again
 *
 * The motion follows Glyph's: out-cubic tweens, clips that open and close,
 * a light that rides the edge of a reveal.
 */
#include "splash.h"

#include <math.h>

#include "../core/gx_build.h"
#include "../core/gx_list.h"
#include "fonts.h"
#include "gx_text.h"
#include "splash_art.h"
#include "version.h"

#define ID_WORDMARK 1
#define ID_RING 2
#define ID_SCENE 9
#define ID_ROOT 10
#define GLYPH_FIRST 20
#define GLYPH_COUNT 12

/* The list buffer (shell/buffers.c); the art stays in flash. */
#include "buffers.h"
#define list_buf glyphos_list_buf

static struct gx_glyphs glyphs;

int glyphos_splash_present(struct gx_ctx *c)
{
	const int W = c->width, H = c->height;
	const int cx = W / 2;

	if (!gx_upload_ref(c, ID_WORDMARK, art_wordmark, sizeof art_wordmark)) {
		return -1;
	}
	gx_glyphs_init(&glyphs, c, GLYPH_FIRST, GLYPH_COUNT);

	/* glyphOS's sign as the app draws it (docs/logo.svg, a 120 x 120 drawing) at 0.78, at the top:
	 * an open ring, and four bars of sound in it. */
	const int top = 6, r = 36;
	const int gcy = top + r + 6;
	const int ww = ART_WORDMARK_W, wh = ART_WORDMARK_H;
	const int wx = cx - ww / 2, wy = top + 97; /* the wordmark under the sign */
	struct gx_dl d;

	/* ── the scene ───────────────────────────────────────────────────── */
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);

	/* 1. The ring: six circles one inside the other (a 6 px line), cut where the sign opens — the
	 * chord between its two ends is upright, so a clip does it — with a round end at each. It is a
	 * list of its own, and the scene uncovers it from the left. */
	const int chord = cx + r * 853 / 1000;
	{
		struct gx_dl ring;
		static uint8_t ring_buf[256];
		gx_dl_begin(&ring, ring_buf, sizeof ring_buf);
		struct gx_opts cut = gx_clip(gx_px(0), gx_px(0), gx_px(chord), gx_px(H));
		for (int w = 0; w < 6; w++) {
			const int rr = r - w;
			gx_dl_round_rect(&ring, gx_px(cx - rr), gx_px(gcy - rr), (uint16_t)(2 * rr + 1), (uint16_t)(2 * rr + 1),
					 &(struct gx_rr){.fill = 0, .border = 15, .radius = (uint16_t)rr, .outside = -1}, &cut);
		}
		for (int e = -1; e <= 1; e += 2) { /* its two ends, round */
			const int ex = cx + (r - 3) * 853 / 1000, ey = gcy + e * (r - 3) * 522 / 1000;
			gx_dl_round_rect(&ring, gx_px(ex - 3), gx_px(ey - 3), 7, 7,
					 &(struct gx_rr){.fill = 15, .border = -1, .radius = 3, .outside = -1}, NULL);
		}
		size_t n = gx_dl_end(&ring);
		if (!n || !gx_upload(c, ID_RING, ring_buf, (uint32_t)n)) {
			return -1;
		}
	}
	struct gx_opts uncover = gx_clip(gx_px(cx - r - 2), gx_px(0), gx_anim(gx_progress(650, 100), GX_EASE_OUT_CUBIC, 0, 2 * r + 8), gx_px(H));
	gx_dl_list(&d, ID_RING, &uncover);
	/* The four bars, each growing from its middle, one after the other. */
	static const int8_t bars[4][2] = {{-13, 8}, {1, 19}, {15, 11}, {30, 5}}; /* from the centre; half its height */
	for (int k = 0; k < 4; k++) {
		const int bx = cx + bars[k][0] - 3, hh = bars[k][1] + 3;
		struct gx_timing grow = gx_progress(350, 620 + k * 90);
		struct gx_opts open_ = gx_clip(gx_px(bx), gx_anim(grow, GX_EASE_OUT_CUBIC, gcy, gcy - hh), gx_px(6),
					       gx_anim(grow, GX_EASE_OUT_CUBIC, 0, 2 * hh));
		gx_dl_round_rect(&d, gx_px(bx), gx_px(gcy - hh), 6, (uint16_t)(2 * hh),
				 &(struct gx_rr){.fill = 15, .border = -1, .radius = 3, .outside = -1}, &open_);
	}

	/* 2. Then the wordmark under them: rises 16 px as it unfolds from the centre, dim. */
	struct gx_timing rise = gx_progress(700, 1100);
	struct gx_coord y = gx_anim(rise, GX_EASE_OUT_CUBIC, wy + 16, wy);
	struct gx_opts unfold = gx_clip(gx_anim(rise, GX_EASE_OUT_CUBIC, cx, wx - 2), gx_px(0),
					gx_anim(rise, GX_EASE_OUT_CUBIC, 0, ww + 4), gx_px(H));
	unfold.depth = 3;
	gx_dl_image(&d, ID_WORDMARK, gx_px(wx), y, 5, true, false, &unfold);
	/* 3. A light runs across it; behind the light the letters stay lit. */
	struct gx_timing sweep = gx_progress(900, 1450);
	struct gx_coord edge = gx_anim(sweep, GX_EASE_IN_OUT_CUBIC, wx - 8, wx + ww + 8);
	struct gx_opts lit = gx_clip(gx_px(wx - 8), gx_px(0), gx_anim(sweep, GX_EASE_IN_OUT_CUBIC, 0, ww + 16), gx_px(H));
	lit.depth = 3;
	gx_dl_image(&d, ID_WORDMARK, gx_px(wx), y, 15, true, false, &lit);
	struct gx_timing fold = gx_progress(200, 2250);
	struct gx_opts bar = gx_clip(gx_px(0), gx_anim(fold, GX_EASE_IN_QUAD, wy - 6, wy + wh / 2),
				     gx_anim(gx_progress(1, 1450), GX_LINEAR, 0, W), /* not before the sweep */
				     gx_anim(fold, GX_EASE_IN_QUAD, wh + 12, 0));
	gx_dl_round_rect(&d, edge, gx_px(wy - 6), 2, (uint16_t)(wh + 12),
			 &(struct gx_rr){.fill = 15, .border = -1, .radius = 1, .outside = -1}, &bar);

	size_t len = gx_dl_end(&d);
	if (!len || !gx_upload(c, ID_SCENE, list_buf, (uint32_t)len)) {
		return -1;
	}

	/* ── the root: the scene, folding away at the end ─────────────────── */
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	const int mid = H / 2;
	struct gx_timing close = gx_progress(300, 2700);
	struct gx_timing shrink = gx_progress(300, 3000);
	struct gx_opts fold_away = gx_clip(gx_px(0), gx_anim(close, GX_EASE_IN_CUBIC, 0, mid), gx_px(W),
					   gx_anim(close, GX_EASE_IN_CUBIC, H, 0));
	gx_dl_list(&d, ID_SCENE, &fold_away);
	/* As the scene closes it leaves a line, which shrinks to nothing. */
	struct gx_opts line_clip = gx_clip(gx_px(0), gx_px(0), gx_px(W),
					   gx_anim(gx_progress(1, 3000), GX_LINEAR, 0, H)); /* only once the scene is a line */
	gx_dl_line(&d, gx_anim(shrink, GX_EASE_IN_OUT_CUBIC, cx - 180, cx), gx_px(mid),
		   gx_anim(shrink, GX_EASE_IN_OUT_CUBIC, cx + 180, cx), gx_px(mid), 10, &line_clip);

	len = gx_dl_end(&d);
	if (!len || !gx_upload_ref(c, ID_ROOT, list_buf, (uint32_t)len)) {
		return -1;
	}
	c->root = ID_ROOT;
	return 0;
}
