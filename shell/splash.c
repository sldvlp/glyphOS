/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the boot splash: the name and the version, and nothing else.
 *
 * Two display lists, uploaded once; the glasses play the rest:
 *
 * The same as the phone app's splash (companion/static/style.css, #splash):
 *
 *  100- 870 ms  the glasses drawn along their lines: the left lens round, the right one
 *  600- 900 ms  the bridge and the arms
 *  800-1200 ms  the lenses' light, a line in each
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

	/* The glasses as the app draws them (a 120 x 50 drawing), 1.7 times as large, at the top. */
	const int S10 = 17, top = 6;
#define GX(u) (cx + ((u) - 60) * S10 / 10)
#define GY(u) (top + (u) * S10 / 10)
	const int gcy = GY(27);
	const int ww = ART_WORDMARK_W, wh = ART_WORDMARK_H;
	const int wx = cx - ww / 2, wy = GY(50) + 12; /* the wordmark under the glasses */
	struct gx_dl d;

	/* ── the scene ───────────────────────────────────────────────────── */
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);

	/* 1. The glasses, drawn along their lines as a pen would: each lens round from its right,
	 * the right one a moment after; each piece of line comes in at its time (a clip that opens). */
#define AT(ms) gx_clip(gx_px(0), gx_px(0), gx_px(W), gx_anim(gx_progress(1, (ms)), GX_LINEAR, 0, H))
	const int r = 20 * S10 / 10, N = 24;
	for (int side = 0; side < 2; side++) {
		const int lcx = GX(side ? 88 : 32), t0 = side ? 220 : 100;
		for (int k = 0; k < N; k++) {
			float a0 = 6.2831853f * k / N, a1 = 6.2831853f * (k + 1) / N;
			struct gx_opts on = AT(t0 + k * 650 / N);
			for (int w = 0; w < 5; w++) { /* 5 rings 0.6 px apart: a 3 px line, no gaps */
				float rr = (float)r - 0.6f * (float)w;
				gx_dl_line(&d, gx_px(lcx + (int)lroundf(rr * cosf(a0))), gx_px(gcy + (int)lroundf(rr * sinf(a0))),
					   gx_px(lcx + (int)lroundf(rr * cosf(a1))), gx_px(gcy + (int)lroundf(rr * sinf(a1))), 15, &on);
			}
		}
		/* Its light: a line across it, drawn out from the left. */
		struct gx_opts beam = gx_clip(gx_px(GX(side ? 79 : 23)), gx_px(0),
					      gx_anim(gx_progress(400, 800), GX_EASE_OUT_CUBIC, 0, 18 * S10 / 10), gx_px(H));
		gx_dl_round_rect(&d, gx_px(GX(side ? 79 : 23)), gx_px(GY(28) - 3), (uint16_t)(18 * S10 / 10), 7,
				 &(struct gx_rr){.fill = 14, .border = -1, .radius = 3, .outside = -1}, &beam);
	}
	/* The bridge, from the left lens to the right one, and the arms, out from the lenses. */
	static const int8_t bridge[][2] = {{52, 23}, {55, 20}, {58, 18}, {60, 18}, {62, 18}, {65, 20}, {68, 23}};
	static const int8_t arms[2][2][2] = {{{12, 25}, {2, 21}}, {{108, 25}, {118, 21}}};
	for (int t = -1; t <= 1; t++) {
		for (int k = 0; k + 1 < 7; k++) {
			struct gx_opts on = AT(600 + k * 50);
			gx_dl_line(&d, gx_px(GX(bridge[k][0])), gx_px(GY(bridge[k][1]) + t), gx_px(GX(bridge[k + 1][0])),
				   gx_px(GY(bridge[k + 1][1]) + t), 15, &on);
		}
		for (int a = 0; a < 2; a++) {
			for (int k = 0; k < 3; k++) { /* each arm in three pieces, outward */
				struct gx_opts on = AT(600 + k * 80);
				int x0 = arms[a][0][0] * 10 + (arms[a][1][0] - arms[a][0][0]) * 10 * k / 3;
				int y0 = arms[a][0][1] * 10 + (arms[a][1][1] - arms[a][0][1]) * 10 * k / 3;
				int x1 = arms[a][0][0] * 10 + (arms[a][1][0] - arms[a][0][0]) * 10 * (k + 1) / 3;
				int y1 = arms[a][0][1] * 10 + (arms[a][1][1] - arms[a][0][1]) * 10 * (k + 1) / 3;
				gx_dl_line(&d, gx_px(cx + (x0 - 600) * S10 / 100), gx_px(top + y0 * S10 / 100 + t),
					   gx_px(cx + (x1 - 600) * S10 / 100), gx_px(top + y1 * S10 / 100 + t), 15, &on);
			}
		}
	}
#undef AT
#undef GX
#undef GY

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
