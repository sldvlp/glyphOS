/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the shell. See shell.h.
 *
 * The canvas is the G1's 640 x 200. A page draws itself through a `gx_move`,
 * so the same code draws it still, rising in when you look up, or sliding in
 * and out when you tap.
 */
#include "version.h"
#include "shell.h"

#include <stdio.h>
#include <string.h>

#include "splash_art.h"

#define W 640
#define H 200

#define ID_WORDMARK 1
#define ID_TAGLINE 2
#define ID_ROOT 3
#define GLYPH_FIRST 8
#define GLYPH_COUNT 64

#define PAGES 5
static const char *const page_title[PAGES] = {"Clock", "Status", "Motion", "System", "About"};

static struct {
	struct gx_ctx *c;
	const struct glyphos_sys *sys;
	struct gx_glyphs glyphs;
	int page;
	int minute; /* the minute on screen, to redraw when it turns */
	uint32_t list_len;
} sh;

/* The root list's buffer (shell/buffers.c); the art stays in flash. */
#include "buffers.h"
#define list_buf glyphos_list_buf

/* ── helpers ───────────────────────────────────────────────────────────── */

static const char *const wday_name[7] = {"Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"};
static const char *const month_name[12] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun",
					   "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};

/* Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm). */
static void civil(uint32_t days, int *y, int *m, int *d)
{
	int32_t z = (int32_t)days + 719468;
	int32_t era = z / 146097;
	uint32_t doe = (uint32_t)(z - era * 146097);
	uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
	uint32_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
	uint32_t mp = (5 * doy + 2) / 153;
	*d = (int)(doy - (153 * mp + 2) / 5 + 1);
	*m = (int)(mp < 10 ? mp + 3 : mp - 9);
	*y = (int)(yoe + (uint32_t)era * 400 + (*m <= 2));
}

static void text_center(struct gx_dl *d, const struct gx_font *f, const char *s, int cx, int y,
			const struct gx_move *m, uint8_t level)
{
	gx_dl_text(d, &sh.glyphs, f, s, cx - gx_text_width(f, s) / 2, y, m, level, NULL);
}

/* ── pages ─────────────────────────────────────────────────────────────── */

static void page_clock(struct gx_dl *d, const struct gx_move *m)
{
	uint32_t now = sh.sys->now();
	uint32_t days = now / 86400, secs = now % 86400;
	int y, mo, da;
	civil(days, &y, &mo, &da);
	char hm[8], date[24];
	snprintf(hm, sizeof hm, "%02u:%02u", (unsigned)(secs / 3600), (unsigned)(secs / 60 % 60));
	snprintf(date, sizeof date, "%s %d %s", wday_name[days % 7], da, month_name[(mo - 1) % 12]);
	sh.minute = (int)(now / 60);

	text_center(d, sh.sys->digits, hm, W / 2, 58, m, 15);
	text_center(d, sh.sys->text, date, W / 2, 112, m, 7);
}

static void page_status(struct gx_dl *d, const struct gx_move *m, uint32_t delay)
{
	const struct gx_font *t = sh.sys->text;
	int pct = sh.sys->battery();
	char buf[16];

	/* Battery: a big number and a bar that fills to it. */
	gx_dl_text(d, &sh.glyphs, t, "Battery", 64, 52, m, 7, NULL);
	if (pct >= 0) {
		snprintf(buf, sizeof buf, "%d", pct > 100 ? 100 : pct);
		int w = gx_dl_text(d, &sh.glyphs, sh.sys->digits, buf, 64, 84, m, 15, NULL);
		gx_dl_text(d, &sh.glyphs, t, "%", 64 + w + 4, 96, m, 9, NULL);
	} else {
		gx_dl_text(d, &sh.glyphs, t, "--", 64, 92, m, 15, NULL);
	}
	const int bx = 64, by = 140, bw = 220;
	struct gx_rr track = {.fill = 2, .border = -1, .radius = 3, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, bx), gx_my(m, by), bw, 6, &track, NULL);
	int fillw = pct < 0 ? 0 : (pct > 100 ? 100 : pct) * bw / 100;
	if (fillw > 0) {
		struct gx_opts grow = gx_clip(gx_mx(m, bx), gx_px(0),
					      gx_anim(gx_progress(700, delay), GX_EASE_OUT_CUBIC, 0, fillw),
					      gx_px(H));
		struct gx_rr bar = {.fill = 14, .border = -1, .radius = 3, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, bx), gx_my(m, by), (uint16_t)fillw, 6, &bar, &grow);
	}

	/* Right column: lens and phone. */
	const int cx = 360;
	gx_dl_text(d, &sh.glyphs, t, "Lens", cx, 52, m, 7, NULL);
	gx_dl_text(d, &sh.glyphs, t, sh.sys->is_right() ? "Right" : "Left", cx, 82, m, 14, NULL);
	gx_dl_text(d, &sh.glyphs, t, "Phone", cx, 120, m, 7, NULL);
	bool on = sh.sys->phone();
	struct gx_rr dot = {.fill = on ? 15 : 0, .border = on ? 15 : 6, .radius = 4, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, cx), gx_my(m, 158), 9, 9, &dot, NULL);
	gx_dl_text(d, &sh.glyphs, t, on ? "connected" : "not connected", cx + 18, 150, m, on ? 14 : 8, NULL);
}

static void page_motion(struct gx_dl *d, const struct gx_move *m)
{
	/* An equaliser: sixteen bars, each on its own beat, for twenty seconds, from one list. */
	const int n = 16, bw = 12, gap = 10, bottom = 170;
	const int x0 = (W - (n * bw + (n - 1) * gap)) / 2;
	for (int i = 0; i < n; i++) {
		uint32_t period = 520 + (uint32_t)((i * 7919) % 11) * 70;
		int lo = 6 + (i % 3) * 3, hi = 40 + ((i * 37) % 7) * 12;
		struct gx_coord h = gx_pingpong(period, 20000, GX_EASE_IN_OUT_QUAD, lo, hi);
		struct gx_coord y = gx_pingpong(period, 20000, GX_EASE_IN_OUT_QUAD, bottom - lo, bottom - hi);
		gx_dl_fill(d, gx_mx(m, x0 + i * (bw + gap)), y, gx_px(bw), h, (uint8_t)(8 + (i % 4) * 2));
	}
	struct gx_rr base = {.fill = 3, .border = -1, .radius = 1, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, x0 - 8), gx_my(m, bottom + 4), (uint16_t)(n * bw + (n - 1) * gap + 16), 2,
			 &base, NULL);
}

/* For developers: what the glasses are doing, in numbers. */
static void page_system(struct gx_dl *d, const struct gx_move *m)
{
	const struct gx_font *t = sh.sys->text;
	struct glyphos_stats st = {0, 0, 0, -1, -1, 0};
	if (sh.sys->stats) {
		sh.sys->stats(&st);
	}
	char v[5][24];
	snprintf(v[0], sizeof v[0], "%uh %02um", (unsigned)(st.uptime_s / 3600), (unsigned)(st.uptime_s / 60 % 60));
	if (st.frames) {
		snprintf(v[1], sizeof v[1], "%u.%u ms", (unsigned)(st.frame_us / 1000), (unsigned)(st.frame_us % 1000 / 100));
	} else {
		snprintf(v[1], sizeof v[1], "-");
	}
	if (st.heap_free >= 0) snprintf(v[2], sizeof v[2], "%d KB", (int)(st.heap_free / 1024));
	else snprintf(v[2], sizeof v[2], "-");
	if (st.libc_free >= 0) snprintf(v[3], sizeof v[3], "%d KB", (int)(st.libc_free / 1024));
	else snprintf(v[3], sizeof v[3], "-");
	snprintf(v[4], sizeof v[4], "%u", (unsigned)st.link_messages);
	static const char *const label[5] = {"Uptime", "Frame", "Sys heap", "Libc heap", "Link msgs"};
	/* Two columns of label: value. */
	for (int i = 0; i < 5; i++) {
		int col = i < 3 ? 0 : 1, row = i < 3 ? i : i - 3;
		int x = col ? 360 : 64, y = 52 + row * 40;
		gx_dl_text(d, &sh.glyphs, t, label[i], x, y, m, 7, NULL);
		gx_dl_text(d, &sh.glyphs, t, v[i], x + 130, y, m, 14, NULL);
	}
	gx_dl_text(d, &sh.glyphs, t, "glyphOS " GLYPHOS_VERSION "  fw 1.6.6", 360, 132, m, 5, NULL);
}

static void page_about(struct gx_dl *d, const struct gx_move *m)
{
	gx_dl_image(d, ID_WORDMARK, gx_mx(m, (W - ART_WORDMARK_W) / 2), gx_my(m, 40), 15, true, false, NULL);
	gx_dl_image(d, ID_TAGLINE, gx_mx(m, (W - ART_TAGLINE_W) / 2), gx_my(m, 116), 8, true, false, NULL);
	text_center(d, sh.sys->text, "v" GLYPHOS_VERSION, W / 2, 140, m, 5);
}

static void draw_page(struct gx_dl *d, int page, const struct gx_move *m, uint32_t delay)
{
	switch (page) {
	case 0: page_clock(d, m); break;
	case 1: page_status(d, m, delay); break;
	case 2: page_motion(d, m); break;
	case 3: page_system(d, m); break;
	default: page_about(d, m); break;
	}
}

/* The page's name, top left, and the battery, top right: they stay put. */
static void draw_chrome(struct gx_dl *d, int page, const struct gx_move *title_move)
{
	gx_dl_text(d, &sh.glyphs, sh.sys->text, page_title[page], 40, 10, title_move, 9, NULL);
	int pct = sh.sys->battery();
	if (pct >= 0) {
		char b[8];
		snprintf(b, sizeof b, "%d%%", pct > 100 ? 100 : pct);
		const struct gx_font *t = sh.sys->text;
		gx_dl_text(d, &sh.glyphs, t, b, W - 40 - gx_text_width(t, b), 10, NULL, 5, NULL);
	}
}

/* Dots for the pages; the bright one slides from `from` to `to`. */
static void draw_dots(struct gx_dl *d, int from, int to, struct gx_timing t)
{
	const int dot = 6, step = 16, y = 186;
	const int x0 = W / 2 - ((PAGES - 1) * step + dot) / 2;
	struct gx_rr off = {.fill = 4, .border = -1, .radius = 3, .outside = -1};
	for (int i = 0; i < PAGES; i++) {
		gx_dl_round_rect(d, gx_px(x0 + i * step), gx_px(y), dot, dot, &off, NULL);
	}
	struct gx_rr on = {.fill = 15, .border = -1, .radius = 3, .outside = -1};
	gx_dl_round_rect(d, gx_anim(t, GX_EASE_IN_OUT_CUBIC, x0 + from * step - 3, x0 + to * step - 3),
			 gx_px(y), dot + 6, dot, &on, NULL);
}

static bool present(struct gx_dl *d)
{
	size_t len = gx_dl_end(d);
	sh.list_len = (uint32_t)len;
	if (!len || !gx_upload_ref(sh.c, ID_ROOT, list_buf, (uint32_t)len)) {
		return false;
	}
	sh.c->root = ID_ROOT;
	return true;
}

/* ── the shell ─────────────────────────────────────────────────────────── */

void shell_init(struct gx_ctx *c, const struct glyphos_sys *sys)
{
	memset(&sh, 0, sizeof sh);
	sh.c = c;
	sh.sys = sys;
	gx_glyphs_init(&sh.glyphs, c, GLYPH_FIRST, GLYPH_COUNT);
	gx_upload_ref(c, ID_WORDMARK, art_wordmark, sizeof art_wordmark);
	gx_upload_ref(c, ID_TAGLINE, art_tagline, sizeof art_tagline);
}

/* Looking up: the page rises into place, the title and dots after it. */
bool shell_enter(void)
{
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	gx_glyphs_reset(&sh.glyphs);
	struct gx_move rise = gx_slide(gx_progress(520, 0), GX_EASE_OUT_CUBIC, 0, 26, 0, 0);
	struct gx_move title = gx_slide(gx_progress(420, 120), GX_EASE_OUT_CUBIC, -16, 0, 0, 0);
	draw_chrome(&d, sh.page, &title);
	draw_page(&d, sh.page, &rise, 150);
	draw_dots(&d, sh.page, sh.page, gx_progress(1, 0));
	return present(&d);
}

/* A tap: the page slides out to the left as the next one slides in. */
bool shell_input(enum shell_event e)
{
	int from = sh.page;
	int to = e == SHELL_DOUBLE_TAP ? (from + PAGES - 1) % PAGES : (from + 1) % PAGES;
	int dir = e == SHELL_DOUBLE_TAP ? -1 : 1;
	sh.page = to;

	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	struct gx_timing slide = gx_progress(460, 0);
	struct gx_move out = gx_slide(slide, GX_EASE_IN_OUT_CUBIC, 0, 0, -dir * W, 0);
	struct gx_move in = gx_slide(slide, GX_EASE_IN_OUT_CUBIC, dir * W, 0, 0, 0);
	struct gx_move title = gx_slide(gx_progress(380, 120), GX_EASE_OUT_CUBIC, dir * 24, 0, 0, 0);
	/* Fresh glyph slots for the two pages on screen. */
	gx_glyphs_reset(&sh.glyphs);
	draw_page(&d, from, &out, 0);
	draw_page(&d, to, &in, 200);
	draw_chrome(&d, to, &title);
	draw_dots(&d, from, to, slide);
	if (d.overflow) {
		/* Two pages did not fit: show the new one still, rather than nothing. */
		return shell_redraw();
	}
	return present(&d);
}

/* The current page, still. */
bool shell_redraw(void)
{
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	struct gx_move still = gx_still();
	sh.minute = (int)(sh.sys->now() / 60);
	gx_glyphs_reset(&sh.glyphs);
	draw_chrome(&d, sh.page, &still);
	draw_page(&d, sh.page, &still, 0);
	draw_dots(&d, sh.page, sh.page, gx_progress(1, 0));
	return present(&d);
}

/* Once a minute: the clock (and the System page) move on. */
bool shell_tick(void)
{
	if ((sh.page != 0 && sh.page != 3) || (int)(sh.sys->now() / 60) == sh.minute) {
		return false;
	}
	return shell_redraw();
}

uint32_t shell_list_bytes(void) { return sh.list_len; }
uint32_t shell_list_capacity(void) { return GLYPHOS_LIST_CAP; }
