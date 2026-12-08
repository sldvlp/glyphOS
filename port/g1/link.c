/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS link: reassembly of the draw protocol's messages from Bluetooth
 * writes. See link.h. The message is handed to glyphos_link_message()
 * (glyphos_g1.c on the glasses, the test harness on a computer).
 */
#include "link.h"

#include <stddef.h>
#include <string.h>

void *gx_alloc(size_t size); /* the core's memory: the system heap on the G1 */
void gx_free(void *p);

int glyphos_link_message(const uint8_t *msg, uint32_t len);  /* applies it; 0 if accepted */
void glyphos_link_reply(const uint8_t *reply, uint32_t len); /* writes back to the phone */

static uint8_t *msg; /* GLYPHOS_LINK_MAX_MESSAGE bytes, only while a message is coming in */
static uint32_t msg_len;
static uint8_t expect_seq;
static bool in_message, too_long;

bool glyphos_ble_rx(const uint8_t *data, uint32_t len)
{
	if (len < 3 || data[0] != GLYPHOS_LINK_MAGIC) {
		return false;
	}
	uint8_t seq = data[1], flags = data[2];
	const uint8_t *body = data + 3;
	uint32_t n = len - 3;

	if (flags & 1) { /* first piece */
		msg_len = 0;
		in_message = true;
		too_long = false;
		if (!msg) {
			msg = gx_alloc(GLYPHOS_LINK_MAX_MESSAGE);
		}
	} else if (!in_message || seq != expect_seq) {
		uint8_t r[3] = {GLYPHOS_LINK_MAGIC, seq, LINK_ORDER};
		in_message = false;
		glyphos_link_reply(r, sizeof r);
		return true;
	}
	expect_seq = (uint8_t)(seq + 1);
	if (!msg || msg_len + n > GLYPHOS_LINK_MAX_MESSAGE) {
		too_long = true;
	} else {
		memcpy(msg + msg_len, body, n);
		msg_len += n;
	}
	if (flags & 2) { /* last piece */
		in_message = false;
		uint8_t status = too_long ? LINK_TOO_LONG
				 : glyphos_link_message(msg, msg_len) == 0 ? LINK_OK : LINK_REFUSED;
		uint8_t r[3] = {GLYPHOS_LINK_MAGIC, seq, status};
		gx_free(msg);
		msg = NULL;
		glyphos_link_reply(r, sizeof r);
	}
	return true;
}
