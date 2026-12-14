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
#include "lang.h"

#include <stdio.h>
#include <stdlib.h>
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
#define SLIDE_MS 360 /* a page turn (was 520: quicker, lighter) */
#define SLIDE_EASE GX_SMOOTHSTEP

#define ID_WORDMARK 1
#define ID_TAGLINE 2
#define ID_ROOT 3
#define ID_DIALS 4 /* 4: the dim ring, 5..7: each dial lit */
#define GLYPH_FIRST 12
#define GLYPH_COUNT 160

#define PAGES SHELL_PAGES
static const char *const page_title[PAGES] = {"DASHBOARD", "STATUS"};

struct shell_state {
	struct gx_ctx *c;
	const struct glyphos_sys *sys;
	struct gx_glyphs glyphs;
	int page;
	int apps;   /* app tabs after the shell's pages: the page indicator counts them too */
	const struct glyphos_dash *dash; /* the Dashboard's lines (shell_set_dash) */
	bool sweep_due;  /* Status just came in: its dials sweep at the next redraw */
	int minute; /* the minute on screen, to redraw when it turns */
	int choice; /* Status: the quick setting chosen (brightness, head-up, off) */
	const char *names; /* the apps' names (gsys's table: `stride` bytes each), a page each after Status */
	int stride;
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

/* A phone crossed out (none connected), as a watch shows it: 10 x 15, top-left at x, y. */
static void phone_off(struct gx_dl *d, int x, int y)
{
	struct gx_rr body = {.fill = 0, .border = 9, .radius = 2, .outside = -1};
	gx_dl_round_rect(d, gx_px(x), gx_px(y), 10, 15, &body, NULL);
	gx_dl_fill(d, gx_px(x + 4), gx_px(y + 12), gx_px(2), gx_px(1), 9);
	gx_dl_line(d, gx_px(x - 3), gx_px(y - 1), gx_px(x + 12), gx_px(y + 16), 0, NULL);
	gx_dl_line(d, gx_px(x - 2), gx_px(y - 1), gx_px(x + 13), gx_px(y + 16), 15, NULL);
	gx_dl_line(d, gx_px(x - 1), gx_px(y - 1), gx_px(x + 14), gx_px(y + 16), 0, NULL);
}

/* Juno's sign (a ring, three bars of sound), crossed out: no app to answer. 16 px. */
static void juno_off(struct gx_dl *d, int x, int y)
{
	struct gx_rr ring = {.fill = 0, .border = 9, .radius = 8, .outside = -1};
	gx_dl_round_rect(d, gx_px(x), gx_px(y), 16, 16, &ring, NULL);
	gx_dl_fill(d, gx_px(x + 4), gx_px(y + 6), gx_px(2), gx_px(4), 9);
	gx_dl_fill(d, gx_px(x + 7), gx_px(y + 4), gx_px(2), gx_px(8), 9);
	gx_dl_fill(d, gx_px(x + 10), gx_px(y + 6), gx_px(2), gx_px(4), 9);
	gx_dl_line(d, gx_px(x - 1), gx_px(y - 1), gx_px(x + 16), gx_px(y + 16), 0, NULL);
	gx_dl_line(d, gx_px(x), gx_px(y - 1), gx_px(x + 17), gx_px(y + 16), 15, NULL);
	gx_dl_line(d, gx_px(x + 1), gx_px(y - 1), gx_px(x + 18), gx_px(y + 16), 0, NULL);
}

/* The time is known once a phone (or the arm's own memory of it) set the clock: not 1970. */
static bool clock_known(void)
{
	return sh.sys->now() > 1600000000u;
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

static const char *field(const char *line, int n, char *out, size_t cap);
static const char *fit(const struct gx_font *f, const char *s, int max, char *out, size_t cap);

/*
 * Status: what is useful to know about the glasses and the phone, as plain numbers. The versions
 * (this firmware's, the phone app's), the frame time, free memory, uptime, the link and its
 * messages, the battery; and the phone's last log lines. On both lenses, the right arm's numbers.
 */
static void page_status(struct gx_dl *d, const struct gx_move *m, uint32_t delay, bool sweep)
{
	(void)delay;
	(void)sweep;
	struct glyphos_stats st = {0, 0, 0, -1, -1, 0, -1};
	if (sh.sys->stats) {
		sh.sys->stats(&st);
	}
	const struct glyphos_dash *dash = sh.dash;
	char app[DASH_TEXT + 1] = "-", v[8][24];
	if (dash && dash->count[DASH_INFO]) {
		field(dash->line[DASH_INFO][0], 0, app, sizeof app);
	}
	snprintf(v[0], sizeof v[0], "%s", GLYPHOS_VERSION);
	snprintf(v[1], sizeof v[1], "%.20s", app[0] ? app : "-");
	snprintf(v[2], sizeof v[2], "%uh %02um", (unsigned)(st.uptime_s / 3600), (unsigned)(st.uptime_s / 60 % 60));
	bool on = sh.sys->phone();
	snprintf(v[3], sizeof v[3], "%s", tr(on ? "On" : "Off"));
	if (st.frames) {
		snprintf(v[4], sizeof v[4], "%u.%u ms", (unsigned)(st.frame_us / 1000), (unsigned)(st.frame_us % 1000 / 100));
	} else {
		snprintf(v[4], sizeof v[4], "-");
	}
	if (st.heap_free >= 0) {
		snprintf(v[5], sizeof v[5], "%d KB", (int)(st.heap_free / 1024));
	} else {
		snprintf(v[5], sizeof v[5], "-");
	}
	snprintf(v[6], sizeof v[6], "%u", (unsigned)st.link_messages);
	int pct = sh.sys->battery();
	snprintf(v[7], sizeof v[7], pct >= 0 ? "%d%%" : "-", pct > 100 ? 100 : pct);
	static const char *const names[8] = {"OS", "APP", "UPTIME", "LINK", "FRAME", "FREE", "MESSAGES", "BATTERY"};
	/* Two rows of four. */
	for (int i = 0; i < 8; i++) {
		int x = M + (i % 4) * 142, y = 44 + (i / 4) * 44;
		if (i == 3) { /* the link: a dot, lit when on */
			label(d, tr(names[i]), x, y, m, LABEL);
			struct gx_rr dot = {.fill = on ? 15 : 0, .border = on ? 15 : 6, .radius = 4, .outside = -1};
			gx_dl_round_rect(d, gx_mx(m, x), gx_my(m, y + 25), 8, 8, &dot, NULL);
			gx_dl_text(d, &sh.glyphs, sh.sys->text, v[i], x + 16, y + 16, m, on ? VALUE : 7, NULL);
			continue;
		}
		stat(d, tr(names[i]), v[i], x, y, m, VALUE);
	}
	/* The quick settings: brightness, head-up, off. The right bar: tap the next, hold opens it. */
	gx_dl_fill(d, gx_mx(m, M), gx_my(m, 132), gx_px(W - 2 * M), gx_px(1), 3);
	static const char *const what[3] = {"Brightness", "Head-up", "Turn off"};
	int x = M;
	for (int i = 0; i < 3; i++) {
		const char *t = tr(what[i]);
		int w = gx_text_width(SMALL, t) + 28;
		bool on = i == sh.choice;
		/* Outlined, never filled: the one chosen bright, the others dim. */
		struct gx_rr pill = {.fill = 0, .border = on ? 15 : 4, .radius = 13, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, x), gx_my(m, 142), (uint16_t)w, 26, &pill, NULL);
		gx_dl_text(d, &sh.glyphs, SMALL, t, x + 14, 147, m, on ? 15 : 7, NULL);
		x += w + 12;
	}
	const char *hint = tr("HOLD TO OPEN");
	label(d, hint, W - M - gx_text_width(SMALL, hint), 148, m, 5);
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

/*
 * The Dashboard's layout, as the phone set it. Now: "G|<strip>|<places>", each place 5 characters,
 * a kind and its rectangle on a grid of 4 columns and 2 rows: "k0022" the clock at column 0, row
 * 0, 2 wide, 2 tall. Kinds: k clock, c next event, n notifications, w weather, s stocks, g a stock's
 * chart, e news. Strip: t stocks and news, s stocks, e news, - nothing. The first form
 * ("calendar|notifications|ticker": the two places on the right, the strip) still works.
 */
#define GRID_X 40
#define GRID_Y 44
#define CELL_W 140
#define CELL_H 52
struct place { char kind; int x, y, w, h; };

static const char *layout_line(void)
{
	const struct glyphos_dash *dash = sh.dash;
	return dash && dash->count[DASH_LAYOUT] ? dash->line[DASH_LAYOUT][0] : "G|t|k0022c2021n2121";
}

static char kind_of(const char *name)
{
	static const char *const names[7] = {"clock", "calendar", "notifications", "weather", "stocks", "chart", "news"};
	static const char codes[7] = {'k', 'c', 'n', 'w', 's', 'g', 'e'};
	for (int i = 0; i < 7; i++) {
		if (!strcmp(name, names[i])) {
			return codes[i];
		}
	}
	return 0;
}

/* The places, and the strip ("ticker", "stocks", "news" or "none"). */
static int places(struct place *p, int cap, char *strip, size_t strip_cap)
{
	const char *l = layout_line();
	int n = 0;
	if (l[0] == 'G' && l[1] == '|') {
		char c = l[2];
		snprintf(strip, strip_cap, "%s", c == 's' ? "stocks" : c == 'e' ? "news" : c == '-' ? "none" : c == 'c' ? "custom" : "ticker");
		const char *q = strchr(l + 2, '|');
		for (q = q ? q + 1 : ""; strlen(q) >= 5 && n < cap; q += 5) {
			struct place pl = {q[0], q[1] - '0', q[2] - '0', q[3] - '0', q[4] - '0'}; /* 'A'..'H': the user's own */
			if (pl.x < 0 || pl.y < 0 || pl.w < 1 || pl.h < 1 || pl.x + pl.w > 4 || pl.y + pl.h > 2) {
				continue;
			}
			p[n++] = pl;
		}
		return n;
	}
	char top[24], bottom[24];
	field(l, 0, top, sizeof top);
	field(l, 1, bottom, sizeof bottom);
	field(l, 2, strip, strip_cap);
	p[n++] = (struct place){'k', 0, 0, 2, 2};
	if (kind_of(top)) {
		p[n++] = (struct place){kind_of(top), 2, 0, 2, 1};
	}
	if (kind_of(bottom)) {
		p[n++] = (struct place){kind_of(bottom), 2, 1, 2, 1};
	}
	return n;
}

static void layout(char *top, char *bottom, char *strip, size_t cap)
{
	struct place p[8];
	places(p, 8, strip, cap);
	top[0] = bottom[0] = 0;
}

static int ticker_pieces(const struct glyphos_dash *dash, struct piece *p, int cap, char (*buf)[DASH_TEXT + 1])
{
	int n = 0, b = 0;
	char t[24], bo[24], strip[24];
	layout(t, bo, strip, sizeof strip);
	bool stocks = strcmp(strip, "news") != 0, news = strcmp(strip, "stocks") != 0;
	if (!strcmp(strip, "none")) {
		return 0;
	}
	if (!strcmp(strip, "custom")) { /* the pieces the phone chose, in its order */
		for (int i = 0; dash && i < dash->count[DASH_TICKER] && n + 2 <= cap && b + 2 <= 24; i++) {
			const char *line = dash->line[DASH_TICKER][i];
			char *lab = buf[b++], *txt = buf[b++];
			field(line, 0, lab, DASH_TEXT + 1);
			field(line, 1, txt, DASH_TEXT + 1);
			txt[70] = 0;
			upper(lab);
			upper(txt);
			if (lab[0]) {
				p[n++] = (struct piece){lab, 6, 8};
			}
			p[n++] = (struct piece){txt, 13, TICKER_GAP};
		}
		return n;
	}
	for (int i = 0; stocks && dash && i < dash->count[DASH_STOCKS] && n + 3 <= cap; i++) {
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
	/* With the stocks, one headline (the list must stay small enough to scroll). */
	for (int i = 0; news && dash && i < dash->count[DASH_NEWS] && i < (stocks ? 1 : 2) && n + 2 <= cap; i++) {
		const char *line = dash->line[DASH_NEWS][i];
		char *src = buf[b++], *head = buf[b++];
		field(line, 0, src, DASH_TEXT + 1);
		field(line, 1, head, DASH_TEXT + 1);
		head[70] = 0;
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
	char t[24], bo[24], strip[24];
	layout(t, bo, strip, sizeof strip);
	if (!strcmp(strip, "none")) {
		return;
	}
	if (n == 0) {
		const char *none = tr(sh.sys->phone() ? "STOCKS AND NEWS: SET THEM IN THE GLYPHOS APP"
						      : "CONNECT A PHONE OR COMPUTER FOR CALENDAR, NEWS AND STOCKS");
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

/* `text` in lines at most `width` px wide (words whole when they fit), at most `max` lines; the last cut with "...". */
static int wrap_lines(const struct gx_font *f, const char *text, int width, char lines[][DASH_TEXT + 4], int max)
{
	int n = 0;
	const char *p = text;
	while (*p && n < max) {
		while (*p == ' ') {
			p++;
		}
		char line[DASH_TEXT + 4] = "";
		size_t len = 0;
		const char *best = p;
		size_t best_len = 0;
		/* Add words while the line fits. */
		while (*p) {
			const char *w = p;
			while (*w && *w != ' ') {
				w++;
			}
			size_t add = (size_t)(w - p);
			if (len + (len ? 1 : 0) + add >= sizeof line - 4) {
				break;
			}
			char trial[DASH_TEXT + 4];
			memcpy(trial, line, len);
			size_t tl = len;
			if (tl) {
				trial[tl++] = ' ';
			}
			memcpy(trial + tl, p, add);
			trial[tl + add] = 0;
			if (gx_text_width(f, trial) > width && len) {
				break;
			}
			memcpy(line, trial, tl + add + 1);
			len = tl + add;
			best = w;
			best_len = len;
			p = w;
			while (*p == ' ') {
				p++;
			}
		}
		if (!best_len) { /* one word wider than the line */
			char out[DASH_TEXT + 4];
			fit(f, p, width, out, sizeof out);
			snprintf(lines[n++], DASH_TEXT + 4, "%s", out);
			break;
		}
		(void)best;
		if (n == max - 1 && *p) {
			char out[DASH_TEXT + 8];
			snprintf(out, sizeof out, "%s %s", line, p);
			fit(f, out, width, lines[n], DASH_TEXT + 4);
			n++;
			break;
		}
		snprintf(lines[n++], DASH_TEXT + 4, "%s", line);
	}
	return n;
}

/* A label and its text, in a place: the text wrapped to the place's height (small type if it is long). */
static void place_text(struct gx_dl *d, const char *lab, const char *text, int x, int y, int w, int h,
		       const struct gx_move *m, uint8_t level, bool dot)
{
	label(d, lab, x, y + 2, m, LABEL);
	if (dot) {
		struct gx_rr r = {.fill = 15, .border = -1, .radius = 3, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, x - 14), gx_my(m, y + 6), 6, 6, &r, NULL);
	}
	const struct gx_font *tf = sh.sys->text;
	static char lines[4][DASH_TEXT + 4];
	int rows = (h - 18) / 28;
	rows = rows < 1 ? 1 : rows > 3 ? 3 : rows;
	if (gx_text_width(tf, text) > w * rows) { /* long (a headline): small type, two lines a row */
		int n = wrap_lines(SMALL, text, w, lines, rows * 2);
		for (int i = 0; i < n; i++) {
			gx_dl_text(d, &sh.glyphs, SMALL, lines[i], x, y + 20 + i * 16, m, level, NULL);
		}
		return;
	}
	int n = wrap_lines(tf, text, w, lines, rows);
	for (int i = 0; i < n; i++) {
		gx_dl_text(d, &sh.glyphs, tf, lines[i], x, y + 18 + i * 28, m, level, NULL);
	}
}

static void date_text(char *date, size_t cap)
{
	static const char *const wd[7] = {"THU", "FRI", "SAT", "SUN", "MON", "TUE", "WED"};
	static const char *const mn[12] = {"JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"};
	uint32_t now = sh.sys->now(), days = now / 86400;
	/* Days since 1970 to a date (Howard Hinnant's algorithm). */
	int32_t z = (int32_t)days + 719468, era = z / 146097;
	uint32_t doe = (uint32_t)(z - era * 146097);
	uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
	uint32_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
	int day = (int)(doy - (153 * mp + 2) / 5 + 1), mon = (int)(mp < 10 ? mp + 3 : mp - 9);
	snprintf(date, cap, "%s  %d  %s", tr(wd[days % 7]), day, tr(mn[(mon - 1) % 12]));
}

/* Disc of radius r (px) at (cx, cy). */
static void disc(struct gx_dl *d, int cx, int cy, int r, uint8_t level, const struct gx_move *m)
{
	struct gx_rr rr = {.fill = level, .border = -1, .radius = (uint16_t)r, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, cx - r), gx_my(m, cy - r), (uint16_t)(2 * r), (uint16_t)(2 * r), &rr, NULL);
}

static void seg(struct gx_dl *d, int x0, int y0, int x1, int y1, uint8_t level, const struct gx_move *m)
{
	gx_dl_line(d, gx_mx(m, x0), gx_my(m, y0), gx_mx(m, x1), gx_my(m, y1), level, NULL);
	gx_dl_line(d, gx_mx(m, x0 + 1), gx_my(m, y0), gx_mx(m, x1 + 1), gx_my(m, y1), level, NULL);
}

/*
 * The weather as a picture, `size` px square at (x, y), from its WMO code: sun, sun and cloud
 * (apart, not crossing), cloud, fog, rain, snow, storm. The same as apps/weather/draw.ts.
 */
static void weather_icon(struct gx_dl *d, int code, int x, int y, int size, uint8_t level, const struct gx_move *m)
{
#define U(v) ((v) * size / 40)
	static const int8_t rays[8][2] = {{10, 0}, {7, 7}, {0, 10}, {-7, 7}, {-10, 0}, {-7, -7}, {0, -10}, {7, -7}};
	if (code <= 1) { /* sun */
		disc(d, x + U(20), y + U(20), U(8), level, m);
		for (int i = 0; i < 8; i++) {
			seg(d, x + U(20) + U(rays[i][0] * 12 / 10), y + U(20) + U(rays[i][1] * 12 / 10),
			    x + U(20) + U(rays[i][0] * 17 / 10), y + U(20) + U(rays[i][1] * 17 / 10), level, m);
		}
		return;
	}
	if (code == 45 || code == 48) { /* fog */
		for (int i = 0; i < 4; i++) {
			struct gx_rr rr = {.fill = level, .border = -1, .radius = (uint16_t)U(2), .outside = -1};
			gx_dl_round_rect(d, gx_mx(m, x + U(i % 2 ? 8 : 3)), gx_my(m, y + U(9 + i * 7)), (uint16_t)U(29), (uint16_t)U(3), &rr, NULL);
		}
		return;
	}
	bool partly = code == 2;
	if (partly) { /* a small sun up left, rays only away from the cloud */
		disc(d, x + U(12), y + U(12), U(6), level, m);
		static const uint8_t away[5] = {3, 4, 5, 6, 7};
		for (int i = 0; i < 5; i++) {
			const int8_t *r = rays[away[i]];
			seg(d, x + U(12) + U(r[0] * 9 / 10), y + U(12) + U(r[1] * 9 / 10), x + U(12) + U(r[0] * 13 / 10),
			    y + U(12) + U(r[1] * 13 / 10), level, m);
		}
	}
	/* The cloud: a flat base and two bumps (lower right when the sun is there). */
	int ox = partly ? U(6) : 0, oy = partly ? U(6) : 0;
	uint8_t lv = code == 3 ? (uint8_t)(level > 3 ? level - 3 : level) : level;
	struct gx_rr base = {.fill = lv, .border = -1, .radius = (uint16_t)U(5), .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, x + U(6) + ox), gx_my(m, y + U(18) + oy), (uint16_t)U(28), (uint16_t)U(10), &base, NULL);
	disc(d, x + U(14) + ox, y + U(18) + oy, U(6), lv, m);
	disc(d, x + U(23) + ox, y + U(15) + oy, U(8), lv, m);
	if (code == 3 || partly) {
		return;
	}
	int by = y + U(32) + oy;
	if (code >= 95) { /* storm: a bolt */
		seg(d, x + U(22), by, x + U(17), by + U(5), level, m);
		seg(d, x + U(17), by + U(5), x + U(23), by + U(5), level, m);
		seg(d, x + U(23), by + U(5), x + U(18), by + U(10), level, m);
	} else if ((code >= 71 && code <= 77) || code == 85 || code == 86) { /* snow */
		for (int i = 0; i < 3; i++) {
			disc(d, x + U(11 + i * 9), by + U(2 + (i % 2) * 4), U(2) > 1 ? U(2) : 1, level, m);
		}
	} else { /* rain */
		for (int i = 0; i < 3; i++) {
			seg(d, x + U(12 + i * 8), by, x + U(9 + i * 8), by + U(7), level, m);
		}
	}
#undef U
}

/* "6" and a small degree ring after it; its width. */
static int degrees(struct gx_dl *d, const struct gx_font *f, const char *t, int x, int y, uint8_t level, const struct gx_move *m)
{
	int w = gx_dl_text(d, &sh.glyphs, f, t, x, y, m, level, NULL);
	int r = f->height >= 30 ? 4 : 3;
	struct gx_rr ring = {.fill = 0, .border = (int8_t)level, .radius = (uint16_t)r, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, x + w + 3), gx_my(m, y + 4), (uint16_t)(2 * r), (uint16_t)(2 * r), &ring, NULL);
	return w + 3 + 2 * r;
}

/* The WMO code from the words, for a phone that sends only them. */
static int code_of(const char *words)
{
	static const struct { const char *w; int code; } k[] = {
		{"Thunder", 95}, {"Snow", 73}, {"Rain", 63}, {"Shower", 81}, {"Drizzle", 53}, {"Fog", 45},
		{"Overcast", 3}, {"Partly", 2}, {"Clear", 0},
	};
	for (size_t i = 0; i < sizeof k / sizeof k[0]; i++) {
		if (strstr(words, k[i].w)) {
			return k[i].code;
		}
	}
	return 2;
}

/* One place of the Dashboard: its kind, in its rectangle (px). */
static void place_draw(struct gx_dl *d, char kind, int x, int y, int w, int h, const struct gx_move *m)
{
	const struct glyphos_dash *dash = sh.dash;
	char a[DASH_TEXT + 1], b[DASH_TEXT + 1], c[DASH_TEXT + 1], e[DASH_TEXT + 1], lab[3 * DASH_TEXT + 40];
	switch (kind) {
	case 'k': {
		int hh, mm;
		clock_now(&hh, &mm);
		if (!clock_known()) { /* no 00:00: what is needed for the time */
			bool big = h >= 90 && w >= 240;
			gx_dl_text(d, &sh.glyphs, &glyphos_font_digits, "--:--", x - 2, y + (big ? 14 : 4), m, 9, NULL);
			char out[DASH_TEXT + 4];
			const char *why = tr("OPEN GLYPHOS ON THE PHONE FOR THE TIME");
			if (big) {
				char lines[3][DASH_TEXT + 4];
				int n = wrap_lines(SMALL, why, w - 8, lines, 3);
				for (int i = 0; i < n; i++) {
					label(d, lines[i], x, y + 64 + i * 17, m, 8);
				}
			} else {
				label(d, fit(SMALL, why, w - 4, out, sizeof out), x, y + 50, m, 8);
			}
			break;
		}
		char t[8], date[24];
		snprintf(t, sizeof t, "%02d:%02d", hh, mm);
		date_text(date, sizeof date);
		if (h >= 90 && w >= 240) { /* big: 76 px */
			gx_dl_text(d, &sh.glyphs, CLOCK, t, x - 4, y, m, 15, NULL);
			label(d, date, x, y + 82, m, 8);
		} else { /* 39 px, the date beside or under it */
			int tw = gx_dl_text(d, &sh.glyphs, &glyphos_font_digits, t, x - 2, y + 4, m, 15, NULL);
			if (w - tw > 110) {
				label(d, date, x + tw + 14, y + 24, m, 8);
			} else if (h >= 70) {
				label(d, date, x, y + 50, m, 8);
			}
		}
		break;
	}
	case 'c':
		if (dash && dash->count[DASH_CALENDAR]) {
			field(dash->line[DASH_CALENDAR][0], 0, a, sizeof a);
			field(dash->line[DASH_CALENDAR][0], 1, b, sizeof b);
			upper(a);
			/* When ("DOMANI  TUTTO IL GIORNO", "10:30"), cut to the box: no "NEXT" before it. */
			char cut[DASH_TEXT + 4];
			snprintf(lab, sizeof lab, "%s", fit(SMALL, a, w - 4, cut, sizeof cut));
			place_text(d, lab, b, x, y, w, h, m, VALUE, false);
		} else {
			place_text(d, tr("NEXT"), tr("Nothing coming up"), x, y, w, h, m, 6, false);
		}
		break;
	case 'n':
		if (dash && dash->count[DASH_NOTIFICATIONS]) {
			field(dash->line[DASH_NOTIFICATIONS][0], 0, a, sizeof a);
			field(dash->line[DASH_NOTIFICATIONS][0], 1, b, sizeof b);
			upper(a);
			snprintf(lab, sizeof lab, "%s  %d", a, dash->total[DASH_NOTIFICATIONS]);
			place_text(d, lab, b, x, y, w, h, m, VALUE, true);
		} else {
			place_text(d, tr("NOTIFICATIONS"), tr("All clear"), x, y, w, h, m, 6, false);
		}
		break;
	case 'w':
		if (dash && dash->count[DASH_WEATHER]) {
			const char *line = dash->line[DASH_WEATHER][0];
			char lo[16], hi[16];
			field(line, 0, a, sizeof a);
			field(line, 1, b, sizeof b);
			field(line, 2, c, sizeof c);
			field(line, 3, lo, sizeof lo);
			field(line, 4, hi, sizeof hi);
			char cs[8];
			field(line, 5, cs, sizeof cs);
			int code = cs[0] ? atoi(cs) : code_of(c);
			upper(a);
			label(d, a, x, y + 2, m, LABEL);
			snprintf(lab, sizeof lab, tr("LOW %s  HIGH %s"), lo, hi);
			int lw = gx_text_width(SMALL, lab);
			bool tall = h >= 90, top = gx_text_width(SMALL, a) + 16 + lw <= w;
			if (top) {
				label(d, lab, x + w - lw, y + 2, m, 9);
			}
			/* The picture, the degrees, the words (if they fit). */
			/* Below the label, never over it (the sun's rays reach the icon's top edge). */
			int isz = tall ? 40 : 28, ty = y + (tall ? 26 : 20);
			weather_icon(d, code, x, ty, isz, 15, m);
			const struct gx_font *tf = tall ? &glyphos_font_digits : sh.sys->text;
			int xx = x + isz + 10;
			xx += degrees(d, tf, b, xx, ty + (tall ? 0 : 0), VALUE, m) + 12;
			if (tall) {
				char out[DASH_TEXT + 4];
				gx_dl_text(d, &sh.glyphs, sh.sys->text, fit(sh.sys->text, tr(c), w, out, sizeof out), x, ty + 46, m, 12, NULL);
				if (!top) {
					label(d, lab, x, y + h - 14, m, 9);
				}
			} else if (x + w - xx > 50) {
				char out[DASH_TEXT + 4];
				gx_dl_text(d, &sh.glyphs, SMALL, fit(SMALL, tr(c), x + w - xx, out, sizeof out), xx, ty + 6, m, 11, NULL);
			}
		} else {
			place_text(d, tr("WEATHER"), tr("Not yet"), x, y, w, h, m, 6, false);
		}
		break;
	case 's': {
		label(d, tr("STOCKS"), x, y + 2, m, LABEL);
		int count = dash ? dash->count[DASH_STOCKS] : 0;
		if (!count) {
			gx_dl_text(d, &sh.glyphs, sh.sys->text, tr("None yet"), x, y + 18, m, 6, NULL);
			break;
		}
		if (h >= 90) { /* tall: a row each, the price too */
			for (int i = 0; i < count && i < 4; i++) {
				const char *line = dash->line[DASH_STOCKS][i];
				field(line, 0, a, sizeof a);
				field(line, 1, b, sizeof b);
				field(line, 2, c, sizeof c);
				upper(a);
				int yy = y + 22 + i * 19;
				gx_dl_text(d, &sh.glyphs, SMALL, a, x, yy, m, 9, NULL);
				gx_dl_text(d, &sh.glyphs, SMALL, b, x + w / 2 - gx_text_width(SMALL, b), yy, m, 13, NULL);
				gx_dl_text(d, &sh.glyphs, SMALL, c, x + w - gx_text_width(SMALL, c), yy, m, (uint8_t)(c[0] == '-' ? 7 : 15), NULL);
			}
		} else {
			int xx = x;
			for (int i = 0; i < count && i < 4; i++) {
				const char *line = dash->line[DASH_STOCKS][i];
				field(line, 0, a, sizeof a);
				field(line, 2, c, sizeof c);
				upper(a);
				int need = gx_text_width(SMALL, a) + 5 + gx_text_width(SMALL, c);
				if (xx + need > x + w) {
					break;
				}
				int ww = gx_dl_text(d, &sh.glyphs, SMALL, a, xx, y + 20, m, 9, NULL);
				ww += gx_dl_text(d, &sh.glyphs, SMALL, c, xx + ww + 5, y + 20, m, (uint8_t)(c[0] == '-' ? 7 : 15), NULL);
				xx += ww + 18;
			}
		}
		break;
	}
	case 'g':
		if (dash && dash->count[DASH_CHART]) {
			const char *line = dash->line[DASH_CHART][0];
			field(line, 0, a, sizeof a);
			field(line, 1, b, sizeof b);
			field(line, 2, c, sizeof c);
			field(line, 3, e, sizeof e);
			upper(a);
			/* The symbol, the price and the change, in one line. */
			int xx = x + gx_dl_text(d, &sh.glyphs, SMALL, a, x, y + 2, m, 9, NULL) + 10;
			xx += gx_dl_text(d, &sh.glyphs, SMALL, b, xx, y + 2, m, 15, NULL) + 10;
			gx_dl_text(d, &sh.glyphs, SMALL, c, xx, y + 2, m, (uint8_t)(c[0] == '-' ? 7 : 15), NULL);
			int n = (int)strlen(e) / 2;
			const int top = y + 20, gh = h - 24;
			int px = -1, py = 0;
			for (int i = 0; i < n; i++) {
				int v = (e[2 * i] - '0') * 10 + (e[2 * i + 1] - '0');
				v = v < 0 ? 0 : v > 99 ? 99 : v;
				int gx = x + (n > 1 ? i * w / (n - 1) : 0), gy = top + gh - v * gh / 99;
				if (px >= 0) { /* 2 px thick */
					gx_dl_line(d, gx_mx(m, px), gx_my(m, py), gx_mx(m, gx), gx_my(m, gy), 14, NULL);
					gx_dl_line(d, gx_mx(m, px), gx_my(m, py + 1), gx_mx(m, gx), gx_my(m, gy + 1), 14, NULL);
				}
				px = gx;
				py = gy;
			}
		} else {
			place_text(d, tr("CHART"), tr("Not yet"), x, y, w, h, m, 6, false);
		}
		break;
	case 'e':
		if (dash && dash->count[DASH_NEWS]) {
			field(dash->line[DASH_NEWS][0], 0, a, sizeof a);
			field(dash->line[DASH_NEWS][0], 1, b, sizeof b);
			upper(a);
			place_text(d, a, b, x, y, w, h, m, VALUE, false);
		} else {
			place_text(d, tr("NEWS"), tr("Not yet"), x, y, w, h, m, 6, false);
		}
		break;
	default:
		/* The user's own: a label and a text, the phone works them out. */
		if (kind >= 'A' && kind <= 'H' && dash && kind - 'A' < dash->count[DASH_CUSTOM] && dash->line[DASH_CUSTOM][kind - 'A'][0]) {
			field(dash->line[DASH_CUSTOM][kind - 'A'], 0, a, sizeof a);
			field(dash->line[DASH_CUSTOM][kind - 'A'], 1, b, sizeof b);
			upper(a);
			place_text(d, a, b[0] ? b : "...", x, y, w, h, m, VALUE, false);
		}
		break;
	}
}

/*
 * The Dashboard: its places as the phone laid them out (by default the clock, big, on the left;
 * the next event and the latest notification on the right), and the strip along the bottom.
 */
static void page_dash(struct gx_dl *d, const struct gx_move *m)
{
	struct place p[8];
	char strip[16];
	int n = places(p, 8, strip, sizeof strip);
	for (int i = 0; i < n; i++) {
		int x = GRID_X + p[i].x * CELL_W + (p[i].x ? 12 : 0), y = GRID_Y + p[i].y * CELL_H;
		int w = p[i].w * CELL_W - (p[i].x ? 12 : 0) - (p[i].x + p[i].w < 4 ? 14 : 0);
		int h = p[i].h * CELL_H - 4;
		if (p[i].x) { /* a hairline between places side by side */
			gx_dl_fill(d, gx_mx(m, x - 14), gx_my(m, y + 6), gx_px(1), gx_px(h - 8), 3);
		}
		place_draw(d, p[i].kind, x, y, w, h, m);
	}
	ticker(d, m);
}

/* A closed outline through `n` points, 2 px. */
static void outline(struct gx_dl *d, const int (*pt)[2], int n, uint8_t level, const struct gx_move *m)
{
	for (int i = 0; i < n; i++) {
		seg(d, pt[i][0], pt[i][1], pt[(i + 1) % n][0], pt[(i + 1) % n][1], level, m);
	}
}

/* An app's picture, drawn (about 48 px around cx, cy); false: no picture for it (its letters then). */
static bool app_icon(struct gx_dl *d, const char *nm, int cx, int cy, const struct gx_move *m)
{
	const uint8_t L = 15;
	if (tr_any(nm, "Assistant") || !strcmp(nm, "Juno")) { /* a four-pointed star and a small one */
		const int p[8][2] = {{cx - 4, cy - 24}, {cx + 2, cy - 6}, {cx + 20, cy}, {cx + 2, cy + 6},
				     {cx - 4, cy + 24}, {cx - 10, cy + 6}, {cx - 28, cy}, {cx - 10, cy - 6}};
		outline(d, p, 8, L, m);
		const int q[4][2] = {{cx + 18, cy - 24}, {cx + 22, cy - 18}, {cx + 18, cy - 12}, {cx + 14, cy - 18}};
		outline(d, q, 4, L, m);
		return true;
	}
	if (tr_any(nm, "Navigator")) { /* an arrow, pointing ahead */
		const int p[4][2] = {{cx - 20, cy + 2}, {cx + 20, cy - 18}, {cx + 2, cy + 20}, {cx - 1, cy + 4}};
		outline(d, p, 4, L, m);
		return true;
	}
	if (tr_any(nm, "Notes")) { /* a page, folded at a corner, and lines */
		const int p[5][2] = {{cx - 16, cy - 22}, {cx + 8, cy - 22}, {cx + 16, cy - 14}, {cx + 16, cy + 22}, {cx - 16, cy + 22}};
		outline(d, p, 5, L, m);
		for (int k = 0; k < 3; k++) {
			seg(d, cx - 9, cy - 6 + k * 9, cx + (k == 2 ? 2 : 9), cy - 6 + k * 9, L, m);
		}
		return true;
	}
	if (tr_any(nm, "News")) { /* a paper: a headline, lines */
		struct gx_rr r = {.fill = 0, .border = L, .radius = 4, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 22), gx_my(m, cy - 17), 44, 34, &r, NULL);
		struct gx_rr h = {.fill = L, .border = -1, .radius = 1, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 15), gx_my(m, cy - 10), 30, 5, &h, NULL);
		for (int k = 0; k < 2; k++) {
			seg(d, cx - 15, cy + 2 + k * 7, cx + (k ? 5 : 15), cy + 2 + k * 7, L, m);
		}
		return true;
	}
	if (tr_any(nm, "Stocks")) { /* a line going up */
		seg(d, cx - 22, cy + 18, cx + 22, cy + 18, 8, m);
		const int p[5][2] = {{cx - 20, cy + 10}, {cx - 8, cy - 2}, {cx + 2, cy + 6}, {cx + 20, cy - 16}, {cx + 20, cy - 16}};
		for (int i = 0; i < 3; i++) {
			seg(d, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], L, m);
		}
		seg(d, cx + 10, cy - 16, cx + 20, cy - 16, L, m);
		seg(d, cx + 20, cy - 16, cx + 20, cy - 6, L, m);
		return true;
	}
	if (tr_any(nm, "Timer")) { /* a dial, its hand, the button on top */
		struct gx_rr r = {.fill = 0, .border = L, .radius = 18, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 18), gx_my(m, cy - 14), 36, 36, &r, NULL);
		seg(d, cx, cy + 4, cx, cy - 6, L, m);
		seg(d, cx, cy + 4, cx + 8, cy + 10, L, m);
		seg(d, cx - 5, cy - 22, cx + 5, cy - 22, L, m);
		return true;
	}
	if (tr_any(nm, "Notifications")) { /* a bell: its knob, a rounded dome flaring to a rim, the clapper */
		const int p[13][2] = {{cx - 3, cy - 18}, {cx + 3, cy - 18}, {cx + 9, cy - 15}, {cx + 13, cy - 9},
				      {cx + 14, cy - 1}, {cx + 15, cy + 6}, {cx + 18, cy + 11}, {cx + 21, cy + 14},
				      {cx - 21, cy + 14}, {cx - 18, cy + 11}, {cx - 15, cy + 6}, {cx - 14, cy - 1},
				      {cx - 13, cy - 9}};
		const int q[14][2] = {{p[0][0], p[0][1]}, {p[1][0], p[1][1]}, {p[2][0], p[2][1]}, {p[3][0], p[3][1]},
				      {p[4][0], p[4][1]}, {p[5][0], p[5][1]}, {p[6][0], p[6][1]}, {p[7][0], p[7][1]},
				      {p[8][0], p[8][1]}, {p[9][0], p[9][1]}, {p[10][0], p[10][1]}, {p[11][0], p[11][1]},
				      {p[12][0], p[12][1]}, {cx - 9, cy - 15}};
		outline(d, q, 14, L, m);
		seg(d, cx, cy - 18, cx, cy - 22, L, m);
		disc(d, cx, cy + 19, 3, L, m);
		return true;
	}
	if (tr_any(nm, "Weather")) { /* the sun behind a cloud */
		weather_icon(d, 2, cx - 24, cy - 24, 48, L, m);
		return true;
	}
	if (tr_any(nm, "Translate")) { /* two speech bubbles, one behind the other: two languages */
		struct gx_rr a = {.fill = 0, .border = 8, .radius = 6, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 4), gx_my(m, cy - 22), 28, 22, &a, NULL);
		struct gx_rr b = {.fill = 0, .border = L, .radius = 6, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 24), gx_my(m, cy - 8), 32, 24, &b, NULL);
		seg(d, cx - 16, cy + 15, cx - 20, cy + 23, L, m); /* its tail */
		seg(d, cx - 20, cy + 23, cx - 8, cy + 15, L, m);
		seg(d, cx - 17, cy, cx + 1, cy, L, m); /* a line said */
		seg(d, cx - 17, cy + 8, cx - 5, cy + 8, L, m);
		return true;
	}
	if (tr_any(nm, "Teleprompter")) { /* a script going by: the line being read, marked */
		struct gx_rr r = {.fill = 0, .border = L, .radius = 5, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 20), gx_my(m, cy - 22), 40, 44, &r, NULL);
		seg(d, cx - 11, cy - 11, cx + 11, cy - 11, 7, m);
		struct gx_rr h = {.fill = L, .border = -1, .radius = 1, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 13), gx_my(m, cy - 3), 26, 5, &h, NULL);
		seg(d, cx - 11, cy + 11, cx + 5, cy + 11, 7, m);
		return true;
	}
	if (tr_any(nm, "Captions")) { /* a screen, and what is said written along its bottom */
		struct gx_rr r = {.fill = 0, .border = L, .radius = 6, .outside = -1};
		gx_dl_round_rect(d, gx_mx(m, cx - 24), gx_my(m, cy - 18), 48, 36, &r, NULL);
		seg(d, cx - 15, cy + 1, cx - 3, cy + 1, 8, m);
		seg(d, cx + 3, cy + 1, cx + 15, cy + 1, 8, m);
		seg(d, cx - 15, cy + 9, cx + 7, cy + 9, L, m);
		return true;
	}
	if (tr_any(nm, "Music")) { /* a note */
		disc(d, cx - 10, cy + 14, 7, L, m);
		seg(d, cx - 4, cy + 14, cx - 4, cy - 20, L, m);
		seg(d, cx - 4, cy - 20, cx + 14, cy - 12, L, m);
		return true;
	}
	return false;
}

/* The app `i`'s name (as the phone sent it, in the user's language). */
static const char *app_name(int i)
{
	return sh.names && i >= 0 && i < sh.apps ? sh.names + i * sh.stride : "";
}

/*
 * An app's page, among the Dashboard's and Status's: its tile, its name, a glance at what it has
 * (the weather now, the latest headline, the stocks, the notifications), and "tap to open".
 */
/* What an app is, in a line: shown under its name in the apps' list. NULL: it says nothing. */
static const char *app_about(const char *nm)
{
	static const struct {
		const char *en, *about;
	} k[] = {
		{"Weather", "The sky where you are"},
		{"News", "Your feeds' headlines"},
		{"Stocks", "The stocks you follow"},
		{"Notes", "Your notes, to read"},
		{"Notifications", "What the phone showed"},
		{"Navigator", "The way to anywhere"},
		{"Assistant", "Ask it anything"},
		{"Music", "What is playing"},
		{"Timer", "A countdown up top"},
		{"Translate", "Others' words, translated"},
		{"Teleprompter", "Your speech, as you read it"},
		{"Captions", "Their words, written down"},
	};
	for (size_t j = 0; j < sizeof k / sizeof k[0]; j++) {
		if (tr_any(nm, k[j].en)) {
			return tr(k[j].about);
		}
	}
	return !strcmp(nm, "Juno") ? tr("Ask it anything") : NULL;
}

static void page_app(struct gx_dl *d, int i, const struct gx_move *m, int tx)
{
	const struct glyphos_dash *dash = sh.dash;
	const char *nm = app_name(i);
	char a[DASH_TEXT + 1], b[DASH_TEXT + 1], c[DASH_TEXT + 1], out[DASH_TEXT + 4];
	const int ty = 50, ts = 84, x = tx + ts + 26, w = W - M - x;
	/* Only its outline: a filled tile is drawn pixel by pixel at every frame of a page turn. */
	struct gx_rr tile = {.fill = 0, .border = 12, .radius = 22, .outside = -1};
	gx_dl_round_rect(d, gx_mx(m, tx), gx_my(m, ty), ts, ts, &tile, NULL);
	bool weather = tr_any(nm, "Weather") && dash && dash->count[DASH_WEATHER];
	if (weather) {
		field(dash->line[DASH_WEATHER][0], 5, a, sizeof a);
		weather_icon(d, a[0] ? atoi(a) : 2, tx + 18, ty + 18, 48, 15, m);
	} else if (!app_icon(d, nm, tx + ts / 2, ty + ts / 2, m)) { /* its first two letters */
		char k[3] = {nm[0], nm[0] ? nm[1] : 0, 0};
		if (k[0] >= 'a' && k[0] <= 'z') {
			k[0] = (char)(k[0] - 32);
		}
		if (k[1] >= 'A' && k[1] <= 'Z') {
			k[1] = (char)(k[1] + 32);
		}
		const struct gx_font *f = sh.sys->text;
		gx_dl_text(d, &sh.glyphs, f, k, tx + ts / 2 - gx_text_width(f, k) / 2, ty + ts / 2 - 14, m, 15, NULL);
	}
	gx_dl_text(d, &sh.glyphs, sh.sys->text, fit(sh.sys->text, nm, w, out, sizeof out), x, ty + 2, m, 15, NULL);
	/* What it is, under its name. */
	const char *about = app_about(nm);
	if (about) {
		gx_dl_text(d, &sh.glyphs, SMALL, fit(SMALL, about, w, out, sizeof out), x, ty + 30, m, 7, NULL);
	}
	/* A glance. */
	int y = ty + (about ? 52 : 40);
	if (weather) {
		const char *line = dash->line[DASH_WEATHER][0];
		field(line, 0, a, sizeof a);
		field(line, 1, b, sizeof b);
		field(line, 2, c, sizeof c);
		upper(a);
		label(d, a, x, y, m, LABEL);
		int xx = x + degrees(d, sh.sys->text, b, x, y + 16, VALUE, m) + 14;
		gx_dl_text(d, &sh.glyphs, SMALL, fit(SMALL, tr(c), W - M - xx, out, sizeof out), xx, y + 22, m, 11, NULL);
	} else if (tr_any(nm, "News") && dash && dash->count[DASH_NEWS]) {
		field(dash->line[DASH_NEWS][0], 0, a, sizeof a);
		field(dash->line[DASH_NEWS][0], 1, b, sizeof b);
		upper(a);
		label(d, a, x, y, m, LABEL);
		char lines[2][DASH_TEXT + 4];
		int n = wrap_lines(SMALL, b, w, lines, 2);
		for (int k = 0; k < n; k++) {
			gx_dl_text(d, &sh.glyphs, SMALL, lines[k], x, y + 18 + k * 17, m, 12, NULL);
		}
	} else if (tr_any(nm, "Stocks") && dash && dash->count[DASH_STOCKS]) {
		for (int k = 0; k < dash->count[DASH_STOCKS] && k < 3; k++) {
			const char *line = dash->line[DASH_STOCKS][k];
			field(line, 0, a, sizeof a);
			field(line, 1, b, sizeof b);
			field(line, 2, c, sizeof c);
			upper(a);
			int yy = y + k * 18;
			gx_dl_text(d, &sh.glyphs, SMALL, a, x, yy, m, 9, NULL);
			gx_dl_text(d, &sh.glyphs, SMALL, b, x + 150 - gx_text_width(SMALL, b), yy, m, 13, NULL);
			gx_dl_text(d, &sh.glyphs, SMALL, c, x + 230 - gx_text_width(SMALL, c), yy, m, (uint8_t)(c[0] == '-' ? 7 : 15), NULL);
		}
	} else if (tr_any(nm, "Notifications")) {
		if (dash && dash->count[DASH_NOTIFICATIONS]) {
			field(dash->line[DASH_NOTIFICATIONS][0], 0, a, sizeof a);
			field(dash->line[DASH_NOTIFICATIONS][0], 1, b, sizeof b);
			upper(a);
			label(d, a, x, y, m, LABEL);
			gx_dl_text(d, &sh.glyphs, SMALL, fit(SMALL, b, w, out, sizeof out), x, y + 18, m, 12, NULL);
		} else {
			gx_dl_text(d, &sh.glyphs, SMALL, tr("All clear"), x, y, m, 8, NULL);
		}
	} else if (tr_any(nm, "Assistant") || !strcmp(nm, "Juno")) {
		gx_dl_text(d, &sh.glyphs, SMALL, tr("Tap and speak, or hold the right bar anywhere"), x, y, m, 9, NULL);
	} else if (tr_any(nm, "Navigator")) {
		gx_dl_text(d, &sh.glyphs, SMALL, tr("Where to?"), x, y, m, 9, NULL);
	}
	const char *hint = tr("HOLD TO OPEN");
	label(d, hint, W - M - gx_text_width(SMALL, hint), 156, m, 6);
}

/*
 * The apps: one page, a short list on the left (small, one row each), the one chosen bright in a
 * frame; on the right a glance at it (its tile, the weather now, the headline, the stocks). Going
 * down the list only the frame moves (a short slide) and the glance changes: no page turn.
 */
#define LIST_X M
#define LIST_W 200
#define LIST_Y 44
#define ROW 24
#define ROWS 5
#define GLANCE_X 270

static int list_first(int hl)
{
	int first = hl - ROWS / 2;
	if (first > sh.apps - ROWS) {
		first = sh.apps - ROWS;
	}
	return first < 0 ? 0 : first;
}

/* `from`: the row the frame comes from (a move down the list), -1: it is there already. */
static void page_apps(struct gx_dl *d, int hl, int from, const struct gx_move *m)
{
	const struct gx_font *f = &glyphos_font_read;
	int first = list_first(hl);
	char out[DASH_TEXT + 4];
	struct gx_rr frame = {.fill = 0, .border = 12, .radius = 7, .outside = -1};
	int at = LIST_Y + (hl - first) * ROW - 3;
	if (from >= 0 && list_first(from) == first) {
		struct gx_timing t = gx_progress(160, 0);
		gx_dl_round_rect(d, gx_px(LIST_X - 8), gx_anim(t, GX_EASE_OUT_CUBIC, LIST_Y + (from - first) * ROW - 3, at),
				 LIST_W + 16, ROW, &frame, NULL);
	} else {
		gx_dl_round_rect(d, gx_mx(m, LIST_X - 8), gx_my(m, at), LIST_W + 16, ROW, &frame, NULL);
	}
	for (int k = first; k < sh.apps && k < first + ROWS; k++) {
		const char *nm = fit(f, app_name(k), LIST_W, out, sizeof out);
		gx_dl_text(d, &sh.glyphs, f, nm, LIST_X, LIST_Y + (k - first) * ROW, m, (uint8_t)(k == hl ? 15 : 6), NULL);
	}
	/* More above or below: a small mark. */
	if (first > 0) {
		label(d, "^", LIST_X + LIST_W - 6, LIST_Y - 18, m, 4);
	}
	if (first + ROWS < sh.apps) {
		label(d, "v", LIST_X + LIST_W - 6, LIST_Y + ROWS * ROW - 2, m, 4);
	}
	/* The glance at the one chosen: still in a page turn, rising in a little going down the list. */
	struct gx_move in = from >= 0 ? gx_slide(gx_progress(200, 40), GX_EASE_OUT_CUBIC, 0, 10, 0, 0) : *m;
	page_app(d, hl, &in, GLANCE_X);
}

/* The page indicator: the apps are one mark. */
static int mark_of(int page)
{
	return page >= PAGES ? PAGES : page;
}

static void draw_page(struct gx_dl *d, int page, const struct gx_move *m, uint32_t delay, bool sweep)
{
	if (page >= PAGES) {
		page_apps(d, page - PAGES, -1, m);
		return;
	}
	switch (page) {
	case 0: page_dash(d, m); break;
	default: page_status(d, m, delay, sweep); break;
	}
}

/* The top bar: a dot and the page's name on the left, the time and the battery on the right. */
static void draw_chrome(struct gx_dl *d, int page, const struct gx_move *title_move)
{
	struct gx_rr dot = {.fill = 15, .border = -1, .radius = 2, .outside = -1};
	gx_dl_round_rect(d, gx_px(M), gx_px(BAR_Y + 4), 5, 5, &dot, NULL);
	char t[24] = "";
	if (page >= PAGES) { /* the apps' page */
		snprintf(t, sizeof t, "%s", tr("APPS"));
	}
	gx_dl_text(d, &sh.glyphs, SMALL, page >= PAGES ? t : tr(page_title[page]), M + 14, BAR_Y, title_move, 8, NULL);

	/* Right to left: the battery (one: both arms' average, with its %), a phone crossed out when
	 * none is connected (the time, the calendar, the apps need it), the time on the other pages. */
	int x = W - M;
	{
		int sum = 0, n = 0;
		for (int side = 0; side < 2; side++) {
			int pct = sh.sys->battery_of ? sh.sys->battery_of(side == 1) : (side == (sh.sys->is_right() ? 1 : 0) ? sh.sys->battery() : -2);
			if (pct >= 0) {
				sum += pct > 100 ? 100 : pct;
				n++;
			}
		}
		int pct = n ? (sum + n / 2) / n : -1;
		x -= 23;
		battery_icon(d, x, BAR_Y + 1, pct, 7);
		if (pct >= 0) {
			char b[8];
			snprintf(b, sizeof b, "%d%%", pct);
			x -= 6 + gx_text_width(SMALL, b);
			gx_dl_text(d, &sh.glyphs, SMALL, b, x, BAR_Y, NULL, 8, NULL);
		}
		x -= 14;
	}
	bool phone = sh.sys->phone(), app = phone && (!sh.sys->app || sh.sys->app());
	if (!phone) {
		x -= 10;
		phone_off(d, x, BAR_Y - 1);
		x -= 14;
	}
	if (!app) { /* the glyphOS app not answering: Juno cannot either */
		x -= 16;
		juno_off(d, x, BAR_Y - 1);
		x -= 12;
	}
	if (page != 0) { /* the Dashboard has it big */
		int hh, mm;
		char t[8];
		clock_now(&hh, &mm);
		if (clock_known()) {
			snprintf(t, sizeof t, "%02d:%02d", hh, mm);
		} else {
			snprintf(t, sizeof t, "--:--");
		}
		x -= 4 + gx_text_width(SMALL, t);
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
	shell_indicator(d, PAGES + (sh.apps ? 1 : 0), mark_of(from), mark_of(to), t);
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
	int n = PAGES + sh.apps;
	to = ((to % n) + n) % n;
	if (to == from) {
		return false;
	}
	sh.page = to;
	struct gx_dl d;
	gx_dl_begin(&d, list_buf, GLYPHOS_LIST_CAP);
	gx_dl_clear(&d, 0, NULL);
	if (from >= PAGES && to >= PAGES) {
		/* Down (or up) the apps' list: the same page, the frame moves. */
		struct gx_move still = gx_still();
		gx_glyphs_reset(&sh.glyphs);
		draw_chrome(&d, to, &still);
		page_apps(&d, to - PAGES, from - PAGES, &still);
		draw_dots(&d, to, to, gx_progress(1, 0));
		return present(&d);
	}
	/*
	 * The new page takes the old one's place, rising a little as it comes (as the glance does
	 * going down the apps' list): quick, and little of it moves. Both pages sliding right across
	 * the lens was too much to follow — and it was two whole pages in one list, which could
	 * overflow it.
	 */
	(void)dir;
	struct gx_timing step = gx_progress(200, 0);
	struct gx_move in = gx_slide(gx_progress(190, 30), GX_EASE_OUT_CUBIC, 0, 12, 0, 0);
	struct gx_move title = gx_slide(gx_progress(170, 30), GX_EASE_OUT_CUBIC, 0, 7, 0, 0);
	gx_glyphs_reset(&sh.glyphs);
	draw_page(&d, to, &in, 70, true);
	sh.sweep_due = to == 1;
	draw_chrome(&d, to, &title);
	draw_dots(&d, from, to, step);
	return present(&d);
}

int shell_page(void)
{
	return sh.page;
}

void shell_set_choice(int k)
{
	sh.choice = k;
}

void shell_set_page(int page)
{
	int n = PAGES + sh.apps;
	sh.page = ((page % n) + n) % n;
}

void shell_set_apps(int apps, const char *names, int stride)
{
	sh.apps = apps < 0 ? 0 : apps;
	sh.names = names;
	sh.stride = stride;
}


/* To another page, as the other lens did: a slide. */
bool shell_goto(int page)
{
	int n = PAGES + sh.apps;
	page = ((page % n) + n) % n;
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
