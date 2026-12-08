/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The buffer root lists are built in: GLYPHOS_LIST_CAP bytes, enough for two
 * shell pages at once, mid-slide (the largest, Motion to System, takes about
 * 5 KB). On the computer it is static; on the G1 (GLYPHOS_LIST_DYNAMIC) the
 * port lends it from the system heap while the splash or the shell is up,
 * because the stock firmware's own heap has nothing to spare.
 */
#include <stdint.h>

#include "buffers.h"

#ifdef GLYPHOS_LIST_DYNAMIC
uint8_t *glyphos_list_buf;
#else
static uint8_t storage[GLYPHOS_LIST_CAP];
uint8_t *glyphos_list_buf = storage;
#endif
