/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "board.h"

#include <hal/nrf_gpio.h>

#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/mfd/npm1300.h>
#include <zephyr/drivers/sensor.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

LOG_MODULE_REGISTER(board, LOG_LEVEL_INF);

#define LINES DT_NODELABEL(g1_lines)

static const struct gpio_dt_spec role = GPIO_DT_SPEC_GET(LINES, role_gpios);
static const struct gpio_dt_spec panel_neg = GPIO_DT_SPEC_GET(LINES, panel_neg_gpios);
static const struct gpio_dt_spec outputs_low[] = {
	GPIO_DT_SPEC_GET(LINES, pmic_reset_gpios),
	GPIO_DT_SPEC_GET(LINES, nfc_lpd_gpios),
	GPIO_DT_SPEC_GET(LINES, aux_gpios),
};

static const struct device *const pmic = DEVICE_DT_GET(DT_NODELABEL(pmic));
static const struct device *const charger = DEVICE_DT_GET(DT_NODELABEL(charger));

static bool right;

/* nPM1300 registers, as (page, offset): the product specification's names. */
#define BUCK 0x04
#define BUCK_BUCK2ENASET 0x02
#define BUCK_BUCK2ENACLR 0x03
#define BUCK_BUCK2NORMVOUT 0x0A
#define BUCK_BUCKSWCTRLSEL 0x0F
#define LDSW 0x08
#define LDSW_TASKLDSW1SET 0x00
#define LDSW_TASKLDSW1CLR 0x01
#define LDSW_TASKLDSW2SET 0x02
#define LDSW_TASKLDSW2CLR 0x03

#define SHIP 0x0B
#define SHIP_TASKENTERSHIPMODE 0x02
#define BUCK2_1V2 2 /* 1.0 V + 0.1 V a step */

int board_init(void)
{
	int err = gpio_pin_configure_dt(&role, GPIO_INPUT);
	err |= gpio_pin_configure_dt(&panel_neg, GPIO_OUTPUT_INACTIVE);
	for (size_t i = 0; i < ARRAY_SIZE(outputs_low); i++) {
		err |= gpio_pin_configure_dt(&outputs_low[i], GPIO_OUTPUT_INACTIVE);
	}
	if (err) {
		LOG_ERR("control lines: %d", err);
		return -EIO;
	}
	right = gpio_pin_get_dt(&role) == 0;
	if (!device_is_ready(pmic)) {
		LOG_ERR("PMIC not ready");
		return -ENODEV;
	}
	LOG_INF("%s arm", right ? "right (master)" : "left (slave)");
	return 0;
}

bool board_is_right(void)
{
	return right;
}

static int pmic_write(uint8_t page, uint8_t offset, uint8_t value)
{
	int err = mfd_npm1300_reg_write(pmic, page, offset, value);
	if (err) {
		LOG_ERR("PMIC write %02x/%02x: %d", page, offset, err);
	}
	return err;
}

int board_display_power(bool on)
{
	int err = 0;
	if (on) {
		err |= pmic_write(LDSW, LDSW_TASKLDSW1SET, 1);
		k_msleep(1);
		err |= pmic_write(BUCK, BUCK_BUCK2NORMVOUT, BUCK2_1V2);
		err |= mfd_npm1300_reg_update(pmic, BUCK, BUCK_BUCKSWCTRLSEL, BIT(1), BIT(1));
		err |= pmic_write(BUCK, BUCK_BUCK2ENASET, 1);
		k_msleep(1);
		gpio_pin_set_dt(&panel_neg, 1);
		k_msleep(15);
	} else {
		gpio_pin_set_dt(&panel_neg, 0);
		k_msleep(16);
		err |= pmic_write(BUCK, BUCK_BUCK2ENACLR, 1);
		k_msleep(5);
		err |= pmic_write(LDSW, LDSW_TASKLDSW1CLR, 1);
	}
	return err ? -EIO : 0;
}

/*
 * What the PMIC says after the panel's power-up, to the log: the rails the
 * panel needs (LDSW1 1.8 V, BUCK2 1.2 V) and the -2 V line. nPM1300 registers,
 * as (page, offset), from its product specification.
 */
void board_display_power_report(void)
{
	static const struct { const char *name; uint8_t page, offset; } regs[] = {
		{"LDSWSTATUS", 0x08, 0x04},    {"LDSWCONFIG", 0x08, 0x07},  {"LDSW1LDOSEL", 0x08, 0x08},
		{"LDSW1VOUTSEL", 0x08, 0x0C},  {"BUCK2NORMVOUT", 0x04, 0x0A}, {"BUCKENCTRL", 0x04, 0x0C},
		{"BUCKSWCTRLSEL", 0x04, 0x0F}, {"BUCK2VOUTSTATUS", 0x04, 0x11}, {"BUCKSTATUS", 0x04, 0x34},
	};
	for (size_t i = 0; i < ARRAY_SIZE(regs); i++) {
		uint8_t v = 0;
		int err = mfd_npm1300_reg_read(pmic, regs[i].page, regs[i].offset, &v);
		LOG_INF("PMIC %s (%02x/%02x) = 0x%02x%s", regs[i].name, regs[i].page, regs[i].offset, v,
			err ? " (read failed)" : "");
	}
	/* What the pin drives (its OUT bit): reading it as an input says nothing, its input buffer is off. */
	LOG_INF("-2 V line (P0.24): driven %s, configured as %s", nrf_gpio_pin_out_read(24) ? "high" : "low",
		nrf_gpio_pin_dir_get(24) == NRF_GPIO_PIN_DIR_OUTPUT ? "output" : "input");
}

/*
 * Ship mode: the PMIC cuts the battery off from everything, so every rail
 * (the panel's included) really goes to 0 V and the PMIC's own registers
 * start over. It does not enter while VBUS is there (in the case, charging);
 * it leaves when VBUS comes back: put the arm in the case.
 */
int board_ship_mode(void)
{
	board_display_power(false);
	pmic_write(LDSW, LDSW_TASKLDSW2CLR, 1);
	k_msleep(50);
	return pmic_write(SHIP, SHIP_TASKENTERSHIPMODE, 1);
}

/* Whether the arm is on power (VBUS: in the case, charging). -1 if unknown. */
int board_vbus_present(void)
{
	uint8_t v;
	if (mfd_npm1300_reg_read(pmic, 0x02, 0x07, &v)) { /* VBUSIN, VBUSINSTATUS */
		return -1;
	}
	return v & BIT(0);
}

/*
 * Everything off for time_ms, then a start from scratch (nPM1300 hibernate,
 * woken by its timer, or by VBUS). Like ship mode, it needs VBUS absent.
 */
int board_power_cycle(uint32_t time_ms)
{
	board_display_power(false);
	pmic_write(LDSW, LDSW_TASKLDSW2CLR, 1);
	k_msleep(50);
	return mfd_npm1300_hibernate(pmic, time_ms);
}

int board_imu_power(bool on)
{
	return pmic_write(LDSW, on ? LDSW_TASKLDSW2SET : LDSW_TASKLDSW2CLR, 1);
}

int board_battery_percent(void)
{
	static int64_t read_at = -60000;
	static int percent = -1;

	/* A reading every half minute is plenty. */
	if (k_uptime_get() - read_at < 30000) {
		return percent;
	}
	read_at = k_uptime_get();
	struct sensor_value v;
	if (!device_is_ready(charger) || sensor_sample_fetch(charger) ||
	    sensor_channel_get(charger, SENSOR_CHAN_GAUGE_VOLTAGE, &v)) {
		return percent = -1;
	}
	/* A rough curve for the cell: 3.50 V empty, 4.35 V full. */
	int mv = v.val1 * 1000 + v.val2 / 1000;
	int p = (mv - 3500) * 100 / (4350 - 3500);
	percent = p < 0 ? 0 : p > 100 ? 100 : p;
	return percent;
}
