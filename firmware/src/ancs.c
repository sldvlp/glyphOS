/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "ancs.h"

#include <string.h>
#include <bluetooth/gatt_dm.h>
#include "cts.h"
#include <bluetooth/services/ancs_client.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/logging/log.h>

#include "link.h"
#include "link_v2.h"
#include "radio.h"

LOG_MODULE_REGISTER(ancs, LOG_LEVEL_INF);

static struct bt_ancs_client ancs;
static bool found;
static uint8_t app_id[48], title[64], message[100];
/* The notification being read: its attributes come one by one. */
static uint32_t reading_uid;

/* The bundle identifiers people see most, as their names (the rest: the identifier's last part). */
static const char *app_name(const char *id)
{
	static const char *const known[][2] = {
		{"com.apple.MobileSMS", "Messages"}, {"com.apple.mobilephone", "Phone"},
		{"com.apple.mobilemail", "Mail"}, {"com.apple.mobilecal", "Calendar"},
		{"com.apple.reminders", "Reminders"}, {"net.whatsapp.WhatsApp", "WhatsApp"},
		{"ph.telegra.Telegraph", "Telegram"}, {"com.burbn.instagram", "Instagram"},
		{"com.google.Gmail", "Gmail"}, {"com.facebook.Messenger", "Messenger"},
		{"com.tinyspeck.chatlyio", "Slack"}, {"com.microsoft.Office.Outlook", "Outlook"},
		{"com.apple.facetime", "FaceTime"}, {"com.atebits.Tweetie2", "X"},
	};
	for (size_t i = 0; i < ARRAY_SIZE(known); i++) {
		if (!strcmp(id, known[i][0])) {
			return known[i][1];
		}
	}
	const char *dot = strrchr(id, '.');
	return dot && dot[1] ? dot + 1 : id;
}

/* [0x86 NOTIFY] [len] [app] [len] [title] [len] [text] [u32 LE uid] [1: it was there before we connected] */
static bool reading_old;
static uint8_t reading_category; /* ANCS's: 1 an incoming call, 2 a missed one, 4 social, 6 e-mail... */
static void hand_over(void)
{
	uint8_t m[2 + 3 + sizeof app_id + sizeof title + sizeof message + 6] = {GLYPHOS_LINK_EVENT, L2_NOTIFY};
	size_t n = 2;
	const char *parts[3] = {app_name((const char *)app_id), (const char *)title, (const char *)message};
	for (int i = 0; i < 3; i++) {
		size_t len = strnlen(parts[i], 96);
		m[n++] = (uint8_t)len;
		memcpy(m + n, parts[i], len);
		n += len;
	}
	sys_put_le32(reading_uid, m + n);
	n += 4;
	m[n++] = reading_old;
	m[n++] = reading_category;
	LOG_INF("notification: %s%s", parts[0], reading_old ? " (already there)" : "");
	radio_link_send(m, (uint16_t)n);
}

/*
 * The notifications to read, one at a time (the iPhone answers one request at a time): new ones,
 * and on connecting every one already in its Notification Centre (pre-existing).
 */
#define QUEUE 32
static struct bt_ancs_evt_notif queue[QUEUE];
static int q_head, q_len;
static bool busy;
static struct bt_ancs_client *client;
static void next(void);
static void stuck(struct k_work *w)
{
	ARG_UNUSED(w);
	busy = false; /* no answer: the next one */
	next();
}
static K_WORK_DELAYABLE_DEFINE(stuck_work, stuck);

static void written(struct bt_ancs_client *c, uint8_t err)
{
	if (err) {
		LOG_WRN("the iPhone refused a request: 0x%02x", err);
		busy = false;
		next();
	}
}

static void next(void)
{
	if (busy || !q_len || !client) {
		return;
	}
	struct bt_ancs_evt_notif n = queue[q_head];
	q_head = (q_head + 1) % QUEUE;
	q_len--;
	memset(app_id, 0, sizeof app_id);
	memset(title, 0, sizeof title);
	memset(message, 0, sizeof message);
	reading_uid = n.notif_uid;
	reading_old = n.evt_flags.pre_existing;
	reading_category = (uint8_t)n.category_id;
	busy = true;
	if (bt_ancs_request_attrs(client, &n, written)) {
		busy = false;
		return;
	}
	k_work_reschedule(&stuck_work, K_MSEC(2000));
}

static void on_notification(struct bt_ancs_client *c, int err, const struct bt_ancs_evt_notif *n)
{
	if (err) {
		return;
	}
	client = c;
	if (n->evt_id == BT_ANCS_EVENT_ID_NOTIFICATION_REMOVED) {
		/* Gone from the iPhone: gone from the glasses' list too. [0x89] [u32 uid] */
		uint8_t m[6] = {GLYPHOS_LINK_EVENT, L2_NOTIFY_GONE};
		sys_put_le32(n->notif_uid, m + 2);
		radio_link_send(m, sizeof m);
		return;
	}
	if (n->evt_id != BT_ANCS_EVENT_ID_NOTIFICATION_ADDED) {
		return;
	}
	if (q_len == QUEUE) { /* full: the oldest waiting one goes */
		q_head = (q_head + 1) % QUEUE;
		q_len--;
	}
	queue[(q_head + q_len) % QUEUE] = *n;
	q_len++;
	next();
}

static void on_data(struct bt_ancs_client *c, const struct bt_ancs_attr_response *r)
{
	if (r->command_id != BT_ANCS_COMMAND_ID_GET_NOTIF_ATTRIBUTES || r->notif_uid != reading_uid) {
		return;
	}
	/* The attributes come in the order they were registered: the message is the last. */
	if (r->attr.attr_id == BT_ANCS_NOTIF_ATTR_ID_MESSAGE) {
		hand_over();
		k_work_cancel_delayable(&stuck_work);
		busy = false;
		next();
	}
}

static void discovered(struct bt_gatt_dm *dm, void *ctx)
{
	struct bt_conn *conn = bt_gatt_dm_conn_get(dm);
	if (!bt_ancs_handles_assign(dm, &ancs)) {
		found = true;
		bt_ancs_subscribe_notification_source(&ancs, on_notification);
		bt_ancs_subscribe_data_source(&ancs, on_data);
		LOG_INF("reading the iPhone's notifications");
	}
	bt_gatt_dm_data_release(dm);
	cts_look(conn); /* then the iPhone's clock */
}

static void not_found(struct bt_conn *conn, void *ctx)
{
	LOG_INF("no ANCS on this connection (not an iPhone)");
	cts_look(conn);
}

static void failed(struct bt_conn *conn, int err, void *ctx)
{
	LOG_WRN("ANCS discovery: %d", err);
	cts_look(conn);
}

static const struct bt_gatt_dm_cb discovery = {
	.completed = discovered,
	.service_not_found = not_found,
	.error_found = failed,
};

int ancs_init(void)
{
	int err = bt_ancs_client_init(&ancs);
	err |= bt_ancs_register_attr(&ancs, BT_ANCS_NOTIF_ATTR_ID_APP_IDENTIFIER, app_id, sizeof app_id - 1);
	err |= bt_ancs_register_attr(&ancs, BT_ANCS_NOTIF_ATTR_ID_TITLE, title, sizeof title - 1);
	err |= bt_ancs_register_attr(&ancs, BT_ANCS_NOTIF_ATTR_ID_MESSAGE, message, sizeof message - 1);
	return err;
}

void ancs_secured(struct bt_conn *conn)
{
	if (found) {
		cts_look(conn);
		return;
	}
	int err = bt_gatt_dm_start(conn, BT_UUID_ANCS, &discovery, NULL);
	if (err) {
		LOG_WRN("ANCS discovery not started: %d", err);
	}
}

void ancs_disconnected(struct bt_conn *conn)
{
	if (found && ancs.conn == conn) {
		found = false;
		client = NULL;
		q_len = 0;
		busy = false;
	}
}

int ancs_act(uint32_t uid, bool positive)
{
	if (!found || !client) {
		return -ENOTCONN;
	}
	int err = bt_ancs_notification_action(client, uid, positive ? BT_ANCS_ACTION_ID_POSITIVE : BT_ANCS_ACTION_ID_NEGATIVE, NULL);
	LOG_INF("notification %u: the %s action (%d)", uid, positive ? "positive" : "negative", err);
	return err;
}
