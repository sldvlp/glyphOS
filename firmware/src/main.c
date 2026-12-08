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

#include "board.h"
#include "display.h"
#include "netlink.h"
#include "radio.h"
#include "server.h"
#include "version.h"

LOG_MODULE_REGISTER(main, LOG_LEVEL_INF);

int main(void)
{
	LOG_INF("glyphOS %s", GLYPHOS_VERSION);
	if (board_init()) {
		return 0;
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
