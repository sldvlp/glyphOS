/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the boot splash.
 *
 * One display list, uploaded once; everything after that moves on its own:
 *
 *    0- 420 ms  a line draws itself out from the centre
 *  250- 800 ms  it splits into two and opens the lens frame between them
 *  600-1200 ms  the wordmark is revealed behind a bright scan bar
 * 1250-1750 ms  the tagline opens from the centre
 * 1500 ms ...   a shimmer runs along the loading track while the OS starts
 */
#include "splash.h"

#include "../core/gx_build.h"
#include "../core/gx_list.h"
#include "splash_art.h"

#define ID_WORDMARK 1
#define ID_TAGLINE 2
#define ID_ROOT 10

/* The root list's buffer (shell/buffers.c); the art stays in flash. */
#include "buffers.h"
#define list_buf glyphos_list_buf

int glyphos_splash_present(struct gx_ctx *c)
{
	const int W = c->width, H = c->height;
	const int cx = W / 2, cy = H / 2;

	/* Art: read straight from flash, never copied. */
	if (!gx_upload_ref(c, ID_WORDMARK, art_wordmark, sizeof art_wordmark) ||
	    !gx_upload_ref(c, ID_TAGLINE, art_tagline, sizeof art_tagline)) {
		return -1;
	}

	/* The lens frame. */
	const int fw = 440, fh = 132;
	const int fx = cx - fw / 2, fy = cy - fh / 2;
	const int r = 24;

	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);

	/* 1. The line drawing itself out, then splitting into the frame's top and bottom edge. */
	struct gx_timing grow = gx_progress(420, 0);
	struct gx_timing open = gx_progress(550, 250);
	struct gx_coord lx0 = gx_anim(grow, GX_EASE_OUT_CUBIC, cx, fx + r);
	struct gx_coord lx1 = gx_anim(grow, GX_EASE_OUT_CUBIC, cx, fx + fw - r);
	struct gx_coord top = gx_anim(open, GX_EASE_IN_OUT_CUBIC, cy, fy);
	struct gx_coord bottom = gx_anim(open, GX_EASE_IN_OUT_CUBIC, cy, fy + fh - 1);

	/* 2. The frame, seen only between the two edges as they part. */
	struct gx_opts between = gx_clip(gx_px(0), top, gx_px(W),
					  gx_anim(open, GX_EASE_IN_OUT_CUBIC, 0, fh));
	gx_dl_round_rect(&d, gx_px(fx), gx_px(fy), fw, fh,
			 &(struct gx_rr){.fill = 1, .border = 6, .radius = r, .outside = -1}, &between);
	gx_dl_line(&d, lx0, top, lx1, top, 15, NULL);
	gx_dl_line(&d, lx0, bottom, lx1, bottom, 15, NULL);

	/* 3. The wordmark, revealed left to right behind a scan bar. */
	const int wx = cx - ART_WORDMARK_W / 2, wy = fy + 10;
	struct gx_timing reveal = gx_progress(600, 600);
	struct gx_opts wclip = gx_clip(gx_px(wx), gx_px(0),
				       gx_anim(reveal, GX_EASE_IN_OUT_CUBIC, 0, ART_WORDMARK_W), gx_px(H));
	wclip.depth = 4; /* a touch nearer than the frame, on the glasses */
	gx_dl_image(&d, ID_WORDMARK, gx_px(wx), gx_px(wy), 15, true, false, &wclip);

	/* The scan bar rides the reveal's edge, then folds away into the middle. */
	struct gx_timing collapse = gx_progress(220, 1150);
	struct gx_opts bclip = gx_clip(gx_px(wx - 3),
				       gx_anim(collapse, GX_EASE_IN_QUAD, wy - 4, wy + ART_WORDMARK_H / 2),
				       gx_anim(reveal, GX_EASE_IN_OUT_CUBIC, 0, ART_WORDMARK_W + 3),
				       gx_anim(collapse, GX_EASE_IN_QUAD, ART_WORDMARK_H + 8, 0));
	gx_dl_round_rect(&d, gx_anim(reveal, GX_EASE_IN_OUT_CUBIC, wx - 3, wx + ART_WORDMARK_W - 3),
			 gx_px(wy - 4), 3, ART_WORDMARK_H + 8,
			 &(struct gx_rr){.fill = 15, .border = -1, .radius = 1, .outside = -1}, &bclip);

	/* 4. The tagline, opening from the centre. */
	const int tx = cx - ART_TAGLINE_W / 2, ty = fy + fh - ART_TAGLINE_H - 22;
	struct gx_timing tag = gx_progress(500, 1250);
	struct gx_opts tclip = gx_clip(gx_anim(tag, GX_EASE_OUT_CUBIC, cx, tx), gx_px(0),
				       gx_anim(tag, GX_EASE_OUT_CUBIC, 0, ART_TAGLINE_W), gx_px(H));
	gx_dl_image(&d, ID_TAGLINE, gx_px(tx), gx_px(ty), 9, true, false, &tclip);

	/* 5. Loading track under the frame, with a shimmer running along it. */
	const int track_w = 120, track_x = cx - track_w / 2, track_y = fy + fh + 14;
	struct gx_timing show = gx_progress(400, 1500);
	struct gx_opts tr = gx_clip(gx_anim(show, GX_EASE_OUT_CUBIC, cx, track_x), gx_px(0),
				    gx_anim(show, GX_EASE_OUT_CUBIC, 0, track_w), gx_px(H));
	gx_dl_line(&d, gx_px(track_x), gx_px(track_y), gx_px(track_x + track_w - 1), gx_px(track_y), 3, &tr);
	gx_dl_round_rect(&d, gx_pingpong(1400, 8000, GX_EASE_IN_OUT_QUAD, track_x, track_x + track_w - 24),
			 gx_px(track_y - 1), 24, 3,
			 &(struct gx_rr){.fill = 13, .border = -1, .radius = 1, .outside = -1}, &tr);

	size_t len = gx_dl_end(&d);
	if (!len || !gx_upload_ref(c, ID_ROOT, list_buf, (uint32_t)len)) {
		return -1;
	}
	c->root = ID_ROOT;
	return 0;
}
