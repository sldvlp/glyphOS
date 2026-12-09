/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "light.h"

#include <zephyr/device.h>
#include <zephyr/drivers/i2c.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

LOG_MODULE_REGISTER(light, LOG_LEVEL_INF);

#define ADDR 0x45
#define REG_RESULT 0x00
#define REG_CONFIG 0x01
#define REG_MANUFACTURER 0x7E
#define REG_DEVICE 0x7F
/* Automatic range, 800 ms conversions, continuous. */
#define CONFIG 0xCE10

static const struct device *const bus = DEVICE_DT_GET(DT_NODELABEL(i2c1));
static bool ready;

static int rd(uint8_t reg, uint16_t *v)
{
	uint8_t b[2];
	int err = i2c_write_read(bus, ADDR, &reg, 1, b, 2);
	*v = (uint16_t)(b[0] << 8 | b[1]);
	return err;
}

int light_init(void)
{
	uint16_t m = 0, d = 0;
	if (!device_is_ready(bus) || rd(REG_MANUFACTURER, &m) || rd(REG_DEVICE, &d)) {
		return -ENODEV;
	}
	if (m != 0x5449 || d != 0x3001) {
		LOG_WRN("light sensor: unexpected IDs 0x%04x 0x%04x", m, d);
		return -ENODEV;
	}
	uint8_t w[3] = {REG_CONFIG, CONFIG >> 8, CONFIG & 0xFF};
	if (i2c_write(bus, w, sizeof w, ADDR)) {
		return -EIO;
	}
	ready = true;
	LOG_INF("light sensor ready");
	return 0;
}

int light_lux(void)
{
	uint16_t v;
	if (!ready || rd(REG_RESULT, &v)) {
		return -1;
	}
	/* (mantissa << exponent) in 0.01 lux: the units Even's curve takes. */
	return (v & 0x0FFF) << (v >> 12);
}

uint8_t light_level(int lux)
{
	int l;
	if (lux < 50) {
		l = lux / 5;
	} else if (lux < 200) {
		l = (lux - 50) / 10 + 10;
	} else if (lux < 1000) {
		l = (lux - 200) / 50 + 25;
	} else {
		l = 42;
	}
	return (uint8_t)(l > 42 ? 42 : l);
}
