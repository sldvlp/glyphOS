/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: when the head is "up", as the wearer showed it.
 *
 * The IMU sits in the arm at an angle that differs between pairs and faces,
 * so a fixed tilt threshold is wrong for many. Calibration records gravity
 * twice: looking ahead, and looking up where the dashboard should open. The
 * head is up once it has turned at least 80% of the way from the first to
 * the second (and is nearer the second), down below 55%. Kept in flash.
 */
#ifndef GLYPHOS_HEADCAL_H_
#define GLYPHOS_HEADCAL_H_
#include <stdbool.h>

void headcal_load(void);
bool headcal_valid(void);
/* step 0: looking ahead now; 1: looking up now (then saved). */
bool headcal_record(int step);
void headcal_clear(void);
/* How far up the head is, 0 ahead .. 100 at the calibrated angle (more beyond). */
int headcal_progress(const float g[3]);
/* Degrees between the two calibrated positions; 0 if none. */
int headcal_span(void);
/* Calibrating (after step 0): degrees from the "ahead" just recorded; -999 otherwise. */
int headcal_from_ahead(const float g[3]);
/* Degrees from looking ahead (the calibrated pose, else a usual one), any direction: 0..180. */
float headcal_off_ahead(const float g[3]);

#endif
