/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the two arms as one pair of glasses.
 *
 * The master (right arm) has the IMU that sees the head move and the touch bar
 * the shell listens to; it tells the slave what the shell shows (screen on or
 * off, which tab, which page, the carousel) over the ESB link, again and again, and the slave
 * follows. The slave's own touch bar counts its gestures and sends the counts
 * back the same way. A lost packet costs nothing: the next one says the same.
 */
#ifndef GLYPHOS_LENS_H_
#define GLYPHOS_LENS_H_
#include <stdbool.h>
#include <stdint.h>

#include "gesture.h"
#include "system.h"

/* The numbers Status shows: the master's, so that both lenses show the same. */
struct lens_numbers {
	uint8_t battery;       /* %, 255 unknown */
	uint8_t link;          /* a phone or computer is connected */
	uint8_t lang;          /* 1 + glyphOS's language (shell/lang.h); 0 unknown (an older master) */
	uint16_t heap_free_kb, heap_size_kb;
	uint16_t frame_us10;   /* the time a frame takes, in 10 us */
	uint16_t messages;     /* link messages so far */
	uint32_t uptime_s;
	uint32_t frames;
	uint32_t clock_min;     /* the master's clock, minutes since 1970: both lenses tell the same time */
	uint8_t brightness;     /* the panel's level, 0..42: both lenses equally bright */
	uint8_t juno_local;     /* Juno with no app: 0 none, 1 listening, 2 "the app is needed" (system.h) */
};

/* What the master shows: the system's view (system.h), and its numbers. */
struct lens_state {
	struct gsys_view view;
	struct lens_numbers numbers;
};

/*
 * On the slave, `follow` is called when the master's state changes; on the
 * master, `gestured` for each gesture on the slave's touch bar. Both on the IPC thread.
 */
void lens_init(void (*follow)(const struct lens_state *s), void (*gestured)(enum gesture g));

/* On the master: what the shell shows now. */
void lens_publish(const struct lens_state *s);

/* On the slave: a gesture on its touch bar, for the master. */
void lens_gesture(enum gesture g);

/* On the master: the view's packets to the phone too (L2_VIEW), for the app's own lens. */
void lens_host_view(bool on);

/* The slave: which app frames it has (the master waits for them, shell/system.c). */
void lens_report_app(uint8_t tab, uint8_t count);
/* The master: called (on the IPC thread) when the slave's report changes. */
/* The master: the other arm's link, there and back (ms, smoothed). */
int lens_rtt(void);
/* The slave: a finger on its bar, or off (the master's microphone records from the touch). */
void lens_touch(bool down);
/* The master: told of the slave's touches. */
void lens_on_touch(void (*cb)(bool down));
void lens_on_peer(void (*cb)(uint8_t tab, uint8_t count));

/* On the slave: a time on the master's clock (ms, 32 bits) on its own. */
uint32_t lens_master_to_local(uint32_t master_ms);
bool lens_synced(void);
/* The master's clock, on either arm (ms): frames on both fall on the same ticks. */
int64_t lens_shared_now(void);

/*
 * Both arms: this arm's battery (%, 255 unknown) and its update (0 none, 1 + per cent while an
 * update comes in), for the other arm; and the other arm's. The lens shows an update of either.
 */
void lens_set_own(uint8_t battery, uint8_t update);
/* This arm's frame time (us), told to the master; the master: the slave's (0: not heard). */
void lens_set_frame(uint32_t frame_us);
uint32_t lens_peer_frame_us(void);
uint8_t lens_peer_update(void);
/* The update on both arms as one figure, the same on both lenses (the master's): 0 none, 1 + percent. */
uint8_t lens_update_overall(void);
int lens_peer_battery(void); /* on the master: the slave's, -1 unknown */
/* On the master: how far ahead a change should start so the slave starts it at the same moment (ms). */
uint16_t lens_sync_lead(void);

#endif
