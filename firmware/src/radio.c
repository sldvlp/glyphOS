/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "radio.h"

#include <stdio.h>
#include <string.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>

#include "board.h"
#include "ancs.h"
#include "cts.h"
#include "link.h"

LOG_MODULE_REGISTER(radio, LOG_LEVEL_INF);

/*
 * The glyphOS link rides the Nordic UART Service, as the G1 app's protocol did:
 * any NUS client finds it (nRF Toolbox, the emulator's virtual phone, the
 * phone app to come), and glyphOS's packets start with 0xA7, so anything else
 * written to it (an Even app's heartbeat) is ignored.
 *   service 6e400001-b5a3-f393-e0a9-e50e24dcca9e
 *   RX      ...0002  host -> glasses (write, write without response)
 *   TX      ...0003  glasses -> host (notify)
 */
#define LINK_UUID(n) BT_UUID_128_ENCODE(0x6e400000 | (n), 0xb5a3, 0xf393, 0xe0a9, 0xe50e24dcca9e)
static struct bt_uuid_128 link_service = BT_UUID_INIT_128(LINK_UUID(0x0001));
static struct bt_uuid_128 link_rx = BT_UUID_INIT_128(LINK_UUID(0x0002)); /* host -> glasses */
static struct bt_uuid_128 link_tx = BT_UUID_INIT_128(LINK_UUID(0x0003)); /* glasses -> host */

static atomic_t connections;
static bool tx_subscribed;
/* The connection the last link message came over (the phone app's, for ANCS). */
static struct bt_conn *last_writer;

static ssize_t on_rx(struct bt_conn *conn, const struct bt_gatt_attr *attr, const void *buf, uint16_t len,
		     uint16_t offset, uint8_t flags)
{
	if (conn != last_writer) {
		if (last_writer) {
			bt_conn_unref(last_writer);
		}
		last_writer = bt_conn_ref(conn);
	}
	glyphos_ble_rx(buf, len);
	return len;
}

void radio_pair_writer(void)
{
	if (!last_writer || !board_is_right()) {
		return;
	}
	int err = bt_conn_set_security(last_writer, BT_SECURITY_L2);
	LOG_INF("pairing with the phone for its notifications (%d)", err);
}

static void on_tx_ccc(const struct bt_gatt_attr *attr, uint16_t value)
{
	tx_subscribed = value == BT_GATT_CCC_NOTIFY;
}

BT_GATT_SERVICE_DEFINE(link_svc,
	BT_GATT_PRIMARY_SERVICE(&link_service),
	BT_GATT_CHARACTERISTIC(&link_rx.uuid, BT_GATT_CHRC_WRITE | BT_GATT_CHRC_WRITE_WITHOUT_RESP,
			       BT_GATT_PERM_WRITE, NULL, on_rx, NULL),
	BT_GATT_CHARACTERISTIC(&link_tx.uuid, BT_GATT_CHRC_NOTIFY, BT_GATT_PERM_NONE, NULL, NULL, NULL),
	BT_GATT_CCC(on_tx_ccc, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE),
);

/*
 * What the glasses tell the phone. Bluetooth has few buffers: when they are full a notification is
 * refused. The ones that must arrive (a touch, the app chosen, the head, a notification, hello) wait
 * here and go again a moment later, in order; the ones that are only a picture (the app's lens,
 * pixels, sound) are dropped, the next comes soon.
 */
#define PENDING 16
#define PENDING_LEN 200
static struct { uint16_t len; uint8_t data[PENDING_LEN]; } pending[PENDING];
static int p_head, p_len;
static K_MUTEX_DEFINE(pending_lock);
static void resend(struct k_work *w);
static K_WORK_DELAYABLE_DEFINE(resend_work, resend);

static bool must_arrive(const uint8_t *data, uint16_t len)
{
	uint8_t kind = len >= 2 ? data[1] : 0;
	return len <= PENDING_LEN && kind != 0x85 /* AUDIO */ && kind != 0x87 /* FRAME */ && kind != 0x88 /* VIEW */;
}

static void resend(struct k_work *w)
{
	ARG_UNUSED(w);
	k_mutex_lock(&pending_lock, K_FOREVER);
	while (p_len && tx_subscribed) {
		if (bt_gatt_notify(NULL, &link_svc.attrs[4], pending[p_head].data, pending[p_head].len)) {
			k_work_reschedule(&resend_work, K_MSEC(15));
			break;
		}
		p_head = (p_head + 1) % PENDING;
		p_len--;
	}
	if (!tx_subscribed) {
		p_len = 0;
	}
	k_mutex_unlock(&pending_lock);
}

void radio_link_send(const uint8_t *data, uint16_t len)
{
	if (!tx_subscribed) {
		return;
	}
	k_mutex_lock(&pending_lock, K_FOREVER);
	bool queued = p_len > 0;
	k_mutex_unlock(&pending_lock);
	/* Something waiting already: behind it, so the order holds. */
	if (!queued && bt_gatt_notify(NULL, &link_svc.attrs[4], data, len) == 0) {
		return;
	}
	if (!must_arrive(data, len)) {
		return;
	}
	k_mutex_lock(&pending_lock, K_FOREVER);
	if (p_len == PENDING) { /* full: the oldest goes */
		p_head = (p_head + 1) % PENDING;
		p_len--;
	}
	int at = (p_head + p_len) % PENDING;
	pending[at].len = len;
	memcpy(pending[at].data, data, len);
	p_len++;
	k_mutex_unlock(&pending_lock);
	k_work_reschedule(&resend_work, K_MSEC(15));
}

int radio_link_try(const uint8_t *data, uint16_t len)
{
	if (!tx_subscribed) {
		return -ENOTCONN;
	}
	k_mutex_lock(&pending_lock, K_FOREVER);
	bool queued = p_len > 0;
	k_mutex_unlock(&pending_lock);
	if (queued) {
		return -EAGAIN; /* a message that must arrive goes first */
	}
	int err = bt_gatt_notify(NULL, &link_svc.attrs[4], data, len);
	return err == 0 ? 0 : (err == -ENOTCONN ? -ENOTCONN : -EAGAIN);
}

void radio_fast(bool on)
{
	if (!last_writer) {
		return;
	}
	/*
	 * Apple's rule is Interval Max at least Interval Min + 15 ms. Asking 15 and 15 breaks it, so
	 * iOS threw the request away without a word and the connection stayed at 30 ms with the
	 * microphone on — at 30 ms the 50 pieces a second do not fit beside the lenses' own traffic,
	 * and 14% to 42% of what was said was lost on the way. 15 to 30 is allowed, and iOS settles
	 * on the shortest it can give.
	 */
	const struct bt_le_conn_param fast = BT_LE_CONN_PARAM_INIT(12, 24, 0, 400);
	const struct bt_le_conn_param usual = BT_LE_CONN_PARAM_INIT(24, 40, 0, 400);
	int err = bt_conn_le_param_update(last_writer, on ? &fast : &usual);
	LOG_INF("connection interval %s (%d)", on ? "15 ms" : "30-45 ms", err);
}

uint16_t radio_interval(void)
{
	struct bt_conn_info info;
	if (!last_writer || bt_conn_get_info(last_writer, &info)) {
		return 0;
	}
	return info.le.interval;
}

bool radio_connected(void)
{
	return atomic_get(&connections) > 0;
}

static char name[24];
static const struct bt_data ad[] = {
	BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)),
	BT_DATA_BYTES(BT_DATA_UUID128_ALL, LINK_UUID(0x0001)),
};
static struct bt_data sd[1];

static void advertise(struct k_work *w)
{
	int err = bt_le_adv_start(BT_LE_ADV_CONN, ad, ARRAY_SIZE(ad), sd, ARRAY_SIZE(sd));
	if (err && err != -EALREADY) {
		LOG_ERR("advertising: %d", err);
	}
}
static K_WORK_DELAYABLE_DEFINE(advertise_work, advertise);

struct bond_match {
	const bt_addr_le_t *who;
	bool yes;
};

static void bond_seen(const struct bt_bond_info *info, void *data)
{
	struct bond_match *m = data;
	if (bt_addr_le_eq(&info->addr, m->who)) {
		m->yes = true;
	}
}

static void connected(struct bt_conn *conn, uint8_t err)
{
	if (!err) {
		atomic_inc(&connections);
		LOG_INF("connected");
		/* A phone paired before (the iPhone, for its notifications): encrypted again at once. */
		struct bond_match m = {bt_conn_get_dst(conn), false};
		bt_foreach_bond(BT_ID_DEFAULT, bond_seen, &m);
		if (m.yes && board_is_right()) {
			bt_conn_set_security(conn, BT_SECURITY_L2);
		}
	}
	/* Room for one more (a second phone, or a computer doing an update). */
	k_work_reschedule(&advertise_work, K_MSEC(100));
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	atomic_dec(&connections);
	if (conn == last_writer) {
		bt_conn_unref(last_writer);
		last_writer = NULL;
	}
	ancs_disconnected(conn);
	cts_disconnected(conn);
	LOG_INF("disconnected (0x%02x)", reason);
	/* Once the connection object is free again. */
	k_work_reschedule(&advertise_work, K_MSEC(100));
}

static void security_changed(struct bt_conn *conn, bt_security_t level, enum bt_security_err err)
{
	LOG_INF("security level %d (%d)", level, err);
	if (!err && level >= BT_SECURITY_L2 && board_is_right()) {
		ancs_secured(conn);
	}
}

BT_CONN_CB_DEFINE(conn_cb) = {
	.connected = connected,
	.disconnected = disconnected,
	.security_changed = security_changed,
};

int radio_init(void)
{
	int err = bt_enable(NULL);
	if (err) {
		LOG_ERR("Bluetooth: %d", err);
		return err;
	}
	/* The phones paired before (bonds, in the settings partition). */
	settings_load_subtree("bt");
	if (board_is_right()) {
		ancs_init();
		cts_init();
	}
	bt_addr_le_t addr;
	size_t count = 1;
	bt_id_get(&addr, &count);
	snprintf(name, sizeof name, "glyphOS %c %02X%02X%02X", board_is_right() ? 'R' : 'L', addr.a.val[2],
		 addr.a.val[1], addr.a.val[0]);
	bt_set_name(name);
	sd[0] = (struct bt_data)BT_DATA(BT_DATA_NAME_COMPLETE, name, (uint8_t)strlen(name));
	k_work_reschedule(&advertise_work, K_NO_WAIT);
	LOG_INF("advertising as \"%s\"", name);
	return 0;
}
