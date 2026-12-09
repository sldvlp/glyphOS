/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "gesture.h"

enum gesture gesture_touch(struct gesture_state *g, bool down, int64_t now)
{
	if (down) {
		if (!g->down) {
			g->down = true;
			g->long_fired = false;
			g->home_fired = false;
			g->down_at = now;
		}
		return GESTURE_NONE;
	}
	if (!g->down) {
		return GESTURE_NONE;
	}
	g->down = false;
	if (g->long_fired) {
		return GESTURE_RELEASE; /* the long press was reported: now its end */
	}
	if (g->tap_pending && now - g->tap_at <= GESTURE_DOUBLE_MS) {
		g->tap_pending = false;
		return GESTURE_DOUBLE_TAP;
	}
	g->tap_pending = true;
	g->tap_at = now;
	return GESTURE_NONE;
}

enum gesture gesture_tick(struct gesture_state *g, int64_t now)
{
	if (g->down && !g->long_fired && now - g->down_at >= GESTURE_LONG_MS) {
		g->long_fired = true;
		g->tap_pending = false;
		return GESTURE_LONG_PRESS;
	}
	if (g->down && g->long_fired && !g->home_fired && now - g->down_at >= GESTURE_HOME_MS) {
		g->home_fired = true;
		return GESTURE_HOME;
	}
	if (g->tap_pending && !g->down && now - g->tap_at > GESTURE_DOUBLE_MS) {
		g->tap_pending = false;
		return GESTURE_TAP;
	}
	return GESTURE_NONE;
}

const char *gesture_name(enum gesture e)
{
	switch (e) {
	case GESTURE_TAP: return "tap";
	case GESTURE_DOUBLE_TAP: return "double tap";
	case GESTURE_LONG_PRESS: return "long press";
	case GESTURE_RELEASE: return "release";
	case GESTURE_HOME: return "home";
	default: return "none";
	}
}

enum gesture_action gesture_action(enum gesture e, bool shell_on)
{
	if (e == GESTURE_NONE || e == GESTURE_RELEASE || e == GESTURE_HOME) {
		return ACTION_NONE;
	}
	if (!shell_on) {
		return ACTION_OPEN;
	}
	switch (e) {
	case GESTURE_TAP: return ACTION_NEXT;
	case GESTURE_DOUBLE_TAP: return ACTION_PREVIOUS;
	case GESTURE_LONG_PRESS: return ACTION_CLOSE;
	default: return ACTION_NONE;
	}
}
