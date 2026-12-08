/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The link, on the computer: draw-protocol messages cut into Bluetooth-sized
 * writes, reassembled, applied and drawn.
 *
 *   make test-link
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../core/gx_build.h"
#include "../core/gx_list.h"
#include "../firmware/src/link.h"


static struct gx_ctx ctx;
static uint8_t replies[64][3];
static int nreplies;

int glyphos_link_message(const uint8_t *msg, uint32_t len) { return gx_apply(&ctx, msg, len) ? 0 : -1; }
void glyphos_link_reply(const uint8_t *r, uint32_t len)
{
	if (len == 3 && nreplies < 64) memcpy(replies[nreplies++], r, 3);
}

static int fails;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL  " __VA_ARGS__); printf("\n"); fails++; } } while (0)

static uint8_t seq;
/* One message, cut into writes of at most `mtu - 3` bytes as a phone would send it. */
static void send_message(const uint8_t *msg, uint32_t len, int mtu)
{
	int room = mtu - 3 - 3;
	for (uint32_t off = 0; off < len || off == 0; off += (uint32_t)room) {
		uint8_t pkt[512];
		uint32_t n = len - off < (uint32_t)room ? len - off : (uint32_t)room;
		pkt[0] = GLYPHOS_LINK_MAGIC;
		pkt[1] = seq++;
		pkt[2] = (uint8_t)((off == 0 ? 1 : 0) | (off + n >= len ? 2 : 0));
		memcpy(pkt + 3, msg + off, n);
		CHECK(glyphos_ble_rx(pkt, n + 3), "a 0xA7 write was not taken");
		if (off + n >= len) break;
	}
}

static uint32_t put_upload(uint8_t *m, uint16_t id, const uint8_t *res, uint32_t total, uint16_t off, uint16_t size)
{
	uint32_t i = 0;
	m[i++] = GX_MSG_UPLOAD; m[i++] = 1; m[i++] = 0;
	m[i++] = (uint8_t)id; m[i++] = (uint8_t)(id >> 8);
	m[i++] = (uint8_t)total; m[i++] = (uint8_t)(total >> 8); m[i++] = (uint8_t)(total >> 16); m[i++] = (uint8_t)(total >> 24);
	m[i++] = (uint8_t)off; m[i++] = (uint8_t)(off >> 8);
	m[i++] = (uint8_t)size; m[i++] = (uint8_t)(size >> 8);
	memcpy(m + i, res + off, size);
	return i + size;
}

static uint8_t level_at(const uint8_t *packed, int x, int y)
{
	uint8_t b = packed[y * 320 + x / 2];
	return (x & 1) ? (b & 15) : (b >> 4);
}

int main(void)
{
	gx_init(&ctx, 640, 200, NULL, 8 * 1024);

	/* Not ours: left for the firmware. */
	uint8_t stock[] = {0x4d, 0xfb};
	CHECK(!glyphos_ble_rx(stock, 2), "a stock write was taken");

	/* An image (a 100 x 40 gradient), uploaded in two chunks over a 251-byte MTU. */
	static uint8_t levels[100 * 40], res[4096], msg[4096];
	for (int i = 0; i < 100 * 40; i++) levels[i] = (uint8_t)((i % 100) * 15 / 99);
	uint32_t rlen = (uint32_t)gx_image_resource(res, sizeof res, levels, 100, 40);
	CHECK(rlen > 0, "image resource");
	uint32_t half = rlen / 2;
	send_message(msg, put_upload(msg, 5, res, rlen, 0, (uint16_t)half), 251);
	send_message(msg, put_upload(msg, 5, res, rlen, (uint16_t)half, (uint16_t)(rlen - half)), 251);

	/* A list: a rounded box sliding in, the image over it. */
	static uint8_t list[1024];
	struct gx_dl d;
	gx_dl_begin(&d, list, sizeof list);
	gx_dl_clear(&d, 0, NULL);
	gx_dl_round_rect(&d, gx_anim(gx_progress(400, 0), GX_EASE_OUT_CUBIC, -200, 100), gx_px(60), 200, 80,
			 &(struct gx_rr){.fill = 3, .border = 15, .radius = 12, .outside = -1}, NULL);
	gx_dl_image(&d, 5, gx_px(400), gx_px(80), 15, false, false, NULL);
	uint32_t llen = (uint32_t)gx_dl_end(&d);
	send_message(msg, put_upload(msg, 9, list, llen, 0, (uint16_t)llen), 64); /* a small MTU: many pieces */
	uint8_t root[3] = {GX_MSG_SET_ROOT, 9, 0}, present[1] = {GX_MSG_PRESENT};
	send_message(root, 3, 251);
	send_message(present, 1, 251);

	for (int i = 0; i < nreplies; i++) CHECK(replies[i][2] == LINK_OK, "message %d answered %d", i, replies[i][2]);
	CHECK(nreplies == 5, "5 answers, got %d", nreplies);

	static uint8_t frame[320 * 200];
	bool moving = gx_frame(&ctx, 0, frame);
	CHECK(!ctx.refused, "frame refused: %s", ctx.why ? ctx.why : "");
	CHECK(moving, "the box should be moving at 0 ms");
	gx_frame(&ctx, 1000, frame);
	CHECK(level_at(frame, 150, 60) == 15 && level_at(frame, 100, 100) == 15, "box border, top edge and left edge, after it settled");
	CHECK(level_at(frame, 100, 60) == 0, "rounded corner left out");
	CHECK(level_at(frame, 150, 100) == 3, "box fill");
	CHECK(level_at(frame, 499, 100) == 15 && level_at(frame, 400, 100) == 0, "image gradient ends");

	/* Out of order: a middle piece without a first. */
	uint8_t stray[4] = {GLYPHOS_LINK_MAGIC, 200, 0, 0};
	nreplies = 0;
	glyphos_ble_rx(stray, 4);
	CHECK(nreplies == 1 && replies[0][2] == LINK_ORDER, "out-of-order piece answered with 3");

	/* Too long. */
	static uint8_t big[GLYPHOS_LINK_MAX_MESSAGE + 100];
	memset(big, 0, sizeof big);
	nreplies = 0;
	send_message(big, sizeof big, 251);
	CHECK(nreplies == 1 && replies[0][2] == LINK_TOO_LONG, "too long answered with 2");

	printf(fails ? "\n%d failures\n" : "link: all checks passed\n", fails);
	return fails ? 1 : 0;
}
