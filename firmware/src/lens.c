/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "lens.h"

#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/byteorder.h>

#include "board.h"
#include "netlink.h"
#include "link.h"
#include "link_v2.h"
#include "mic.h"
#include "radio.h"

LOG_MODULE_REGISTER(lens, LOG_LEVEL_INF);

/*
 * The packet, 32 bytes. Byte 0 must not be 0x10 or 0x11 (the link's idle
 * packets), and the network core drops a packet whose byte 0x11 repeats the
 * last one's: that byte is a counter.
 *
 *   [0] 'g'  [1] version  [2] kind
 *   kind STATE (master -> slave): [3] on  [4] tab  [5] page  [6] [7] unused
 *     [8] changes so far  [9] battery  [10] link  [11..12] free heap KB
 *     [13..14] heap KB  [15..16] frame time, 10 us  [18..21] uptime s
 *     [22..23] link messages  [24..27] frames  [28..31] clock, minutes
 *     [32..35] when what is on show started, master ms  [36..39] the master's ms as sent (little-endian)
 *     [40] the state's number  [41] the app frames shown (view.app_seq)  [42] brightness
 *   kind TAPS  (slave -> master): [3] taps [4] double taps [5] long presses, so far
 *     [6] the last state's number it got  [7] [8] the app tab, and the app frames it has
 *     [9] releases (the end of a long press) so far
 */
#define MAGIC 0x67
#define VERSION 12 /* 12: Juno with no app on both lenses (byte 10, bits 5-6); 11: the slave's frame time (bytes 14-15 of its taps), the frame in half-ms;  1: 0.3, 2: the view, 3: the numbers, 4: the clock, 5: the timing, 6: acks and app frames, 7: brightness, 8: releases, 9: home (a 3 s hold), 10: the update as one (byte 16; the frame in ms, byte 15) */
#define KIND_STATE 1
#define KIND_TAPS 2
#define PKT_LEN 44
#define PKT_SEQ 0x11
#define REPEAT_MS 250
#define RESEND_MS 12 /* a new state, again and again until the slave says it has it */
#define RESEND_MAX 40

static struct lens_state now;
static uint8_t counts[5]; /* slave: taps, double taps, long presses, releases, homes so far */
static uint8_t touch_downs, touch_ups; /* slave: fingers on and off its bar so far */
static void (*touch_cb)(bool down);
static K_MUTEX_DEFINE(lock);
static void (*follow_cb)(const struct lens_state *s);
static void (*gestured_cb)(enum gesture g);
static uint8_t seq;
static uint8_t state_no, acked_no;   /* master: the state's number, and the slave's last ack */
static int resends;
static uint8_t got_no;               /* slave: the last state's number it got */
static uint8_t app_tab, app_count;   /* slave: the app frames it has */
static void (*peer_cb)(uint8_t tab, uint8_t count);
static uint8_t own_battery = 255, own_update;
static int64_t state_sent_at;          /* master: when this state number first went */
static uint8_t timed_no;               /* master: the state whose ack was timed */
static int32_t rtt_ms = 30;            /* master: there and back, smoothed (ms) */ /* this arm's, for the other one */
static atomic_t peer_battery = ATOMIC_INIT(255);
static atomic_t own_frame, peer_frame; /* frame times (10 us units): this arm's, the other's (0: unknown) */
static atomic_t peer_update, peer_update_at, master_saw_me;

static void send(struct k_work *w);
static K_WORK_DELAYABLE_DEFINE(repeat, send);
static atomic_t host_view;

void lens_host_view(bool on)
{
	atomic_set(&host_view, on);
	k_work_reschedule(&repeat, K_NO_WAIT);
}

static void send(struct k_work *w)
{
	uint8_t p[PKT_LEN] = {MAGIC, VERSION};
	k_mutex_lock(&lock, K_FOREVER);
	if (board_is_right()) {
		p[2] = KIND_STATE;
		const struct gsys_view *v = &now.view;
		const struct lens_numbers *n = &now.numbers;
		uint8_t b[6] = {v->on, v->tab, v->page, v->switcher, v->highlight, v->changes};
		memcpy(p + 3, b, sizeof b);
		p[9] = n->battery;
		/* The link (bit 0), the language (bits 1-3), the app answering (bit 4). */
		p[10] = (uint8_t)((n->link & 1) | (n->lang & 7) << 1 | (n->link & 2 ? 1 << 4 : 0) | (n->juno_local & 3) << 5);
		sys_put_le16(n->heap_free_kb, p + 11);
		sys_put_le16(n->heap_size_kb, p + 13);
		/* The frame's time in ms (one byte); byte 16 the update as one (byte 17 is the packet's
		 * sequence: the update put there was overwritten by it, and the left lens showed a
		 * counter as "updating", over and over). */
		p[15] = (uint8_t)MIN(n->frame_us10 / 50, 255); /* in half-ms: both lenses' average (server.c) */
		sys_put_le32(n->uptime_s, p + 18);
		sys_put_le16(n->messages, p + 22);
		sys_put_le32(n->frames, p + 24);
		sys_put_le32(n->clock_min, p + 28);
		sys_put_le32(v->at, p + 32);
		p[40] = state_no;
		p[41] = v->app_seq;
		p[42] = n->brightness;
		p[43] = own_update;
		/* The update as one: the master's figure for both arms, the one both lenses show. */
		p[16] = lens_update_overall();
	} else {
		p[2] = KIND_TAPS;
		memcpy(p + 3, counts, 3);
		p[9] = counts[3];
		p[10] = counts[4];
		p[6] = got_no;
		p[7] = app_tab;
		p[8] = app_count;
		p[11] = own_battery;
		p[12] = touch_downs;
		p[13] = touch_ups;
		sys_put_le16((uint16_t)atomic_get(&own_frame), p + 14); /* its frame time, for the average */
		p[43] = own_update;
	}
	bool unacked = board_is_right() && acked_no != state_no && resends < RESEND_MAX;
	if (unacked) {
		resends++;
	}
	k_mutex_unlock(&lock);
	seq = seq == 0xff ? 1 : seq + 1;
	p[PKT_SEQ] = seq;
	sys_put_le32((uint32_t)k_uptime_get(), p + 36); /* last: as near the radio as can be */
	netlink_esb_send(p, sizeof p);
	/*
	 * The phone follows too, as a third lens (its own glyphOS, drawing what the lenses show): once
	 * for each new state, not at every resend to the other arm (every 12 ms, up to 40 times: with
	 * Juno's panel moving that filled Bluetooth, and the microphone's pieces waited behind it until
	 * they were dropped: 0.1 s of a sentence reached the phone). While the microphone streams, a
	 * few times a second at most: the voice first.
	 */
	static uint8_t viewed_no = 0xff;
	static int64_t viewed_at;
	int64_t now_ms = k_uptime_get();
	bool fresh = p[2] != KIND_TAPS && p[40] != viewed_no;
	int64_t gap = mic_on() ? 300 : 40;
	if (board_is_right() && atomic_get(&host_view) &&
	    ((fresh && now_ms - viewed_at >= gap) || now_ms - viewed_at >= 1000)) {
		viewed_no = p[40];
		viewed_at = now_ms;
		uint8_t e[2 + PKT_LEN] = {GLYPHOS_LINK_EVENT, L2_VIEW};
		memcpy(e + 2, p, PKT_LEN);
		radio_link_send(e, sizeof e);
	}
	k_work_reschedule(&repeat, K_MSEC(unacked ? RESEND_MS : REPEAT_MS));
}

/*
 * The master's clock on the slave: master ms minus slave ms. Each packet
 * gives it plus the time the packet took, never less: the largest of the
 * last seconds' samples is the closest. Two windows, so that it follows the
 * crystals' drift.
 */
static int32_t offset_best[2] = {INT32_MIN, INT32_MIN};
static int64_t window_at;

static void clock_sample(uint32_t master_ms)
{
	int64_t now = k_uptime_get();
	int32_t sample = (int32_t)(master_ms - (uint32_t)now);
	if (now - window_at > 4000) {
		window_at = now;
		offset_best[1] = offset_best[0];
		offset_best[0] = INT32_MIN;
	}
	if (sample > offset_best[0]) {
		offset_best[0] = sample;
	}
}

static int32_t offset(void)
{
	return offset_best[0] > offset_best[1] ? offset_best[0] : offset_best[1];
}

int lens_rtt(void)
{
	return rtt_ms;
}

bool lens_synced(void)
{
	return offset_best[0] != INT32_MIN || offset_best[1] != INT32_MIN;
}

uint32_t lens_master_to_local(uint32_t master_ms)
{
	return master_ms - (uint32_t)offset();
}

int64_t lens_shared_now(void)
{
	int64_t now = k_uptime_get();
	return board_is_right() || !lens_synced() ? now : now + offset();
}

static void received(const uint8_t *p, size_t len)
{
	if (len >= 2 && p[0] == MAGIC && p[1] != VERSION) {
		/* The other arm runs another glyphOS: nothing it says is understood, and the lenses go
		 * apart (one on, one off). Said in the log; the app says to update both. */
		static int64_t said;
		if (k_uptime_get() - said > 10000) {
			said = k_uptime_get();
			LOG_WRN("the other arm speaks link version %u, this one %u: update both arms", p[1], VERSION);
		}
		return;
	}
	if (len < PKT_LEN || p[0] != MAGIC) {
		return;
	}
	/* The other arm being updated (0: not), and the slave's battery. */
	uint8_t was = (uint8_t)atomic_set(&peer_update, p[43]);
	atomic_set(&peer_update_at, (atomic_val_t)k_uptime_get_32());
	if (p[2] == KIND_STATE) {
		atomic_set(&master_saw_me, p[16]); /* the update as one, as the master has it */
	} else if (was != p[43]) {
		k_work_reschedule(&repeat, K_NO_WAIT); /* the master: the slave's new % to it at once */
	}
	if (p[2] == KIND_TAPS) {
		atomic_set(&peer_battery, p[11]);
		atomic_set(&peer_frame, sys_get_le16(p + 14));
	}
	if (p[2] == KIND_STATE && follow_cb) {
		static struct lens_state last;
		static bool have;
		clock_sample(sys_get_le32(p + 36));
		struct lens_state s;
		memset(&s, 0, sizeof s);
		s.view = (struct gsys_view){.on = p[3], .tab = p[4], .page = p[5],
					    .switcher = p[6], .highlight = p[7], .changes = p[8],
					    .at = sys_get_le32(p + 32), .app_seq = p[41]};
		s.numbers = (struct lens_numbers){.battery = p[9], .link = (uint8_t)((p[10] & 1) | ((p[10] >> 4) & 1) << 1), .lang = (uint8_t)((p[10] >> 1) & 7),
						  .heap_free_kb = sys_get_le16(p + 11),
						  .heap_size_kb = sys_get_le16(p + 13),
						  .frame_us10 = (uint16_t)(p[15] * 50),
						  .messages = sys_get_le16(p + 22),
						  .uptime_s = sys_get_le32(p + 18),
						  .frames = sys_get_le32(p + 24),
						  .clock_min = sys_get_le32(p + 28),
						  .brightness = p[42], .juno_local = (uint8_t)((p[10] >> 5) & 3)};
		if (!have || memcmp(&s, &last, sizeof s) != 0) {
			have = true;
			last = s;
			follow_cb(&s);
		}
		if (p[40] != got_no) {
			got_no = p[40];
			k_work_reschedule(&repeat, K_NO_WAIT); /* the ack, at once */
		}
	} else if (p[2] == KIND_TAPS && gestured_cb) {
		static const enum gesture kinds[5] = {GESTURE_TAP, GESTURE_DOUBLE_TAP, GESTURE_LONG_PRESS,
						      GESTURE_RELEASE, GESTURE_HOME};
		static uint8_t seen[5];
		static bool have;
		uint8_t now_counts[5] = {p[3], p[4], p[5], p[9], p[10]};
		for (int k = 0; k < 5 && have; k++) {
			for (uint8_t n = (uint8_t)(now_counts[k] - seen[k]); n; n--) {
				gestured_cb(kinds[k]);
			}
		}
		/* A finger on the slave's bar, or off: the latest of the two counts tells which. */
		static uint8_t downs, ups;
		if (have && touch_cb && (p[12] != downs || p[13] != ups)) {
			touch_cb((uint8_t)(p[12] - p[13]) != 0); /* more on than off: on */
		}
		downs = p[12];
		ups = p[13];
		have = true;
		memcpy(seen, now_counts, sizeof seen);
		k_mutex_lock(&lock, K_FOREVER);
		acked_no = p[6];
		/* The time a new state takes to reach the slave and its ack to come back. */
		if (acked_no == state_no && timed_no != state_no && state_sent_at) {
			timed_no = state_no;
			int32_t t = (int32_t)(k_uptime_get() - state_sent_at);
			if (t >= 0 && t < 500) {
				rtt_ms = (rtt_ms * 7 + t) / 8;
			}
		}
		k_mutex_unlock(&lock);
		static uint8_t peer_tab = 0xff, peer_count;
		if (peer_cb && (p[7] != peer_tab || p[8] != peer_count)) {
			peer_tab = p[7];
			peer_count = p[8];
			peer_cb(peer_tab, peer_count);
		}
	}
}

void lens_touch(bool down)
{
	k_mutex_lock(&lock, K_FOREVER);
	if (down) {
		touch_downs++;
	} else {
		touch_ups++;
	}
	k_mutex_unlock(&lock);
	k_work_reschedule(&repeat, K_NO_WAIT);
}

void lens_on_touch(void (*cb)(bool down))
{
	touch_cb = cb;
}

void lens_on_peer(void (*cb)(uint8_t tab, uint8_t count))
{
	peer_cb = cb;
}

void lens_report_app(uint8_t tab, uint8_t count)
{
	k_mutex_lock(&lock, K_FOREVER);
	bool changed = tab != app_tab || count != app_count;
	app_tab = tab;
	app_count = count;
	k_mutex_unlock(&lock);
	if (changed) {
		k_work_reschedule(&repeat, K_NO_WAIT);
	}
}

void lens_init(void (*follow)(const struct lens_state *s), void (*gestured)(enum gesture g))
{
	follow_cb = follow;
	gestured_cb = gestured;
	netlink_on_esb(received);
	k_work_reschedule(&repeat, K_MSEC(REPEAT_MS));
}

void lens_publish(const struct lens_state *s)
{
	k_mutex_lock(&lock, K_FOREVER);
	/* A new view goes at once; new numbers alone with the next repeat (every 250 ms). */
	bool moved = memcmp(&now.view, &s->view, sizeof now.view) != 0 ||
		     now.numbers.clock_min != s->numbers.clock_min || /* a new minute: on both at once */
		     now.numbers.brightness != s->numbers.brightness;
	now = *s;
	if (moved) {
		state_no++;
		resends = 0;
		state_sent_at = k_uptime_get();
	}
	k_mutex_unlock(&lock);
	if (moved) {
		k_work_reschedule(&repeat, K_NO_WAIT);
	}
}

void lens_gesture(enum gesture g)
{
	if (g < GESTURE_TAP || g > GESTURE_HOME) {
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	counts[g - GESTURE_TAP]++;
	k_mutex_unlock(&lock);
	k_work_reschedule(&repeat, K_NO_WAIT);
}

void lens_set_frame(uint32_t frame_us)
{
	atomic_set(&own_frame, (atomic_val_t)MIN(frame_us / 10, 0xffff));
}

uint32_t lens_peer_frame_us(void)
{
	return (uint32_t)atomic_get(&peer_frame) * 10;
}

void lens_set_own(uint8_t battery, uint8_t update)
{
	k_mutex_lock(&lock, K_FOREVER);
	bool changed = update != own_update;
	if (battery != 255) {
		own_battery = battery;
	}
	own_update = update;
	k_mutex_unlock(&lock);
	if (changed) {
		k_work_reschedule(&repeat, K_NO_WAIT);
	}
}

uint8_t lens_update_overall(void)
{
	/*
	 * The glasses as one device: one figure for the update, the slower arm's (0 none, 1 + percent).
	 * The master works it out from its own and the slave's; the slave shows the master's.
	 */
	if (board_is_right()) {
		uint8_t a = own_update, b = lens_peer_update();
		return !a ? b : !b ? a : MIN(a, b);
	}
	bool master = (uint32_t)k_uptime_get_32() - (uint32_t)atomic_get(&peer_update_at) <= 3000;
	return master ? (uint8_t)atomic_get(&master_saw_me) : own_update;
}

uint8_t lens_peer_update(void)
{
	if ((uint32_t)k_uptime_get_32() - (uint32_t)atomic_get(&peer_update_at) > 3000) {
		return 0; /* not heard lately: not updating (or gone to restart) */
	}
	return (uint8_t)atomic_get(&peer_update);
}

int lens_peer_battery(void)
{
	uint8_t b = (uint8_t)atomic_get(&peer_battery);
	return b > 100 ? -1 : b;
}

uint16_t lens_sync_lead(void)
{
	/* Half there and back is the way there; the ack can wait for the slave's next packet, so most of
	 * it, and a margin for a packet lost on the way (sent again 12 ms later). */
	int32_t lead = rtt_ms + 20;
	return (uint16_t)(lead < 30 ? 30 : lead > 120 ? 120 : lead);
}
