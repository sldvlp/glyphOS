/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "recovery.h"

#include <hal/nrf_power.h>
#include <hal/nrf_reset.h>
#include <nrfx.h>
#include <zephyr/device.h>
#include <zephyr/drivers/watchdog.h>
#include <zephyr/kernel.h>
#include <zephyr/linker/section_tags.h>
#include <zephyr/logging/log.h>

LOG_MODULE_REGISTER(recovery, LOG_LEVEL_INF);

/*
 * The attempts live in a general purpose retention register (GPREGRET[1]):
 * kept across every restart but a power cut, untouched by the bootloader.
 * [7:4] 0xA marks it ours, [3:0] the attempts.
 */
#define MARK 0xA0
#define ATTEMPTS_FOR_SAFE 3

static bool safe;
static const struct device *const wdt = DEVICE_DT_GET(DT_NODELABEL(wdt0));
static int channel = -1;

/* RAM that a restart keeps (not the bootloader's, which may reuse it: hence the check). */
static __noinit struct {
	uint32_t mark, epoch, check;
} kept;

static uint8_t attempts_get(void)
{
	uint8_t v = (uint8_t)NRF_POWER->GPREGRET[1];
	return (v & 0xF0) == MARK ? v & 0x0F : 0;
}

static void attempts_set(uint8_t n)
{
	NRF_POWER->GPREGRET[1] = MARK | (n & 0x0F);
}

bool recovery_start(void)
{
	uint32_t why = nrf_reset_resetreas_get(NRF_RESET);
	nrf_reset_resetreas_clear(NRF_RESET, why);
	uint8_t n = attempts_get();
	if (why == 0) {
		n = 0; /* power-on: a fresh start */
	}
	n++;
	if (n > ATTEMPTS_FOR_SAFE) {
		safe = true;
		attempts_set(0); /* after this one, the normal way again */
		LOG_WRN("SAFE MODE: %u starts in a row did not come up (reset reason 0x%x). "
			"Bluetooth and updates only.", n - 1, why);
	} else {
		attempts_set(n);
		/* Always said, not only on a second attempt: an arm that had been up a minute and then
		 * fell over used to come back without a word about why. */
		if (n > 1) {
			LOG_WRN("start attempt %u (reset reason 0x%x)", n, why);
		} else {
			LOG_INF("started (reset reason 0x%x)", why);
		}
	}

	/*
	 * The watchdog keeps running across a soft restart (an update's): then it
	 * cannot be set up again, and its running channels are fed as they are
	 * (recovery_feed). Long enough for the bootloader to copy a new image.
	 */
	if (NRF_WDT0->RUNSTATUS & 1) {
		LOG_INF("watchdog: still running from before the restart, feeding it");
	} else if (device_is_ready(wdt)) {
		struct wdt_timeout_cfg cfg = {
			.window = {.min = 0, .max = 60000},
			.flags = WDT_FLAG_RESET_SOC,
		};
		channel = wdt_install_timeout(wdt, &cfg);
		if (channel >= 0 && wdt_setup(wdt, WDT_OPT_PAUSE_HALTED_BY_DBG) == 0) {
			LOG_INF("watchdog: 60 s");
		} else {
			channel = -1;
		}
	}
	return safe;
}

bool recovery_safe_mode(void)
{
	return safe;
}

void recovery_feed(void)
{
	if (channel >= 0) {
		wdt_feed(wdt, channel);
	} else if (NRF_WDT0->RUNSTATUS & 1) {
		for (int i = 0; i < 8; i++) {
			if (NRF_WDT0->RREN & BIT(i)) {
				NRF_WDT0->RR[i] = 0x6E524635; /* the reload value */
			}
		}
	}
}

void recovery_healthy(void)
{
	if (attempts_get() != 0) {
		attempts_set(0);
		LOG_INF("up and running: start attempts reset");
	}
}

uint32_t recovery_clock(void)
{
	if (kept.mark == 0x434C4B21 && kept.check == (kept.epoch ^ 0x5A5A5A5Au)) {
		return kept.epoch;
	}
	return 0;
}

void recovery_keep_clock(uint32_t epoch)
{
	kept.mark = 0x434C4B21;
	kept.epoch = epoch;
	kept.check = epoch ^ 0x5A5A5A5Au;
}
