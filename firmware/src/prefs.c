/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "prefs.h"

#include <string.h>
#include <zephyr/logging/log.h>
#include <zephyr/storage/flash_map.h>
#include <pm_config.h>

#include "display.h"

LOG_MODULE_REGISTER(prefs, LOG_LEVEL_INF);

#define OFFSET 0x1000
#define MAGIC 0x50524631u /* "PRF1" */

struct record {
	uint32_t magic;
	struct prefs p;
	uint8_t pad[2];
	uint32_t check;
};

static uint32_t check(const struct record *r)
{
	/* The language is not in it: records from before it (its byte was 0, English) still check. */
	return r->magic ^ (uint32_t)r->p.brightness * 2654435761u ^ 0xA5A5A5A5u;
}

void prefs_load(struct prefs *p)
{
	*p = (struct prefs){.brightness = PREFS_BRIGHTNESS_AUTO, .lang = 1};
	const struct flash_area *fa;
	if (flash_area_open(PM_EMPTY_0_ID, &fa)) {
		return;
	}
	struct record r;
	if (flash_area_read(fa, OFFSET, &r, sizeof r) == 0 && r.magic == MAGIC && r.check == check(&r)) {
		*p = r.p;
		if (p->lang >= 6) {
			p->lang = 1;
		}
	}
	flash_area_close(fa);
}

int prefs_save(const struct prefs *p)
{
	struct record r = {.magic = MAGIC, .p = *p};
	r.check = check(&r);
	const struct flash_area *fa;
	int err = flash_area_open(PM_EMPTY_0_ID, &fa);
	if (err) {
		return err;
	}
	err = flash_area_erase(fa, OFFSET, 0x1000);
	if (!err) {
		err = flash_area_write(fa, OFFSET, &r, sizeof r);
	}
	flash_area_close(fa);
	LOG_INF("settings saved (%d): brightness %s%u", err,
		p->brightness == PREFS_BRIGHTNESS_AUTO ? "auto " : "", p->brightness == PREFS_BRIGHTNESS_AUTO ? 0 : p->brightness);
	return err;
}
