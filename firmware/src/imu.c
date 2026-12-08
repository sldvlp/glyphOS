/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "imu.h"

#include <math.h>
#include <zephyr/drivers/i2c.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/byteorder.h>

#include "board.h"

LOG_MODULE_REGISTER(imu, LOG_LEVEL_INF);

/* LSM6DSO (datasheet DS12140), on I2C2 next to the touch bar. */
#define ADDR 0x6B
#define WHO_AM_I 0x0F
#define WHO_AM_I_VALUE 0x6C
#define CTRL1_XL 0x10
#define CTRL3_C 0x12
#define OUTX_L_A 0x28

#define CTRL3_BDU_IF_INC 0x44 /* block data update, register auto-increment */
#define CTRL1_XL_104HZ_2G 0x40

static const struct device *const bus = DEVICE_DT_GET(DT_NODELABEL(i2c2));
static bool ready;

int imu_init(void)
{
	if (!device_is_ready(bus)) {
		return -ENODEV;
	}
	board_imu_power(true);
	k_msleep(20); /* the sensor's boot time */

	uint8_t id = 0;
	int err = i2c_reg_read_byte(bus, ADDR, WHO_AM_I, &id);
	if (err || id != WHO_AM_I_VALUE) {
		LOG_ERR("IMU: error %d, WHO_AM_I 0x%02x", err, id);
		return -EIO;
	}
	err |= i2c_reg_write_byte(bus, ADDR, CTRL3_C, CTRL3_BDU_IF_INC);
	err |= i2c_reg_write_byte(bus, ADDR, CTRL1_XL, CTRL1_XL_104HZ_2G);
	ready = err == 0;
	LOG_INF("IMU ready");
	return err;
}

int imu_tilt(int *degrees)
{
	if (!ready) {
		return -ENODEV;
	}
	uint8_t raw[6];
	int err = i2c_burst_read(bus, ADDR, OUTX_L_A, raw, sizeof raw);
	if (err) {
		return err;
	}
	/* Worn, gravity moves from +Z (flat) to +X (looking up). The scale cancels out. */
	float x = (int16_t)sys_get_le16(raw);
	float z = (int16_t)sys_get_le16(raw + 4);
	if (x == 0 && z == 0) {
		return -EAGAIN;
	}
	*degrees = (int)lrintf(atan2f(x, z) * 57.29578f);
	return 0;
}

int imu_gravity(float g[3])
{
	if (!ready) {
		return -ENODEV;
	}
	uint8_t raw[6];
	int err = i2c_burst_read(bus, ADDR, OUTX_L_A, raw, sizeof raw);
	if (err) {
		return err;
	}
	for (int i = 0; i < 3; i++) {
		g[i] = (int16_t)sys_get_le16(raw + 2 * i);
	}
	return g[0] == 0 && g[1] == 0 && g[2] == 0 ? -EAGAIN : 0;
}
