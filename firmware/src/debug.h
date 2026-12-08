/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS on the G1: the log, kept in RAM for reading over Bluetooth (debug.c). */
#ifndef GLYPHOS_DEBUG_H_
#define GLYPHOS_DEBUG_H_
#include <stddef.h>
#include <stdint.h>

/*
 * Copies up to `cap` bytes of the log from byte `from` (counted since boot).
 * *at: where the copy starts (later than `from` if that part was overwritten);
 * *total: bytes logged so far. Returns the bytes copied.
 */
size_t debug_log_read(uint32_t from, uint8_t *dst, size_t cap, uint32_t *at, uint32_t *total);

#endif
