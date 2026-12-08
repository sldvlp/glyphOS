/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS link: Glyph CFW's draw protocol over the G1's Bluetooth.
 *
 * The phone (or a computer) writes to the G1's Nordic UART service as the Even
 * app does. A write that starts with 0xA7 is glyphOS's; everything else goes
 * on to the stock firmware. One message of the draw protocol (upload 21,
 * evict 22, set root 27, present 28: the bytes Glyph's CfwSession sends) is
 * cut into writes:
 *
 *   [0xA7] [seq] [flags] [up to MTU - 6 bytes of the message]
 *     flags bit 0: first piece of a message, bit 1: last piece
 *
 * On the last piece glyphOS applies the message and answers on the same
 * service:
 *
 *   [0xA7] [seq] [status]     0 applied, 1 refused, 2 too long, 3 out of order
 *
 * A present (28) shows the list on the lens, over the shell, until a tap.
 */
#ifndef GLYPHOS_LINK_H_
#define GLYPHOS_LINK_H_

#include <stdbool.h>
#include <stdint.h>

#define GLYPHOS_LINK_MAGIC 0xA7
#define GLYPHOS_LINK_MAX_MESSAGE 2048 /* send uploads in chunks of at most ~2000 bytes */

enum glyphos_link_status { LINK_OK = 0, LINK_REFUSED = 1, LINK_TOO_LONG = 2, LINK_ORDER = 3 };

/* Called first for every write from the phone. True if it was glyphOS's (then the firmware never sees it). */
bool glyphos_ble_rx(const uint8_t *data, uint32_t len);

#endif
