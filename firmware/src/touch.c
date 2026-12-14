/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "touch.h"
#include "board.h"
#include "aw9320x/aw9320x_glyph.h"

#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/i2c.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/printk.h>
#include <zephyr/sys/util.h>
#include <stdarg.h>
#include <hal/nrf_gpio.h>

LOG_MODULE_REGISTER(touch, LOG_LEVEL_INF);

#define NODE DT_NODELABEL(touchbar)

static const struct i2c_dt_spec bus = I2C_DT_SPEC_GET(NODE);
static const struct gpio_dt_spec irq_line = GPIO_DT_SPEC_GET(NODE, irq_gpios);
static const struct gpio_dt_spec power = GPIO_DT_SPEC_GET(NODE, power_gpios);
static struct gpio_callback irq_cb;
static void (*notify)(void);

/* AW93203 registers (docs/hardware.md). */
#define REG_CHIP_ID 0xFF00
#define REG_KEY 0xFF20
#define REG_RESET_ALL 0xFF18
#define REG_WAKE 0x4700
#define REG_MODE 0x4444
#define REG_COMMAND 0x4408
#define REG_IRQ_SOURCE 0x4410
#define REG_IRQ_ENABLE 0x4414
#define REG_SIGNAL0 0x1C04
#define REG_FIRMWARE 0x1BA8
#define REG_STATE 0x1BAC /* REG_WST */
#define REG_HOSTCTRL1 0xFF10
#define STATE_ACTIVE 0x01000000

#define KEY_UNLOCK 0x3C00F091
#define WAKE_ON 0x110
#define WAKE_OFF 0x102
#define COMMAND_ACTIVE 1
#define IRQ_ENABLE 0x40F
#define IRQ_RESET BIT(0)
#define IRQ_DOWN BIT(1)
#define IRQ_UP BIT(2)
#define NOISE_SIGNAL 20000 /* a touch-down weaker than this (signal >> 10) is noise */
#define NOISE_SIGNAL_RIGHT 6000 /* the right arm: its bar gave no touch at 20000 */

/*
 * The controller's configuration for the G1's bar, (register, value):
 * from Awinic's AW9320x driver (GPL-2.0-or-later), as tuned for the G1.
 */
static const uint32_t config[][2] = {
	{0x1BA0, 0x000A0101}, {0x1BC8, 0x0C830001}, {0x1BCC, 0x3F000000}, {0x1BD0, 0xB4250A09},
	{0x1BD4, 0x00010000}, {0x1C20, 0x09500000}, {0x1C24, 0x3F000000}, {0x1C28, 0xD81C0207},
	{0x1C2C, 0x00010000}, {0x1C78, 0x09500000}, {0x1C7C, 0x3F000000}, {0x1C80, 0xD81C0207},
	{0x1C84, 0x00010000}, {0x1BD8, 0x00000005}, {0x1BDC, 0x00000000}, {0x1BE0, 0x00007300},
	{0x1BE4, 0xFF001964}, {0x1BE8, 0x017C2C00}, {0x1BEC, 0x0000EA60}, {0x1BF0, 0x0000EA60},
	{0x1C30, 0x00000004}, {0x1C34, 0x00000000}, {0x1C38, 0x00006400}, {0x1C3C, 0xFF000000},
	{0x1C40, 0x00000000}, {0x1C44, 0x00000000}, {0x1C48, 0x00000000}, {0x1C88, 0x00000004},
	{0x1C8C, 0x00000000}, {0x1C90, 0x00006400}, {0x1C94, 0xFF000000}, {0x1C98, 0x00000000},
	{0x1C9C, 0x00000000}, {0x1CA0, 0x00000000}, {0xFF84, 0x00000000}, {0xFF88, 0x00000000},
	{0xFF8C, 0x00000000}, {0x1BB4, 0x0000FEFF}, {0x1E88, 0x00000064}, {0x1E8C, 0x00000000},
	{0x1E90, 0x00140014}, {0x1E94, 0x0019000D}, {0x1E98, 0x0096004B},
};

static int write32(uint16_t reg, uint32_t value)
{
	uint8_t b[6];
	sys_put_be16(reg, b);
	sys_put_be32(value, b + 2);
	return i2c_write_dt(&bus, b, sizeof b);
}

static int read32(uint16_t reg, uint32_t *value)
{
	uint8_t a[2], v[4] = {0};
	sys_put_be16(reg, a);
	int err = i2c_write_read_dt(&bus, a, sizeof a, v, sizeof v);
	*value = sys_get_be32(v);
	return err;
}

/* Loads the configuration and turns events on (after power-up, and whenever the controller says it was reset). */
static int configure(void)
{
	int err = 0;
	for (size_t i = 0; i < ARRAY_SIZE(config); i++) {
		err |= write32((uint16_t)config[i][0], config[i][1]);
	}
	err |= write32(REG_COMMAND, COMMAND_ACTIVE);
	err |= write32(REG_IRQ_ENABLE, IRQ_ENABLE);
	return err;
}

static uint32_t chip;

uint32_t touch_chip_id(void)
{
	return chip;
}

/* Who answers on the bus (to the log): a clue when the touch bar does not. */
static void scan_bus(void)
{
	char list[96];
	size_t n = 0;
	list[0] = 0;
	for (uint8_t a = 0x08; a < 0x78 && n + 6 < sizeof list; a++) {
		uint8_t b;
		if (i2c_read(bus.bus, &b, 1, a) == 0) {
			n += (size_t)snprintk(list + n, sizeof list - n, " 0x%02x", a);
		}
	}
	LOG_INF("I2C devices that answer:%s", n ? list : " none");
}

/*
 * What went wrong starting the controller, kept for as long as the arm runs: said again in the
 * log every five minutes (server.c), because the lines of the start are long gone from the arm's
 * small log by the time anybody reads it.
 */
static char notes[360];
static size_t notes_len;

void touch_note(const char *fmt, ...)
{
	if (notes_len + 8 >= sizeof notes) {
		return;
	}
	va_list ap;
	va_start(ap, fmt);
	int n = vsnprintk(notes + notes_len, sizeof notes - notes_len - 3, fmt, ap);
	va_end(ap);
	if (n > 0) {
		notes_len = MIN(notes_len + (size_t)n, sizeof notes - 4);
		notes[notes_len++] = ';';
		notes[notes_len++] = ' ';
		notes[notes_len] = 0;
	}
}

const char *touch_notes(void)
{
	return notes;
}

static atomic_t irqs;

uint32_t touch_irqs(void)
{
	return (uint32_t)atomic_get(&irqs);
}

static void on_irq(const struct device *dev, struct gpio_callback *cb, uint32_t pins)
{
	atomic_inc(&irqs);
	if (notify) {
		notify();
	}
}

/* For Awinic's driver: the same bus, its own framing. */
static int32_t aw_write(uint8_t *buf, uint32_t len)
{
	return i2c_write_dt(&bus, buf, len) ? -1 : 0;
}

static int32_t aw_read(uint8_t *addr, uint8_t addr_len, uint8_t *data, uint32_t len)
{
	return i2c_write_read_dt(&bus, addr, addr_len, data, len) ? -1 : 0;
}

/* 0 not needed, 1 written again, -1 written and failed (to the log and the probe) */
static int repair;

int touch_repaired(void)
{
	return repair;
}

/* A soft reset, up to three times, until the controller says it has started: its interrupt source. */
static uint32_t start(int *err)
{
	uint32_t src = 0;
	for (int attempt = 0; attempt < 3 && !(src & IRQ_RESET); attempt++) {
		*err = write32(REG_KEY, KEY_UNLOCK);
		*err |= write32(REG_WAKE, WAKE_ON);
		k_msleep(1);
		*err |= write32(REG_MODE, 0);
		k_msleep(20);
		*err |= write32(REG_RESET_ALL, 0x3C);
		k_msleep(25);
		*err |= write32(REG_WAKE, WAKE_OFF);
		for (int i = 0; i < 300 && !(src & IRQ_RESET); i++) {
			read32(REG_IRQ_SOURCE, &src);
			k_msleep(1);
		}
		if (!(src & IRQ_RESET)) {
			uint32_t fw = 0, st = 0, id = 0;
			read32(REG_FIRMWARE, &fw);
			read32(REG_STATE, &st);
			read32(REG_CHIP_ID, &id);
			LOG_WRN("touch bar: no start signal after reset %d", attempt + 1);
			touch_note("reset %d: err %d irq 0x%x fw 0x%x state 0x%x id 0x%x", attempt + 1, *err, src, fw, st, id);
		}
	}
	return src;
}

int touch_init(void (*irq)(void))
{
	notify = irq;
	if (!i2c_is_ready_dt(&bus) || !gpio_is_ready_dt(&irq_line)) {
		return -ENODEV;
	}
	gpio_pin_configure_dt(&power, GPIO_OUTPUT_ACTIVE);
	k_msleep(50); /* after a real power-up the controller boots its own firmware first */

	/* The controller takes its time after power-up: ask again for up to two seconds. */
	uint32_t id = 0;
	int err = -EIO;
	for (int i = 0; i < 100; i++) {
		k_msleep(20);
		err = read32(REG_CHIP_ID, &id);
		if (!err) {
			break;
		}
	}
	chip = id;
	if (err) {
		LOG_ERR("touch bar: no answer at I2C 0x%02x (%d)", bus.addr, err);
		scan_bus();
		return -EIO;
	}
	if (id != 0x20223203 && id != 0x20223205 && id != 0x20223207) {
		LOG_WRN("touch bar: chip ID 0x%08x, not an AW93203 the driver knows: going on", id);
	}
	/*
	 * A soft reset, then the controller says it has started (bit 0). After a
	 * real power-up it can take longer than after a restart of ours, where
	 * the controller had been running all along: wait for it, and try again.
	 */
	uint32_t src = start(&err);
	if (!(src & IRQ_RESET)) {
		/*
		 * Before anything is written into it: its power off and on again, for real. The arm's
		 * restarts never did that (the pin goes back to an input for a moment, the bus's
		 * pull-ups keep feeding the chip through its pins), and a controller that browned out
		 * instead of losing power answers its ID and runs nothing: what the right arm's does
		 * (its registers read back different garbage at each start). The same thing kept the
		 * panel from starting once (display.c). The bus's lines are held low meanwhile, so
		 * nothing reaches the chip through them.
		 */
		LOG_WRN("touch bar: its controller does not start: power off and on again");
		gpio_pin_set_dt(&power, 0);
		nrf_gpio_cfg_output(NRF_GPIO_PIN_MAP(1, 2));
		nrf_gpio_cfg_output(NRF_GPIO_PIN_MAP(1, 3));
		nrf_gpio_pin_clear(NRF_GPIO_PIN_MAP(1, 2));
		nrf_gpio_pin_clear(NRF_GPIO_PIN_MAP(1, 3));
		gpio_pin_configure_dt(&irq_line, GPIO_OUTPUT_INACTIVE);
		gpio_pin_set_raw(irq_line.port, irq_line.pin, 0);
		k_msleep(800);
		/* The bus back as the driver had it (its pins as inputs, the TWIM drives them when it transfers). */
		nrf_gpio_cfg(NRF_GPIO_PIN_MAP(1, 2), NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, NRF_GPIO_PIN_NOPULL, NRF_GPIO_PIN_S0D1, NRF_GPIO_PIN_NOSENSE);
		nrf_gpio_cfg(NRF_GPIO_PIN_MAP(1, 3), NRF_GPIO_PIN_DIR_INPUT, NRF_GPIO_PIN_INPUT_CONNECT, NRF_GPIO_PIN_NOPULL, NRF_GPIO_PIN_S0D1, NRF_GPIO_PIN_NOSENSE);
		gpio_pin_configure_dt(&irq_line, GPIO_INPUT);
		gpio_pin_set_dt(&power, 1);
		k_msleep(400); /* it loads its own firmware from its flash */
		src = start(&err);
		touch_note("after power cycle: irq 0x%x", src);
		LOG_WRN("touch bar: after its power off and on: %s", src & IRQ_RESET ? "started" : "still not started");
	}
	if (!(src & IRQ_RESET) && !aw9320x_glyph_version()) {
		LOG_WRN("touch bar: its controller does not start, and this build carries no firmware for it (firmware/vendor)");
		touch_note("no repair: no image built in");
	} else if (!(src & IRQ_RESET)) {
		/*
		 * Its own firmware does not run (the right arm's bar, since the beginning: its version
		 * read back as garbage). Written again into the controller, the way Awinic's driver
		 * does, then started again. Only a controller that does not start: a working one
		 * (the other arm) is never touched.
		 */
		uint32_t was = 0;
		read32(REG_FIRMWARE, &was);
		LOG_WRN("touch bar: its controller does not start (firmware 0x%08x): writing its firmware 0x%08x",
			was, aw9320x_glyph_version());
		int64_t t0 = k_uptime_get();
		repair = aw9320x_glyph_repair(aw_write, aw_read, true) ? -1 : 1;
		LOG_WRN("touch bar: firmware %s in %d ms", repair > 0 ? "written" : "NOT written",
			(int)(k_uptime_get() - t0));
		touch_note("repair %d in %d ms", repair, (int)(k_uptime_get() - t0));
		src = start(&err);
	}
	err |= configure();
	k_msleep(30);
	uint32_t state = 0, fw = 0, irqen = 0;
	read32(REG_STATE, &state);
	read32(REG_FIRMWARE, &fw);
	read32(REG_IRQ_ENABLE, &irqen);
	if (state != STATE_ACTIVE) {
		/* Still asleep (a cold controller starts in deep sleep): wake it the way Awinic's driver does. */
		LOG_WRN("touch bar: state 0x%08x after setup, waking it", state);
		write32(REG_HOSTCTRL1, 1);
		write32(REG_COMMAND, COMMAND_ACTIVE);
		k_msleep(30);
		read32(REG_STATE, &state);
	}
	LOG_INF("touch bar: started %s, state 0x%08x, firmware 0x%08x, interrupts 0x%x%s",
		src & IRQ_RESET ? "yes" : "NO", state, fw, irqen,
		repair > 0 ? " (firmware written again)" : repair < 0 ? " (writing its firmware failed)" : "");
	if (err) {
		LOG_ERR("touch bar setup: %d", err);
		return -EIO;
	}

	/* The interrupt wakes the server at once; the server also looks at the line itself. */
	gpio_pin_configure_dt(&irq_line, GPIO_INPUT);
	gpio_init_callback(&irq_cb, on_irq, BIT(irq_line.pin));
	gpio_add_callback(irq_line.port, &irq_cb);
	int irq_err = gpio_pin_interrupt_configure_dt(&irq_line, GPIO_INT_EDGE_TO_ACTIVE);
	LOG_INF("touch bar ready (chip 0x%08x, interrupt %s)", id, irq_err ? "unavailable" : "on");
	return 0;
}

enum touch_event touch_read(void)
{
	uint32_t src = 0;
	if (read32(REG_IRQ_SOURCE, &src)) {
		return TOUCH_NONE;
	}
	static uint32_t seen;
	if (seen++ < 12) {
		LOG_INF("touch: event 0x%x (interrupts so far %u)", src, touch_irqs());
	}
	if (src & IRQ_RESET) {
		configure();
	}
	if (src & IRQ_DOWN) {
		uint32_t signal = 0;
		read32(REG_SIGNAL0, &signal);
		/*
		 * Weaker than noise: not a finger. The right arm's bar never gave a touch at all: its signal
		 * may be weaker than the left's (another threshold for it), so each one turned away is
		 * logged with its strength, to see.
		 */
		uint32_t need = board_is_right() ? NOISE_SIGNAL_RIGHT : NOISE_SIGNAL;
		if ((signal >> 10) < need) {
			static uint32_t told;
			if (told++ < 20) {
				LOG_INF("touch: down too weak (signal %u, needs %u)", signal >> 10, need);
			}
			return TOUCH_NONE;
		}
		return TOUCH_DOWN;
	}
	if (src & IRQ_UP) {
		return TOUCH_UP;
	}
	return TOUCH_NONE;
}

bool touch_pending(void)
{
	return gpio_pin_get_dt(&irq_line) == 1;
}

int touch_probe(struct touch_probe *p)
{
	uint32_t sig = 0;
	int err = read32(REG_STATE, &p->mode);
	err |= read32(REG_SIGNAL0, &sig);
	err |= read32(REG_FIRMWARE, &p->firmware);
	p->signal = (int32_t)sig >> 10;
	p->line = touch_pending();
	return err ? -EIO : 0;
}
