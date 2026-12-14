/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS - the system on the glasses: what is on the lens, and why.
 *
 * One of these per lens. It owns three display contexts and decides which one
 * is shown:
 *   Home      the built-in shell (Dashboard, Status, About)
 *   an app    a tab whose screens a host (the phone or a computer) draws over
 *             the link: the app runs there, the glasses only show it
 *   switcher  the tab carousel, opened with a long press
 *
 * Inputs: the head (up: screen on, down: off), touch-bar gestures, messages
 * from the host (link v2, see link_v2.h), and the time. Output: frames, and
 * events for the host (tab changed, a gesture in an app, the head).
 *
 * Plain C over the core: the firmware and the simulator (tools/glyphsim) run
 * the same code, so what the simulator shows is what the glasses do.
 */
#ifndef GLYPHOS_SYSTEM_H_
#define GLYPHOS_SYSTEM_H_
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "../core/gx_list.h"
#include "gesture.h"
#include "shell.h"

#define GSYS_MAX_APPS 14
#define GSYS_NAME_MAX 20
#define JUNO_MAX_LINES 5 /* Juno's panel: lines of words */
#define JUNO_DRAW_MAX 1200 /* Juno's panel: what the host draws in it (a table, a chart), as ops */

/* What the system needs from the program around it. */
struct gsys_port {
	const struct glyphos_sys *sys; /* for the shell: clock, battery, fonts... */
	/* Sends a message to the host (link_v2.h); may be NULL. */
	void (*send)(void *user, const uint8_t *msg, size_t len);
	/* The host set the clock: seconds since 1970, local time. May be NULL. */
	void (*set_time)(void *user, uint32_t local_epoch);
	void *user;
	int instance; /* which shell instance (0 on the glasses) */
	bool right;   /* the right (master) lens */
	/*
	 * Head-up calibration, on the master: step 0 records looking ahead, 1
	 * looking up (and keeps both). Returns false if it could not (no IMU).
	 * May be NULL.
	 */
	bool (*calibrate)(void *user, int step);
	/*
	 * The follower: it has `count` frames of the app on `tab` (it tells the
	 * leader, which shows a frame only once both lenses have it). The leader:
	 * NULL, and `paired` says whether to wait for the follower at all.
	 */
	void (*report)(void *user, uint8_t tab, uint8_t count);
	bool paired;
	/* Brightness from the carousel: step 0 automatic, 1..7 dim to bright. May be NULL. */
	bool (*brightness)(void *user, int step);
	/* Hold to talk: the microphone on (true) or off. May be NULL. */
	void (*listen)(void *user, bool on);
	/* The host chose a language for glyphOS's own screens (lang.h): keep it. May be NULL. */
	void (*set_lang)(void *user, uint8_t lang);
	/* The voice the microphone hears now, 0-255 (Juno listening with no phone). May be NULL. */
	uint8_t (*mic_level)(void *user);
};

/* What one lens shows, so that the other can show the same (the lenses' link). */
struct gsys_view {
	uint8_t on;        /* the screen is on */
	uint8_t tab;       /* 0 Home, 1.. the apps */
	uint8_t page;      /* Home's page */
	uint8_t switcher;  /* 1 the carousel, 2 the head-up calibration, 3 brightness */
	uint8_t highlight; /* the carousel's item; the calibration's step */
	uint8_t changes;   /* goes up on every page turn and refresh, so the follower does the same */
	uint32_t at;       /* when what is on show started (presented, or the screen went off), ms */
	uint8_t app_seq;   /* the app's frames shown so far (the leader's count, for its tab) */
};

struct gsys {
	struct gsys_port port;
	struct gx_ctx *home, *app, *menu; /* allocated as needed (gx_alloc) */
	uint8_t *home_list;                /* the shell's list buffer */
	struct gx_ctx *showing;
	int64_t presented_at;
	int64_t fade_at;   /* the screen came on (fading in) or went off (fading out) */
	bool closing;      /* fading out: then black */
	bool animating;
	int64_t ticked;

	struct gsys_view v;
	uint8_t prev_highlight;
	uint8_t apps;                              /* app tabs the host announced */
	char names[GSYS_MAX_APPS][GSYS_NAME_MAX + 1];
	uint8_t juno_followed;                     /* the slave: the master's local Juno as last followed */
	int pages_were;                            /* APP_PAGES as last drawn (the app came or went) */
	uint8_t app_pages;                         /* the first apps, that have a page among the pages */
	uint8_t app_tab;                           /* the tab the app context holds (L2_BEGIN), 0 none */
	uint8_t app_count;                         /* its frames (28) received */
	uint8_t app_shown;                         /* of them, the one on show */
	/*
	 * The follower: the newest frame's root, kept back until the leader says it shows that frame
	 * (so the left lens never runs ahead of the right one), then put on show at the leader's moment.
	 */
	uint16_t pending_root;
	bool root_pending;
	bool app_holding; /* an app (one that does not talk) told of a hold, not yet of its release */
	bool hold_left;   /* the hold (talking, or an app's) is on the left bar */
	int64_t pending_at; /* since when (a frame the leader never shows, counts gone apart: not for ever) */
	uint8_t peer_tab, peer_count;              /* leader: what the follower has */
	int64_t waiting_since;                     /* leader: a frame waits for the follower since */
	/*
	 * Leader: how far ahead a change starts (ms), so that the follower, told over the arms' link,
	 * starts it at the very same moment: the link's measured time there and back, and a margin
	 * (firmware/src/lens.c). 0: at once (one lens, the simulator).
	 */
	uint16_t sync_ms;
	uint8_t bright_step;                       /* the brightness screen's step (0 automatic) */
	uint8_t app_flags;                         /* L2_BEGIN's: bit 0 the app takes the long press (hold to talk) */
	bool holding;                              /* a hold to talk is on */
	int64_t badge_end;                         /* a timer's end (local ms), or 0 */
	uint32_t badge_left;                       /* paused: what is left (ms) */
	bool badge_running;
	bool dash_dirty;                           /* new Dashboard lines, to draw once a page turn is over */
	int badge_drawn;                           /* the seconds last drawn, -1 none */
	bool menu_let_go;                          /* the press that opened the carousel has ended */
	bool home_block;                           /* this press chose in the carousel: no home when held on */
	bool menu_armed;                           /* carousel: held, selects when let go (unless held to home) */
	bool host;                                 /* a host said hello */
	struct glyphos_dash dash;                  /* the Dashboard's lines, from the host */
	/* Juno, the assistant, over whatever is on show (L2_JUNO): its panel, drawn by gsys_overlay. */
	uint8_t juno;                              /* 0 none, 1 listening, 2 thinking, 3 answer, 4 error, 5 info, 6 warning, 7 translating, 8 transcribing */
	uint8_t juno_level;                        /* the voice, listening (0-255) */
	uint8_t juno_page, juno_pages;
	uint8_t juno_n;                            /* lines */
	char juno_lines[JUNO_MAX_LINES][80];
	/* What the host drew in the panel instead of words (L2_JUNO_DRAW): text, boxes and lines, in
	 * screen coordinates, clipped to the panel. The panel is as tall as the host asked. */
	uint8_t juno_draw[JUNO_DRAW_MAX];
	uint16_t juno_draw_n;                      /* bytes of it, 0: words */
	uint8_t juno_draw_h;                       /* the panel's height with it */
	int juno_h;                                /* the panel's height as last drawn, 0 none */
	int64_t call_until;                        /* a call rings (L2_CALL): the left bar held refuses it, until then */
	int64_t wait_end;                          /* Juno getting ready on the phone (L2_WAIT): until when */
	int64_t busy_until;                        /* Juno is doing something: its sign at the top right until then */
	int juno_drawn;                            /* the moment last drawn (its animation's step) */
	bool juno_dirty;
	bool juno_hold;                            /* the right bar held: Juno listening */
	bool juno_mic_open;                        /* let go: the microphone left on for the host to close */
	int64_t juno_mic_at;                       /* since when (30 s at most) */
	/* Held with no app answering: Juno here, on its own, says the app is needed. */
	bool juno_asked;                           /* held: the host told (6), its answer awaited */
	int64_t juno_ask_at;
	bool juno_local;                           /* the panel is this lens's own, not the host's */
	bool juno_let_go;                          /* let go while local: the message next */
	int64_t juno_local_until;
	int64_t juno_host_at;                      /* the host's last word on the panel (it says it again every 2 s) */
	/* Juno's sign: a ring that opens into the voice's bar while listening, and closes again. */
	int juno_hw_from, juno_hw_to;              /* its half-width, from and to (12: the ring) */
	int64_t juno_morph_at;
	bool juno_morphing;
	bool docked;                               /* in the case, charging: the screen off, nothing turns it on */
};

void gsys_init(struct gsys *s, const struct gsys_port *port);

/* Inputs. Each may change what is shown. */
void gsys_head(struct gsys *s, bool up, int64_t now);
void gsys_gesture(struct gsys *s, enum gesture g, int64_t now);
/* A gesture on one arm's bar: the left one turns the pages (Dashboard, Status, the apps), the
 * right one is the page's own (an app's taps and holds; Status's quick settings). */
void gsys_gesture_arm(struct gsys *s, enum gesture g, bool left, int64_t now);
/* One link v2 message from the host. Returns false if it was refused. */
bool gsys_host_message(struct gsys *s, const uint8_t *msg, size_t len, int64_t now);

/* The other lens: what it shows, and showing the same. */
struct gsys_view gsys_view(const struct gsys *s);
/* glyphOS's own screens in another language (lang.h): kept (port.set_lang), the Dashboard redrawn. */
void gsys_language(struct gsys *s, uint8_t lang, int64_t now);
/* Juno's panel moving (listening, thinking): frames due even with nothing else moving. */
bool gsys_overlay_moving(const struct gsys *s);
/*
 * The follower shows what `v` says, timed as the leader timed it: v->at is
 * on the follower's own clock (the program converts it), so an animation runs
 * on both lenses at the same moment.
 */
/* The leader: what the follower reported (port.report). */
void gsys_peer(struct gsys *s, uint8_t tab, uint8_t count, int64_t now);
/* The head-up calibration is on show: head movements do not turn the screen off. */
bool gsys_calibrating(const struct gsys *s);
void gsys_follow(struct gsys *s, const struct gsys_view *v, int64_t now);

/* The leader: the right bar held 3 s. The Assistant, listening while the bar stays held. */
void gsys_assist(struct gsys *s, int64_t now);

/* The screen on or off, wherever it is (gsys_head leaves an app on when the head goes down). */
void gsys_screen(struct gsys *s, bool on, int64_t now);
/* In the case (charging) or out: in it the screen goes off and stays off. */
void gsys_dock(struct gsys *s, bool docked, int64_t now);

/*
 * Settings made on the phone, shown on the glasses as they are made: GSYS_PREVIEW_BRIGHT with the
 * brightness step (0 automatic, 1..7), GSYS_PREVIEW_CAL with the calibration's stage (0 look
 * ahead, 1 now look up, 2 saved, 3 failed), GSYS_PREVIEW_CLOSE back to what was on show.
 */
enum { GSYS_PREVIEW_BRIGHT, GSYS_PREVIEW_CAL, GSYS_PREVIEW_CLOSE };

/*
 * A timer's countdown, small at the top of whatever is on show (L2_BADGE), drawn into `fb` after the
 * frame. `drew`: gsys_frame just drew a frame (the badge goes on it again). True if it drew.
 */
bool gsys_overlay(struct gsys *s, int64_t now, uint8_t *fb, bool drew);
void gsys_preview(struct gsys *s, int what, int value, int64_t now);
/* Calibrating: where the head is now, in degrees from "ahead" (redrawn when it moves). */
void gsys_cal_live(struct gsys *s, int degrees, int64_t now);

/*
 * Renders the frame for `now` into `fb` (640 x 200, packed) if something has
 * to be drawn. Returns true if it drew; *moving says whether another frame is
 * due GX_FRAME_MS later. Call every frame while moving, otherwise when an input
 * came in or a second has passed (the clock).
 */
bool gsys_frame(struct gsys *s, int64_t now, uint8_t *fb, bool *moving);
bool gsys_animating(const struct gsys *s);

/* Juno with no app (the master's own panel): 0 none, 1 listening, 2 "the app is needed"; the slave follows it. */
uint8_t gsys_juno_local(const struct gsys *s);
void gsys_follow_juno_local(struct gsys *s, uint8_t state, int64_t now);

#endif
