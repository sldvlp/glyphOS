/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "display.h"

#include <string.h>
#include <nrfx_spim.h>
#include <hal/nrf_gpio.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

#include "board.h"

LOG_MODULE_REGISTER(display, LOG_LEVEL_INF);

/* JBD013VGA commands (docs/hardware.md). */
enum {
	JBD_WRITE_STATUS1 = 0x01,
	JBD_WRITE_PIXELS = 0x02,
	JBD_WRITE_ENABLE = 0x06,
	JBD_WRITE_STATUS2 = 0x31,
	JBD_WRITE_CURRENT = 0x46,
	JBD_RESET_ENABLE = 0x66,
	JBD_MODE_DEFAULT = 0x71,
	JBD_MODE_RL = 0x73,
	JBD_SYNC = 0x97,
	JBD_RESET = 0x99,
	JBD_READ_ID = 0x9F,
	JBD_DISPLAY_ON = 0xA3,
	JBD_DISPLAY_OFF = 0xA9,
	JBD_WRITE_LUM = 0x36,
	JBD_WRITE_OFFSET = 0xC0,
};

#define JBD_ID 0x4010
#define PANEL_ROWS 480
#define BAND_TOP 175      /* the panel row the canvas starts at */
#define ROWS_PER_WRITE 192 /* 0xF000 bytes of pixels: one SPI transfer */
#define CURRENT 15
/*
 * Brightness, as Even's firmware sets it after the panel is up
 * (set_brightness_to_panel_reg): luminance (lum_gear 63 + 1) * 111, current
 * level - 6 at level 21. Without the luminance the panel stays dark.
 */
#define LUMINANCE ((63 + 1) * 111)
#define LEVEL_CURRENT (21 - 6)
#ifndef MHZ
#define MHZ(x) ((x) * 1000000U)
#endif

/*
 * The panel's SPI: SPIM4 through nrfx, set up as Even's firmware sets it
 * (spim.c there): 32 MHz, mode 0, MSB first, ORC 0xFF, RX delay 2, SS duration
 * 2, the SS pin driven by nrfx; nrfx gives the pins high drive at 32 MHz.
 * Blocking transfers, as Even's for this instance.
 */
#define PIN_SCK 8
#define PIN_MOSI 9
#define PIN_MISO 10
#define PIN_CS 11
static const nrfx_spim_t spim = NRFX_SPIM_INSTANCE(4);
static bool spim_on;
static bool asleep;
static int64_t slept_at;
static int spi_mode;
static uint32_t spi_hz;

static int spim_setup(uint32_t hz, int mode)
{
	if (spim_on) {
		nrfx_spim_uninit(&spim);
		spim_on = false;
	}
	nrfx_spim_config_t c = NRFX_SPIM_DEFAULT_CONFIG(PIN_SCK, PIN_MOSI, PIN_MISO, PIN_CS);
	c.frequency = hz;
	c.mode = mode == 3 ? NRF_SPIM_MODE_3 : NRF_SPIM_MODE_0;
	c.irq_priority = 7;
	c.rx_delay = 2;
	c.ss_duration = 2;
	if (nrfx_spim_init(&spim, &c, NULL, NULL) != NRFX_SUCCESS) {
		LOG_ERR("SPIM4: nrfx init failed");
		return -EIO;
	}
	spim_on = true;
	spi_hz = hz;
	spi_mode = mode;
	return 0;
}

static int xfer(const uint8_t *tx, size_t tx_len, uint8_t *rx, size_t rx_len)
{
	nrfx_spim_xfer_desc_t d = NRFX_SPIM_XFER_TRX(tx, tx_len, rx, rx_len);
	return nrfx_spim_xfer(&spim, &d, 0) == NRFX_SUCCESS ? 0 : -EIO;
}

/* One pixel write, framed: 5 bytes of header, the rows, a trailing byte. Static: the SPIM reads it by DMA. */
static uint8_t tx[5 + ROWS_PER_WRITE * DISPLAY_STRIDE + 1];

static int send(const uint8_t *buf, size_t len)
{
	/* EasyDMA reads RAM only: anything else (a constant) goes through a copy. */
	uint8_t small[8];
	if (len <= sizeof small) {
		memcpy(small, buf, len);
		return xfer(small, len, NULL, 0);
	}
	return xfer(buf, len, NULL, 0);
}

static int command(uint8_t cmd)
{
	return send(&cmd, 1);
}

static int command1(uint8_t cmd, uint8_t arg)
{
	uint8_t b[2] = {cmd, arg};
	return send(b, sizeof b);
}

static int sync(void)
{
	int err = command(JBD_SYNC);
	k_busy_wait(1000);
	return err;
}

static int read_id(uint16_t *id)
{
	uint8_t out[4] = {JBD_READ_ID}, in[4] = {0};
	int err = xfer(out, sizeof out, in, sizeof in);
	*id = (uint16_t)(in[2] << 8 | in[3]);
	return err;
}

/* Writes `rows` rows of pixels at panel row `y` (pixels already in tx + 5). */
static int write_rows(int y, int rows)
{
	uint32_t at = ((uint32_t)y << 10) & 0x7FC00; /* x = 0 */
	tx[0] = JBD_WRITE_PIXELS;
	tx[1] = (uint8_t)(at >> 16);
	tx[2] = (uint8_t)(at >> 8);
	tx[3] = (uint8_t)at;
	tx[4] = 0xFF;
	size_t n = (size_t)rows * DISPLAY_STRIDE;
	tx[5 + n] = 0;
	return send(tx, 5 + n + 1);
}

static int write_offset(uint8_t row, uint8_t col)
{
	uint8_t b[3] = {JBD_WRITE_OFFSET, row, col};
	int err = send(b, sizeof b);
	return err | sync();
}

int display_clear(void)
{
	if (asleep) {
		return 0; /* it wakes cleared */
	}
	int err = 0;
	memset(tx + 5, 0, ROWS_PER_WRITE * DISPLAY_STRIDE);
	for (int y = 0; y < PANEL_ROWS; y += ROWS_PER_WRITE) {
		int rows = PANEL_ROWS - y < ROWS_PER_WRITE ? PANEL_ROWS - y : ROWS_PER_WRITE;
		err |= write_rows(y, rows);
	}
	return err | sync();
}

int display_rows(const uint8_t *fb, int first, int last)
{
	if (asleep) {
		return 0; /* nothing to show it on: display_wake() first */
	}
	int err = 0;
	for (int y = first; y <= last; y += ROWS_PER_WRITE) {
		int rows = last + 1 - y < ROWS_PER_WRITE ? last + 1 - y : ROWS_PER_WRITE;
		memcpy(tx + 5, fb + (size_t)y * DISPLAY_STRIDE, (size_t)rows * DISPLAY_STRIDE);
		err |= write_rows(BAND_TOP + y, rows);
	}
	return err | sync();
}

static int init_error = -EAGAIN;
static uint16_t panel_id;

int display_status(uint16_t *id)
{
	*id = panel_id;
	return init_error;
}

static int init(void);

int display_init(void)
{
	init_error = init();
	return init_error;
}

/*
 * Brightness levels 0..42 as Even's firmware has them (panel_fb.c, with its
 * maximum luminance 63): up to 5 the luminance rises with the current at 0,
 * from 6 the luminance is full and the current rises.
 */
static uint8_t level = DISPLAY_LEVEL_DEFAULT;

static int apply_level(uint8_t l)
{
	const int max = 63, base = max * 2 / 9;
	uint16_t lum;
	uint8_t cur;
	if (l <= 5) {
		lum = (uint16_t)((base + l * (max - base) / 6) * 111);
		cur = 0;
	} else {
		lum = (uint16_t)((max + 1) * 111);
		cur = (uint8_t)(l - 6);
	}
	uint8_t b[3] = {JBD_WRITE_LUM, lum >> 8, lum & 0xFF};
	int err = command(JBD_WRITE_ENABLE);
	err |= command(JBD_DISPLAY_OFF);
	err |= send(b, sizeof b);
	err |= command1(JBD_WRITE_CURRENT, cur);
	err |= command1(JBD_WRITE_STATUS2, 0x04);
	err |= command(JBD_DISPLAY_ON) | sync();
	return err;
}

int display_brightness(uint8_t l)
{
	if (l > DISPLAY_LEVEL_MAX) {
		l = DISPLAY_LEVEL_MAX;
	}
	if (l == level && panel_id) {
		return 0;
	}
	level = l;
	if (asleep) {
		return 0; /* kept: bring_up() sets it when the panel wakes */
	}
	return panel_id == JBD_ID ? apply_level(l) : 0;
}

static int bring_up(void)
{
	int err = 0;
	k_busy_wait(1000);
	err |= command(JBD_RESET_ENABLE);
	k_busy_wait(1000);
	err |= command(JBD_RESET);
	k_msleep(10);
	err |= command(JBD_WRITE_ENABLE);
	err |= command1(JBD_WRITE_STATUS1, 0x10);
	err |= display_clear();
	static const uint8_t offsets[][2] = {{0, 0}, {0, 20}, {24, 0}, {24, 20}, {12, 10}};
	for (size_t i = 0; i < ARRAY_SIZE(offsets); i++) {
		err |= write_offset(offsets[i][0], offsets[i][1]);
	}
	err |= command(JBD_MODE_DEFAULT) | sync();
	err |= command(JBD_MODE_RL) | sync();
	err |= command1(JBD_WRITE_CURRENT, CURRENT);
	err |= command1(JBD_WRITE_STATUS2, 0x04);
	err |= command(JBD_DISPLAY_ON) | sync();
	/* The brightness, as Even's firmware sets it next. */
	err |= apply_level(level);
	return err;
}


/*
 * The panel without power: its rails off, and its four pins low too. Pins
 * left high (CS idles high) feed the panel through its input protection, so
 * with only the rails off it never fully lost power, and one left in a bad
 * state stayed in it.
 */
static void power_cycle(int off_ms)
{
	if (spim_on) {
		nrfx_spim_uninit(&spim);
		spim_on = false;
	}
	static const uint8_t pins[] = {PIN_SCK, PIN_MOSI, PIN_CS};
	for (size_t i = 0; i < ARRAY_SIZE(pins); i++) {
		nrf_gpio_pin_clear(pins[i]);
		nrf_gpio_cfg_output(pins[i]);
	}
	nrf_gpio_cfg_input(PIN_MISO, NRF_GPIO_PIN_PULLDOWN);
	board_display_power(false);
	k_msleep(off_ms);
	nrf_gpio_cfg_default(PIN_MISO);
	board_display_power(true);
}

bool display_answers(void)
{
	return panel_id == JBD_ID;
}

/*
 * The panel asleep: its rails off and its pins low, as power_cycle() leaves it. A lens showing
 * nothing was still a panel powered and scanning its 640 x 480 of black, all day: with the screen
 * off most of the time, that was most of what the battery went on.
 */
void display_sleep(void)
{
	if (asleep || panel_id != JBD_ID) {
		return; /* a panel that never answered is left to panel_rescue (server.c) */
	}
	if (spim_on) {
		nrfx_spim_uninit(&spim);
		spim_on = false;
	}
	static const uint8_t pins[] = {PIN_SCK, PIN_MOSI, PIN_CS};
	for (size_t i = 0; i < ARRAY_SIZE(pins); i++) {
		nrf_gpio_pin_clear(pins[i]);
		nrf_gpio_cfg_output(pins[i]);
	}
	nrf_gpio_cfg_input(PIN_MISO, NRF_GPIO_PIN_PULLDOWN);
	board_display_power(false);
	asleep = true;
	slept_at = k_uptime_get();
}

bool display_asleep(void) { return asleep; }

/* Awake again, black, at the brightness it had: about a tenth of a second. */
int display_wake(void)
{
	if (!asleep) {
		return 0;
	}
	/* Off for half a second at least, as at the start: less, and the panel may not start clean. */
	int64_t off = k_uptime_get() - slept_at;
	if (off < 500) {
		k_msleep((int32_t)(500 - off));
	}
	asleep = false;
	nrf_gpio_cfg_default(PIN_MISO);
	board_display_power(true);
	uint16_t id = 0;
	int err = spim_setup(spi_hz ? spi_hz : MHZ(32), spi_mode);
	err |= bring_up();
	err |= read_id(&id);
	if (err || id != JBD_ID) {
		/* Not as it should be: the whole start again, as when the arm starts. */
		LOG_WRN("panel: did not wake (%d, ID 0x%04x), starting it from scratch", err, id);
		return display_init();
	}
	return 0;
}

static int init(void)
{
	asleep = false;
	/*
	 * A clean start for the panel every time: the PMIC keeps its rails on
	 * across a restart of the chip (a new firmware, a reset), so without this
	 * it never powers up from scratch. If it still does not answer, once more
	 * with longer off; past that only a full power cut helps
	 * (display_answers(), server.c).
	 */
	static const int off_ms[] = {500, 2000};
	int err = 0;
	uint16_t id = 0;
	for (size_t round = 0; round < ARRAY_SIZE(off_ms); round++) {
		power_cycle(off_ms[round]);
		LOG_INF("panel: off for %d ms (pins low), now on again", off_ms[round]);
		err = spim_setup(MHZ(32), 0);
		err |= bring_up();
		err |= read_id(&id);
		LOG_INF("panel: ID 0x%04x", id);
		if (id == JBD_ID) {
			break;
		}
	}
	board_display_power_report();
	if (id == JBD_ID) {
		panel_id = id;
		LOG_INF("panel 0x%04x ready (SPI %u MHz, mode %d)", id, spi_hz / 1000000, spi_mode);
		return err ? -EIO : 0;
	}
	/* As Even's firmware first (32 MHz, mode 0); slower and the other mode if the panel does not answer. */
	static const struct { uint32_t hz; int mode; } tries[] = {
		{MHZ(32), 0}, {MHZ(8), 0}, {MHZ(32), 3}, {MHZ(8), 3},
	};
	size_t i;
	for (i = 0; i < ARRAY_SIZE(tries); i++) {
		err |= spim_setup(tries[i].hz, tries[i].mode);
		err |= bring_up();
		err |= read_id(&id);
		LOG_INF("panel: SPI %u MHz mode %d, ID 0x%04x", tries[i].hz / 1000000, tries[i].mode, id);
		if (id == JBD_ID) {
			break;
		}
	}
	if (id != JBD_ID) {
		err |= spim_setup(MHZ(32), 0); /* what Even's firmware uses */
		err |= bring_up();
	}
	panel_id = id;
	if (err) {
		LOG_ERR("panel: SPI error %d", err);
		return -EIO;
	}
	if (id != JBD_ID) {
		LOG_WRN("panel: no ID at any speed or mode: going on as Even's firmware does (32 MHz, mode 0)");
	}
	LOG_INF("panel 0x%04x ready (SPI %u MHz, mode %d)", id, spi_hz / 1000000, spi_mode);
	return 0;
}
