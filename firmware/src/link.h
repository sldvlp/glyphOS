/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS link: link v2 (shell/link_v2.h) over Bluetooth.
 *
 * The host (a phone or a computer) writes to the glyphOS link service
 * (radio.c). One link v2 message (HELLO, TABS, TIME, SELECT, or the draw
 * protocol's 21/22/26/27/28 for the app tab on show) is cut into writes:
 *
 *   [0xA7] [seq] [flags] [up to MTU - 6 bytes of the message]
 *     flags bit 0: first piece of a message, bit 1: last piece
 *
 * On the last piece glyphOS applies the message and answers on the same
 * service:
 *
 *   [0xA7] [seq] [status]     0 applied, 1 refused, 2 too long, 3 out of order
 *
 * The glasses' own messages (link v2's 0x81..0x84: hello, tab, input, head)
 * come one per notification, from the right arm only:
 *
 *   [0xA8] [message]
 */
#ifndef GLYPHOS_LINK_H_
#define GLYPHOS_LINK_H_

#include <stdbool.h>
#include <stdint.h>

#define GLYPHOS_LINK_MAGIC 0xA7
#define GLYPHOS_LINK_EVENT 0xA8
#define GLYPHOS_LINK_MAX_MESSAGE 2048 /* send uploads in chunks of at most ~2000 bytes */

enum glyphos_link_status { LINK_OK = 0, LINK_REFUSED = 1, LINK_TOO_LONG = 2, LINK_ORDER = 3 };

/* Called for every write from the phone. True if it was a link packet. */
bool glyphos_ble_rx(const uint8_t *data, uint32_t len);

#endif
