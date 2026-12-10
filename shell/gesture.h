/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS - gestures on the touch bar, from its touch and release events.
 *
 * The bar says only "touched" and "released"; time does the rest:
 *   tap         a short touch, with no second one within GESTURE_DOUBLE_MS
 *   double tap  two short touches, the second within GESTURE_DOUBLE_MS
 *   long press  held for GESTURE_LONG_MS (reported while still held)
 *   home        still held at GESTURE_HOME_MS (after the long press)
 * Plain C, no clock of its own: the caller passes the time in ms. Used by the
 * firmware and by the simulator alike.
 */
#ifndef GLYPHOS_GESTURE_H_
#define GLYPHOS_GESTURE_H_
#include <stdbool.h>
#include <stdint.h>

#define GESTURE_LONG_MS 550
#define GESTURE_DOUBLE_MS 250 /* a tap is told this long after it: shorter, quicker */
#define GESTURE_HOME_MS 2000 /* held this long: back to the Dashboard, from anywhere */

/* RELEASE: the finger left the bar after a long press (hold to talk ends). */
enum gesture { GESTURE_NONE, GESTURE_TAP, GESTURE_DOUBLE_TAP, GESTURE_LONG_PRESS, GESTURE_RELEASE, GESTURE_HOME };

struct gesture_state {
	bool down, long_fired, home_fired, tap_pending;
	int64_t down_at, tap_at;
};

/* Feed the bar's events as they come; each may complete a gesture. */
enum gesture gesture_touch(struct gesture_state *g, bool down, int64_t now_ms);
/* Call regularly (every ~20-40 ms): gestures that complete with time (long press, a lone tap). */
enum gesture gesture_tick(struct gesture_state *g, int64_t now_ms);

const char *gesture_name(enum gesture e);

/* What glyphOS does with a gesture (the same on the glasses and in the simulator). */
enum gesture_action { ACTION_NONE, ACTION_OPEN, ACTION_CLOSE, ACTION_NEXT, ACTION_PREVIOUS };
/*
 *   shell closed: any gesture opens it
 *   shell open:   tap = next page, double tap = previous page, long press = close
 */
enum gesture_action gesture_action(enum gesture e, bool shell_on);

#endif
