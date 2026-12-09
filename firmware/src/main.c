/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS for the Even Realities G1: one arm's application core.
 *
 * Brings up the arm (control lines, power), the display, the display server
 * (splash, shell, touch, head tracking), the network core (the other arm,
 * Bluetooth) and Bluetooth (updates, the link).
 */
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/reboot.h>

#include "board.h"
#include "display.h"
#include "netlink.h"
#include "radio.h"
#include "recovery.h"
#include "server.h"
#include "version.h"

LOG_MODULE_REGISTER(main, LOG_LEVEL_INF);

int main(void)
{
	LOG_INF("glyphOS %s", GLYPHOS_VERSION);
	bool safe = recovery_start();
	if (board_init() && !safe) {
		return 0;
	}
	if (safe) {
		/* Bluetooth and updates only: whatever made the normal start fail is not run. */
		if (netlink_init() == 0 && netlink_wait_bluetooth(K_SECONDS(15)) == 0) {
			radio_init();
		}
		for (int64_t since = k_uptime_get();; k_msleep(1000)) {
			recovery_feed();
			if (k_uptime_get() - since > 600000) {
				LOG_WRN("safe mode: ten minutes without an update, trying the normal start");
				sys_reboot(SYS_REBOOT_COLD);
			}
		}
	}
	/* The server starts even if the panel did not answer: Bluetooth, updates and
	 * the diagnostics (scripts/glasses.sh) still work, and it tries again. */
	display_init();
	server_start();
	/* The network core starts Bluetooth once it knows the arm's role. */
	if (netlink_init() == 0 && netlink_wait_bluetooth(K_SECONDS(15)) == 0) {
		radio_init();
	} else {
		LOG_ERR("no Bluetooth: the network core did not come up");
	}
	return 0;
}
