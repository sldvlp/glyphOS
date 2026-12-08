/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "netlink.h"

#include <string.h>
#include <zephyr/drivers/flash.h>
#include <zephyr/ipc/ipc_service.h>
#include <zephyr/logging/log.h>

#include "board.h"

LOG_MODULE_REGISTER(netlink, LOG_LEVEL_INF);

/* Sub-endpoints: the first byte of every message on "ipc0". */
enum {
	EP_HWID = 1,        /* role, pairing, MAC, Bluetooth ready (both ways) */
	EP_ESB_MASTER = 2,  /* to the ESB link, from the master arm */
	EP_ESB_SLAVE = 4,   /* to the ESB link from the slave; from it, on the slave */
	EP_ESB_CTRL = 5,
	EP_ESB_FROM_SLAVE = 6, /* from the ESB link, on the master */
};

/* EP_HWID messages from the network core. */
enum {
	NET_TICK_SYNC = 1,
	NET_ASK_RUNTIME = 2,
	NET_MAC = 3,
	NET_SET_MAC = 4,
	NET_BT_READY = 6,
	NET_ESB_STATS = 7,
	NET_ESB_STATUS = 0x0d,
};

/* The system settings in the external flash: only what the network core needs. */
#define SYS_SETTINGS_ADDR 0x130000
#define SYS_ESB_CHANNEL 0x08
#define SYS_ESB_MASTER_ADDR 0x55
#define SYS_ESB_SLAVE_ADDR 0x56

static const struct device *const extflash = DEVICE_DT_GET(DT_CHOSEN(nordic_pm_ext_flash));
static uint8_t esb_channel = 0xff, esb_master_addr = 0xff, esb_slave_addr = 0xff;

static struct ipc_ept ept;
static K_SEM_DEFINE(bound, 0, 1);
static K_SEM_DEFINE(bt_ready, 0, 1);
static void (*esb_cb)(const uint8_t *payload, size_t len);
static uint8_t mac[6];

static void load_pairing(void)
{
	uint8_t s[0x60];
	if (!device_is_ready(extflash) || flash_read(extflash, SYS_SETTINGS_ADDR, s, sizeof s)) {
		LOG_WRN("no system settings: the arms are not paired");
		return;
	}
	if (s[0] != 1) { /* "valid" */
		LOG_WRN("system settings empty: the arms are not paired");
		return;
	}
	esb_channel = s[SYS_ESB_CHANNEL];
	esb_master_addr = s[SYS_ESB_MASTER_ADDR];
	esb_slave_addr = s[SYS_ESB_SLAVE_ADDR];
	LOG_INF("paired on ESB channel %u (addresses %02x/%02x)", esb_channel, esb_master_addr, esb_slave_addr);
}

static int send(const void *data, size_t len)
{
	int err = ipc_service_send(&ept, data, len);
	return err < 0 ? err : 0;
}

/* The answer to "who am I": role (1 master, 2 slave), mode (0 normal), pairing. */
static void send_runtime(void)
{
	uint8_t m[8] = {EP_HWID, 0, board_is_right() ? 1 : 2, 0, esb_channel, esb_master_addr, esb_slave_addr};
	send(m, sizeof m);
}

static void received(const void *data, size_t len, void *priv)
{
	const uint8_t *p = data;
	if (len < 2) {
		return;
	}
	switch (p[0]) {
	case EP_HWID:
		switch (p[1]) {
		case NET_ASK_RUNTIME:
			send_runtime();
			break;
		case NET_MAC:
			if (len >= 8) {
				memcpy(mac, p + 2, sizeof mac);
				LOG_INF("network core MAC %02X:%02X:%02X:%02X:%02X:%02X", mac[5], mac[4], mac[3],
					mac[2], mac[1], mac[0]);
			}
			break;
		case NET_BT_READY:
			LOG_INF("network core: Bluetooth up");
			k_sem_give(&bt_ready);
			break;
		default:
			break;
		}
		break;
	case EP_ESB_FROM_SLAVE:
	case EP_ESB_SLAVE:
		if (esb_cb) {
			esb_cb(p + 1, len - 1);
		}
		break;
	default:
		break;
	}
}

static void on_bound(void *priv)
{
	k_sem_give(&bound);
}

static const struct ipc_ept_cfg cfg = {
	.name = "ipc0",
	.cb = {.bound = on_bound, .received = received},
};

int netlink_init(void)
{
	load_pairing();
	const struct device *ipc = DEVICE_DT_GET(DT_NODELABEL(ipc0));
	int err = ipc_service_open_instance(ipc);
	if (err && err != -EALREADY) {
		LOG_ERR("IPC instance: %d", err);
		return err;
	}
	err = ipc_service_register_endpoint(ipc, &ept, &cfg);
	if (err) {
		LOG_ERR("IPC endpoint: %d", err);
		return err;
	}
	if (k_sem_take(&bound, K_SECONDS(10))) {
		LOG_ERR("network core did not answer");
		return -ETIMEDOUT;
	}
	LOG_INF("network core linked");
	return 0;
}

int netlink_wait_bluetooth(k_timeout_t timeout)
{
	return k_sem_take(&bt_ready, timeout);
}

int netlink_esb_send(const uint8_t *payload, size_t len)
{
	uint8_t m[252];
	if (len > sizeof m - 1) {
		return -EMSGSIZE;
	}
	m[0] = board_is_right() ? EP_ESB_MASTER : EP_ESB_SLAVE;
	memcpy(m + 1, payload, len);
	return send(m, len + 1);
}

void netlink_on_esb(void (*cb)(const uint8_t *payload, size_t len))
{
	esb_cb = cb;
}
