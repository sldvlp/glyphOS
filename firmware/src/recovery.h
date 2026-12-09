/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: getting out of a bad build without opening the glasses.
 *
 * The bootloader overwrites the old image with the new one, so it cannot go
 * back by itself. What glyphOS can do: a watchdog restarts an arm that hangs,
 * and an arm that failed to come up three times in a row starts in safe mode
 * (Bluetooth and updates only: no display, no shell), where a good build can
 * be sent over the air as usual. The next restart tries the normal way again.
 */
#ifndef GLYPHOS_RECOVERY_H_
#define GLYPHOS_RECOVERY_H_
#include <stdbool.h>
#include <stdint.h>

/* First thing at start: counts the attempt; true if this start is in safe mode. */
bool recovery_start(void);
bool recovery_safe_mode(void);
/* The watchdog: 60 s without this and the arm restarts. */
void recovery_feed(void);
/* The arm ran fine for a while: the attempts count from zero again. */
void recovery_healthy(void);

/* The time of day across a restart (not a power cut): seconds since 1970, 0 if unknown. */
uint32_t recovery_clock(void);
void recovery_keep_clock(uint32_t epoch);

#endif
