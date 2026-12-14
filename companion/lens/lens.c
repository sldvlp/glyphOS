/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS in the companion app: a third lens, in WebAssembly. The very code of the glasses
 * (core/, shell/: the system, the shell, the fonts), run as the left lens runs it: following the
 * right arm's view (its VIEW events: the packet the arms send each other) and drawing the same
 * messages the phone sends the glasses. So the app shows what the lenses show, frame by frame,
 * at the phone's frame rate, with almost no Bluetooth.
 *
 * Built by companion/lens/build.sh (clang, wasm32-wasi). JS: companion/src/lens.ts.
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "../../core/gx_list.h"
#include "../../shell/buffers.h"
#include "../../shell/fonts.h"
#include "../../shell/shell.h"
#include "../../shell/system.h"

#define W 640
#define H 200
#define EXPORT(name) __attribute__((export_name(name)))
#define IMPORT(name) __attribute__((import_module("env"), import_name(name)))

/* The phone's local time, seconds since 1970 (JS). */
IMPORT("local_epoch") extern uint32_t local_epoch(void);

static struct gsys sys;
static uint8_t fb[W / 2 * H];

/* The right arm's numbers (Status shows them, as on the left lens). */
static struct {
	uint8_t battery, link, brightness;
	uint16_t heap_free_kb, heap_size_kb, frame_us10, messages;
	uint32_t uptime_s, frames;
	int have;
} n;

static uint32_t sys_now(void) { return local_epoch(); }
static int sys_battery(void) { return !n.have || n.battery == 255 ? -1 : n.battery; }
static bool sys_phone(void) { return true; }
/*
 * The glasses themselves, on the phone (no glasses at hand): this lens is then the master, as the
 * right arm is. It answers the phone's messages (its events go back through lens_event) and takes
 * the touch bars' gestures from the app's buttons.
 */
static bool master;
/* The last view followed: only one that changed is taken (lens_view). */
static uint8_t view_last[11];
static int view_have;
IMPORT("lens_event") extern void lens_event(const uint8_t *msg, int len);
static void send_event(void *user, const uint8_t *msg, size_t len)
{
	(void)user;
	lens_event(msg, (int)len);
}
static bool sys_right(void) { return master; }
static void sys_stats(struct glyphos_stats *st)
{
	st->libc_free = -1;
	st->uptime_s = n.uptime_s;
	st->frames = n.frames;
	st->frame_us = (uint32_t)n.frame_us10 * 10;
	st->heap_free = n.have ? (int32_t)n.heap_free_kb * 1024 : -1;
	st->heap_size = n.have ? (int32_t)n.heap_size_kb * 1024 : -1;
	st->link_messages = n.messages;
}
/* Each arm's battery, as the app knows them (the left's from its own report): both, as on the lenses. */
static int batteries[2] = {-1, -1};
static int sys_battery_of(bool right)
{
	if (right && n.have && n.battery != 255) {
		return n.battery;
	}
	return batteries[right ? 1 : 0];
}
EXPORT("lens_batteries") void lens_batteries(int left, int right)
{
	batteries[0] = left;
	batteries[1] = right;
}
static const struct glyphos_sys gsys_sys = {sys_now, sys_battery, sys_phone, sys_right, &glyphos_font_text,
					    &glyphos_font_digits, sys_stats, sys_battery_of};

static void no_report(void *user, uint8_t tab, uint8_t count)
{
	(void)user;
	(void)tab;
	(void)count;
}

/* The right arm's clock on ours: its ms minus ours; each packet gives it plus its time on the way. */
static int32_t offset_best[2] = {INT32_MIN, INT32_MIN};
static double window_at;

EXPORT("lens_init") void lens_init(void)
{
	struct gsys_port port = {.sys = &gsys_sys, .right = master, .report = no_report, .send = master ? send_event : NULL};
	gsys_init(&sys, &port);
}

/* The glasses themselves (1), or a lens following the real ones again (0): from scratch either way. */
EXPORT("lens_master") void lens_master(int on, double now)
{
	master = on != 0;
	n.have = 0;
	view_have = 0; /* the real glasses' view, whatever it is, is new to a lens started again */
	lens_init();
	/* The glasses themselves: lit. Following the real ones: dark until they say what they show
	 * (it showed the Home, lit, over glasses whose screen was off). */
	gsys_screen(&sys, master, (int64_t)now);
}

/* A touch bar's gesture (enum gesture: 1 tap, 2 double tap, 3 held, 4 let go), from the app. */
EXPORT("lens_gesture") void lens_gesture(int g, int left, double now)
{
	if (master) {
		gsys_gesture_arm(&sys, (enum gesture)g, left != 0, (int64_t)now);
	}
}

static uint8_t inbox[4096];
EXPORT("lens_inbox") uint8_t *lens_inbox(void) { return inbox; }
EXPORT("lens_fb") uint8_t *lens_fb(void) { return fb; }

static uint16_t le16(const uint8_t *p) { return (uint16_t)(p[0] | p[1] << 8); }
static uint32_t le32(const uint8_t *p) { return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }

/* A VIEW event's packet (lens.c, kind STATE), in the inbox; `now`: the phone's ms. */
EXPORT("lens_view") void lens_view(int len, double now)
{
	const uint8_t *p = inbox;
	if (master || len < 44 || p[2] != 1 /* KIND_STATE */) {
		return;
	}
	int32_t sample = (int32_t)(le32(p + 36) - (uint32_t)(int64_t)now);
	if (now - window_at > 4000) {
		window_at = now;
		offset_best[1] = offset_best[0];
		offset_best[0] = INT32_MIN;
	}
	if (sample > offset_best[0]) {
		offset_best[0] = sample;
	}
	int32_t offset = offset_best[0] > offset_best[1] ? offset_best[0] : offset_best[1];

	n.have = 1;
	n.battery = p[9];
	n.link = p[10];
	n.heap_free_kb = le16(p + 11);
	n.heap_size_kb = le16(p + 13);
	n.frame_us10 = (uint16_t)(p[15] * 50); /* ms, one byte (byte 16: the update) */
	n.uptime_s = le32(p + 18);
	n.messages = le16(p + 22);
	n.frames = le32(p + 24);

	/* As the left lens: only a view that changed (the packets repeat), from the right arm's moment. */
	uint8_t raw[11];
	memcpy(raw, p + 3, 6);
	memcpy(raw + 6, p + 32, 4);
	raw[10] = p[41];
	if (view_have && !memcmp(raw, view_last, sizeof raw)) {
		return;
	}
	view_have = 1;
	memcpy(view_last, raw, sizeof raw);
	struct gsys_view v = {.on = p[3], .tab = p[4], .page = p[5], .switcher = p[6], .highlight = p[7],
			      .changes = p[8], .at = le32(p + 32) - (uint32_t)offset, .app_seq = p[41]};
	gsys_follow(&sys, &v, (int64_t)now);
}

/* A message the phone sent the glasses (the Dashboard, the tabs, an app's drawing), in the inbox. */
EXPORT("lens_host") void lens_host(int len, double now)
{
	gsys_host_message(&sys, inbox, (size_t)len, (int64_t)now);
}

/* The frame for `now` (ms); 1 if the picture changed, 2 if it still moves. */
EXPORT("lens_frame") int lens_frame(double now)
{
	bool moving = false;
	bool drew = gsys_frame(&sys, (int64_t)now, fb, &moving);
	bool badge = gsys_overlay(&sys, (int64_t)now, fb, drew);
	return (drew || badge ? 1 : 0) | (moving || gsys_animating(&sys) || sys.badge_end || sys.wait_end || sys.busy_until ? 2 : 0);
}
