/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the time of day from the iPhone itself (Current Time Service). Paired with
 * the iPhone (as for its notifications, ancs.h), the right arm reads the phone's clock and follows
 * its changes: the time is right even before the glyphOS app is opened.
 */
#ifndef GLYPHOS_CTS_H_
#define GLYPHOS_CTS_H_
#include <zephyr/bluetooth/conn.h>

int cts_init(void);
/* After ANCS's look on this encrypted connection (one discovery at a time): look for the clock. */
void cts_look(struct bt_conn *conn);
void cts_disconnected(struct bt_conn *conn);

/* server.c: the clock, local time, seconds since 1970. */
void server_set_clock(uint32_t local_epoch);

#endif
