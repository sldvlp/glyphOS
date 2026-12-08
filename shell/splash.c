/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the boot splash: the name and the version, and nothing else.
 *
 * Two display lists, uploaded once; the glasses play the rest:
 *
 *    0- 700 ms  the wordmark rises into place as it unfolds from the centre
 *  350-1250 ms  a light runs across it and leaves it lit behind
 *  900-1350 ms  a hairline draws out under it, from the centre
 * 1050-1500 ms  the version comes up under the line
 * 2300-2900 ms  everything folds into a line across the middle, and the line
 *               shrinks to nothing: the screen is black again
 *
 * The motion follows Glyph's: out-cubic tweens, clips that open and close,
 * a light that rides the edge of a reveal.
 */
#include "splash.h"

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

	const int ww = ART_WORDMARK_W, wh = ART_WORDMARK_H;
	const int wx = cx - ww / 2, wy = 40;
	const int line_y = wy + wh + 14, line_half = 70;
	const char *version = "v" GLYPHOS_VERSION;
	const struct gx_font *f = &glyphos_font_text;

	/* ── the scene ───────────────────────────────────────────────────── */
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);

	/* 1. The wordmark rises 16 px and unfolds from the centre, dim. */
	struct gx_timing rise = gx_progress(700, 0);
	struct gx_coord y = gx_anim(rise, GX_EASE_OUT_CUBIC, wy + 16, wy);
	struct gx_opts unfold = gx_clip(gx_anim(rise, GX_EASE_OUT_CUBIC, cx, wx - 2), gx_px(0),
					gx_anim(rise, GX_EASE_OUT_CUBIC, 0, ww + 4), gx_px(H));
	unfold.depth = 3;
	gx_dl_image(&d, ID_WORDMARK, gx_px(wx), y, 5, true, false, &unfold);

	/* 2. A light runs across it; behind the light the letters stay lit. */
	struct gx_timing sweep = gx_progress(900, 350);
	struct gx_coord edge = gx_anim(sweep, GX_EASE_IN_OUT_CUBIC, wx - 8, wx + ww + 8);
	struct gx_opts lit = gx_clip(gx_px(wx - 8), gx_px(0), gx_anim(sweep, GX_EASE_IN_OUT_CUBIC, 0, ww + 16), gx_px(H));
	lit.depth = 3;
	gx_dl_image(&d, ID_WORDMARK, gx_px(wx), y, 15, true, false, &lit);
	/* The light itself: a thin bar on the edge, folding away into its middle as it ends. */
	struct gx_timing fold = gx_progress(200, 1150);
	struct gx_opts bar = gx_clip(gx_px(0), gx_anim(fold, GX_EASE_IN_QUAD, wy - 6, wy + wh / 2),
				     gx_anim(gx_progress(1, 350), GX_LINEAR, 0, W), /* not before the sweep */
				     gx_anim(fold, GX_EASE_IN_QUAD, wh + 12, 0));
	gx_dl_round_rect(&d, edge, gx_px(wy - 6), 2, (uint16_t)(wh + 12),
			 &(struct gx_rr){.fill = 15, .border = -1, .radius = 1, .outside = -1}, &bar);

	/* 3. The hairline, drawn out from the centre. */
	struct gx_timing draw = gx_progress(450, 900);
	gx_dl_line(&d, gx_anim(draw, GX_EASE_OUT_CUBIC, cx, cx - line_half), gx_px(line_y),
		   gx_anim(draw, GX_EASE_OUT_CUBIC, cx, cx + line_half), gx_px(line_y), 4, NULL);

	/* 4. The version, coming up under the line. */
	struct gx_move up = gx_slide(gx_progress(450, 1050), GX_EASE_OUT_CUBIC, 0, 10, 0, 0);
	struct gx_opts vclip = gx_clip(gx_px(0), gx_px(line_y + 4), gx_px(W),
				       gx_anim(gx_progress(450, 1050), GX_EASE_OUT_CUBIC, 0, f->height + 8));
	gx_dl_text(&d, &glyphs, f, version, cx - gx_text_width(f, version) / 2, line_y + 8, &up, 8, &vclip);

	size_t len = gx_dl_end(&d);
	if (!len || !gx_upload(c, ID_SCENE, list_buf, (uint32_t)len)) {
		return -1;
	}

	/* ── the root: the scene, folding away at the end ─────────────────── */
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	const int mid = H / 2;
	struct gx_timing close = gx_progress(300, 2300);
	struct gx_timing shrink = gx_progress(300, 2600);
	struct gx_opts fold_away = gx_clip(gx_px(0), gx_anim(close, GX_EASE_IN_CUBIC, 0, mid), gx_px(W),
					   gx_anim(close, GX_EASE_IN_CUBIC, H, 0));
	gx_dl_list(&d, ID_SCENE, &fold_away);
	/* As the scene closes it leaves a line, which shrinks to nothing. */
	struct gx_opts line_clip = gx_clip(gx_px(0), gx_px(0), gx_px(W),
					   gx_anim(gx_progress(1, 2600), GX_LINEAR, 0, H)); /* only once the scene is a line */
	gx_dl_line(&d, gx_anim(shrink, GX_EASE_IN_OUT_CUBIC, cx - 180, cx), gx_px(mid),
		   gx_anim(shrink, GX_EASE_IN_OUT_CUBIC, cx + 180, cx), gx_px(mid), 10, &line_clip);

	len = gx_dl_end(&d);
	if (!len || !gx_upload_ref(c, ID_ROOT, list_buf, (uint32_t)len)) {
		return -1;
	}
	c->root = ID_ROOT;
	return 0;
}
