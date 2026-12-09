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

#include "fonts.h"
#include "splash_art.h"

#define W 640
#define H 200

/*
 * A page sliding by: smoothstep, not in-out cubic. At the lens's frame rate the cubic's middle
 * (three times the average speed) jumped a sixth of the screen a frame; smoothstep peaks at
 * one and a half, and a little longer, it moves in steps the eye follows.
 */
#define SLIDE_MS 520
#define SLIDE_EASE GX_SMOOTHSTEP

#define ID_WORDMARK 1
#define ID_TAGLINE 2
#define ID_ROOT 3
#define ID_DIALS 4 /* 4: the dim ring, 5..7: each dial lit */
#define GLYPH_FIRST 12
#define GLYPH_COUNT 120

#define PAGES SHELL_PAGES
static const char *const page_title[PAGES] = {"DASHBOARD", "STATUS", "ABOUT"};

struct shell_state {
	struct gx_ctx *c;
	const struct glyphos_sys *sys;
	struct gx_glyphs glyphs;
	int page;
	int apps;   /* app tabs after the shell's pages: the page indicator counts them too */
	const struct glyphos_dash *dash; /* the Dashboard's lines (shell_set_dash) */
	bool sweep_due;  /* Status just came in: its dials sweep at the next redraw */
	int minute; /* the minute on screen, to redraw when it turns */
	uint32_t list_len;
};
/* One per lens: the glasses use one, the simulator (tools/glyphsim) two. */
static struct shell_state shells[SHELL_INSTANCES];
static struct shell_state *cur = &shells[0];
#define sh (*cur)

void shell_use(int instance)
{
	cur = &shells[instance < 0 || instance >= SHELL_INSTANCES ? 0 : instance];
}

/* The root list's buffer (shell/buffers.c); the art stays in flash. */
#include "buffers.h"
#define list_buf glyphos_list_buf

/* ── helpers ───────────────────────────────────────────────────────────── */



/* ── the look ──────────────────────────────────────────────────────────
 *
 * One grid for every screen: 40 px margins; a top bar (the page's name in
 * small capitals after a bright dot, the time and the battery on the right);
 * the page in the middle; a thin page indicator at the bottom. Levels carry
 * the hierarchy: 15 what matters, 10-12 values, 6-7 labels, 2-4 structure.
 */
#define SMALL (&glyphos_font_small)
#define CLOCK (&glyphos_font_clock)
#define M 40       /* margin */
#define BAR_Y 16   /* the top bar's text */
#define LABEL 6    /* labels */
#define VALUE 13   /* values */

static void label(struct gx_dl *d, const char *s, int x, int y, const struct gx_move *m, uint8_t level)
{
	gx_dl_text(d, &sh.glyphs, SMALL, s, x, y, m, level, NULL);
}

/* A battery: an outline, a nub, a fill to `pct`. Top-left at x, y; 22 x 11. */
static void battery_icon(struct gx_dl *d, int x, int y, int pct, uint8_t level)
{
	struct gx_rr body = {.fill = 0, .border = (int8_t)level, .radius = 3, .outside = -1};
	gx_dl_round_rect(d, gx_px(x), gx_px(y), 20, 11, &body, NULL);
	struct gx_rr nub = {.fill = level, .border = -1, .radius = 1, .outside = -1};
	gx_dl_round_rect(d, gx_px(x + 21), gx_px(y + 3), 2, 5, &nub, NULL);
	int w = pct < 0 ? 0 : (pct > 100 ? 100 : pct) * 14 / 100;
	if (w > 0) {
		struct gx_rr in = {.fill = pct <= 15 ? 15 : level, .border = -1, .radius = 1, .outside = -1};
		gx_dl_round_rect(d, gx_px(x + 3), gx_px(y + 3), (uint16_t)w, 5, &in, NULL);
	}
}

/* ── pages ─────────────────────────────────────────────────────────────── */

static void clock_now(int *hh, int *mm)
{
	uint32_t now = sh.sys->now();
	*hh = (int)(now % 86400 / 3600);
	*mm = (int)(now / 60 % 60);
	sh.minute = (int)(now / 60);
}

/* A label in small capitals over a value. */
static void stat(struct gx_dl *d, const char *name, const char *value, int x, int y, const struct gx_move *m,
		 uint8_t level)
{
	label(d, name, x, y, m, LABEL);
	gx_dl_text(d, &sh.glyphs, sh.sys->text, value, x, y + 16, m, level, NULL);
}

/* Where the dial's 28 ticks point, x and y per 1024, from bottom left round to bottom right (270 degrees). */
#define TICKS 28
static const int16_t tick_dir[TICKS][2] = {
	{-724, 724}, {-839, 587}, {-928, 433}, {-989, 265}, {-1020, 89}, {-1020, -89}, {-989, -265},
	{-928, -433}, {-839, -587}, {-724, -724}, {-587, -839}, {-433, -928}, {-265, -989}, {-89, -1020},
	{89, -1020}, {265, -989}, {433, -928}, {587, -839}, {724, -724}, {839, -587}, {928, -433},
	{989, -265}, {1020, -89}, {1020, 89}, {989, 265}, {928, 433}, {839, 587}, {724, 724}};

/*
 * A dial: a ring of ticks open at the bottom, lit up to `per_mille`, the value
 * in the middle and the label in the opening. The ticks are drawn here into
 * two images (all of them dim; the lit ones bright, brighter as they go round),
 * so a dial is a few calls however many ticks it has. With `sweep` the lit
 * ring is uncovered from left to right, so the dial fills to its value.
 */
#define DIAL_R 46
#define DIAL_SIDE (2 * DIAL_R + 4)
static uint8_t dial_levels[DIAL_SIDE * DIAL_SIDE];
static uint8_t dial_packed[5 + (DIAL_SIDE + 1) / 2 * DIAL_SIDE + 16];

static bool dial_image(uint16_t id, int lit, bool dim)
{
	memset(dial_levels, 0, sizeof dial_levels);
	const int c = DIAL_SIDE / 2;
	for (int k = 0; k < TICKS; k++) {
		if (!dim && k >= lit) {
			continue;
		}
		uint8_t level = dim ? 2 : (uint8_t)(7 + k * 8 / (TICKS - 1));
		for (int step = 0; step <= 16; step++) { /* r - 8 .. r, 2 px thick */
			int rr = (DIAL_R - 8) * 2 + step;
			int x = c + tick_dir[k][0] * rr / 2048, y = c + tick_dir[k][1] * rr / 2048;
			for (int dy = 0; dy < 2; dy++) {
				for (int dx = 0; dx < 2; dx++) {
					int px = x + dx - 1, py = y + dy - 1;
					if (px >= 0 && py >= 0 && px < DIAL_SIDE && py < DIAL_SIDE) {
						dial_levels[py * DIAL_SIDE + px] = level;
					}
				}
			}
		}
	}
	size_t n = gx_image_resource(dial_packed, sizeof dial_packed, dial_levels, DIAL_SIDE, DIAL_SIDE);
	return n && gx_upload(sh.c, id, dial_packed, (uint32_t)n);
}

/* One tick of a dial, as two lines side by side (2 px), at `level`; `o` may make it appear later. */
static void tick_line(struct gx_dl *d, int cx, int cy, int k, uint8_t level, const struct gx_opts *o)
{
	int x0 = cx + tick_dir[k][0] * (DIAL_R - 8) / 1024, y0 = cy + tick_dir[k][1] * (DIAL_R - 8) / 1024;
	int x1 = cx + tick_dir[k][0] * DIAL_R / 1024, y1 = cy + tick_dir[k][1] * DIAL_R / 1024;
	bool flat = (tick_dir[k][0] < 0 ? -tick_dir[k][0] : tick_dir[k][0]) >
		    (tick_dir[k][1] < 0 ? -tick_dir[k][1] : tick_dir[k][1]);
	int ox = flat ? 0 : 1, oy = flat ? 1 : 0;
	gx_dl_line(d, gx_px(x0 - ox), gx_px(y0 - oy), gx_px(x1 - ox), gx_px(y1 - oy), level, o);
	gx_dl_line(d, gx_px(x0), gx_px(y0), gx_px(x1), gx_px(y1), level, o);
}

/*
 * A dial. How it is drawn depends on the page:
 *   coming in (sliding or rising)  the dim ring only: the lit ticks come after
 *   just arrived (`sweep`)         the lit ticks come on one by one, clockwise,
 *                                  at an even pace, and stop at the value
 *   still                          the lit ticks, as they ended
 *   going out                      the lit ring as one image, moving with the page
 * The dim ring is always an image (a few calls however many ticks).
 */
enum dial_mode { DIAL_COMING, DIAL_SWEEP, DIAL_STILL, DIAL_GOING };
#define TICK_MS 24

static void dial(struct gx_dl *d, int index, int cx, int cy, int per_mille, const char *name, const char *value,
		 const struct gx_move *m, uint32_t delay, enum dial_mode mode)
{
	int lit = per_mille <= 0 ? 0 : (per_mille * TICKS + 999) / 1000;
	lit = lit > TICKS ? TICKS : lit;
	/*
	 * The dim ring is the same for every dial: one image, made once. An image that does not
	 * fit the cache (with two pages of text on screen) is left out, never the whole page:
	 * a list that names a missing image is refused, and the lens goes black.
	 */
	uint16_t dim_id = ID_DIALS, lit_id = (uint16_t)(ID_DIALS + 1 + index);
	bool dim_ok = sh.c->res[dim_id].data || dial_image(dim_id, 0, true);
	int x = cx - DIAL_SIDE / 2, y = cy - DIAL_SIDE / 2;
	if (dim_ok) {
		gx_dl_image(d, dim_id, gx_mx(m, x), gx_my(m, y), 15, true, false, NULL);
	}
	for (int k = 0; k < lit && (mode == DIAL_SWEEP || mode == DIAL_STILL); k++) {
		uint8_t level = (uint8_t)(7 + k * 8 / (TICKS - 1));
		if (mode == DIAL_SWEEP) {
			/* Unseen until its moment: a window that opens at once, k ticks after the first. */
			struct gx_opts on = gx_clip(gx_px(0), gx_px(0),
						    gx_anim(gx_progress(1, delay + (uint32_t)k * TICK_MS), GX_LINEAR, 0, W),
						    gx_px(H));
			tick_line(d, cx, cy, k, level, &on);
		} else {
			tick_line(d, cx, cy, k, level, NULL);
		}
	}
	if (lit && mode == DIAL_GOING && dial_image(lit_id, lit, false)) {
		gx_dl_image(d, lit_id, gx_mx(m, x), gx_my(m, y), 15, true, false, NULL);
	}
	const struct gx_font *t = sh.sys->text;
	gx_dl_text(d, &sh.glyphs, t, value, cx - gx_text_width(t, value) / 2, cy - 14, m, 15, NULL);
	label(d, name, cx - gx_text_width(SMALL, name) / 2, cy + DIAL_R - 6, m, LABEL);
}

/*
 * Status: the glasses in numbers. Three dials (battery, free memory, the time
 * a frame takes against its 17 ms) and a column (uptime, the link, its messages).
 * On both lenses the numbers are the right arm's, so the two show the same.
 */
static void page_status(struct gx_dl *d, const struct gx_move *m, uint32_t delay, bool sweep)
{
	struct glyphos_stats st = {0, 0, 0, -1, -1, 0, -1};
	if (sh.sys->stats) {
		sh.sys->stats(&st);
	}
	char v[3][16];
	int pct = sh.sys->battery();
	pct = pct > 100 ? 100 : pct;
	if (pct >= 0) {
		snprintf(v[0], sizeof v[0], "%d", pct);
	} else {
		snprintf(v[0], sizeof v[0], "-");
	}
	int mem = -1;
	if (st.heap_free >= 0 && st.heap_size > 0) {
		mem = (int)((int64_t)st.heap_free * 1000 / st.heap_size);
		snprintf(v[1], sizeof v[1], "%d", (int)(st.heap_free / 1024));
	} else {
		snprintf(v[1], sizeof v[1], "-");
	}
	int load = -1;
	if (st.frames) {
		load = (int)((int64_t)st.frame_us * 1000 / (GX_FRAME_MS * 1000));
		snprintf(v[2], sizeof v[2], "%u.%u", (unsigned)(st.frame_us / 1000), (unsigned)(st.frame_us % 1000 / 100));
	} else {
		snprintf(v[2], sizeof v[2], "-");
	}
	const int cy = 102;
	/* `sweep`: coming in while moving, or just arrived and still (then the ticks sweep round). */
	enum dial_mode mode = m->active ? (sweep ? DIAL_COMING : DIAL_GOING) : (sweep ? DIAL_SWEEP : DIAL_STILL);
	dial(d, 0, 96, cy, pct < 0 ? 0 : pct * 10, "BATTERY %", v[0], m, delay, mode);
	dial(d, 1, 226, cy, mem, "FREE KB", v[1], m, delay + 200, mode);
	dial(d, 2, 356, cy, load, "FRAME MS", v[2], m, delay + 400, mode);

	gx_dl_fill(d, gx_mx(m, 440), gx_my(m, 54), gx_px(1), gx_px(112), 3);
	char up[16], msgs[12];
	snprintf(up, sizeof up, "%uh %02um", (unsigned)(st.uptime_s / 3600), (unsigned)(st.uptime_s / 60 % 60));
	snprintf(msgs, sizeof msgs, "%u", (unsigned)st.link_messages);
	stat(d, "UPTIME", up, 470, 48, m, VALUE);
	bool on = sh.sys->phone();
	label(d, "LINK", 470, 92, m, LABEL);
	struct gx_rr dot = {.fill = on ? 15 : 0, .border = on ? 15 : 6, .radius = 4, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, 470), gx_my(m, 119), 8, 8, &dot, NULL);
	gx_dl_text(d, &sh.glyphs, sh.sys->text, on ? "On" : "Off", 486, 110, m, on ? VALUE : 7, NULL);
	stat(d, "MESSAGES", msgs, 470, 136, m, VALUE);
}

static void page_about(struct gx_dl *d, const struct gx_move *m)
{
	gx_dl_image(d, ID_WORDMARK, gx_mx(m, (W - ART_WORDMARK_W) / 2), gx_my(m, 38), 15, true, false, NULL);
	gx_dl_image(d, ID_TAGLINE, gx_mx(m, (W - ART_TAGLINE_W) / 2), gx_my(m, 120), 7, true, false, NULL);
	label(d, "V" GLYPHOS_VERSION, W / 2 - gx_text_width(SMALL, "V" GLYPHOS_VERSION) / 2, 146, m, 5);
}

/* ── the Dashboard ─────────────────────────────────────────────────────── */

/* Field `n` of a line "a|b|c" into out (at most `cap` - 1 chars); "" if there is none. */
static const char *field(const char *line, int n, char *out, size_t cap)
{
	while (n > 0 && *line) {
		if (*line++ == '|') {
			n--;
		}
	}
	size_t k = 0;
	while (n == 0 && *line && *line != '|' && k + 1 < cap) {
		out[k++] = *line++;
	}
	out[k] = 0;
	return out;
}

/* `s` cut to `max` px wide, with "..." if it was cut. */
static const char *fit(const struct gx_font *f, const char *s, int max, char *out, size_t cap)
{
	size_t n = strlen(s);
	if (n + 1 > cap) {
		n = cap - 1;
	}
	memcpy(out, s, n);
	out[n] = 0;
	if (gx_text_width(f, out) <= max) {
		return out;
	}
	while (n > 0) {
		n--;
		if (n + 4 > cap) {
			continue;
		}
		memcpy(out + n, "...", 4);
		if (gx_text_width(f, out) <= max) {
			break;
		}
	}
	return out;
}

static void upper(char *s)
{
	for (; *s; s++) {
		if (*s >= 'a' && *s <= 'z') {
			*s = (char)(*s - 32);
		}
	}
}

/*
 * The ticker: stocks, then the news, in small capitals along the bottom. If
 * it is wider than the screen and the page is still, it scrolls by once
 * (then the page is drawn again and it goes round once more).
 */
#define TICKER_Y 154
#define TICKER_GAP 34
#define TICKER_MS_PER_PX 26
struct piece { const char *text; uint8_t level; int gap; };

static int ticker_pieces(const struct glyphos_dash *dash, struct piece *p, int cap, char (*buf)[DASH_TEXT + 1])
{
	int n = 0, b = 0;
	for (int i = 0; dash && i < dash->count[DASH_STOCKS] && n + 3 <= cap; i++) {
		const char *line = dash->line[DASH_STOCKS][i];
		char *sym = buf[b++], *price = buf[b++], *chg = buf[b++];
		field(line, 0, sym, DASH_TEXT + 1);
		field(line, 1, price, DASH_TEXT + 1);
		field(line, 2, chg, DASH_TEXT + 1);
		upper(sym);
		p[n++] = (struct piece){sym, 6, 8};
		p[n++] = (struct piece){price, 11, 8};
		p[n++] = (struct piece){chg, (uint8_t)(chg[0] == '-' ? 6 : 14), TICKER_GAP};
	}
	for (int i = 0; dash && i < dash->count[DASH_NEWS] && i < 2 && n + 2 <= cap; i++) {
		const char *line = dash->line[DASH_NEWS][i];
		char *src = buf[b++], *head = buf[b++];
		field(line, 0, src, DASH_TEXT + 1);
		field(line, 1, head, DASH_TEXT + 1);
		upper(src);
		upper(head);
		p[n++] = (struct piece){src, 6, 10};
		p[n++] = (struct piece){head, 10, TICKER_GAP};
	}
	return n;
}

static void ticker(struct gx_dl *d, const struct gx_move *m)
{
	static char buf[24][DASH_TEXT + 1];
	struct piece p[20];
	int n = ticker_pieces(sh.dash, p, 20, buf);
	struct gx_opts window = gx_clip(gx_mx(m, M), gx_px(TICKER_Y - 2), gx_px(W - 2 * M), gx_px(20));
	if (n == 0) {
		const char *none = sh.sys->phone() ? "STOCKS AND NEWS: SEE RUNTIME/CONFIG.JSON"
						   : "CONNECT A PHONE OR COMPUTER FOR CALENDAR, NEWS AND STOCKS";
		label(d, none, M, TICKER_Y, m, 3);
		return;
	}
	int width = 0;
	for (int i = 0; i < n; i++) {
		width += gx_text_width(SMALL, p[i].text) + (i + 1 < n ? p[i].gap : 0);
	}
	bool scroll = !m->active && width > W - 2 * M;
	int x = scroll ? W - M : M;
	struct gx_move run = scroll ? gx_slide(gx_progress((uint32_t)(width + W - 2 * M) * TICKER_MS_PER_PX, 600),
					     GX_LINEAR, 0, 0, -(width + W - 2 * M), 0)
				    : *m;
	/* Still, only what fits is drawn (the list stays small enough to slide with another page). */
	for (int i = 0; i < n && (scroll || x < W - M); i++) {
		x += gx_dl_text(d, &sh.glyphs, SMALL, p[i].text, x, TICKER_Y, &run, p[i].level, &window) + p[i].gap;
	}
}

/*
 * The Dashboard: the time, big, and the date; the next event and the latest
 * notification; a ticker of stocks and news. The lines come from the host.
 */
static void page_dash(struct gx_dl *d, const struct gx_move *m)
{
	const struct glyphos_dash *dash = sh.dash;
	int hh, mm;
	clock_now(&hh, &mm);
	char t[8], date[24];
	snprintf(t, sizeof t, "%02d:%02d", hh, mm);
	gx_dl_text(d, &sh.glyphs, CLOCK, t, M - 4, 44, m, 15, NULL);
	{
		static const char *const wd[7] = {"THU", "FRI", "SAT", "SUN", "MON", "TUE", "WED"};
		static const char *const mn[12] = {"JAN", "FEB", "MAR", "APR", "MAY", "JUN",
						   "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"};
		uint32_t now = sh.sys->now(), days = now / 86400;
		/* Days since 1970 to a date (Howard Hinnant's algorithm). */
		int32_t z = (int32_t)days + 719468, era = z / 146097;
		uint32_t doe = (uint32_t)(z - era * 146097);
		uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
		uint32_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
		int day = (int)(doy - (153 * mp + 2) / 5 + 1), mon = (int)(mp < 10 ? mp + 3 : mp - 9);
		snprintf(date, sizeof date, "%s  %d  %s", wd[days % 7], day, mn[(mon - 1) % 12]);
	}
	label(d, date, M, 126, m, 8);

	gx_dl_fill(d, gx_mx(m, 300), gx_my(m, 50), gx_px(1), gx_px(90), 3);
	const struct gx_font *tf = sh.sys->text;
	const int cx = 330, cw = W - M - cx;
	char a[DASH_TEXT + 1], b[DASH_TEXT + 1], lab[DASH_TEXT + 16], out[DASH_TEXT + 4];

	/* The next event. */
	if (dash && dash->count[DASH_CALENDAR]) {
		const char *line = dash->line[DASH_CALENDAR][0];
		field(line, 0, a, sizeof a);
		field(line, 1, b, sizeof b);
		upper(a);
		snprintf(lab, sizeof lab, "NEXT  %s", a);
		label(d, lab, cx, 48, m, LABEL);
		gx_dl_text(d, &sh.glyphs, tf, fit(tf, b, cw, out, sizeof out), cx, 64, m, VALUE, NULL);
	} else {
		label(d, "NEXT", cx, 48, m, LABEL);
		gx_dl_text(d, &sh.glyphs, tf, "Nothing coming up", cx, 64, m, 6, NULL);
	}

	/* The latest notification, and how many. */
	int unread = dash ? dash->total[DASH_NOTIFICATIONS] : 0;
	if (dash && dash->count[DASH_NOTIFICATIONS]) {
		const char *line = dash->line[DASH_NOTIFICATIONS][0];
		field(line, 0, a, sizeof a);
		field(line, 1, b, sizeof b);
		upper(a);
		snprintf(lab, sizeof lab, "%s  %d", a, unread);
		label(d, lab, cx, 100, m, LABEL);
		struct gx_rr dot = {.fill = 15, .border = -1, .radius = 3, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 14), gx_my(m, 104), 6, 6, &dot, NULL);
		gx_dl_text(d, &sh.glyphs, tf, fit(tf, b, cw, out, sizeof out), cx, 116, m, VALUE, NULL);
	} else {
		label(d, "NOTIFICATIONS", cx, 100, m, LABEL);
		gx_dl_text(d, &sh.glyphs, tf, "All clear", cx, 116, m, 6, NULL);
	}
	ticker(d, m);
}

static void draw_page(struct gx_dl *d, int page, const struct gx_move *m, uint32_t delay, bool sweep)
{
	switch (page) {
	case 0: page_dash(d, m); break;
	case 1: page_status(d, m, delay, sweep); break;
	default: page_about(d, m); break;
	}
}

/* The top bar: a dot and the page's name on the left, the time and the battery on the right. */
static void draw_chrome(struct gx_dl *d, int page, const struct gx_move *title_move)
{
	struct gx_rr dot = {.fill = 15, .border = -1, .radius = 2, .outside = -1};
	gx_dl_round_rect(d, gx_px(M), gx_px(BAR_Y + 4), 5, 5, &dot, NULL);
	gx_dl_text(d, &sh.glyphs, SMALL, page_title[page], M + 14, BAR_Y, title_move, 8, NULL);

	int x = W - M - 23;
	int pct = sh.sys->battery();
	battery_icon(d, x, BAR_Y + 1, pct, 7);
	if (pct >= 0) {
		char b[8];
		snprintf(b, sizeof b, "%d", pct > 100 ? 100 : pct);
		x -= 8 + gx_text_width(SMALL, b);
		gx_dl_text(d, &sh.glyphs, SMALL, b, x, BAR_Y, NULL, 6, NULL);
	}
	if (page != 0) { /* the Dashboard has it big */
		int hh, mm;
		char t[8];
		clock_now(&hh, &mm);
		snprintf(t, sizeof t, "%02d:%02d", hh, mm);
		x -= 18 + gx_text_width(SMALL, t);
		gx_dl_text(d, &sh.glyphs, SMALL, t, x, BAR_Y, NULL, 8, NULL);
	}
}

/* The page indicator: short segments; the bright one slides from `from` to `to`. */
void shell_indicator(struct gx_dl *d, int count, int from, int to, struct gx_timing t)
{
	const int seg = 14, step = 20, y = 184;
	const int x0 = W / 2 - ((count - 1) * step + seg) / 2;
	struct gx_rr off = {.fill = 3, .border = -1, .radius = 1, .outside = -1};
	for (int i = 0; i < count; i++) {
		gx_dl_round_rect(d, gx_px(x0 + i * step), gx_px(y), seg, 2, &off, NULL);
	}
	struct gx_rr on = {.fill = 15, .border = -1, .radius = 1, .outside = -1};
	gx_dl_round_rect(d, gx_anim(t, SLIDE_EASE, x0 + from * step, x0 + to * step), gx_px(y), seg, 2, &on,
			 NULL);
}

static void draw_dots(struct gx_dl *d, int from, int to, struct gx_timing t)
{
	shell_indicator(d, PAGES + sh.apps, from, to, t);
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

/*
 * The page comes on show: rising into place (dir 0: looking up), or sliding in
 * from the right (dir 1) or the left (dir -1), coming from an app's tab.
 */
bool shell_enter(int dir)
{
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	gx_glyphs_reset(&sh.glyphs);
	struct gx_move in = dir ? gx_slide(gx_progress(SLIDE_MS, 0), SLIDE_EASE, dir * W, 0, 0, 0)
				: gx_slide(gx_progress(520, 0), GX_EASE_OUT_CUBIC, 0, 26, 0, 0);
	struct gx_move title = gx_slide(gx_progress(420, 120), GX_EASE_OUT_CUBIC, dir ? dir * 24 : -16, 0, 0, 0);
	draw_chrome(&d, sh.page, &title);
	draw_page(&d, sh.page, &in, dir ? 300 : 150, true);
	sh.sweep_due = sh.page == 1;
	int from = dir > 0 ? PAGES + sh.apps - 1 : dir < 0 ? (sh.page + 1) % (PAGES + sh.apps) : sh.page;
	draw_dots(&d, dir ? from : sh.page, sh.page, gx_progress(SLIDE_MS, 0));
	return present(&d);
}

/* To page `to`: the page on show slides out one way as `to` slides in from the other (dir 1: to the left). */
bool shell_turn(int to, int dir)
{
	int from = sh.page;
	to = ((to % PAGES) + PAGES) % PAGES;
	if (to == from) {
		return false;
	}
	sh.page = to;
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	struct gx_timing slide = gx_progress(SLIDE_MS, 0);
	struct gx_move out = gx_slide(slide, SLIDE_EASE, 0, 0, -dir * W, 0);
	struct gx_move in = gx_slide(slide, SLIDE_EASE, dir * W, 0, 0, 0);
	struct gx_move title = gx_slide(gx_progress(SLIDE_MS - 40, 120), GX_EASE_OUT_CUBIC, dir * 24, 0, 0, 0);
	/* Fresh glyph slots for the two pages on screen. */
	gx_glyphs_reset(&sh.glyphs);
	draw_page(&d, from, &out, 0, false);
	draw_page(&d, to, &in, 260, true);
	sh.sweep_due = to == 1;
	draw_chrome(&d, to, &title);
	draw_dots(&d, from, to, slide);
	if (d.overflow) {
		/* Two pages did not fit: show the new one still, rather than nothing. */
		return shell_redraw();
	}
	return present(&d);
}

int shell_page(void)
{
	return sh.page;
}

void shell_set_page(int page)
{
	sh.page = ((page % PAGES) + PAGES) % PAGES;
}

void shell_set_apps(int apps)
{
	sh.apps = apps < 0 ? 0 : apps;
}

/* To another page, as the other lens did: a slide. */
bool shell_goto(int page)
{
	page = ((page % PAGES) + PAGES) % PAGES;
	if (page == sh.page) {
		return false;
	}
	return shell_turn(page, page > sh.page ? 1 : -1);
}

/* The current page, still. */
bool shell_redraw(void)
{
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	struct gx_move still = gx_still();
	gx_glyphs_reset(&sh.glyphs);
	bool sweep = sh.sweep_due && sh.page == 1; /* Status has just arrived: its dials go round now */
	sh.sweep_due = false;
	draw_chrome(&d, sh.page, &still);
	draw_page(&d, sh.page, &still, 0, sweep);
	draw_dots(&d, sh.page, sh.page, gx_progress(1, 0));
	return present(&d);
}

/*
 * Called when nothing moves, every second or so: the Dashboard again (the time;
 * the ticker goes round once more), Status's numbers; About when the minute turns.
 */
bool shell_tick(void)
{
	if (sh.page == 2 && (int)(sh.sys->now() / 60) == sh.minute) {
		return false;
	}
	return shell_redraw();
}

bool shell_wants_tick(void)
{
	return sh.sweep_due && sh.page == 1;
}

void shell_set_dash(const struct glyphos_dash *dash)
{
	sh.dash = dash;
}

uint32_t shell_list_bytes(void) { return sh.list_len; }
uint32_t shell_list_capacity(void) { return GLYPHOS_LIST_CAP; }
