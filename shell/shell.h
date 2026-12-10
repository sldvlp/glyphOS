/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - the shell: the screens you see when you look up.
 *
 * Three pages: Dashboard (the time, the next event, notifications, a ticker
 * of stocks and news), Status (the glasses in numbers) and About. A tap slides
 * to the next page, a double tap back. The apps are elsewhere (shell/system.c:
 * a long press opens them).
 * Every screen is one display list: the shell builds it when something
 * changes, the display server plays it, frame by frame, until it stops moving.
 */
#ifndef GLYPHOS_SHELL_H_
#define GLYPHOS_SHELL_H_

#include <stdbool.h>
#include <stdint.h>

#include "gx_text.h"

/* Numbers for the System page. */
struct glyphos_stats {
	uint32_t uptime_s;
	uint32_t frames;        /* frames in the last animation */
	uint32_t frame_us;      /* average time to draw and send one of them */
	int32_t heap_free;      /* the system heap glyphOS borrows from, bytes; -1 unknown */
	int32_t libc_free;      /* the firmware's own (newlib) heap, bytes; -1 unknown */
	uint32_t link_messages; /* draw-protocol messages from the phone */
	int32_t heap_size;      /* the system heap's size, bytes; -1 unknown */
};

/* What the shell needs from the glasses. */
struct glyphos_sys {
	uint32_t (*now)(void);       /* local time, seconds since 1970 */
	int (*battery)(void);        /* 0..100, or -1 */
	bool (*phone)(void);         /* a phone is connected */
	bool (*is_right)(void);      /* this lens is the right one */
	const struct gx_font *text;  /* ~26 px */
	const struct gx_font *digits;/* large digits and ':' */
	void (*stats)(struct glyphos_stats *out); /* may be NULL */
	int (*battery_of)(bool right); /* each arm's, 0..100 or -1; NULL: just `battery` */
	bool (*app)(void);           /* the glyphOS app answers (Juno can work); NULL: as `phone` */
};

enum shell_event { SHELL_TAP = 1, SHELL_DOUBLE_TAP = 2 };

/* Shells in one program: 1 on the glasses; the simulator runs both lenses in one process. */
#ifndef SHELL_INSTANCES
#define SHELL_INSTANCES 1
#endif
/* Which shell the calls below act on (each with its own context and list buffer). */
void shell_use(int instance);

void shell_init(struct gx_ctx *c, const struct glyphos_sys *sys);
/* Each returns true if it presented a new list: the display server restarts its clock. */
#define SHELL_PAGES 2 /* Dashboard, Status */

/*
 * What the Dashboard shows besides the time: lines the host sends (link v2's
 * DASH), per section. A line is fields split by '|': calendar "10:30|Standup",
 * notification "WhatsApp|Giada: arrivo", stock "AAPL|231.40|+1.2%",
 * news "ANSA|A headline". Printable ASCII (the host transliterates).
 */
/*
 * weather "Milano|12|Cloudy|8|14" (place, now, words, min, max); layout "calendar|notifications|ticker"
 * (the two places on the right, then the strip at the bottom; see shell.c); chart
 * "AAPL|231.40|+1.2%|<the day, 2 digits a point, 00..99>".
 */
/* DASH_INFO: the phone app's version, then its last log lines (the Status page).
 * DASH_CUSTOM: the user's own widgets, line i for kind 'A' + i, "LABEL|text". DASH_TICKER: the strip's pieces, "LABEL|text". */
enum { DASH_CALENDAR, DASH_NOTIFICATIONS, DASH_STOCKS, DASH_NEWS, DASH_WEATHER, DASH_LAYOUT, DASH_CHART, DASH_CUSTOM, DASH_TICKER, DASH_INFO, DASH_SECTIONS };
#define DASH_LINES 8
#define DASH_TEXT 96
struct glyphos_dash {
	uint8_t count[DASH_SECTIONS];  /* lines held */
	uint8_t total[DASH_SECTIONS];  /* how many there are (e.g. unread notifications) */
	char line[DASH_SECTIONS][DASH_LINES][DASH_TEXT + 1];
};
/* The Dashboard's data, for the current instance (kept by the caller). NULL: none yet. */
void shell_set_dash(const struct glyphos_dash *dash);
/* dir 0: rising (looking up); 1 / -1: sliding in from the right / left. */
bool shell_enter(int dir);
/* To page `to`, sliding (dir 1: the new page comes from the right). */
bool shell_turn(int to, int dir);
bool shell_tick(void); /* call every few seconds: Status's numbers, the time */
bool shell_wants_tick(void); /* true: call shell_tick() now, not in a second (Status's dials, once it has arrived) */
bool shell_redraw(void); /* the current page, still */
/* The page on show (0 = Status). shell_set_page() before shell_enter() chooses it. */
int shell_page(void);
void shell_set_page(int page);
/* Status: which quick setting is chosen (0 brightness, 1 head-up, 2 off). */
void shell_set_choice(int k);
bool shell_goto(int page);
/* App tabs after the pages: the page indicator counts them. */
/* The apps (gsys's names: `stride` bytes each): a page each after Status. */
void shell_set_apps(int apps, const char *names, int stride);
/* The page indicator, for the system's other screens: `count` segments, the bright one from `from` to `to`. */
void shell_indicator(struct gx_dl *d, int count, int from, int to, struct gx_timing t);
/* Bytes the last list took, and the most it may take. */
uint32_t shell_list_bytes(void);
uint32_t shell_list_capacity(void);

#endif
