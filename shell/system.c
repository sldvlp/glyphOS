/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "system.h"
#include "lang.h"

#include <stdio.h>
#include <string.h>

#include "../core/gx_build.h"
#include "buffers.h"
#include "fonts.h"
#include "gx_text.h"
#include "link_v2.h"
#include "version.h"

#define W 640
#define H 200
#define ID_ROOT 10
#define GLYPH_FIRST 20
#define GLYPH_COUNT 100
#define ITEM_STEP 124 /* the carousel's spacing */
#define MENU_LIST_CAP 4096

/* The carousel and the placeholder are built here: one list at a time, per lens. */
struct menu_scratch {
	struct gx_glyphs glyphs;
	uint8_t list[MENU_LIST_CAP];
};
static struct menu_scratch scratch[SHELL_INSTANCES];

static struct gx_ctx *new_ctx(int lens, uint32_t cache)
{
	struct gx_ctx *c = gx_alloc(sizeof *c);
	if (c) {
		memset(c, 0, sizeof *c);
		gx_init(c, W, H, NULL, cache);
		c->lens = lens;
	}
	return c;
}

static void send(struct gsys *s, const uint8_t *m, size_t len)
{
	if (s->port.send) {
		s->port.send(s->port.user, m, len);
	}
}

static void send2(struct gsys *s, uint8_t type, uint8_t value)
{
	uint8_t m[2] = {type, value};
	send(s, m, sizeof m);
}

#define FADE_MS 260 /* the screen coming on and going off */

static void present(struct gsys *s, struct gx_ctx *c, int64_t now)
{
	/* The leader: from a moment just ahead, the follower's too (it gets the news in time). */
	if (s->port.right && s->port.paired && s->sync_ms) {
		now += s->sync_ms;
	}
	s->showing = c;
	s->presented_at = now;
	s->v.at = (uint32_t)now;
	s->animating = true;
}

/* A time the leader sent (32 bits of ms) back on our 64-bit clock. */
static int64_t widen(uint32_t at, int64_t now)
{
	return now - (int32_t)((uint32_t)now - at);
}

static uint8_t items(const struct gsys *s)
{
	return (uint8_t)(s->apps + 4); /* Home, the apps, Brightness, Head-up, Off */
}

#define SW_MENU 1
#define SW_CALIBRATE 2
#define SW_BRIGHT 3
#define BRIGHT_STEPS 8
#define CAL_AHEAD 0
#define CAL_UP 1
#define CAL_DONE 2
#define CAL_FAILED 3

static const char *item_name(const struct gsys *s, int i)
{
	if (i == 0) {
		return tr("Home");
	}
	if (i <= s->apps) {
		return s->names[i - 1];
	}
	return tr(i == s->apps + 1 ? "Brightness" : i == s->apps + 2 ? "Head-up" : "Off");
}

/* ── the shell (Home) ───────────────────────────────────────────────────── */

static void use_shell(struct gsys *s)
{
	shell_use(s->port.instance);
	shell_set_dash(&s->dash);
	glyphos_list_buf = s->home_list;
}

static bool open_home(struct gsys *s, int64_t now, int page)
{
	if (!s->home) {
		s->home = new_ctx(s->port.right, 64 * 1024);
		s->home_list = gx_alloc(GLYPHOS_LIST_CAP);
		if (!s->home || !s->home_list) {
			return false;
		}
	} else {
		gx_reset(s->home);
		gx_init(s->home, W, H, NULL, 64 * 1024);
		s->home->lens = s->port.right;
	}
	shell_use(s->port.instance);
	shell_init(s->home, s->port.sys);
	use_shell(s);
	shell_set_page(page);
	s->ticked = now;
	if (shell_enter(0)) {
		present(s, s->home, now);
	}
	return true;
}

/* Home's memory is the largest: given back while it is not on show (the screen off, an app). */
static void release_home(struct gsys *s)
{
	if (s->home) {
		gx_reset(s->home);
		gx_free(s->home);
		gx_free(s->home_list);
		s->home = NULL;
		s->home_list = NULL;
		glyphos_list_buf = NULL;
	}
}

/* ── the carousel and the app placeholder ───────────────────────────────── */

static bool menu_ctx(struct gsys *s)
{
	if (!s->menu) {
		s->menu = new_ctx(s->port.right, 12 * 1024);
	} else {
		gx_reset(s->menu);
		gx_init(s->menu, W, H, NULL, 12 * 1024);
		s->menu->lens = s->port.right;
	}
	return s->menu != NULL;
}

static bool upload_menu(struct gsys *s, struct gx_dl *d)
{
	size_t len = gx_dl_end(d);
	if (!len || !gx_upload(s->menu, ID_ROOT, d->buf, (uint32_t)len)) {
		return false;
	}
	s->menu->root = ID_ROOT;
	return true;
}

/*
 * A tile of the carousel: a rounded square with the item's icon. Home is four
 * squares, Off the power sign, an app its initial. `level` is the border's,
 * the icon is a step brighter; the one in the middle (`on`) has a double border.
 */
#define TILE 68
static void tile(struct gsys *s, struct gx_dl *d, int i, int cx, int y, const struct gx_move *m, uint8_t level, bool on)
{
	struct menu_scratch *ms = &scratch[s->port.instance];
	int x = cx - TILE / 2, icx = cx, icy = y + TILE / 2;
	uint8_t icon = on ? 15 : (uint8_t)(level + 1);
	struct gx_rr frame = {.fill = 0, .border = (int8_t)level, .radius = 18, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, x), gx_my(m, y), TILE, TILE, &frame, NULL);
	if (on) {
		struct gx_rr inner = {.fill = 1, .border = (int8_t)level, .radius = 17, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, x + 1), gx_my(m, y + 1), TILE - 2, TILE - 2, &inner, NULL);
	}
	if (i == 0) { /* Home: four squares */
		struct gx_rr sq = {.fill = icon, .border = -1, .radius = 3, .outside = -1};
		for (int k = 0; k < 4; k++) {
			gx_dl_round_rect(d, gx_mx(m, icx - 14 + (k % 2) * 17), gx_my(m, icy - 14 + (k / 2) * 17), 11, 11,
					 &sq, NULL);
		}
	} else if (i == s->apps + 1) { /* Brightness: a sun, a disc and its rays */
		gx_dl_fill(d, gx_mx(m, icx - 7), gx_my(m, icy - 7), gx_px(14), gx_px(14), icon);
		for (int k = 0; k < 8; k++) {
			static const int8_t dx[8] = {0, 11, 16, 11, 0, -11, -16, -11};
			static const int8_t dy[8] = {-16, -11, 0, 11, 16, 11, 0, -11};
			gx_dl_fill(d, gx_mx(m, icx + dx[k] - 2), gx_my(m, icy + dy[k] - 2), gx_px(4), gx_px(4), icon);
		}
	} else if (i == s->apps + 2) { /* Head-up: a line, and an arrow rising from it */
		gx_dl_fill(d, gx_mx(m, icx - 16), gx_my(m, icy + 12), gx_px(32), gx_px(2), icon);
		gx_dl_fill(d, gx_mx(m, icx - 1), gx_my(m, icy - 14), gx_px(2), gx_px(22), icon);
		for (int k = 0; k < 7; k++) {
			gx_dl_fill(d, gx_mx(m, icx - 1 - k), gx_my(m, icy - 14 + k), gx_px(2), gx_px(2), icon);
			gx_dl_fill(d, gx_mx(m, icx - 1 + k), gx_my(m, icy - 14 + k), gx_px(2), gx_px(2), icon);
		}
	} else if (i > s->apps) { /* Off: a ring open at the top, and a stroke down into it */
		struct gx_rr ring = {.fill = 0, .border = (int8_t)icon, .radius = 13, .outside = -1};
		struct gx_coord rx = gx_mx(m, icx - 13), ry = gx_my(m, icy - 11);
		struct gx_opts left = gx_clip(gx_px(0), gx_px(0), gx_mx(m, icx - 5), gx_px(H));
		struct gx_opts right = {true, gx_mx(m, icx + 5), gx_px(0), gx_px(W), gx_px(H), 0, -1};
		struct gx_opts below = {true, gx_px(0), gx_my(m, icy - 2), gx_px(W), gx_px(H), 0, -1};
		gx_dl_round_rect(d, rx, ry, 26, 26, &ring, &left);
		gx_dl_round_rect(d, rx, ry, 26, 26, &ring, &right);
		gx_dl_round_rect(d, rx, ry, 26, 26, &ring, &below);
		gx_dl_fill(d, gx_mx(m, icx - 1), gx_my(m, icy - 16), gx_px(2), gx_px(14), icon);
	} else { /* an app: its initial */
		/* Two letters, so that Mac and Music are told apart. */
		const char *nm = item_name(s, i);
		char c[3] = {nm[0], nm[0] ? nm[1] : 0, 0};
		if (c[0] >= 'a' && c[0] <= 'z') {
			c[0] = (char)(c[0] - 32);
		}
		if (c[1] >= 'A' && c[1] <= 'Z') {
			c[1] = (char)(c[1] + 32);
		}
		const struct gx_font *f = s->port.sys->text;
		gx_dl_text(d, &ms->glyphs, f, c, icx - gx_text_width(f, c) / 2, icy - 14, m, icon, NULL);
	}
}

/* The top bar of the system's own screens: a dot and a name, something on the right. */
static void bar(struct gsys *s, struct gx_dl *d, const char *name, const char *right)
{
	struct menu_scratch *ms = &scratch[s->port.instance];
	const struct gx_font *sm = &glyphos_font_small;
	struct gx_move still = gx_still();
	struct gx_rr dot = {.fill = 15, .border = -1, .radius = 2, .outside = -1};
	gx_dl_round_rect(d, gx_px(40), gx_px(20), 5, 5, &dot, NULL);
	gx_dl_text(d, &ms->glyphs, sm, name, 54, 16, &still, 8, NULL);
	if (right) {
		gx_dl_text(d, &ms->glyphs, sm, right, W - 40 - gx_text_width(sm, right), 16, &still, 6, NULL);
	}
}

/*
 * The carousel: Home, the apps, Off, as tiles on a line. The one in the middle
 * is bright and named; tap and double tap slide the line, a long press opens.
 * Opening it, the tiles rise in one after the other.
 */
static void draw_menu(struct gsys *s, int64_t now, bool opening)
{
	if (!menu_ctx(s)) {
		return;
	}
	struct menu_scratch *m = &scratch[s->port.instance];
	const struct gx_font *f = s->port.sys->text, *sm = &glyphos_font_small;
	gx_glyphs_init(&m->glyphs, s->menu, GLYPH_FIRST, GLYPH_COUNT);
	struct gx_dl d;
	gx_dl_begin(&d, m->list, MENU_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);

	int n = items(s), hl = s->v.highlight, prev = opening ? hl : s->prev_highlight;
	char count[12];
	snprintf(count, sizeof count, "%d / %d", hl + 1, n);
	bar(s, &d, tr("APPS"), count);

	const int y = 50;
	struct gx_timing slide = gx_progress(400, 0); /* ease-out quad: starts at twice the mean speed, not three */
	for (int i = 0; i < n; i++) {
		int dist = i - hl;
		if (dist < -3 || dist > 3) {
			continue;
		}
		int adist = dist < 0 ? -dist : dist;
		struct gx_move mv = opening
			? gx_slide(gx_progress(380, (uint32_t)adist * 60), GX_EASE_OUT_CUBIC, 0, 22, 0, 0)
			: gx_slide(slide, GX_EASE_OUT_QUAD, (hl - prev) * ITEM_STEP, 0, 0, 0);
		uint8_t level = adist == 0 ? 15 : adist == 1 ? 5 : 2;
		int cx = W / 2 + dist * ITEM_STEP;
		tile(s, &d, i, cx, y, &mv, level, adist == 0);
		if (i == s->v.tab) { /* the tab on show: a dot over its tile */
			struct gx_rr on = {.fill = adist == 0 ? 15 : 6, .border = -1, .radius = 2, .outside = -1};
			gx_dl_round_rect(&d, gx_mx(&mv, cx - 2), gx_my(&mv, y - 11), 4, 4, &on, NULL);
		}
	}
	/* The name of the one in the middle, rising into place. */
	const char *name = item_name(s, hl);
	struct gx_move rise = gx_slide(gx_progress(300, opening ? 160 : 80), GX_EASE_OUT_CUBIC, 0, 10, 0, 0);
	gx_dl_text(&d, &m->glyphs, f, name, W / 2 - gx_text_width(f, name) / 2, y + TILE + 10, &rise, 15, NULL);

	/* How to drive it: the gestures bright, what they do dim. */
	static const char *const hint[6] = {"TAP", "NEXT", "DOUBLE", "BACK", "HOLD", "OPEN"};
	int total = 0;
	for (int k = 0; k < 6; k++) {
		total += gx_text_width(sm, tr(hint[k])) + (k % 2 ? 34 : 8);
	}
	int x = W / 2 - (total - 34) / 2;
	struct gx_move still = gx_still();
	for (int k = 0; k < 6; k++) {
		x += gx_dl_text(&d, &m->glyphs, sm, tr(hint[k]), x, 176, &still, k % 2 ? 3 : 6, NULL) + (k % 2 ? 34 : 8);
	}
	if (upload_menu(s, &d)) {
		present(s, s->menu, now);
	}
}

/* An app tab before its host has drawn anything. */
static void draw_placeholder(struct gsys *s, int64_t now)
{
	if (!menu_ctx(s)) {
		return;
	}
	struct menu_scratch *m = &scratch[s->port.instance];
	const struct gx_font *f = s->port.sys->text, *sm = &glyphos_font_small;
	gx_glyphs_init(&m->glyphs, s->menu, GLYPH_FIRST, GLYPH_COUNT);
	struct gx_dl d;
	gx_dl_begin(&d, m->list, MENU_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	/* An app this lens does not know yet (its list comes later, after a restart): no name, not
	 * whatever item has that number here ("Brightness" showed for an app). */
	bool known = s->v.tab <= s->apps;
	const char *name = known ? item_name(s, s->v.tab) : "";
	bar(s, &d, tr("APP"), NULL);
	struct gx_move rise = gx_slide(gx_progress(420, 0), GX_EASE_OUT_CUBIC, 0, 14, 0, 0);
	if (known) {
		tile(s, &d, s->v.tab, W / 2, 44, &rise, 15, true);
	}
	gx_dl_text(&d, &m->glyphs, f, name, W / 2 - gx_text_width(f, name) / 2, 122, &rise, 15, NULL);
	const char *line = tr(s->host ? "OPENING" : "NO PHONE OR COMPUTER CONNECTED");
	gx_dl_text(&d, &m->glyphs, sm, line, W / 2 - gx_text_width(sm, line) / 2, 160, &rise, 6, NULL);
	if (s->host) {
		/* Something is happening: a dot breathing after the word. */
		gx_dl_round_rect(&d, gx_px(W / 2 + gx_text_width(sm, line) / 2 + 8), gx_px(166), 4, 4,
				 &(struct gx_rr){.fill = 12, .border = -1, .radius = 2, .outside = -1},
				 &(struct gx_opts){true, gx_px(0), gx_px(0), gx_px(W),
						   gx_pingpong(900, 30000, GX_EASE_IN_OUT_QUAD, 0, H), 0, -1});
	}
	if (upload_menu(s, &d)) {
		present(s, s->menu, now);
	}
}

/*
 * The head-up calibration: two steps, the same on both lenses (the step is
 * the view's highlight). Tap records, double tap cancels.
 */
static void show_tab(struct gsys *s, int64_t now);
static void draw_bright(struct gsys *s, int64_t now);
static void screen_on(struct gsys *s, int64_t now);
static void dash_refresh(struct gsys *s, int64_t now);
static void bright_gesture(struct gsys *s, enum gesture g, int64_t now);

static void draw_calibrate(struct gsys *s, int64_t now)
{
	if (!menu_ctx(s)) {
		return;
	}
	struct menu_scratch *m = &scratch[s->port.instance];
	const struct gx_font *f = s->port.sys->text, *sm = &glyphos_font_small;
	gx_glyphs_init(&m->glyphs, s->menu, GLYPH_FIRST, GLYPH_COUNT);
	struct gx_dl d;
	gx_dl_begin(&d, m->list, MENU_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	/* The highlight: the step, or (16 + 30 + degrees) "now look up" with where the head is now: in the
	 * view, so the other lens draws the same. */
	int step = s->v.highlight >= 16 ? CAL_UP : s->v.highlight;
	int live = s->v.highlight >= 16 ? s->v.highlight - 46 : -999;
	static const char *const counter[4] = {"1 / 2", "2 / 2", "", ""};
	bar(s, &d, tr("HEAD-UP"), counter[step & 3]);
	static const char *const line1[4] = {"Look straight ahead", "Now look up", "Saved", "No motion sensor"};
	static const char *const line2[4] = {"as you do when walking", "where the dashboard should open",
					     "the dashboard opens from this angle", "nothing was changed"};
	struct gx_move rise = gx_slide(gx_progress(360, 0), GX_EASE_OUT_CUBIC, 0, 14, 0, 0);
	const char *a = tr(line1[step & 3]), *b = tr(line2[step & 3]);
	gx_dl_text(&d, &m->glyphs, f, a, W / 2 - gx_text_width(f, a) / 2, 70, &rise, 15, NULL);
	gx_dl_text(&d, &m->glyphs, sm, b, W / 2 - gx_text_width(sm, b) / 2, 110, &rise, 6, NULL);
	if (step == CAL_UP && live > -999) {
		/* Live: how far up the head is now, from "ahead". */
		char now_s[32];
		snprintf(now_s, sizeof now_s, tr("NOW %d DEGREES UP"), live);
		gx_dl_text(&d, &m->glyphs, sm, now_s, W / 2 - gx_text_width(sm, now_s) / 2, 142, &rise, 15, NULL);
		int w = live < 0 ? 0 : live > 60 ? 360 : live * 6;
		gx_dl_fill(&d, gx_px(W / 2 - 180), gx_px(162), gx_px(360), gx_px(3), 3);
		gx_dl_fill(&d, gx_px(W / 2 - 180), gx_px(162), gx_px(w), gx_px(3), 15);
	}
	if (step <= CAL_UP && live <= -999) {
		static const char *const hint[4] = {"TAP", "OK", "DOUBLE", "CANCEL"};
		int total = 0;
		for (int k = 0; k < 4; k++) {
			total += gx_text_width(sm, tr(hint[k])) + (k % 2 ? 34 : 8);
		}
		int x = W / 2 - (total - 34) / 2;
		struct gx_move still = gx_still();
		for (int k = 0; k < 4; k++) {
			x += gx_dl_text(&d, &m->glyphs, sm, tr(hint[k]), x, 176, &still, k % 2 ? 3 : 6, NULL) +
			     (k % 2 ? 34 : 8);
		}
	}
	if (upload_menu(s, &d)) {
		present(s, s->menu, now);
	}
}

void gsys_preview(struct gsys *s, int what, int value, int64_t now)
{
	if (what == GSYS_PREVIEW_CLOSE) {
		if (s->v.switcher == SW_BRIGHT || s->v.switcher == SW_CALIBRATE) {
			s->v.switcher = 0;
			s->v.changes++;
			show_tab(s, now);
		}
		return;
	}
	if (!s->v.on) {
		screen_on(s, now);
	}
	s->v.changes++;
	if (what == GSYS_PREVIEW_BRIGHT) {
		s->v.switcher = SW_BRIGHT;
		s->v.highlight = (uint8_t)(value % BRIGHT_STEPS);
		s->bright_step = s->v.highlight;
		draw_bright(s, now);
	} else {
		s->v.switcher = SW_CALIBRATE;
		s->v.highlight = (uint8_t)value;
		draw_calibrate(s, now);
	}
}

void gsys_cal_live(struct gsys *s, int degrees, int64_t now)
{
	if (!gsys_calibrating(s) || (s->v.highlight != CAL_UP && s->v.highlight < 16)) {
		return;
	}
	int h = 46 + (degrees < -30 ? -30 : degrees > 200 ? 200 : degrees);
	int d = h - s->v.highlight;
	if (s->v.highlight < 16 || d > 1 || d < -1) {
		s->v.highlight = (uint8_t)h;
		s->v.changes++;
		draw_calibrate(s, now);
	}
}

bool gsys_calibrating(const struct gsys *s)
{
	return s->v.on && s->v.switcher == SW_CALIBRATE;
}

static void calibrate_gesture(struct gsys *s, enum gesture g, int64_t now)
{
	int step = s->v.highlight >= 16 ? CAL_UP : s->v.highlight;
	if (step >= CAL_DONE || g == GESTURE_DOUBLE_TAP || g == GESTURE_LONG_PRESS) {
		s->v.switcher = 0;
		s->v.changes++;
		show_tab(s, now);
		return;
	}
	if (g != GESTURE_TAP) {
		return;
	}
	bool ok = s->port.calibrate && s->port.calibrate(s->port.user, step);
	s->v.highlight = !ok ? CAL_FAILED : step == CAL_AHEAD ? CAL_UP : CAL_DONE;
	s->v.changes++;
	draw_calibrate(s, now);
}

/*
 * Brightness: eight steps, automatic first. Tap brighter, double tap dimmer,
 * hold to close; each step applies at once (port.brightness).
 */
static void draw_bright(struct gsys *s, int64_t now)
{
	if (!menu_ctx(s)) {
		return;
	}
	struct menu_scratch *m = &scratch[s->port.instance];
	const struct gx_font *f = s->port.sys->text, *sm = &glyphos_font_small;
	gx_glyphs_init(&m->glyphs, s->menu, GLYPH_FIRST, GLYPH_COUNT);
	struct gx_dl d;
	gx_dl_begin(&d, m->list, MENU_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	int step = s->v.highlight % BRIGHT_STEPS;
	bar(s, &d, tr("BRIGHTNESS"), tr(step == 0 ? "AUTO" : "MANUAL"));
	struct gx_move still = gx_still();
	const char *big = tr(step == 0 ? "Automatic" : "Level");
	gx_dl_text(&d, &m->glyphs, f, big, W / 2 - gx_text_width(f, big) / 2, 66, &still, 15, NULL);
	/* Seven bars, rising; the ones up to the step lit; automatic: all dim. */
	const int bw = 34, gap = 12, x0 = W / 2 - (7 * bw + 6 * gap) / 2;
	for (int k = 1; k < BRIGHT_STEPS; k++) {
		int h = 8 + k * 7, x = x0 + (k - 1) * (bw + gap);
		uint8_t lv = step == 0 ? 4 : k <= step ? 15 : 3;
		gx_dl_fill(&d, gx_px(x), gx_px(150 - h), gx_px(bw), gx_px(h), lv);
	}
	static const char *const hint[6] = {"TAP", "BRIGHTER", "DOUBLE", "DIMMER", "HOLD", "DONE"};
	int total = 0;
	for (int k = 0; k < 6; k++) {
		total += gx_text_width(sm, tr(hint[k])) + (k % 2 ? 30 : 8);
	}
	int x = W / 2 - (total - 30) / 2;
	for (int k = 0; k < 6; k++) {
		x += gx_dl_text(&d, &m->glyphs, sm, tr(hint[k]), x, 178, &still, k % 2 ? 3 : 6, NULL) + (k % 2 ? 30 : 8);
	}
	if (upload_menu(s, &d)) {
		present(s, s->menu, now);
	}
}

static void bright_gesture(struct gsys *s, enum gesture g, int64_t now)
{
	int step = s->v.highlight % BRIGHT_STEPS;
	if (g == GESTURE_LONG_PRESS) {
		s->v.switcher = 0;
		s->v.changes++;
		show_tab(s, now);
		return;
	}
	if (g == GESTURE_TAP && step < BRIGHT_STEPS - 1) {
		step++;
	} else if (g == GESTURE_DOUBLE_TAP && step > 0) {
		step--;
	} else {
		return;
	}
	s->bright_step = (uint8_t)step;
	if (s->port.brightness) {
		s->port.brightness(s->port.user, step);
	}
	s->v.highlight = (uint8_t)step;
	s->v.changes++;
	draw_bright(s, now);
}

/* ── showing a tab ──────────────────────────────────────────────────────── */

/*
 * The app's frames, the same on both lenses. Both arms get the host's
 * messages, each over its own Bluetooth link, so one may have a frame the
 * other does not have yet. The leader shows a frame only once the follower
 * reported it has it too (or after FOLLOWER_WAIT_MS, so that a lost follower
 * does not freeze the leader); the follower shows the frame the leader says
 * is on show (view.app_seq), from the leader's moment.
 */
#define FOLLOWER_WAIT_MS 600

static bool app_on_show(const struct gsys *s)
{
	if (!s->app || s->app_tab != s->v.tab || s->v.tab == 0) {
		return false;
	}
	if (s->port.right) {
		return s->app_shown > 0;
	}
	/*
	 * The follower: the leader shows the app (app_seq), and we have a frame of it: ours, the
	 * newest. Not "exactly the leader's frame": a frame counted differently on the two arms (one
	 * refused, one lost) left this lens without the app for good. The leader still waits for us
	 * before it shows a new frame, so ours is at most the one coming next.
	 */
	return s->v.app_seq > 0 && s->app_count > 0;
}

/* The follower: the frame kept back goes on show (its root), if there is one. */
static void apply_root(struct gsys *s)
{
	if (s->root_pending && s->app) {
		s->app->root = s->pending_root;
		s->root_pending = false;
	}
}

/* The follower: the leader shows our newest frame (or a later one): ours may go on show. */
static bool leader_caught_up(const struct gsys *s)
{
	return (uint8_t)(s->v.app_seq - s->app_count) < 128;
}

static void show_app(struct gsys *s, int64_t now)
{
	if (s->v.on && !s->v.switcher && app_on_show(s)) {
		present(s, s->app, now);
	}
}

/* The leader: show the newest frame if the follower has it too. */
static void leader_try(struct gsys *s, int64_t now)
{
	if (!s->port.right || s->app_count == s->app_shown || s->app_tab == 0) {
		return;
	}
	bool peer_has = s->peer_tab == s->app_tab && (uint8_t)(s->peer_count - s->app_count) < 128;
	if (!s->port.paired || peer_has || now - s->waiting_since >= FOLLOWER_WAIT_MS) {
		s->app_shown = s->app_count;
		if (s->v.tab == s->app_tab) {
			s->v.app_seq = s->app_shown;
			s->v.changes++;
			show_app(s, now);
		}
	}
}

void gsys_peer(struct gsys *s, uint8_t tab, uint8_t count, int64_t now)
{
	s->peer_tab = tab;
	s->peer_count = count;
	leader_try(s, now);
}

/* L2_BEGIN: the host starts drawing a tab afresh: what the last app left goes. */
static void begin_app(struct gsys *s, uint8_t tab, int64_t now)
{
	if (!s->app) {
		s->app = new_ctx(s->port.right, 64 * 1024);
	} else {
		gx_reset(s->app);
		gx_init(s->app, W, H, NULL, 64 * 1024);
		s->app->lens = s->port.right;
	}
	bool was_showing = s->showing == s->app;
	s->app_tab = tab;
	s->app_count = s->app_shown = 0;
	s->root_pending = false;
	if (s->port.right) {
		s->v.app_seq = 0;
		s->v.changes++;
	} else if (s->port.report) {
		s->port.report(s->port.user, tab, 0);
	}
	if (was_showing && s->v.on && s->v.tab == tab && !s->v.switcher) {
		draw_placeholder(s, now);
	}
}

static void show_tab(struct gsys *s, int64_t now)
{
	if (s->v.tab != 0) {
		release_home(s);
	}
	if (s->v.tab == 0) {
		open_home(s, now, s->v.page);
	} else if (app_on_show(s)) {
		present(s, s->app, now);
	} else {
		draw_placeholder(s, now);
	}
}

static void hold(struct gsys *s, bool on);

static void select_tab(struct gsys *s, uint8_t tab, int64_t now)
{
	hold(s, false);
	s->app_holding = false;
	if (s->port.right && tab > s->apps) { /* the leader knows the apps; the follower shows what it shows */
		tab = 0;
	}
	bool changed = tab != s->v.tab;
	s->v.tab = tab;
	if (s->port.right) {
		/* What the follower is told is on show: the app's frame, once the host drew this tab. */
		s->v.app_seq = s->app_tab == tab ? s->app_shown : 0;
	}
	if (changed && s->port.right) {
		send2(s, L2_TAB, tab);
	}
	show_tab(s, now);
}

static void screen_on(struct gsys *s, int64_t now)
{
	if (s->v.on) {
		return;
	}
	s->v.on = 1;
	s->v.switcher = 0;
	s->closing = false;
	show_tab(s, now);
	s->fade_at = s->presented_at;
}

/* The screen fades out over what it showed, then goes black (gsys_frame). */
static void screen_off(struct gsys *s, int64_t now)
{
	hold(s, false);
	s->v.on = 0;
	s->v.switcher = 0;
	s->v.at = (uint32_t)now;
	s->fade_at = now;
	s->closing = s->showing != NULL;
	if (!s->closing) {
		release_home(s);
	}
	s->animating = true;
}

static void closed(struct gsys *s)
{
	s->closing = false;
	s->showing = NULL;
	release_home(s);
}

/* ── inputs ─────────────────────────────────────────────────────────────── */

void gsys_init(struct gsys *s, const struct gsys_port *port)
{
	memset(s, 0, sizeof *s);
	s->port = *port;
}

void gsys_head(struct gsys *s, bool up, int64_t now)
{
	if (gsys_calibrating(s)) {
		return; /* the head moves on purpose: the screen stays */
	}
	if (s->port.right) {
		send2(s, L2_HEAD, up);
	}
	if (up) {
		screen_on(s, now);
	} else if (s->v.tab == 0 || s->v.switcher) {
		screen_off(s, now);
	}
	/* In an app the screen stays when the head goes down: you are using it. The left bar held
	 * 3 s goes to the Dashboard, which follows the head again. */
}

void gsys_screen(struct gsys *s, bool on, int64_t now)
{
	if (on) {
		screen_on(s, now);
	} else {
		screen_off(s, now);
	}
}

static void hold(struct gsys *s, bool on)
{
	if (s->holding == on) {
		return;
	}
	s->holding = on;
	if (s->port.listen) {
		s->port.listen(s->port.user, on);
	}
	if (s->port.right) {
		send2(s, L2_INPUT, on ? 3 : 4);
	}
}

/*
 * The right touch bar held 3 s: the assistant, listening while the bar is held (from anywhere:
 * an app, the carousel, the Dashboard). Its tab is the app called "Assistant"; without one, home.
 */
void gsys_assist(struct gsys *s, int64_t now)
{
	s->menu_armed = false;
	if (s->home_block || s->holding || s->v.switcher == SW_CALIBRATE || s->v.switcher == SW_BRIGHT) {
		return; /* already talking */
	}
	if (!s->v.on) {
		screen_on(s, now);
	}
	int tab = 0;
	for (int i = 0; i < s->apps; i++) {
		if (tr_any(s->names[i], "Assistant")) {
			tab = i + 1;
		}
	}
	s->v.switcher = 0;
	if (s->v.tab != tab) {
		select_tab(s, (uint8_t)tab, now);
	} else {
		show_tab(s, now);
	}
	if (tab) {
		hold(s, true); /* the microphone, and "hold" to the app: it listens until the bar is let go */
	}
}

/*
 * The pages, one after the other: the Dashboard, Status, then each app. The left bar turns them
 * (tap: the next, double tap: the one before); the right bar is the page's own.
 */
static void turn_page(struct gsys *s, int dir, int64_t now)
{
	int total = SHELL_PAGES + s->apps;
	int pos = s->v.tab == 0 ? s->v.page : SHELL_PAGES + s->v.tab - 1;
	int to = ((pos + dir) % total + total) % total;
	hold(s, false);
	s->v.switcher = 0;
	if (to < SHELL_PAGES) {
		if (s->v.tab == 0 && s->home && s->showing == s->home) {
			use_shell(s);
			if (shell_turn(to, dir)) {
				present(s, s->home, now);
			}
			s->v.page = (uint8_t)shell_page();
			s->v.highlight = 0;
			s->v.changes++;
			return;
		}
		s->v.page = (uint8_t)to;
		s->v.highlight = 0;
		select_tab(s, 0, now);
		return;
	}
	select_tab(s, (uint8_t)(to - SHELL_PAGES + 1), now);
}

/* Status's quick settings: brightness, head-up, off (the right bar: tap the next, hold opens). */
#define STATUS_CHOICES 3
static void status_open(struct gsys *s, int64_t now)
{
	switch (s->v.highlight % STATUS_CHOICES) {
	case 0:
		s->v.switcher = SW_BRIGHT;
		s->v.highlight = s->bright_step;
		s->v.changes++;
		draw_bright(s, now);
		break;
	case 1:
		s->v.switcher = SW_CALIBRATE;
		s->v.highlight = CAL_AHEAD;
		s->v.changes++;
		draw_calibrate(s, now);
		break;
	default:
		s->v.highlight = 0;
		screen_off(s, now);
		break;
	}
}

static void status_choose(struct gsys *s, int dir, int64_t now)
{
	s->v.highlight = (uint8_t)((s->v.highlight + STATUS_CHOICES + dir) % STATUS_CHOICES);
	s->v.changes++;
	use_shell(s);
	shell_set_choice(s->v.highlight);
	if (s->home && s->showing == s->home && shell_redraw()) {
		present(s, s->home, now);
	}
}

void gsys_gesture(struct gsys *s, enum gesture g, int64_t now)
{
	gsys_gesture_arm(s, g, false, now);
}

void gsys_gesture_arm(struct gsys *s, enum gesture g, bool left, int64_t now)
{
	if (g == GESTURE_HOME) {
		/* The left bar held 3 s: the Dashboard, from anywhere. (The right one's: the assistant.) */
		s->menu_armed = false;
		if (s->home_block || !s->v.on || s->v.switcher == SW_CALIBRATE || s->v.switcher == SW_BRIGHT) {
			return;
		}
		/* Talking (holding the right bar while the assistant listens): no reason to leave. */
		if (s->holding) {
			return;
		}
		s->v.switcher = 0;
		s->v.page = 0;
		s->v.highlight = 0;
		s->v.tab = 0xff; /* shown afresh */
		select_tab(s, 0, now);
		return;
	}
	if (g == GESTURE_RELEASE) {
		s->home_block = false;
		s->menu_let_go = true;
		if (left) {
			return;
		}
		if (s->holding) {
			hold(s, false); /* the end of a hold to talk */
		} else if (s->app_holding) {
			s->app_holding = false;
			send2(s, L2_INPUT, (uint8_t)GESTURE_RELEASE); /* an app's hold, let go */
		}
		return;
	}
	if (g == GESTURE_NONE) {
		return;
	}
	if (!s->v.on) {
		screen_on(s, now); /* any gesture wakes the screen */
		return;
	}
	if (s->v.switcher == SW_CALIBRATE) {
		calibrate_gesture(s, g, now);
		return;
	}
	if (s->v.switcher == SW_BRIGHT) {
		bright_gesture(s, g, now);
		return;
	}
	if (s->v.switcher) { /* the carousel (no more): closed */
		s->v.switcher = 0;
		s->v.changes++;
		show_tab(s, now);
		return;
	}
	if (left) {
		/* The left bar: the pages. A long press there is the start of a hold home (3 s). */
		if (g == GESTURE_TAP || g == GESTURE_DOUBLE_TAP) {
			turn_page(s, g == GESTURE_TAP ? 1 : -1, now);
		}
		return;
	}
	if (s->v.tab == 0) {
		if (s->v.page == 1) { /* Status: its quick settings */
			if (g == GESTURE_LONG_PRESS) {
				status_open(s, now);
			} else {
				status_choose(s, g == GESTURE_TAP ? 1 : -1, now);
			}
			return;
		}
		/* The Dashboard: the right bar turns the pages too (nothing else to do there). */
		if (g == GESTURE_TAP || g == GESTURE_DOUBLE_TAP) {
			turn_page(s, g == GESTURE_TAP ? 1 : -1, now);
		}
		return;
	}
	/* An app: the right bar is all its own. An app that talks: held, the microphone on. */
	bool talks = s->app_tab == s->v.tab && (s->app_flags & 1);
	if (g == GESTURE_LONG_PRESS) {
		if (talks) {
			hold(s, true);
		} else if (s->port.right && !s->app_holding) {
			s->app_holding = true;
			send2(s, L2_INPUT, (uint8_t)GESTURE_LONG_PRESS);
		}
		return;
	}
	if (s->port.right) {
		send2(s, L2_INPUT, (uint8_t)g);
	}
}

bool gsys_host_message(struct gsys *s, const uint8_t *m, size_t len, int64_t now)
{
	if (!len) {
		return false;
	}
	switch (m[0]) {
	case L2_HELLO: {
		s->host = true;
		uint8_t r[64] = {L2_HELLO_GLASSES, LINK_V2_VERSION, s->port.right, W & 255, W >> 8, H & 255, H >> 8};
		size_t n = 7;
		const char *ver = GLYPHOS_VERSION;
		while (*ver && n < sizeof r) {
			r[n++] = (uint8_t)*ver++;
		}
		if (s->port.right) {
			send(s, r, n);
			send2(s, L2_TAB, s->v.tab);
		}
		if (s->v.on && s->v.tab && !app_on_show(s) && !s->v.switcher) {
			draw_placeholder(s, now);
		}
		return true;
	}
	case L2_TABS: {
		size_t at = 2;
		uint8_t count = len > 1 ? m[1] : 0;
		s->apps = 0;
		for (uint8_t i = 0; i < count && s->apps < GSYS_MAX_APPS && at < len; i++) {
			uint8_t n = m[at++];
			if (at + n > len) {
				break;
			}
			size_t k = n > GSYS_NAME_MAX ? GSYS_NAME_MAX : n;
			memcpy(s->names[s->apps], m + at, k);
			s->names[s->apps][k] = 0;
			s->apps++;
			at += n;
		}
		if (s->v.tab > s->apps) {
			select_tab(s, 0, now);
		} else if (s->v.on && s->v.switcher) {
			s->prev_highlight = s->v.highlight;
			draw_menu(s, now, false);
		}
		return true;
	}
	case L2_LANG:
		/* [language]: glyphOS's own screens in it (lang.h); the firmware keeps it. */
		if (len >= 2) {
			gsys_language(s, m[1], now);
		}
		return true;
	case L2_TIME:
		if (len >= 5 && s->port.set_time) {
			s->port.set_time(s->port.user, (uint32_t)m[1] | (uint32_t)m[2] << 8 | (uint32_t)m[3] << 16 |
								(uint32_t)m[4] << 24);
		}
		return true;
	case L2_DASH: {
		/* [section] [total] [count] { [len] [text] } */
		if (len < 4 || m[1] >= DASH_SECTIONS) {
			return false;
		}
		uint8_t sec = m[1];
		s->dash.total[sec] = m[2];
		s->dash.count[sec] = 0;
		size_t at = 4;
		for (uint8_t i = 0; i < m[3] && s->dash.count[sec] < DASH_LINES && at < len; i++) {
			uint8_t n = m[at++];
			if (at + n > len) {
				break;
			}
			size_t k = n > DASH_TEXT ? DASH_TEXT : n;
			char *line = s->dash.line[sec][s->dash.count[sec]++];
			for (size_t j = 0; j < k; j++) {
				uint8_t c = m[at + j];
				line[j] = (char)(c >= 32 && c < 127 ? c : '?');
			}
			line[k] = 0;
			at += n;
		}
		/* On show: the new lines at once (both lenses get the message), also while the ticker
		 * scrolls (it never stops "animating": the Dashboard waited for the head to go down and
		 * up again); not in the middle of a page turn: then, right after it. */
		s->dash_dirty = true;
		dash_refresh(s, now);
		return true;
	}
	case L2_BADGE:
		if (len >= 6) {
			uint32_t left = (uint32_t)m[1] | (uint32_t)m[2] << 8 | (uint32_t)m[3] << 16 | (uint32_t)m[4] << 24;
			s->badge_running = m[5] != 0;
			s->badge_left = left * 1000u;
			s->badge_end = left ? now + (int64_t)left * 1000 : m[5] == 2 ? now : 0; /* 2: rang, blinking */
			s->badge_drawn = -2; /* draw it again */
			if (!left && s->showing) {
				s->animating = true; /* gone: the next frame is drawn whole, without it */
			}
		}
		return true;
	case L2_SELECT:
		/* The leader decides (the follower gets it too, but shows what the leader shows).
		 * [tab] [1: and the screen on, e.g. a timer that rang] */
		if (len >= 2 && s->port.right) {
			/* Always with the screen on: opened from the phone with the screen off, the right
			 * lens drew it while the view said "off", and the left lens (and the app's) showed
			 * nothing. */
			s->v.switcher = 0;
			select_tab(s, m[1], now);
			screen_on(s, now);
		}
		return true;
	case L2_BEGIN:
		if (len >= 2 && m[1] != 0) {
			begin_app(s, m[1], now);
			s->app_flags = len >= 3 ? m[2] : 0;
		}
		return true;
	default:
		break;
	}
	/* The draw protocol, for the app tab. */
	if (!s->app) {
		return false;
	}
	/* The follower keeps a new frame's root back until the leader shows that frame (below). */
	if (!s->port.right && (m[0] & 127) == 27 && len >= 3 && s->app_tab) {
		apply_root(s); /* an older one still waiting: it goes now, this one waits */
		s->pending_root = (uint16_t)(m[1] | m[2] << 8);
		s->root_pending = true;
		s->pending_at = now;
		return true;
	}
	bool ok = gx_apply(s->app, m, len);
	if (ok && (m[0] & 127) == 28 && s->app_tab) {
		s->app_count++;
		if (s->port.right) {
			if ((uint8_t)(s->app_count - s->app_shown) == 1) { /* the wait starts with the first frame not shown */
				s->waiting_since = now;
			}
			leader_try(s, now);
		} else {
			if (s->port.report) {
				s->port.report(s->port.user, s->app_tab, s->app_count);
			}
			/* The leader already shows this frame (it did not wait for us): on show now, from the
			 * leader's moment. Otherwise it waits for the leader's word (gsys_follow). */
			if (leader_caught_up(s)) {
				apply_root(s);
				if (s->v.app_seq && s->v.tab == s->app_tab && s->v.on && !s->v.switcher) {
					uint32_t leader = s->v.at;
					show_app(s, now);
					s->v.at = leader;
					int64_t at = widen(leader, now);
					s->presented_at = at > now + 250 ? now : at;
				}
			}
		}
	}
	return ok;
}

static void dash_refresh(struct gsys *s, int64_t now)
{
	if (!s->dash_dirty) {
		return;
	}
	if (!(s->v.on && s->v.tab == 0 && s->showing == s->home && s->home && !s->v.switcher)) {
		s->dash_dirty = false; /* not on show: drawn fresh when it comes */
		return;
	}
	if (now - s->presented_at < 700 && s->animating) {
		return; /* a page turn: right after it */
	}
	s->dash_dirty = false;
	use_shell(s);
	if (shell_redraw()) {
		present(s, s->home, now);
	}
}

void gsys_language(struct gsys *s, uint8_t lang, int64_t now)
{
	if (lang >= LANG_COUNT || lang == shell_lang) {
		return;
	}
	shell_lang = lang;
	if (s->port.set_lang) {
		s->port.set_lang(s->port.user, lang);
	}
	s->dash_dirty = true;
	dash_refresh(s, now);
}

struct gsys_view gsys_view(const struct gsys *s)
{
	return s->v;
}

static void follow(struct gsys *s, const struct gsys_view *v, int64_t now)
{
	if (!v->on) {
		if (s->v.on) {
			screen_off(s, now);
		}
		s->v = *v;
		return;
	}
	bool was_on = s->v.on;
	if (v->switcher == SW_CALIBRATE || v->switcher == SW_BRIGHT) {
		bool fresh = s->v.switcher != v->switcher || s->v.highlight != v->highlight || !was_on;
		s->v = *v;
		if (fresh) {
			if (v->switcher == SW_CALIBRATE) {
				draw_calibrate(s, now);
			} else {
				draw_bright(s, now);
			}
		}
		return;
	}
	if (v->switcher) {
		bool opening = s->v.switcher != SW_MENU;
		s->prev_highlight = opening ? v->highlight : s->v.highlight;
		s->v = *v;
		draw_menu(s, now, opening);
		return;
	}
	if (!was_on || s->v.switcher || v->tab != s->v.tab) {
		if ((s->v.switcher == SW_CALIBRATE || s->v.switcher == SW_BRIGHT) && v->tab == s->v.tab && was_on) {
			s->v = *v;
			show_tab(s, now);
			return;
		}
		uint8_t tab = v->tab;
		s->v = *v;
		s->v.tab = 0xff; /* forces the tab to be shown afresh */
		select_tab(s, tab, now);
		return;
	}
	if (v->tab == 0 && s->home) {
		use_shell(s);
		shell_set_choice(v->page == 1 ? v->highlight : 0);
		if (v->page != s->v.page) {
			int dir = (v->page - s->v.page + SHELL_PAGES) % SHELL_PAGES == 1 ? 1 : -1;
			if (shell_turn(v->page, dir)) {
				present(s, s->home, now);
			}
		} else if (v->changes != s->v.changes && s->showing == s->home && shell_redraw()) {
			present(s, s->home, now); /* the right lens refreshed its page: so do we */
		}
	}
	s->v = *v;
}

void gsys_follow(struct gsys *s, const struct gsys_view *v, int64_t now)
{
	uint32_t before = s->v.at;
	uint8_t seq_before = s->v.app_seq;
	bool was_on = s->v.on;
	bool was_app = s->showing == s->app && s->app;
	follow(s, v, now);
	s->v.at = v->at;
	(void)was_app;
	if (!s->port.right && s->root_pending && leader_caught_up(s)) {
		apply_root(s); /* the leader shows the frame we kept back */
		seq_before = (uint8_t)(v->app_seq - 1);
	}
	if (v->on && v->tab && !v->switcher && v->app_seq != seq_before && app_on_show(s)) {
		present(s, s->app, now); /* the leader shows a new frame of the app: so do we */
		s->v.at = v->at;
		before = v->at + 1; /* below: from the leader's moment */
	}
	if (v->at == before) {
		return;
	}
	/* The leader's moment, not ours: the same frame on both lenses (a moment just ahead: both
	 * start it then; late, we catch up). */
	int64_t at = widen(v->at, now);
	if (at > now + 250) {
		at = now; /* a moment too far ahead: the clocks disagree, not a wait */
	}
	if (s->v.on && s->showing) {
		s->presented_at = at;
	}
	if (s->v.on != was_on) {
		s->fade_at = at;
	}
}

/* ── frames ─────────────────────────────────────────────────────────────── */

/* Every pixel's level times `level` (0..1), the picture moved down by `dy` rows. */
static void fade(uint8_t *fb, float level, int dy)
{
	int l = (int)(level * 16 + 0.5f);
	uint8_t lut[256];
	for (int b = 0; b < 256; b++) {
		int hi = ((b >> 4) * l + 8) >> 4, lo = ((b & 15) * l + 8) >> 4;
		lut[b] = (uint8_t)(hi << 4 | lo);
	}
	const int stride = W / 2;
	if (dy > 0) {
		memmove(fb + dy * stride, fb, (size_t)(H - dy) * stride);
		memset(fb, 0, (size_t)dy * stride);
	}
	for (int i = 0; i < stride * H; i++) {
		fb[i] = lut[fb[i]];
	}
}

bool gsys_frame(struct gsys *s, int64_t now, uint8_t *fb, bool *moving)
{
	*moving = false;
	dash_refresh(s, now);
	/* The follower: an app frame the leader shows and we have, not on show (a message that came
	 * in a different order): on show now. */
	if (!s->port.right && s->v.on && !s->v.switcher && !s->closing && s->showing != s->app && app_on_show(s)) {
		present(s, s->app, now);
	}
	if (s->port.right && s->app_count != s->app_shown) {
		leader_try(s, now); /* a frame waiting for the follower: not for ever */
	}
	if (!s->port.right && s->root_pending && now - s->pending_at > FOLLOWER_WAIT_MS) {
		apply_root(s); /* the leader never said: the counts went apart; ours, rather than stuck */
		if (s->v.on && !s->v.switcher && app_on_show(s)) {
			present(s, s->app, now);
		}
	}
	/* The right lens refreshes Home (the time, the numbers, the ticker); the left one follows it. */
	if (s->port.right && s->showing == s->home && s->home && !s->animating) {
		use_shell(s);
	}
	if (s->port.right && s->showing == s->home && s->home && !s->animating && !s->closing &&
	    (now - s->ticked >= 1000 || shell_wants_tick())) {
		s->ticked = now;
		use_shell(s);
		if (shell_tick()) {
			present(s, s->home, now);
			s->v.changes++;
		}
	}
	if (!s->animating) {
		return false;
	}
	if (!s->showing) {
		memset(fb, 0, (size_t)W / 2 * H);
		s->animating = false;
		return true;
	}
	/*
	 * Not yet: what is on show changes at its moment, on both lenses at once (the leader chose a
	 * moment just ahead, the follower waits for the same one). Until then the panel keeps the
	 * picture it has: the new one never shows on one lens first.
	 */
	if (now < s->presented_at && !s->closing) {
		*moving = true;
		return false;
	}
	if (s->showing == s->home) {
		use_shell(s);
	}
	int64_t since = now - s->presented_at;
	bool m = gx_frame(s->showing, (double)(since > 0 ? since : 0), fb);
	if (s->showing->refused) {
		*moving = false;
		s->animating = false;
		if (s->closing) {
			/* Going off: off, whatever the list. */
			closed(s);
			memset(fb, 0, (size_t)W / 2 * H);
			return true;
		}
		/* A list the core refused draws nothing: keep the picture on the panel, not black. */
		return false;
	}
	/* Coming on: brightening and rising into place; going off: dimming and sinking. */
	int64_t t = now - s->fade_at;
	if (s->closing || (s->v.on && t >= 0 && t < FADE_MS)) {
		float k = t < 0 ? 0 : t >= FADE_MS ? 1 : (float)t / FADE_MS;
		float e = 1 - (1 - k) * (1 - k) * (1 - k); /* ease out */
		float level = s->closing ? 1 - e : e;
		fade(fb, level, s->closing ? (int)(e * 10) : (int)((1 - e) * 10));
		if (s->closing && t >= FADE_MS) {
			closed(s);
			memset(fb, 0, (size_t)W / 2 * H);
			s->animating = false;
			*moving = false;
			return true;
		}
		m = true;
	}
	s->animating = m;
	*moving = m;
	return true;
}

bool gsys_animating(const struct gsys *s)
{
	return s->animating;
}

/* ── the timer's badge ──────────────────────────────────────────────────── */

/* Digits and ':' in 5 x 7 (a row a byte, the high 5 bits), drawn 2 x: 10 x 14 px. */
static const uint8_t badge_font[11][7] = {
	{0x70, 0x88, 0x98, 0xA8, 0xC8, 0x88, 0x70}, {0x20, 0x60, 0x20, 0x20, 0x20, 0x20, 0x70},
	{0x70, 0x88, 0x08, 0x10, 0x20, 0x40, 0xF8}, {0xF8, 0x10, 0x20, 0x10, 0x08, 0x88, 0x70},
	{0x10, 0x30, 0x50, 0x90, 0xF8, 0x10, 0x10}, {0xF8, 0x80, 0xF0, 0x08, 0x08, 0x88, 0x70},
	{0x30, 0x40, 0x80, 0xF0, 0x88, 0x88, 0x70}, {0xF8, 0x08, 0x10, 0x20, 0x40, 0x40, 0x40},
	{0x70, 0x88, 0x88, 0x70, 0x88, 0x88, 0x70}, {0x70, 0x88, 0x88, 0x78, 0x08, 0x10, 0x60},
	{0x00, 0x60, 0x60, 0x00, 0x60, 0x60, 0x00},
};

static void badge_px(uint8_t *fb, int x, int y, uint8_t level)
{
	if (x < 0 || x >= W || y < 0 || y >= H) {
		return;
	}
	uint8_t *b = fb + y * (W / 2) + x / 2;
	*b = (x & 1) ? (uint8_t)((*b & 0xF0) | level) : (uint8_t)((*b & 0x0F) | level << 4);
}

bool gsys_overlay(struct gsys *s, int64_t now, uint8_t *fb, bool drew)
{
	if (!s->badge_end && !s->badge_left) {
		if (s->badge_drawn != -1 && s->badge_drawn != 0) {
			s->badge_drawn = -1;
			return false; /* the next frame clears it */
		}
		return false;
	}
	if (!s->v.on || s->closing || !s->showing) {
		return false;
	}
	int64_t left = s->badge_running ? s->badge_end - now : (int64_t)s->badge_left;
	int sec = left > 0 ? (int)((left + 999) / 1000) : 0;
	if (!drew && sec == s->badge_drawn) {
		return false;
	}
	s->badge_drawn = sec;
	char t[12];
	int n = snprintf(t, sizeof t, sec >= 3600 ? "%d:%02d:%02d" : "%02d:%02d", sec >= 3600 ? sec / 3600 : sec / 60,
			 sec >= 3600 ? sec / 60 % 60 : sec % 60, sec % 60);
	/* Top centre, a stopwatch and the time, over a black box; done: it blinks. */
	const int cw = 12, iw = 18, x0 = W / 2 - (n * cw + iw) / 2 + iw, y0 = 6;
	for (int y = y0 - 4; y < y0 + 17; y++) {
		for (int x = x0 - iw - 8; x < x0 + n * cw + 6; x++) {
			badge_px(fb, x, y, 0);
		}
	}
	uint8_t level = sec == 0 ? ((now / 500) % 2 ? 15 : 4) : s->badge_running ? 13 : 6;
	/* The stopwatch: a ring (r 6), its button on top, a hand. */
	const int cx = x0 - iw + 6, cy = y0 + 8;
	for (int y = cy - 7; y <= cy + 7; y++) {
		for (int x = cx - 7; x <= cx + 7; x++) {
			int d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
			if (d >= 25 && d <= 44) {
				badge_px(fb, x, y, level);
			}
		}
	}
	for (int x = cx - 2; x <= cx + 2; x++) {
		badge_px(fb, x, cy - 9, level);
	}
	badge_px(fb, cx, cy - 8, level);
	for (int y = cy - 4; y <= cy; y++) {
		badge_px(fb, cx, y, level);
	}
	badge_px(fb, cx + 1, cy, level);
	badge_px(fb, cx + 2, cy, level);
	for (int i = 0; i < n; i++) {
		int g = t[i] == ':' ? 10 : t[i] - '0';
		if (g < 0 || g > 10) {
			continue;
		}
		for (int r = 0; r < 7; r++) {
			for (int c = 0; c < 5; c++) {
				if (badge_font[g][r] & (0x80 >> c)) {
					for (int dy = 0; dy < 2; dy++) {
						for (int dx = 0; dx < 2; dx++) {
							badge_px(fb, x0 + i * cw + c * 2 + dx, y0 + r * 2 + dy, level);
						}
					}
				}
			}
		}
	}
	if (sec == 0) {
		s->badge_drawn = -3 - (int)((now / 500) % 2); /* blinking: drawn again each half second */
	}
	return true;
}
