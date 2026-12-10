/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "headcal.h"

#include <math.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/storage/flash_map.h>
#include <pm_config.h>

#include "imu.h"

LOG_MODULE_REGISTER(headcal, LOG_LEVEL_INF);

/* A flash page nobody uses, in either glyphOS's layout or Even's (pm_static.yml: EMPTY_0). */
#define MAGIC 0x48454144u /* "HEAD" */
struct record {
	uint32_t magic;
	float ahead[3], up[3];
	uint32_t check;
};

static struct record cal;
static bool valid;
static float pending_ahead[3];
static bool have_ahead;

static uint32_t check(const struct record *r)
{
	const uint32_t *w = (const uint32_t *)r;
	uint32_t h = 2166136261u;
	for (size_t i = 0; i < offsetof(struct record, check) / 4; i++) {
		h = (h ^ w[i]) * 16777619u;
	}
	return h;
}

static float norm(const float v[3]) { return sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static float angle(const float a[3], const float b[3])
{
	float na = norm(a), nb = norm(b);
	if (na <= 0 || nb <= 0) {
		return 0;
	}
	float c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb);
	c = c > 1 ? 1 : c < -1 ? -1 : c;
	return acosf(c) * 57.29578f;
}

void headcal_load(void)
{
	const struct flash_area *fa;
	if (flash_area_open(PM_EMPTY_0_ID, &fa)) {
		return;
	}
	struct record r;
	if (flash_area_read(fa, 0, &r, sizeof r) == 0 && r.magic == MAGIC && r.check == check(&r)) {
		cal = r;
		valid = true;
		LOG_INF("head-up: calibrated, %d degrees from ahead", headcal_span());
	} else {
		LOG_INF("head-up: not calibrated, the default angle");
	}
	flash_area_close(fa);
}

static int save(const struct record *r)
{
	const struct flash_area *fa;
	int err = flash_area_open(PM_EMPTY_0_ID, &fa);
	if (err) {
		return err;
	}
	err = flash_area_erase(fa, 0, 0x1000);
	if (!err && r) {
		err = flash_area_write(fa, 0, r, sizeof *r);
	}
	flash_area_close(fa);
	return err;
}

bool headcal_valid(void) { return valid; }

int headcal_span(void) { return valid ? (int)lrintf(angle(cal.ahead, cal.up)) : 0; }

float headcal_off_ahead(const float g[3])
{
	/* Not calibrated: looking ahead as the uncalibrated head-up takes it (25 degrees forward). */
	static const float def[3] = {0.4226f, 0.0f, 0.9063f};
	return angle(valid ? cal.ahead : def, g);
}

int headcal_from_ahead(const float g[3])
{
	return have_ahead ? (int)lrintf(angle(pending_ahead, g)) : -999;
}

bool headcal_record(int step)
{
	float g[3];
	if (imu_gravity(g)) {
		return false;
	}
	if (step == 0) {
		memcpy(pending_ahead, g, sizeof g);
		have_ahead = true;
		return true;
	}
	if (!have_ahead || angle(pending_ahead, g) < 8) {
		LOG_WRN("head-up: the two positions are too close");
		return false;
	}
	struct record r = {.magic = MAGIC};
	memcpy(r.ahead, pending_ahead, sizeof r.ahead);
	memcpy(r.up, g, sizeof r.up);
	r.check = check(&r);
	int err = save(&r);
	cal = r;
	valid = true;
	have_ahead = false;
	LOG_INF("head-up: calibrated, %d degrees from ahead (save %d)", headcal_span(), err);
	return true;
}

void headcal_clear(void)
{
	valid = false;
	save(NULL);
	LOG_INF("head-up: calibration cleared");
}

int headcal_progress(const float g[3])
{
	float span = angle(cal.ahead, cal.up);
	if (!valid || span <= 0) {
		return 0;
	}
	float from_ahead = angle(cal.ahead, g), to_up = angle(cal.up, g);
	/* Turned the other way (looking down): not up at all. */
	if (to_up > from_ahead + span * 0.5f) {
		return 0;
	}
	return (int)lrintf(100.0f * from_ahead / span);
}
