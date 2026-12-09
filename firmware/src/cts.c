/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "cts.h"

#include <bluetooth/gatt_dm.h>
#include <bluetooth/services/cts_client.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

LOG_MODULE_REGISTER(cts, LOG_LEVEL_INF);

static struct bt_cts_client cts;
static bool found;
static struct bt_conn *pending;

/* Days since 1970 of a date (Howard Hinnant's days_from_civil). */
static int32_t days_from_civil(int y, unsigned m, unsigned d)
{
	y -= m <= 2;
	const int era = (y >= 0 ? y : y - 399) / 400;
	const unsigned yoe = (unsigned)(y - era * 400);
	const unsigned doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
	const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
	return era * 146097 + (int32_t)doe - 719468;
}

static void got(const struct bt_cts_current_time *t)
{
	const struct bt_cts_exact_time_256 *e = &t->exact_time_256;
	if (e->year < 2020 || e->month < 1 || e->month > 12 || e->day < 1 || e->day > 31) {
		return;
	}
	uint32_t local = (uint32_t)days_from_civil(e->year, e->month, e->day) * 86400u +
			 e->hours * 3600u + e->minutes * 60u + e->seconds;
	server_set_clock(local);
	LOG_INF("time from the iPhone: %04u-%02u-%02u %02u:%02u", e->year, e->month, e->day, e->hours, e->minutes);
}

static void read_done(struct bt_cts_client *c, struct bt_cts_current_time *t, int err)
{
	if (!err) {
		got(t);
	} else {
		LOG_WRN("reading the iPhone's time: %d", err);
	}
}

static void changed(struct bt_cts_client *c, struct bt_cts_current_time *t)
{
	got(t);
}

static void discovered(struct bt_gatt_dm *dm, void *ctx)
{
	if (!bt_cts_handles_assign(dm, &cts)) {
		found = true;
		bt_cts_read_current_time(&cts, read_done);
		bt_cts_subscribe_current_time(&cts, changed);
	}
	bt_gatt_dm_data_release(dm);
}

static void not_found(struct bt_conn *conn, void *ctx)
{
	LOG_INF("no time service on this connection");
}

static void failed(struct bt_conn *conn, int err, void *ctx)
{
	LOG_WRN("time service discovery: %d", err);
}

static const struct bt_gatt_dm_cb discovery = {
	.completed = discovered,
	.service_not_found = not_found,
	.error_found = failed,
};

/* A moment after ANCS's discovery let go of the discovery manager. */
static void look(struct k_work *w)
{
	struct bt_conn *conn = pending;
	pending = NULL;
	if (!conn) {
		return;
	}
	if (!found) {
		int err = bt_gatt_dm_start(conn, BT_UUID_CTS, &discovery, NULL);
		if (err) {
			LOG_WRN("time service discovery not started: %d", err);
		}
	}
	bt_conn_unref(conn);
}
static K_WORK_DELAYABLE_DEFINE(look_work, look);

int cts_init(void)
{
	return bt_cts_client_init(&cts);
}

void cts_look(struct bt_conn *conn)
{
	if (found || pending) {
		return;
	}
	pending = bt_conn_ref(conn);
	k_work_reschedule(&look_work, K_MSEC(400));
}

void cts_disconnected(struct bt_conn *conn)
{
	if (pending == conn) {
		k_work_cancel_delayable(&look_work);
		bt_conn_unref(pending);
		pending = NULL;
	}
	if (found && cts.conn == conn) {
		found = false;
	}
}
