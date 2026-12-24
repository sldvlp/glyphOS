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

/* Pages for the apps after Status: none. Two pages, the Dashboard and Status; the apps open by
 * Juno ("apri il meteo"), or from the phone. */
/* A page for each app after the Dashboard and Status (a tap the next page, a double tap opens it). */
/*
 * The apps among the pages: only while the glyphOS app answers on the phone (they run there: with
 * it closed, or the phone away, they could not open). (The left lens hears it from the right.)
 */
static int app_pages_now(const struct gsys *s)
{
	const struct glyphos_sys *y = s->port.sys;
	bool up = !y || (y->app ? y->app() : !y->phone || y->phone());
	return up ? (int)s->app_pages : 0;
}
#define APP_PAGES app_pages_now(s)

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
	shell_set_apps(APP_PAGES, &s->names[0][0], GSYS_NAME_MAX + 1);
	/* Status's quick setting, from the view (both lenses alike: the leader's was left as it was). */
	shell_set_choice(s->v.tab == 0 && s->v.page == 1 && !s->v.switcher ? s->v.highlight : 0);
	glyphos_list_buf = s->home_list;
}

static bool open_home(struct gsys *s, int64_t now, int page)
{
	if (!s->home) {
		s->home = new_ctx(s->port.right, 64 * 1024);
		s->home_list = gx_alloc(GLYPHOS_LIST_CAP);
		if (!s->home || !s->home_list) {
			/* Not both: neither (a context without its list buffer drew through a null pointer). */
			if (s->home) {
				gx_reset(s->home);
				gx_free(s->home);
			}
			gx_free(s->home_list);
			s->home = NULL;
			s->home_list = NULL;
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
		/* The app's memory back first: Home's is the largest, and the app draws afresh when it
		 * opens again (the phone starts it over, L2_BEGIN). */
		if (s->app) {
			if (s->showing == s->app) {
				s->showing = NULL;
			}
			gx_reset(s->app);
			gx_free(s->app);
			s->app = NULL;
			s->app_tab = 0;
			s->app_count = s->app_shown = 0;
			s->root_pending = false;
		}
		if (!open_home(s, now, s->v.page)) {
			draw_placeholder(s, now);
		}
	} else if (app_on_show(s)) {
		present(s, s->app, now);
	} else {
		draw_placeholder(s, now);
	}
}

static void hold(struct gsys *s, bool on);
static void juno_listen(struct gsys *s, bool on, bool left);
static int juno_height(const struct gsys *s);
static void go_back(struct gsys *s, int64_t now);
static void go_back_to_page(struct gsys *s, int64_t now);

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
	if (s->v.on || s->docked) {
		return; /* in the case, charging: the screen stays off, whatever asks */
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
	s->pages_were = -1;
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
	} else if ((s->v.tab == 0 || s->v.switcher) && !s->juno) {
		screen_off(s, now); /* not with Juno's panel up (the left lens went off, the right stayed) */
	}
	/* In an app the screen stays when the head goes down: you are using it. The left bar held
	 * 3 s goes to the Dashboard, which follows the head again. */
}

void gsys_dock(struct gsys *s, bool docked, int64_t now)
{
	s->docked = docked;
	if (docked && s->v.on) {
		screen_off(s, now);
	}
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
 * Juno, listening while the right bar is held (from anywhere: an app, a page, the Dashboard): the
 * microphone on, and the host told (6; 7 when let go). Juno answers over what is on show.
 */
static void juno_listen(struct gsys *s, bool on, bool left)
{
	if (s->juno_hold == on) {
		return;
	}
	s->juno_hold = on;
	s->holding = on;
	if (on) {
		s->hold_left = left; /* the bar that holds: its letting go ends it */
	}
	/*
	 * The microphone on at once; let go, it stays on for the host to close (L2_MIC 0) once the last
	 * words are in: turned off here, the end of the sentence was lost (and, hands free, the host
	 * turning it on again lost the start). Not for ever: 30 s at most (gsys_frame).
	 */
	s->juno_mic_open = !on;
	s->juno_mic_at = 0;
	if (on) {
		s->juno_asked = true; /* the host answers at once (Juno listening); if not, gsys_frame */
		s->juno_ask_at = 0;
	} else if (s->juno_local) {
		s->juno_let_go = true;
	}
	/* The host first (6: a new listening), then the sound: its first pieces are Juno's. */
	if (s->port.right) {
		send2(s, L2_INPUT, on ? 6 : 7);
	}
	if (s->port.listen && on) {
		s->port.listen(s->port.user, true);
	}
}

/* Back: an app to its page; the pages to the Dashboard. */
static void go_back(struct gsys *s, int64_t now)
{
	s->app_holding = false;
	s->v.switcher = 0;
	s->v.highlight = 0;
	s->v.page = 0; /* the apps have no page: back is the Dashboard */
	s->v.tab = 0xff; /* shown afresh */
	select_tab(s, 0, now);
}

/* Out of an app, to its page among the pages (a double tap in the app). */
static void go_back_to_page(struct gsys *s, int64_t now)
{
	uint8_t tab = s->v.tab;
	s->app_holding = false;
	s->v.switcher = 0;
	s->v.highlight = 0;
	s->v.page = tab && tab <= s->apps ? (uint8_t)(SHELL_PAGES + tab - 1) : 0;
	select_tab(s, 0, now);
}

/* The right touch bar held 3 s (the screen was off at the long press): Juno, listening. */
void gsys_assist(struct gsys *s, int64_t now)
{
	s->menu_armed = false;
	if (s->home_block || s->holding || s->v.switcher == SW_CALIBRATE || s->v.switcher == SW_BRIGHT) {
		return; /* already listening */
	}
	if (!s->v.on) {
		screen_on(s, now);
	}
	juno_listen(s, true, false);
}

/*
 * The pages, one after the other: the Dashboard, Status, then a page for each app (its tile and a
 * glance at it; held, it opens). Tap: the next, double tap: the one before. In an app, the left
 * bar goes back to the app's page.
 */
static void turn_page(struct gsys *s, int dir, int64_t now)
{
	hold(s, false);
	s->v.switcher = 0;
	s->v.highlight = 0;
	if (s->v.tab != 0) { /* out of the app, to its page */
		s->v.page = 0; /* the apps have no page of their own: the Dashboard */
		select_tab(s, 0, now);
		return;
	}
	if (s->home && s->showing == s->home) {
		use_shell(s);
		int total = SHELL_PAGES + APP_PAGES; /* the Dashboard, Status, a page for each app */
		int to = ((s->v.page + dir) % total + total) % total;
		/* The page slides the way the marks under it move: to a later page from the right, to an
		 * earlier one from the left (round from the last to the first: back, from the left). */
		if (shell_turn(to, to > s->v.page ? 1 : -1)) {
			present(s, s->home, now);
		}
		s->v.page = (uint8_t)shell_page();
		s->v.changes++;
		return;
	}
	show_tab(s, now);
}

/* An app's page held: the app. */
static bool open_app_page(struct gsys *s, int64_t now)
{
	if (s->v.tab != 0 || s->v.page < SHELL_PAGES || s->v.page >= SHELL_PAGES + APP_PAGES) {
		return false;
	}
	select_tab(s, (uint8_t)(s->v.page - SHELL_PAGES + 1), now);
	return true;
}

/* Status's quick settings: brightness, head-up, off (the right bar: tap the next, double tap opens). */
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
		/*
		 * The left bar held 3 s: as held (go_back), unless that same press already went back.
		 * Not while Juno listens. (The right bar's: Juno, gsys_assist.)
		 */
		s->menu_armed = false;
		if (s->home_block || s->holding || !s->v.on || s->v.switcher == SW_CALIBRATE || s->v.switcher == SW_BRIGHT) {
			return;
		}
		go_back(s, now);
		return;
	}
	if (g == GESTURE_RELEASE) {
		s->home_block = false;
		s->menu_let_go = true;
		if (s->juno_hold) {
			if (left == s->hold_left) {
				juno_listen(s, false, left); /* Juno: what was said, to the host */
			}
			return;
		}
		if (left != s->hold_left && (s->holding || s->app_holding)) {
			return; /* the other bar let go, not the one holding */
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
	/* A call rings: the left bar held refuses it (the host tells the iPhone), whatever is on show. */
	if (g == GESTURE_LONG_PRESS && left && s->call_until && now < s->call_until) {
		s->call_until = 0;
		s->home_block = true; /* held on to 3 s: nothing more */
		if (s->port.right) {
			send2(s, L2_INPUT, 10);
		}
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
	/*
	 * Juno held to listen, and a tap or a new long press: the finger was lifted (its letting go was
	 * lost on the way): that listening ends first, nothing stays stuck.
	 */
	if (s->juno_hold && g != GESTURE_RELEASE) {
		juno_listen(s, false, s->hold_left);
	}
	/*
	 * Juno on show (thinking, its answer, listening hands-free): a tap is Juno's (the next page of
	 * the answer, or away), whatever is under it.
	 */
	if (s->juno && !s->juno_hold && (g == GESTURE_TAP || g == GESTURE_DOUBLE_TAP)) {
		if (s->juno_local) {
			s->juno_local_until = 1; /* away (gsys_frame) */
			return;
		}
		if (s->port.right) {
			send2(s, L2_INPUT, g == GESTURE_TAP ? 8 : 9);
		}
		return;
	}
	if (g == GESTURE_LONG_PRESS) {
		/*
		 * The right bar held, anywhere: Juno, listening until it is let go. The left one held: what
		 * the page is for, so that one bar does it all: on the Dashboard Juno, on an app's page the
		 * app, on Status the quick setting chosen; in an app, back to its page.
		 */
		if (!left || (s->v.tab == 0 && s->v.page == 0)) {
			juno_listen(s, true, left);
		} else if (s->v.tab == 0 && s->v.page == 1) {
			status_open(s, now);
		} else if (!open_app_page(s, now)) {
			go_back_to_page(s, now); /* in an app: out, to its page */
		}
		s->home_block = true; /* held on to 3 s: nothing more */
		return;
	}
	if (s->v.tab == 0) {
		/*
		 * The pages (the Dashboard, Status, a page for each app), either bar: a tap the next one, a
		 * double tap the one before (round). The left bar held opens what the page is for.
		 */
		if (s->v.page == 1 && !left && g == GESTURE_TAP) {
			status_choose(s, 1, now); /* Status, the right bar: the next quick setting */
		} else {
			turn_page(s, g == GESTURE_TAP ? 1 : -1, now);
		}
		return;
	}
	/* An app: taps and double taps are its own (next, open); the left bar held leaves it. */
	if (s->port.right) {
		send2(s, L2_INPUT, (uint8_t)g);
	}
}

/* Bytes cut to a limit (a screen's or a buffer's): back off to the last whole letter, so a
 * UTF-8 letter (Cyrillic, two bytes) is never left half way. Only at a real cut. */
static size_t utf8_keep(const uint8_t *b, size_t n)
{
	while (n > 0 && (b[n - 1] & 0xC0) == 0x80) { /* the last letter's continuation bytes */
		n--;
	}
	if (n > 0 && (b[n - 1] & 0xC0) == 0xC0) { /* and its first byte */
		n--;
	}
	return n;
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
			size_t k = n;
			if (k > GSYS_NAME_MAX) {
				k = utf8_keep(m + at, GSYS_NAME_MAX); /* a cut name ends at a whole letter (UTF-8) */
			}
			memcpy(s->names[s->apps], m + at, k);
			s->names[s->apps][k] = 0;
			s->apps++;
			at += n;
		}
		/* After the names: how many have a page (the rest, last, open only by Juno or the phone). */
		s->app_pages = at < len && m[at] <= s->apps ? m[at] : s->apps;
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
			size_t k = n;
			if (k > DASH_TEXT) {
				k = utf8_keep(m + at, DASH_TEXT); /* a cut line ends at a whole letter (UTF-8) */
			}
			char *line = s->dash.line[sec][s->dash.count[sec]++];
			for (size_t j = 0; j < k; j++) {
				uint8_t c = m[at + j];
				/* Text as it comes, UTF-8 and all ("capacità", "Привет"): only what is not a
				 * letter at all (control bytes) goes. */
				line[j] = (char)((c >= 32 && c < 127) || c >= 0x80 ? c : '?');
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
	case L2_JUNO: {
		int was_h = s->juno_h;
		s->juno_asked = false; /* the host answered: its panel */
		s->juno_host_at = now;
		s->juno_local = false;
		s->juno_let_go = false;
		s->juno = len > 1 ? m[1] : 0;
		s->juno_level = len > 2 ? m[2] : 0;
		s->juno_page = len > 3 ? m[3] : 0;
		s->juno_pages = len > 4 ? m[4] : 0;
		s->juno_n = 0;
		s->juno_draw_n = 0; /* words: whatever was drawn before is gone */
		memset(s->juno_lines, 0, sizeof s->juno_lines);
		for (size_t i = 5, k = 0; i < len && s->juno_n < JUNO_MAX_LINES; i++) {
			if (m[i] == '\n') {
				s->juno_n++;
				k = 0;
			} else if (k + 1 < sizeof s->juno_lines[0]) {
				s->juno_lines[s->juno_n][k++] = (char)m[i];
			}
		}
		if (len > 5 && s->juno_n < JUNO_MAX_LINES && s->juno_lines[s->juno_n][0]) {
			s->juno_n++;
		}
		s->juno_dirty = true;
		if (s->juno && !s->v.on && s->port.right) {
			screen_on(s, now); /* an answer, with the screen off (the head down): on */
		}
		/* Gone, or smaller: what is under it drawn again. */
		if (was_h && (!s->juno || juno_height(s) < was_h) && s->showing) {
			s->animating = true;
		}
		return true;
	}
	case L2_JUNO_DRAW: {
		/* The same panel, with what the host drew in it (a table, a chart, a recipe) in place of
		 * its words, and as tall as the host asked. */
		int was_h = s->juno_h;
		s->juno_asked = false;
		s->juno_host_at = now;
		s->juno_local = false;
		s->juno_let_go = false;
		s->juno = len > 1 ? m[1] : 0;
		s->juno_level = len > 2 ? m[2] : 0;
		s->juno_page = len > 3 ? m[3] : 0;
		s->juno_pages = len > 4 ? m[4] : 0;
		s->juno_draw_h = len > 5 ? m[5] : 0;
		s->juno_n = 0;
		memset(s->juno_lines, 0, sizeof s->juno_lines);
		if (len > 6) {
			size_t n = len - 6;
			if (n > JUNO_DRAW_MAX) {
				n = JUNO_DRAW_MAX; /* more than the panel holds: what fits (the host keeps it small) */
			}
			memcpy(s->juno_draw, m + 6, n);
			s->juno_draw_n = (uint16_t)n;
		}
		/* The header alone: the same drawing again (the host says every 2 s that it is still there). */
		if (!s->juno || s->juno_draw_h < 40) {
			s->juno_draw_n = 0; /* nothing to draw, or no room: the panel as it was */
		}
		s->juno_dirty = true;
		if (s->juno && !s->v.on && s->port.right) {
			screen_on(s, now);
		}
		if (was_h && (!s->juno || juno_height(s) < was_h) && s->showing) {
			s->animating = true;
		}
		return true;
	}
	case L2_CALL:
		/* Rings for a minute at most: the host says when it is over, and may be gone by then. */
		s->call_until = len >= 2 && m[1] ? now + 60000 : 0;
		return true;
	case L2_WAIT: {
		unsigned left = len >= 3 ? (unsigned)(m[1] | m[2] << 8) : 0;
		int64_t end = left ? now + (int64_t)left * 1000 : 0;
		if (len >= 4 && m[3] == 1) {
			/* Juno is doing something: its sign alone, alive, while the phone keeps saying so. */
			/* Kept for the host's sake; nothing on the lenses hangs on it (the panel says it). */
			s->busy_until = end;
			return true;
		}
		/* Juno getting ready on the phone: the time left, counted down here. */
		if ((end == 0) != (s->wait_end == 0) || (end && (end - s->wait_end > 2000 || s->wait_end - end > 2000))) {
			s->badge_drawn = -2; /* drawn again */
		}
		s->wait_end = end;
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
	if (!was_on || s->closing) {
		/* Coming on (or on again while still fading out): not black. The fade-out kept going
		 * with the view on, and this lens stayed dark while the other showed the page. */
		s->closing = false;
		was_on = was_on && !s->showing ? false : was_on;
	}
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
			int total = SHELL_PAGES + APP_PAGES;
			int dir = v->page > s->v.page ? 1 : -1; /* as the leader: the way the marks move */
			(void)total;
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

/* Juno's panel set here, by this lens: what it does, and its words wrapped to the panel. */
static void juno_set_local(struct gsys *s, uint8_t code, const char *text)
{
	int was_h = s->juno_h;
	s->juno = code;
	s->juno_page = 0;
	s->juno_pages = 0;
	s->juno_n = 0;
	memset(s->juno_lines, 0, sizeof s->juno_lines);
	const int width = 556;
	char line[80] = "";
	for (const char *w = text; *w && s->juno_n < JUNO_MAX_LINES;) {
		const char *e = w;
		while (*e && *e != ' ') {
			e++;
		}
		char next[80];
		snprintf(next, sizeof next, "%s%s%.*s", line, line[0] ? " " : "", (int)(e - w), w);
		if (line[0] && gx_text_width(&glyphos_font_read, next) > width) {
			snprintf(s->juno_lines[s->juno_n++], sizeof s->juno_lines[0], "%s", line);
			snprintf(line, sizeof line, "%.*s", (int)(e - w), w);
		} else {
			snprintf(line, sizeof line, "%s", next);
		}
		w = *e ? e + 1 : e;
	}
	if (line[0] && s->juno_n < JUNO_MAX_LINES) {
		snprintf(s->juno_lines[s->juno_n++], sizeof s->juno_lines[0], "%s", line);
	}
	s->juno_dirty = true;
	if (was_h && (!s->juno || juno_height(s) < was_h) && s->showing) {
		s->animating = true;
	}
}

/*
 * Held with no app to answer (closed, the phone away): Juno opens here all the same, listening,
 * its bars moving with the voice the microphone hears; let go, it says the app is needed.
 */
/* The master's Juno with no app (shell/system.h): 0 none, 1 listening, 2 "the app is needed". */
uint8_t gsys_juno_local(const struct gsys *s)
{
	if (!s->juno_local) {
		return 0;
	}
	return s->juno == 1 ? 1 : s->juno == 6 ? 2 : 0;
}

/* The slave: the same local panel as the master (it was on the right lens only). */
void gsys_follow_juno_local(struct gsys *s, uint8_t state, int64_t now)
{
	if (s->port.right || state == s->juno_followed) {
		return;
	}
	s->juno_followed = state;
	if (state == 0) {
		if (s->juno_local) {
			s->juno_local = false;
			juno_set_local(s, 0, "");
		}
		return;
	}
	s->juno_local = true;
	if (!s->v.on) {
		screen_on(s, now);
	}
	if (state == 1) {
		juno_set_local(s, 1, "");
	} else {
		juno_set_local(s, 6, tr("Juno needs the glyphOS app open on the phone (then you can lock it). Open the app and hold the bar again."));
	}
}

static void juno_local_frame(struct gsys *s, int64_t now)
{
	if (!s->port.right) {
		return;
	}
	if (s->juno_asked && s->juno_hold && !s->juno_local) {
		if (!s->juno_ask_at) {
			s->juno_ask_at = now;
		} else if (now - s->juno_ask_at > 900) {
			s->juno_asked = false;
			s->juno_local = true;
			if (!s->v.on) {
				screen_on(s, now);
			}
			juno_set_local(s, 1, "");
		}
	}
	if (!s->juno_local) {
		return;
	}
	if (s->juno == 1 && s->port.mic_level) {
		uint8_t l = s->port.mic_level(s->port.user);
		if (l != s->juno_level) {
			s->juno_level = l;
			s->juno_dirty = true;
		}
	}
	if (s->juno_let_go) {
		s->juno_let_go = false;
		s->juno_mic_open = false; /* no host to close it: off now */
		if (s->port.listen) {
			s->port.listen(s->port.user, false);
		}
		juno_set_local(s, 6, tr("Juno needs the glyphOS app open on the phone (then you can lock it). Open the app and hold the bar again."));
		s->juno_local_until = now + 8000;
	}
	if (s->juno_local_until && now > s->juno_local_until && !s->juno_hold) {
		s->juno_local_until = 0;
		s->juno_local = false;
		juno_set_local(s, 0, "");
	}
}

bool gsys_frame(struct gsys *s, int64_t now, uint8_t *fb, bool *moving)
{
	*moving = false;
	/* Juno let go and the host never closed the microphone (gone, or an old app): closed here. */
	if (s->juno_mic_open) {
		if (!s->juno_mic_at) {
			s->juno_mic_at = now;
		} else if (now - s->juno_mic_at > 30000) {
			s->juno_mic_open = false;
			if (s->port.listen) {
				s->port.listen(s->port.user, false);
			}
		}
	}
	juno_local_frame(s, now);
	/*
	 * Both lenses always alike: on means on. On, yet fading out or with nothing on show (a state
	 * that came in the middle of a fade, a lost message): shown again, now.
	 */
	static int64_t reshown[SHELL_INSTANCES];
	if (s->v.on && (s->closing || !s->showing) && !s->docked && now - reshown[s->port.instance] > 400) {
		reshown[s->port.instance] = now;
		s->closing = false;
		show_tab(s, now);
		s->fade_at = now;
		s->animating = true;
	}
	/* The host's panel, and the host gone quiet (the app closed or crashed): away after 7 s. */
	if (s->juno && !s->juno_local && s->juno_host_at && now - s->juno_host_at > 7000) {
		s->juno_host_at = 0;
		juno_set_local(s, 0, "");
	}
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
	/*
	 * The app went away (or came back): its pages go (or come). On one of them: the Dashboard.
	 * The right lens decides, the left one follows its view.
	 */
	{
		int pages = APP_PAGES;
		if (pages != s->pages_were) {
			s->pages_were = pages;
			if (s->port.right && s->v.tab == 0 && s->v.page >= SHELL_PAGES + pages) {
				s->v.page = 0;
				s->v.changes++;
			}
			if (s->home && s->showing == s->home && !s->animating) {
				use_shell(s);
				shell_set_page(s->v.page);
				if (shell_redraw()) {
					present(s, s->home, now);
				}
			}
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

static bool badge_overlay(struct gsys *s, int64_t now, uint8_t *fb, bool drew)
{
	/* The timer's countdown, or (with no timer) Juno getting ready on the phone: the same place,
	 * the top right, each with its own sign. */
	bool waiting = !s->badge_end && !s->badge_left && s->wait_end > now;
	/* Juno working is said by its own panel, which is up the whole time it is: the top row is left
	 * alone. Drawn here it was a sign too small to read that took the battery's place beside it. */
	const bool busy = false;
	if (!s->badge_end && !s->badge_left && !waiting) {
		s->wait_end = 0;
		if (s->badge_drawn != -1 && s->badge_drawn != 0) {
			s->badge_drawn = -1;
			return false; /* the next frame clears it */
		}
		return false;
	}
	if (!s->v.on || s->closing || !s->showing) {
		return false;
	}
	int64_t left = waiting ? s->wait_end - now : s->badge_running ? s->badge_end - now : (int64_t)s->badge_left;
	int sec = left > 0 ? (int)((left + 999) / 1000) : 0;
	if (!drew && !busy && sec == s->badge_drawn) {
		return false;
	}
	s->badge_drawn = sec;
	/* Doing something: the sign alone, no time beside it. */
	char t[12];
	/* Getting ready: the sign alone too. Every time shown beside it was wrong ("00:25", then three
	 * minutes more): it is ready when the sign goes, and Juno says so. */
	int n = busy || waiting ? 0 : snprintf(t, sizeof t, sec >= 3600 ? "%d:%02d:%02d" : "%02d:%02d", sec >= 3600 ? sec / 3600 : sec / 60,
			 sec >= 3600 ? sec / 60 % 60 : sec % 60, sec % 60);
	t[n] = 0;
	/* Top right (by the battery), the sign and the time, over a black box; done: it blinks. */
	/* Doing something, with no time beside it: a little further in, clear of the right edge. */
	const int cw = 12, iw = 18, x0 = W - 26 - n * cw, y0 = 6;
	/* Down past the top row's own text (the battery, the clock): none of it left showing under this. */
	for (int y = y0 - 5; y < y0 + 28; y++) {
		for (int x = x0 - iw - 8; x < x0 + n * cw + 8; x++) {
			badge_px(fb, x, y, 0);
		}
	}
	uint8_t level = waiting || busy ? 11 : sec == 0 ? ((now / 500) % 2 ? 15 : 4) : s->badge_running ? 13 : 6;
	const int cx = x0 - iw + 6, cy = y0 + 8;
	if (waiting || busy) {
		/* Juno's sign, as its panel draws it: a ring with three bars of sound in it. */
		for (int y = cy - 7; y <= cy + 7; y++) {
			for (int x = cx - 7; x <= cx + 7; x++) {
				int d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
				if (d >= 30 && d <= 46) {
					badge_px(fb, x, y, level);
				}
			}
		}
		/* The bars breathe while it gets ready, so it reads as working, not stuck. */
		for (int i = -1; i <= 1; i++) {
			int q = (int)((now / 180 + (1 - i)) % 6);
			int hh = 1 + (q < 3 ? q : 6 - q) + (i == 0 ? 1 : 0);
			for (int y = -hh; y <= hh; y++) {
				badge_px(fb, cx + i * 3, cy + y, level);
			}
		}
	} else {
		/* The stopwatch: a ring (r 6), its button on top, a hand. */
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
	}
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
	} else if (waiting || busy) {
		s->badge_drawn = -5 - (int)((now / 180) % 6); /* the bars move: drawn again as they do */
	}
	return true;
}

/* ── Juno's panel ───────────────────────────────────────────────────────── */

/*
 * Juno over whatever is on show: a black panel along the bottom, "JUNO" and what it does in small
 * capitals, then its words (up to four lines, the host wrapped them). Listening: bars that follow
 * the voice; thinking: three dots; its answer: the lines, "1/2" when there are pages.
 */
#define JUNO_X0 8
#define JUNO_X1 (W - 8)
#define JUNO_BOTTOM (H - 4)
#define JUNO_LINE 19 /* its words: the reading font, five lines at most */

static int juno_height(const struct gsys *s)
{
	if (!s->juno) {
		return 0;
	}
	if (s->juno_draw_n) {
		int h = s->juno_draw_h;
		return h > JUNO_BOTTOM - 6 ? JUNO_BOTTOM - 6 : h; /* the whole lens, bar the top row */
	}
	if ((s->juno == 1 || s->juno == 2) && !s->juno_n) {
		return 40; /* the label's row only */
	}
	return 40 + (s->juno_n ? s->juno_n : 1) * JUNO_LINE;
}

static int ov_text(uint8_t *fb, const struct gx_font *f, const char *t, int x, int y, uint8_t level, int x_max)
{
	while (*t) {
		uint16_t code = gx_next_char(&t);
		int w = 0, h = 0;
		const uint8_t *px = f->lookup(code, &w, &h);
		if (!px) {
			px = f->lookup(' ', &w, &h);
			if (!px) {
				continue;
			}
		}
		if (x + w > x_max) {
			break;
		}
		int stride = (w + 1) / 2;
		for (int r = 0; r < h; r++) {
			for (int c = 0; c < w; c++) {
				uint8_t b = px[r * stride + c / 2];
				uint8_t v = (c & 1) ? (b & 15) : (b >> 4);
				if (v) {
					badge_px(fb, x + c, y + r, (uint8_t)((v * level + 7) / 15));
				}
			}
		}
		x += w + f->spacing;
	}
	return x;
}

/* A filled rectangle, clipped to the panel. */
static void ov_box(uint8_t *fb, int x, int y, int w, int h, uint8_t level, int top, int bottom)
{
	for (int yy = y; yy < y + h; yy++) {
		if (yy < top || yy >= bottom) {
			continue;
		}
		for (int xx = x; xx < x + w; xx++) {
			if (xx >= JUNO_X0 + 4 && xx < JUNO_X1 - 4) {
				badge_px(fb, xx, yy, level);
			}
		}
	}
}

/* A line between two points (Bresenham), clipped to the panel: the charts' strokes. */
static void ov_line(uint8_t *fb, int x0, int y0, int x1, int y1, uint8_t level, int top, int bottom)
{
	int dx = x1 - x0, dy = y1 - y0;
	dx = dx < 0 ? -dx : dx;
	dy = dy < 0 ? -dy : dy;
	int sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx - dy;
	for (int guard = 0; guard < 1400; guard++) {
		if (y0 >= top && y0 < bottom && x0 >= JUNO_X0 + 4 && x0 < JUNO_X1 - 4) {
			badge_px(fb, x0, y0, level);
		}
		if (x0 == x1 && y0 == y1) {
			break;
		}
		int e2 = 2 * err;
		if (e2 > -dy) {
			err -= dy;
			x0 += sx;
		}
		if (e2 < dx) {
			err += dx;
			y0 += sy;
		}
	}
}

/*
 * What the host drew in the panel (L2_JUNO_DRAW): text, boxes and lines, in screen coordinates.
 * The host laid it out for this panel's height; anything outside it is left out.
 */
static void juno_draw_ops(const struct gsys *s, uint8_t *fb, int y0)
{
	const uint8_t *p = s->juno_draw, *end = p + s->juno_draw_n;
	/* From the label's row (the host puts the drawing's title there, beside "JUNO") to the bottom. */
	const int top = y0 + 6, bottom = JUNO_BOTTOM - 2;
	while (end - p >= 1) {
		uint8_t op = *p++;
		if (op == 1) { /* TEXT [u16 x] [y] [font] [level] [len] [bytes] */
			if (end - p < 5) {
				return;
			}
			int x = p[0] | p[1] << 8, y = p[2];
			uint8_t font = p[3], level = p[4] > 15 ? 15 : p[4];
			size_t n = p[5];
			p += 6;
			if ((size_t)(end - p) < n) {
				return;
			}
			const struct gx_font *f = font == 1 ? &glyphos_font_small : font == 2 ? &glyphos_font_text : &glyphos_font_read;
			char line[88];
			size_t keep = n > sizeof line - 1 ? sizeof line - 1 : n;
			memcpy(line, p, keep);
			line[keep] = 0;
			p += n;
			if (y >= top && y + f->height <= bottom && level) {
				ov_text(fb, f, line, x, y, level, JUNO_X1 - 8);
			}
		} else if (op == 2) { /* BOX [u16 x] [y] [u16 w] [h] [level] */
			if (end - p < 7) {
				return;
			}
			ov_box(fb, p[0] | p[1] << 8, p[2], p[3] | p[4] << 8, p[5], p[6] > 15 ? 15 : p[6], top, bottom);
			p += 7;
		} else if (op == 3) { /* LINE [u16 x0] [y0] [u16 x1] [y1] [level] */
			if (end - p < 7) {
				return;
			}
			ov_line(fb, p[0] | p[1] << 8, p[2], p[3] | p[4] << 8, p[5], p[6] > 15 ? 15 : p[6], top, bottom);
			p += 7;
		} else {
			return; /* not an op: the rest is not read */
		}
	}
}

bool gsys_overlay_moving(const struct gsys *s)
{
	/* Juno's sign while it is getting ready on the phone moves too (its bars breathe). */
	return s->v.on && (s->juno == 1 || s->juno == 2 || s->juno == 4 || s->juno >= 7 || s->juno_morphing ||
			   s->wait_end);
}

static bool juno_overlay(struct gsys *s, int64_t now, uint8_t *fb, bool drew)
{
	int h = juno_height(s);
	if (!h || !s->v.on || s->closing || !s->showing) {
		s->juno_h = 0;
		s->juno_hw_from = s->juno_hw_to = 0; /* next time, from the ring */
		s->juno_morphing = false;
		return false;
	}
	int step = (int)(now / 70); /* the animation's steps */
	if (!drew && !s->juno_dirty && !(gsys_overlay_moving(s) && step != s->juno_drawn)) {
		return false;
	}
	s->juno_dirty = false;
	s->juno_drawn = step;
	s->juno_h = h;
	int y0 = JUNO_BOTTOM - h;
	/* The panel: black, a thin border with its corners cut. */
	for (int y = y0; y < JUNO_BOTTOM; y++) {
		for (int x = JUNO_X0; x < JUNO_X1; x++) {
			bool edge = y == y0 || y == JUNO_BOTTOM - 1 || x == JUNO_X0 || x == JUNO_X1 - 1;
			int cx = x < JUNO_X0 + 3 ? JUNO_X0 + 3 - x : x > JUNO_X1 - 4 ? x - (JUNO_X1 - 4) : 0;
			int cy = y < y0 + 3 ? y0 + 3 - y : y > JUNO_BOTTOM - 4 ? y - (JUNO_BOTTOM - 4) : 0;
			if (cx + cy > 3) {
				continue; /* outside the cut corner */
			}
			badge_px(fb, x, y, edge || cx + cy == 3 ? 5 : 0);
		}
	}
	/*
	 * "JUNO", then its sign, a little bigger, then what it does. The sign (the app's too): a ring
	 * with three bars of sound in it, alive as Juno is: listening, the bars follow the voice;
	 * thinking, they rise one after the other; answering, at rest; an error, the ring blinks.
	 */
	int x = ov_text(fb, &glyphos_font_small, "JUNO", JUNO_X0 + 16, y0 + 10, 12, JUNO_X1);
	/* Listening and thinking say nothing: the sign at the right is alive for both, and the row is
	 * left to the words being spoken. Only what the user could not guess is written. */
	const char *what = s->juno == 4 ? tr("ERROR")
			 : s->juno == 5 ? tr("INFO") : s->juno == 6 ? tr("WARNING") : s->juno == 7 ? tr("TRANSLATING")
			 : s->juno == 8 ? tr("TRANSCRIBING") : "";
	if (*what) {
		ov_text(fb, &glyphos_font_small, what, x + 12, y0 + 10, 6, JUNO_X1);
	}
	/*
	 * Its sign, at the top right: a ring with three bars of sound in it. Listening, it opens
	 * sideways into the voice's bar (bars that follow the voice, still in silence), and closes
	 * back into the ring when the words are sent; thinking, its bars rise one after the other;
	 * an error, the ring blinks.
	 */
	{
		const int r = 12, wide = 96;
		bool hearing = s->juno == 1 || s->juno == 7 || s->juno == 8; /* listening, translating, transcribing */
		int target = hearing ? wide : r;
		int hw_now = s->juno_hw_to ? s->juno_hw_to : r;
		if (target != s->juno_hw_to) { /* a new shape: from where it is now */
			int t0 = s->juno_morph_at ? (int)(now - s->juno_morph_at) : 9999;
			int from = s->juno_hw_from ? s->juno_hw_from : r;
			hw_now = t0 >= 220 ? hw_now : from + (hw_now - from) * t0 / 220;
			s->juno_hw_from = hw_now;
			s->juno_hw_to = target;
			s->juno_morph_at = now;
		}
		int t = (int)(now - s->juno_morph_at);
		int hw = s->juno_hw_to;
		if (t < 220) { /* out quick, in slow (smoothstep) */
			int k = t * 1000 / 220;
			int e = k * k / 1000 * (3000 - 2 * k) / 1000;
			hw = s->juno_hw_from + (s->juno_hw_to - s->juno_hw_from) * e / 1000;
		}
		s->juno_morphing = t < 220;
		const int cx = JUNO_X1 - 16 - hw, cy = y0 + 18, straight = hw - r;
		uint8_t ring = s->juno == 4 ? ((step / 6) % 2 ? 15 : 4) : s->juno == 5 ? 9 : 15;
		for (int y = -r - 2; y <= r + 2; y++) {
			for (int xx = -hw - 2; xx <= hw + 2; xx++) {
				int dx = xx < -straight ? xx + straight : xx > straight ? xx - straight : 0;
				int d = dx * dx + y * y;
				uint8_t v = d >= 110 && d <= 132 ? ring : (d >= 99 && d < 110) || (d > 132 && d <= 146) ? ring * 2 / 5 : 0;
				if (v) {
					badge_px(fb, cx + xx, cy + y, v);
				} else if (d < 99) {
					badge_px(fb, cx + xx, cy + y, 0); /* inside: black */
				}
			}
		}
		/* The bars: three in the ring, more as it opens (5 px apart). */
		int n = 3 + 2 * (straight / 5);
		for (int i = 0; i < n; i++) {
			int k = i - n / 2, ak = k < 0 ? -k : k;
			int hh;
			if (hearing) {
				/* The voice: taller in the middle, swinging a little, flat in silence. */
				int half = n / 2 + 1;
				int reach = s->juno_level * 10 * (half - ak) / half / 255;
				int wob = (step * (3 + i % 4) + i * 5) % 8;
				hh = reach ? reach * (wob < 4 ? wob + 5 : 13 - wob) / 9 : 0;
			} else if (s->juno == 2) {
				int q = (step + (n - 1 - i) * 3) % 8;
				hh = 1 + (q < 4 ? q : 8 - q);
			} else {
				hh = ak == 0 ? 5 : 3;
			}
			hh = hh > 8 ? 8 : hh;
			int bx = cx + k * 5 - 1;
			for (int y = -hh; y <= hh; y++) {
				badge_px(fb, bx, cy + y, 15);
				badge_px(fb, bx + 1, cy + y, 15);
			}
		}
		if (s->juno_pages > 1) {
			char p[12];
			snprintf(p, sizeof p, "%u/%u", s->juno_page + 1, s->juno_pages);
			ov_text(fb, &glyphos_font_small, p, cx - hw - 12 - gx_text_width(&glyphos_font_small, p), y0 + 10, 7, JUNO_X1);
		}
	}
	if (s->juno_draw_n) {
		juno_draw_ops(s, fb, y0);
		return true;
	}
	bool words = s->juno_n > 0; /* listening, thinking: what it heard so far, under the label */
	if (s->juno >= 3 || words) {
		for (int i = 0; i < s->juno_n; i++) {
			uint8_t lv = s->juno == 3 || s->juno >= 7 ? 15 : s->juno <= 2 ? 10 : 12; /* heard, or about itself: a little dimmer */
			const char *line = s->juno_lines[i];
			if (line[0] == 1) { /* marked dim: what was said, above its translation */
				line++;
				lv = 8;
			}
			ov_text(fb, &glyphos_font_read, line, JUNO_X0 + 16, y0 + 35 + i * JUNO_LINE, lv, JUNO_X1 - 8);
		}
	}
	return true;
}

bool gsys_overlay(struct gsys *s, int64_t now, uint8_t *fb, bool drew)
{
	bool j = juno_overlay(s, now, fb, drew);
	bool b = badge_overlay(s, now, fb, drew || j);
	return j || b;
}
