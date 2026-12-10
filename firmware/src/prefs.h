/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS on the G1: settings kept across restarts (the second page of EMPTY_0; head-up has the first). */
#ifndef GLYPHOS_PREFS_H_
#define GLYPHOS_PREFS_H_
#include <stdbool.h>
#include <stdint.h>

#define PREFS_BRIGHTNESS_AUTO 0xFF

struct prefs {
	uint8_t brightness; /* 0..42, or PREFS_BRIGHTNESS_AUTO */
	uint8_t lang;       /* glyphOS's own screens' language (shell/lang.h), 0 English */
};

void prefs_load(struct prefs *p);
int prefs_save(const struct prefs *p);
/* The glyphOS that ran last (MAJOR 4 bits, MINOR 6, PATCH 6; 0 none), read by prefs_load: a new
 * one says it was installed. */
uint16_t prefs_version(void);
int prefs_set_version(uint16_t packed);

#endif
