/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The bridge: the smallest glyphOS that can take an update, and nothing else.
 *
 * Why it exists. glyphOS 1.0.0 grew by 10 KB of RAM and its last variables (Bluetooth's own
 * buffers) ended up past 0x20070000, in the 64 KB the two cores of the chip share to talk to each
 * other. Every large packet from the computer was then written over them, so an update — nothing
 * but large packets — took the arm down part of the way in, every time. A small image is in
 * before that happens; this one is a third of the size, and from it the real one goes in safely.
 *
 * No display, no shell, no touch: the arm's power, the watchdog, the network core, Bluetooth
 * under the usual name ("glyphOS R 8236FD") and MCUmgr (scripts/ota.sh).
 *
 *   scripts/build.sh bridge   ->  out/glyphos-bridge_dfu_application.zip
 */
#include <stdio.h>
#include <string.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>

#include "board.h"
#include "netlink.h"
#include "recovery.h"

LOG_MODULE_REGISTER(bridge, LOG_LEVEL_INF);

/* smp_diag.c tells the display server how far an update is: here there is none. */
void server_update_progress(int per_mille) { ARG_UNUSED(per_mille); }
void server_update_version(int major, int minor, int revision)
{
	ARG_UNUSED(major); ARG_UNUSED(minor); ARG_UNUSED(revision);
}
size_t server_diag(uint8_t *out, size_t cap)
{
	if (cap) {
		out[0] = 0x90;
	}
	return cap ? 1 : 0;
}

/* The same service the full glyphOS advertises, so the tools find the arm the same way. */
#define LINK_UUID BT_UUID_128_ENCODE(0x6e400001, 0xb5a3, 0xf393, 0xe0a9, 0xe50e24dcca9e)
static char name[24];
static const struct bt_data ad[] = {
	BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)),
	BT_DATA_BYTES(BT_DATA_UUID128_ALL, LINK_UUID),
};
static struct bt_data sd[1];

static void advertise(struct k_work *w)
{
	ARG_UNUSED(w);
	int err = bt_le_adv_start(BT_LE_ADV_CONN, ad, ARRAY_SIZE(ad), sd, ARRAY_SIZE(sd));
	if (err && err != -EALREADY) {
		LOG_WRN("advertising: %d", err);
	}
}
static K_WORK_DELAYABLE_DEFINE(advertise_work, advertise);

static void connected(struct bt_conn *conn, uint8_t err)
{
	ARG_UNUSED(conn);
	LOG_INF("connected (%u)", err);
	k_work_reschedule(&advertise_work, K_MSEC(100));
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	ARG_UNUSED(conn);
	LOG_INF("disconnected (0x%02x)", reason);
	k_work_reschedule(&advertise_work, K_MSEC(100));
}

BT_CONN_CB_DEFINE(conn_cb) = {
	.connected = connected,
	.disconnected = disconnected,
};

int main(void)
{
	LOG_INF("glyphOS bridge: updates only");
	recovery_start();
	board_init();
	if (netlink_init() == 0 && netlink_wait_bluetooth(K_SECONDS(15)) == 0 && bt_enable(NULL) == 0) {
		settings_load_subtree("bt"); /* as the full glyphOS does: the arm's address comes with it */
		bt_addr_le_t addr;
		size_t count = 1;
		bt_id_get(&addr, &count);
		snprintf(name, sizeof name, "glyphOS %c %02X%02X%02X", board_is_right() ? 'R' : 'L', addr.a.val[2],
			 addr.a.val[1], addr.a.val[0]);
		bt_set_name(name);
		sd[0] = (struct bt_data)BT_DATA(BT_DATA_NAME_COMPLETE, name, (uint8_t)strlen(name));
		k_work_reschedule(&advertise_work, K_NO_WAIT);
		LOG_INF("advertising as \"%s\"", name);
	} else {
		LOG_ERR("no Bluetooth: the network core did not come up");
	}
	for (;;) {
		recovery_feed();
		if (k_uptime_get() > 60000) {
			recovery_healthy();
		}
		k_msleep(1000);
	}
	return 0;
}
