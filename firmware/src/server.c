/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "server.h"

#include <math.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/sys_heap.h>

#include <zephyr/sys/byteorder.h>
#include "ancs.h"
#include "board.h"
#include "buffers.h"
#include "debug.h"
#include "display.h"
#include "fonts.h"
#include "gx_list.h"
#include "gesture.h"
#include "headcal.h"
#include "recovery.h"
#include "light.h"
#include "mic.h"
#include "prefs.h"
#include "imu.h"
#include "lens.h"
#include "link.h"
#include "radio.h"
#include "shell.h"
#include "splash.h"
#include "system.h"
#include "link_v2.h"
#include "touch.h"
#include "lang.h"
#include "cts.h"
#include "version.h"

LOG_MODULE_REGISTER(server, LOG_LEVEL_INF);

/* Looking up opens the shell, looking down closes it. Degrees, with some hysteresis. */
#define TILT_UP 62
#define TILT_DOWN 50
#define TILT_UP_MS 250
#define TILT_DOWN_MS 600
/* A touch on the arm jolts the IMU: the head is not taken for down right after one. */
#define TOUCH_STILL_MS 1500
#define TILT_POLL_MS 40
#define IDLE_POLL_MS 20 /* the touch bar and gestures, while nothing moves */
#define REST_POLL_MS 50        /* the lens asleep: the master still watches the head */
#define REST_POLL_STILL_MS 200 /* and not a tremor for a while (on a table): four times less; the first move brings it back */
#define STILL_POLL_AFTER_MS 20000
#define REST_POLL_SLAVE_MS 250 /* the slave, and either arm in the case: events only */
#define IDLE_CLOSE_MS 30000 /* the carousel, opened with the head down, goes off by itself */
#define DASH_IDLE_MS 5000   /* the Dashboard with the head down: it follows the head */
#define CAL_UP_PCT 80
#define CAL_DOWN_PCT 55
#define SPLASH_MAX_MS 6000

enum { EV_TOUCH = 1, EV_HOST, EV_FOLLOW, EV_SLAVE_GESTURE, EV_PEER };
K_MSGQ_DEFINE(events, sizeof(uint8_t), 64, 1);

static uint8_t fb[DISPLAY_STRIDE * DISPLAY_H] __aligned(4); /* the canvas, 640 x 200 */
static uint32_t sums[DISPLAY_H];               /* a checksum per row: only changed rows are sent */
static K_MUTEX_DEFINE(lock);                   /* the system, between the link and the server */

static struct gsys gs;                 /* what is on the lens, and why (shell/system.h) */
static struct lens_state published;    /* master: what the slave was last told */
static struct lens_state followed;     /* slave: the master's latest view */
static K_MUTEX_DEFINE(follow_lock);
static bool head_up;
static struct prefs prefs;
static uint8_t level = DISPLAY_LEVEL_DEFAULT; /* the panel's brightness (the one decided) */
/*
 * Both panels change brightness at the same moment: the master decides a level and a moment a
 * little ahead (the arms' link time, lens.c), the slave gets both and waits for that moment too.
 */
static int64_t level_at = -1; /* when `level` goes to the panel; -1: it is there */
static void level_soon(int64_t at)
{
	level_at = at;
}
static void level_tick(int64_t now)
{
	if (level_at >= 0 && now >= level_at) {
		level_at = -1;
		display_brightness(level);
	}
}
static int light_err = -ENODEV;
static bool in_case;                       /* on power: in the case, charging */
static int64_t last_input;
/* The screen lit for a notification (L2_PEEK), to go off again by itself. */
static bool peeking;
static int64_t peek_began, peek_until;
/* For the diagnostics (debug_message): how the arm came up, and what it has seen. */
static int touch_err = -EAGAIN, imu_err = -EAGAIN;
static int last_tilt = 127; /* degrees; 127: never read */
static uint16_t touch_events, gesture_count;
static uint32_t stat_frames, stat_frame_us, link_messages;
static uint32_t drawn_us = 30000; /* a frame that changed rows: drawn and sent (ema) */

/* ── memory: the system heap ───────────────────────────────────────────── */

void *gx_alloc(size_t size) { return k_malloc(size); }
void gx_free(void *p) { k_free(p); }

extern struct k_heap _system_heap;
static int32_t heap_free(void)
{
	struct sys_memory_stats st;
	return sys_heap_runtime_stats_get(&_system_heap.heap, &st) == 0 ? (int32_t)st.free_bytes : -1;
}

/* The most of it ever in use since the start: what the heap really has to hold. */
static int32_t heap_peak(void)
{
	struct sys_memory_stats st;
	return sys_heap_runtime_stats_get(&_system_heap.heap, &st) == 0 ? (int32_t)st.max_allocated_bytes : -1;
}

static int32_t heap_size(void)
{
	struct sys_memory_stats st;
	return sys_heap_runtime_stats_get(&_system_heap.heap, &st) == 0
		       ? (int32_t)(st.free_bytes + st.allocated_bytes)
		       : -1;
}

/* ── the panel ─────────────────────────────────────────────────────────── */

static uint32_t row_sum(const uint8_t *row)
{
	uint32_t h = 2166136261u;
	for (int i = 0; i < DISPLAY_STRIDE; i++) {
		h = (h ^ row[i]) * 16777619u;
	}
	return h;
}

/*
 * The mirror: what the lens shows, for the phone (L2_MIRROR). The rows that changed are marked
 * here and sent by a thread of its own a few times a second, run-length coded (a lens is mostly
 * black): the frames on the panel never wait for Bluetooth.
 */
static atomic_t mirror_on;
static atomic_t mirror_rows[(DISPLAY_H + 31) / 32];

static void mirror_dirty(int first, int last)
{
	if (!atomic_get(&mirror_on)) {
		return;
	}
	for (int y = first; y <= last; y++) {
		atomic_or(&mirror_rows[y / 32], BIT(y % 32));
	}
}

/*
 * An update coming in: the lens says so, with how far it is, and nothing else (the app's frames
 * stutter while the flash is written). Back to normal if it stops for 15 s (it failed, or ended
 * and the glasses did not restart).
 */
static atomic_t update_pm = ATOMIC_INIT(-1);
static atomic_t update_at;
void server_update_progress(int per_mille)
{
	int pm = per_mille < 0 ? 0 : per_mille > 1000 ? 1000 : per_mille;
	int was = (int)atomic_set(&update_pm, pm);
	atomic_set(&update_at, (atomic_val_t)k_uptime_get_32());
	/*
	 * Every tenth of the way, not every hundredth. The update slot is in the external flash, and
	 * telling the other arm meant a message over the arms' own radio while this one was writing
	 * to it: at full speed that fell three times a second, and the arm went down and restarted
	 * before a tenth of the image was in. Ten times less of it, and the update survives.
	 */
	if (was / 100 != pm / 100 || was < 0) {
		lens_set_own(255, (uint8_t)(1 + pm / 10)); /* the other lens shows it too */
	}
}

/* 5 x 7 letters, for the update screen's words (in any of glyphOS's languages: lang.h). */
static const char glyph_chars[] = "0123456789%ABCDEFGHIJKLMNOPQRSTUVWXYZ.'-v ";
static const uint8_t glyph_rows[][7] = {
	{0x70, 0x88, 0x98, 0xa8, 0xc8, 0x88, 0x70}, {0x20, 0x60, 0x20, 0x20, 0x20, 0x20, 0x70},
	{0x70, 0x88, 0x08, 0x10, 0x20, 0x40, 0xf8}, {0xf8, 0x10, 0x20, 0x10, 0x08, 0x88, 0x70},
	{0x10, 0x30, 0x50, 0x90, 0xf8, 0x10, 0x10}, {0xf8, 0x80, 0xf0, 0x08, 0x08, 0x88, 0x70},
	{0x30, 0x40, 0x80, 0xf0, 0x88, 0x88, 0x70}, {0xf8, 0x08, 0x10, 0x20, 0x40, 0x40, 0x40},
	{0x70, 0x88, 0x88, 0x70, 0x88, 0x88, 0x70}, {0x70, 0x88, 0x88, 0x78, 0x08, 0x10, 0x60},
	{0xc0, 0xc8, 0x10, 0x20, 0x40, 0x98, 0x18}, /* % */
	{0x70, 0x88, 0x88, 0xf8, 0x88, 0x88, 0x88}, /* A */ {0xf0, 0x88, 0x88, 0xf0, 0x88, 0x88, 0xf0}, /* B */
	{0x70, 0x88, 0x80, 0x80, 0x80, 0x88, 0x70}, /* C */ {0xe0, 0x90, 0x88, 0x88, 0x88, 0x90, 0xe0}, /* D */
	{0xf8, 0x80, 0x80, 0xf0, 0x80, 0x80, 0xf8}, /* E */ {0xf8, 0x80, 0x80, 0xf0, 0x80, 0x80, 0x80}, /* F */
	{0x70, 0x88, 0x80, 0xb8, 0x88, 0x88, 0x78}, /* G */ {0x88, 0x88, 0x88, 0xf8, 0x88, 0x88, 0x88}, /* H */
	{0x70, 0x20, 0x20, 0x20, 0x20, 0x20, 0x70}, /* I */ {0x38, 0x10, 0x10, 0x10, 0x10, 0x90, 0x60}, /* J */
	{0x88, 0x90, 0xa0, 0xc0, 0xa0, 0x90, 0x88}, /* K */ {0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0xf8}, /* L */
	{0x88, 0xd8, 0xa8, 0xa8, 0x88, 0x88, 0x88}, /* M */ {0x88, 0xc8, 0xa8, 0x98, 0x88, 0x88, 0x88}, /* N */
	{0x70, 0x88, 0x88, 0x88, 0x88, 0x88, 0x70}, /* O */ {0xf0, 0x88, 0x88, 0xf0, 0x80, 0x80, 0x80}, /* P */
	{0x70, 0x88, 0x88, 0x88, 0xa8, 0x90, 0x68}, /* Q */ {0xf0, 0x88, 0x88, 0xf0, 0xa0, 0x90, 0x88}, /* R */
	{0x78, 0x80, 0x80, 0x70, 0x08, 0x08, 0xf0}, /* S */ {0xf8, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20}, /* T */
	{0x88, 0x88, 0x88, 0x88, 0x88, 0x88, 0x70}, /* U */ {0x88, 0x88, 0x88, 0x88, 0x88, 0x50, 0x20}, /* V */
	{0x88, 0x88, 0x88, 0xa8, 0xa8, 0xa8, 0x50}, /* W */ {0x88, 0x88, 0x50, 0x20, 0x50, 0x88, 0x88}, /* X */
	{0x88, 0x88, 0x50, 0x20, 0x20, 0x20, 0x20}, /* Y */ {0xf8, 0x08, 0x10, 0x20, 0x40, 0x80, 0xf8}, /* Z */
	{0, 0, 0, 0, 0, 0x60, 0x60}, /* . */ {0x20, 0x20, 0x40, 0, 0, 0, 0}, /* ' */
	{0, 0, 0, 0xf8, 0, 0, 0}, /* - */ {0, 0, 0x88, 0x88, 0x88, 0x50, 0x20}, /* v */ {0},
};
static void fb_px(int x, int y, uint8_t level)
{
	if (x < 0 || x >= DISPLAY_W || y < 0 || y >= DISPLAY_H) {
		return;
	}
	uint8_t *b = fb + y * DISPLAY_STRIDE + x / 2;
	*b = (x & 1) ? (uint8_t)((*b & 0xf0) | level) : (uint8_t)((*b & 0x0f) | level << 4);
}
static void fb_text(const char *t, int cx, int y, int scale, uint8_t level)
{
	int n = (int)strlen(t), w = n * 6 * scale, x0 = cx - w / 2;
	for (int i = 0; i < n; i++) {
		const char *k = strchr(glyph_chars, t[i]);
		if (!k) {
			continue;
		}
		const uint8_t *g = glyph_rows[k - glyph_chars];
		for (int r = 0; r < 7; r++) {
			for (int c = 0; c < 5; c++) {
				if (g[r] & (0x80 >> c)) {
					for (int dy = 0; dy < scale; dy++) {
						for (int dx = 0; dx < scale; dx++) {
							fb_px(x0 + i * 6 * scale + c * scale + dx, y + r * scale + dy, level);
						}
					}
				}
			}
		}
	}
}
/* The version coming in (its image's header), "v0.34.0"; empty until the first chunk. */
static char update_version[16];
void server_update_version(int major, int minor, int revision)
{
	if (major || minor || revision) {
		snprintf(update_version, sizeof update_version, "v%d.%d.%d", major, minor, revision);
	}
}

/*
 * The update, the same on both lenses (the master's figure, the slower arm's): "GLYPHOS v0.7.1",
 * what is happening, one bar and its percent: the glasses as one device.
 */
static void update_bar(int x0, int y0, int w, int h, int pm, uint8_t on)
{
	for (int x = x0; x < x0 + w; x++) {
		uint8_t lv = x < x0 + w * pm / 1000 ? on : 3;
		for (int y = y0; y < y0 + h; y++) {
			fb_px(x, y, lv);
		}
	}
}

static void update_screen(int pm)
{
	memset(fb, 0, sizeof fb);
	char title[32];
	snprintf(title, sizeof title, "GLYPHOS%s%s", update_version[0] ? " " : "", update_version);
	fb_text(title, DISPLAY_W / 2, 30, 4, 15);
	bool done = pm >= 1000;
	fb_text(tr(done ? "RESTARTING" : "UPDATING"), DISPLAY_W / 2, 80, 2, 8);
	update_bar(100, 112, 440, 10, MIN(pm, 1000), 15);
	char all[8];
	snprintf(all, sizeof all, "%d%%", MIN(pm, 1000) / 10);
	fb_text(all, DISPLAY_W / 2, 136, 3, 12);
}

/*
 * The lens black for this long: its panel's power off (display_sleep). Not at once: a screen that
 * goes off and on again (a glance down and up) keeps its panel.
 */
#define PANEL_REST_MS 3000
static int64_t black_since = -1;

static void panel_rest(int64_t now)
{
	if (black_since >= 0 && now - black_since > PANEL_REST_MS && !display_asleep()) {
		display_sleep();
		if (display_asleep()) {
			LOG_INF("panel asleep");
		}
	}
}

/* Sends the rows of fb that changed since the last frame. */
static void push(uint32_t c0)
{
	int first = -1, last = -1;
	for (int y = 0; y < DISPLAY_H; y++) {
		uint32_t h = row_sum(fb + y * DISPLAY_STRIDE);
		if (h != sums[y]) {
			sums[y] = h;
			first = first < 0 ? y : first;
			last = y;
		}
	}
	if (first >= 0) {
		mirror_dirty(first, last);
		/* Nothing lit anywhere: the panel is put to sleep a moment later (panel_rest). */
		bool black = true;
		for (size_t i = 0; i < sizeof fb && black; i += 4) {
			black = *(const uint32_t *)(fb + i) == 0;
		}
		if (!black) {
			black_since = -1;
			if (display_asleep()) {
				display_wake(); /* it wakes cleared: everything again */
				first = 0;
				last = DISPLAY_H - 1;
			}
		} else if (black_since < 0) {
			black_since = k_uptime_get();
		}
		display_rows(fb, first, last);
		drawn_us = (drawn_us * 7 + k_cyc_to_us_floor32(k_cycle_get_32() - c0)) / 8;
	}
	stat_frame_us = (stat_frame_us * 7 + k_cyc_to_us_floor32(k_cycle_get_32() - c0)) / 8;
	stat_frames++;
	lens_set_frame(stat_frame_us);
}

/* ── what the shell asks of the glasses ────────────────────────────────── */

/*
 * Both lenses show the same: the slave's Status shows the master's numbers,
 * which come with the master's view over the arms' link (lens.c).
 */
static struct lens_numbers master_numbers;
static struct glyphos_stats shown = {.heap_free = -1, .libc_free = -1, .heap_size = -1};
static bool have_master_numbers;

static uint32_t clock_base; /* seconds since 1970 at uptime 0; 0 until a host sets it */
static uint32_t sys_now(void) { return clock_base + (uint32_t)(k_uptime_get() / 1000); }
static bool from_master(void) { return !board_is_right() && have_master_numbers; }
static int sys_battery(void)
{
	if (from_master()) {
		return master_numbers.battery == 255 ? -1 : master_numbers.battery;
	}
	return board_battery_percent();
}
/* Each arm's battery: its own, and the other's over the arms' link. */
static int sys_battery_of(bool right)
{
	if (board_is_right()) {
		return right ? board_battery_percent() : lens_peer_battery();
	}
	if (right) {
		return have_master_numbers && master_numbers.battery <= 100 ? master_numbers.battery : -1;
	}
	return board_battery_percent();
}
static bool sys_phone(void) { return from_master() ? master_numbers.link != 0 : radio_connected(); }
/*
 * The glyphOS app answering (Juno can work): a message from it in the last 90 s (it sends the
 * time every 20 s). The phone alone is not enough: iOS keeps the connection (notifications) with
 * the app closed.
 */
static atomic_t host_seen_s;
static bool app_alive(void)
{
	atomic_val_t at = atomic_get(&host_seen_s);
	return radio_connected() && at && k_uptime_get() / 1000 - at < 90;
}
static bool sys_app(void) { return from_master() ? (master_numbers.link & 2) != 0 : app_alive(); }
static bool sys_right(void) { return board_is_right(); }
static void sys_stats(struct glyphos_stats *st)
{
	st->libc_free = -1;
	if (from_master()) {
		const struct lens_numbers *n = &master_numbers;
		st->uptime_s = n->uptime_s;
		st->frames = n->frames;
		st->frame_us = (uint32_t)n->frame_us10 * 10;
		st->heap_free = (int32_t)n->heap_free_kb * 1024;
		st->heap_size = (int32_t)n->heap_size_kb * 1024;
		st->link_messages = n->messages;
		return;
	}
	st->uptime_s = (uint32_t)(k_uptime_get() / 1000);
	st->frames = stat_frames;
	/* The frame: both lenses' average (the slave tells its own), to the half ms: the very figure
	 * the slave is sent, so both lenses show the same. */
	uint32_t peer = lens_peer_frame_us(), f = peer ? (stat_frame_us + peer) / 2 : stat_frame_us;
	st->frame_us = (f + 250) / 500 * 500;
	st->heap_free = heap_free();
	st->heap_size = heap_size();
	st->link_messages = link_messages;
	shown = *st; /* what Status shows now: what the slave is told to show */
}

static const struct glyphos_sys sys = {
	.now = sys_now,
	.battery = sys_battery,
	.battery_of = sys_battery_of,
	.phone = sys_phone,
	.app = sys_app,
	.is_right = sys_right,
	.text = &glyphos_font_text,
	.digits = &glyphos_font_digits,
	.stats = sys_stats,
};

/* ── the system's ports: the host, the clock ───────────────────────────── */

/* Glasses -> host: one link v2 message per notification, [0xA8] [message] (link.h). */
static void to_host(void *user, const uint8_t *msg, size_t len)
{
	ARG_UNUSED(user);
	uint8_t p[64];
	if (len + 1 > sizeof p) {
		return;
	}
	p[0] = GLYPHOS_LINK_EVENT;
	memcpy(p + 1, msg, len);
	radio_link_send(p, (uint16_t)(len + 1));
}

static void set_time(void *user, uint32_t local_epoch)
{
	ARG_UNUSED(user);
	if (from_master()) {
		return; /* the left lens tells the master's time, not its own */
	}
	clock_base = local_epoch - (uint32_t)(k_uptime_get() / 1000);
}

static void publish(void);

/* The iPhone's clock (cts.c): as a host's L2_TIME. */
void server_set_clock(uint32_t local_epoch)
{
	if (board_is_right()) {
		clock_base = local_epoch - (uint32_t)(k_uptime_get() / 1000);
	}
}

/*
 * Once a second, the master: in the case or not, and the brightness (the
 * light sensor's, when automatic). The left arm takes the level from the
 * master (lens numbers), so both lenses are equally bright.
 */
static void power_tick(void)
{
	static int64_t next;
	static int smooth = -1;
	int64_t now = k_uptime_get();
	if (now < next) {
		return;
	}
	next = now + 1000;
	{
		int b = board_battery_percent(), u = (int)atomic_get(&update_pm);
		lens_set_own(b < 0 ? 255 : (uint8_t)b, u < 0 ? 0 : (uint8_t)(1 + u / 10));
	}
	/*
	 * Where the battery goes, in the arm's own log (kept across restarts): every five minutes, the
	 * charge and how many of those seconds the screen was lit and the microphone on. With these,
	 * "it drops by the minute" has a cause one can read.
	 */
	{
		static int64_t told;
		static int lit_s, mic_s, at = -1;
		lit_s += gs.v.on ? 1 : 0;
		mic_s += board_is_right() && mic_on() ? 1 : 0;
		if (now - told >= 300000) {
			int b = board_battery_percent();
			LOG_INF("battery %d%% (%+d in 5 min): screen lit %d s, microphone on %d s, %s, link every %u ms%s",
				b, at < 0 ? 0 : b - at, lit_s, mic_s, in_case ? "in the case" : "worn",
				(unsigned)(radio_interval() * 5 / 4), radio_latency() ? ", resting" : "");
			if (touch_notes()[0]) {
				LOG_INF("touch bar, at the start: %s", touch_notes());
			}
			told = now;
			at = b;
			lit_s = mic_s = 0;
		}
	}
	int vbus = board_vbus_present();
	bool was = in_case;
	in_case = vbus == 1;
	if (in_case != was) {
		LOG_INF("%s the case", in_case ? "in" : "out of");
	}
	/*
	 * In the case: the screen off, and kept off (Juno's panel, a message, the head: nothing turns it
	 * on there; it went on again and the battery ran down while charging). Out: as usual.
	 */
	if (board_is_right() && in_case != gs.docked) { /* (the lock is held: power_tick's caller) */
		gsys_dock(&gs, in_case, now);
		if (gs.docked) {
			head_up = false;
		}
		publish();
	}
	if (!board_is_right()) {
		return;
	}
	uint8_t want = prefs.brightness;
	if (want == PREFS_BRIGHTNESS_AUTO) {
		int lux = light_err ? -1 : light_lux();
		if (lux < 0) {
			want = DISPLAY_LEVEL_DEFAULT;
		} else {
			int l = light_level(lux);
			smooth = smooth < 0 ? l * 4 : (smooth * 3 + l * 4) / 4; /* x4, a quarter of the way each second */
			want = (uint8_t)((smooth + 2) / 4);
			if (want > level - 2 && want < level + 2) {
				want = level; /* small changes: no flicker */
			}
		}
	}
	if (want != level) {
		level = want;
		level_soon(now + lens_sync_lead());
		publish();
	}
}

/* The settings, kept a moment later (erasing flash stalls the frames: not while stepping). */
static void save_prefs(struct k_work *w)
{
	ARG_UNUSED(w);
	prefs_save(&prefs);
}
static K_WORK_DELAYABLE_DEFINE(prefs_work, save_prefs);

static void set_brightness(uint8_t l)
{
	if (l != PREFS_BRIGHTNESS_AUTO && l > DISPLAY_LEVEL_MAX) {
		l = DISPLAY_LEVEL_MAX;
	}
	prefs.brightness = l;
	k_work_reschedule(&prefs_work, K_MSEC(1500));
	if (l != PREFS_BRIGHTNESS_AUTO) {
		level = l;
		level_soon(k_uptime_get() + lens_sync_lead());
		publish();
	}
}

static bool port_brightness(void *user, int step)
{
	ARG_UNUSED(user);
	/* The shell's steps: 0 automatic, 1..7 these levels. */
	static const uint8_t levels[8] = {PREFS_BRIGHTNESS_AUTO, 3, 6, 12, 19, 26, 34, 42};
	if (board_is_right() && step >= 0 && step < 8) {
		set_brightness(levels[step]);
	}
	return true;
}

static void port_set_lang(void *user, uint8_t lang)
{
	ARG_UNUSED(user);
	if (prefs.lang != lang) {
		prefs.lang = lang;
		prefs_save(&prefs);
	}
}

static uint8_t port_mic_level(void *user)
{
	ARG_UNUSED(user);
	return board_is_right() ? mic_level() : 0;
}

static void port_listen(void *user, bool on)
{
	ARG_UNUSED(user);
	if (board_is_right()) {
		mic_listen(on); /* the right arm's microphone */
	}
}

static bool port_calibrate(void *user, int step)
{
	ARG_UNUSED(user);
	return board_is_right() ? headcal_record(step) : true; /* the master's IMU decides */
}

/* Master: tell the slave what is on show, when it changed (lens.c repeats it). */
static void publish(void)
{
	if (!board_is_right()) {
		return;
	}
	struct glyphos_stats n = shown; /* the numbers on show, not newer ones */
	int pct = board_battery_percent();
	struct lens_state st;
	memset(&st, 0, sizeof st); /* padding too: the states are compared whole */
	st.view = gsys_view(&gs);
	st.numbers = (struct lens_numbers){.battery = pct < 0 ? 255 : (uint8_t)pct,
			    .link = (uint8_t)((radio_connected() ? 1 : 0) | (app_alive() ? 2 : 0)),
			    .lang = (uint8_t)(shell_lang + 1),
			    .heap_free_kb = (uint16_t)(n.heap_free < 0 ? 0 : n.heap_free / 1024),
			    .heap_size_kb = (uint16_t)(n.heap_size < 0 ? 0 : n.heap_size / 1024),
			    .frame_us10 = (uint16_t)(n.frame_us / 10),
			    .messages = (uint16_t)n.link_messages,
			    .uptime_s = n.uptime_s,
			    .frames = n.frames,
			    .clock_min = sys_now() / 60,
			    .brightness = level,
			    .juno_local = gsys_juno_local(&gs)};
	if (memcmp(&st, &published, sizeof st) != 0) {
		published = st;
		lens_publish(&st);
	}
}

/* ── inputs ────────────────────────────────────────────────────────────── */

/* Master: a gesture, on either arm's touch bar (left: the pages; right: the page's own). */
static void act(enum gesture g, bool left)
{
	if (in_case && !gs.v.on) {
		return; /* touched in the case: no screen */
	}
	last_input = k_uptime_get();
	gsys_gesture_arm(&gs, g, left, last_input);
	publish();
}

static void gesture(enum gesture g)
{
	if (g == GESTURE_NONE) {
		return;
	}
	gesture_count++;
	LOG_INF("%s on the %s arm", gesture_name(g), board_is_right() ? "right" : "left");
	if (board_is_right()) {
		if (g == GESTURE_HOME) {
			/* The right bar held 3 s: the assistant (the left one's: the Dashboard). */
			if (!(in_case && !gs.v.on)) {
				last_input = k_uptime_get();
				gsys_assist(&gs, last_input);
				publish();
			}
		} else {
			act(g, false);
		}
	} else {
		lens_gesture(g); /* the master decides, for both */
	}
}

/* Slave: show what the master shows. */
static void follow(void)
{
	k_mutex_lock(&follow_lock, K_FOREVER);
	struct lens_state st = followed;
	k_mutex_unlock(&follow_lock);
	if (!have_master_numbers || st.numbers.clock_min != master_numbers.clock_min) {
		/* The master's clock, from the start of its minute: both lenses turn the minute together. */
		clock_base = st.numbers.clock_min * 60 - (uint32_t)(k_uptime_get() / 1000);
	}
	master_numbers = st.numbers; /* before the view: a refresh shows them */
	gsys_follow_juno_local(&gs, st.numbers.juno_local, k_uptime_get()); /* the same local Juno panel */
	/* The master's language: both lenses speak the same (and the left one keeps it too). */
	if (st.numbers.lang) {
		gsys_language(&gs, (uint8_t)(st.numbers.lang - 1), k_uptime_get());
	}
	have_master_numbers = true;
	st.view.at = lens_master_to_local(st.view.at); /* the master's moment, on our clock */
	if (st.numbers.brightness <= DISPLAY_LEVEL_MAX && st.numbers.brightness != level) {
		/* At the master's moment (its view's, when the view changed with it), else at once. */
		int64_t now = k_uptime_get();
		int64_t at = now - (int32_t)((uint32_t)now - st.view.at);
		level = st.numbers.brightness;
		level_soon(at > now && at < now + 200 ? at : now);
	}
	gsys_follow(&gs, &st.view, k_uptime_get());
}

static void on_follow(const struct lens_state *st)
{
	k_mutex_lock(&follow_lock, K_FOREVER);
	followed = *st;
	k_mutex_unlock(&follow_lock);
	uint8_t ev = EV_FOLLOW;
	k_msgq_put(&events, &ev, K_NO_WAIT);
}

static atomic_t peer_report; /* the slave's app frames: tab << 8 | count, +1 << 16 when new */
static void on_peer(uint8_t tab, uint8_t count)
{
	atomic_set(&peer_report, (atomic_val_t)(1 << 16 | tab << 8 | count));
	uint8_t ev = EV_PEER;
	k_msgq_put(&events, &ev, K_NO_WAIT);
}

static void port_report(void *user, uint8_t tab, uint8_t count)
{
	ARG_UNUSED(user);
	lens_report_app(tab, count);
}

static atomic_t slave_gestures[6];
static void on_slave_gesture(enum gesture g)
{
	atomic_inc(&slave_gestures[g <= GESTURE_HOME ? g : 0]);
	uint8_t ev = EV_SLAVE_GESTURE;
	k_msgq_put(&events, &ev, K_NO_WAIT);
}

static void touch_irq(void)
{
	uint8_t ev = EV_TOUCH;
	k_msgq_put(&events, &ev, K_NO_WAIT);
}

static struct gesture_state bar;

/* The touch bar that did not answer at boot: asked again every 15 s, for a few minutes. */
static struct k_work_delayable touch_retry;
static int touch_tries;
static void touch_retry_run(struct k_work *w)
{
	ARG_UNUSED(w);
	int err = touch_init(touch_irq);
	touch_tries++;
	if (!err) {
		LOG_INF("touch bar: there on try %d", touch_tries + 1);
		touch_err = 0;
	} else if (touch_tries < 20) {
		k_work_schedule(&touch_retry, K_SECONDS(15));
	}
}

static void handle_touch(void)
{
	enum touch_event e = touch_read();
	if (e != TOUCH_NONE) {
		touch_events++;
		/* In the log: how long the finger stayed (a hold cut short by the controller shows here). */
		static int64_t down_at;
		int64_t now = k_uptime_get();
		if (e == TOUCH_DOWN) {
			down_at = now;
			LOG_INF("finger on the bar");
		} else {
			LOG_INF("finger off the bar after %lld ms", now - down_at);
		}
		/* The microphone records from the touch (it may be Juno): mic.h, mic_prime. */
		if (board_is_right()) {
			mic_prime(e == TOUCH_DOWN);
		} else {
			lens_touch(e == TOUCH_DOWN);
		}
		gesture(gesture_touch(&bar, e == TOUCH_DOWN, now));
	}
}

static int64_t tilt_at, tilt_since;

/*
 * Worn, or lying somewhere? The G1 has no sensor for it, so the IMU tells: on a head the glasses
 * never stay perfectly still (breath, pulse, the neck), and they are level (little roll). The
 * screen comes on only for a head that was looking ahead a moment ago and then looked up: not for
 * glasses put down at an angle, nor turning over in a bag. Still for long with the screen on:
 * taken off, the screen goes off.
 */
/*
 * Motion: gravity (unit length) this far from where it last counted as moved, about 0.6 degrees.
 * Measured from that point, not from the reading before: reading to reading it was the sensor's
 * own noise against a slow head, and glasses lying on a table "moved" for ever, so a lens that
 * was lit there (folded, lenses up: that reads as a head looking up) never went off.
 */
#define MOVE_MIN 0.012f
#define AHEAD_RECENT_MS 10000 /* the head looked ahead (or down) this recently: it can look up now */
#define MOVED_RECENT_MS 15000
#define STILL_OFF_MS 45000   /* on, and not a tremor for this long: not on a head */
#define ROLL_MAX 0.64f       /* sideways component of gravity (unit, ~40 degrees): beyond, not worn upright */

static int64_t ahead_at, moved_at;
static int64_t preview_until; /* a setting shown from the phone: back to what was on show then */
static float last_g[3];
static bool have_last_g;

static void poll_head(void)
{
	if (!board_is_right() || in_case) {
		return; /* the master's IMU decides, for both; in the case nobody looks */
	}
	int64_t now = k_uptime_get();
	if (now - tilt_at < TILT_POLL_MS) {
		return;
	}
	tilt_at = now;
	float g[3];
	if (imu_gravity(g)) {
		return;
	}
	float n = sqrtf(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
	if (n < 1.0f) {
		return;
	}
	float u[3] = {g[0] / n, g[1] / n, g[2] / n};
	if (have_last_g) {
		float d = fabsf(u[0] - last_g[0]) + fabsf(u[1] - last_g[1]) + fabsf(u[2] - last_g[2]);
		if (d > MOVE_MIN) {
			moved_at = now;
			memcpy(last_g, u, sizeof last_g);
		}
	} else {
		memcpy(last_g, u, sizeof last_g);
		have_last_g = true;
	}
	/*
	 * Tilting the glasses far from upright used to put the screen off and keep it off — nothing
	 * turned it back on, not head-up, not a message, not Juno, not even "turn it on" from the app.
	 * Lying on one's back looking at the ceiling counts as tilted, and that is a fine way to wear
	 * them. It is gone: the case is what saves the battery, and it still does (in_case, below).
	 */
	if (gsys_calibrating(&gs)) {
		/* Calibrating: how far up the head is now, live on the glasses. */
		int from = headcal_from_ahead(g);
		if (from > -999) {
			k_mutex_lock(&lock, K_FOREVER);
			gsys_cal_live(&gs, from, now);
			publish();
			k_mutex_unlock(&lock);
		}
	}
	bool level = fabsf(u[1]) < ROLL_MAX;

	int deg;
	bool up, ahead;
	if (headcal_valid()) {
		int pct = headcal_progress(g);
		deg = pct; /* in the diagnostics: % of the way to the calibrated angle */
		up = head_up ? pct > CAL_DOWN_PCT : pct >= CAL_UP_PCT;
		int raw = (int)lrintf(atan2f(g[0], g[2]) * 57.29578f);
		ahead = pct <= CAL_DOWN_PCT && raw > -30 && raw < 75; /* and not upside down */
	} else {
		deg = (int)lrintf(atan2f(g[0], g[2]) * 57.29578f);
		up = head_up ? deg > TILT_DOWN : deg >= TILT_UP;
		ahead = deg <= TILT_DOWN && deg > -40;
	}
	if (ahead && level) {
		ahead_at = now;
	}
	/*
	 * Lit, and then on its side (folded in a hand, a pocket, hung on a collar): not a head looking
	 * up any more. It was only asked before lighting, so once lit that way it stayed lit.
	 */
	if (head_up && !level) {
		up = false;
	}
	if (!head_up && up) {
		/* Only a head that looked ahead a moment ago, moving, upright. */
		/*
		 * Worn: upright and moving. ("Looked ahead a moment ago" is no longer asked: with a
		 * calibration whose "ahead" was not quite the usual posture it never held, and the
		 * screen never came on.)
		 */
		bool worn = level && now - moved_at < MOVED_RECENT_MS;
		if (!worn) {
			static int64_t said;
			if (now - said > 3000) { /* why the screen did not come on: in the log */
				said = now;
				LOG_INF("up (%d%s) but not taken: %s", deg, headcal_valid() ? "%" : " deg",
					!level ? "tilted sideways" : "not moving: not worn?");
			}
			up = false;
		}
	}
	if (gs.v.on && !gsys_calibrating(&gs) && now - moved_at > STILL_OFF_MS && now - last_input > STILL_OFF_MS) {
		LOG_INF("still for %d s: not worn, screen off", STILL_OFF_MS / 1000);
		/* moved_at stays as it is: set to now, it read as "worn" again at once, and a lens lying
		 * face up lit itself again a moment later, for ever. It lights once the glasses move. */
		head_up = false;
		k_mutex_lock(&lock, K_FOREVER);
		gsys_screen(&gs, false, now);
		publish();
		k_mutex_unlock(&lock);
		return;
	}
	last_tilt = deg;
	if (up == head_up) {
		tilt_since = now;
		return;
	}
	if (now - tilt_since < (up ? TILT_UP_MS : TILT_DOWN_MS)) {
		return;
	}
	if (!up && now - last_input < TOUCH_STILL_MS) {
		return; /* tapping the bar, not looking down */
	}
	if (gsys_calibrating(&gs)) {
		head_up = up; /* the screen stays while calibrating */
		return;
	}
	head_up = up;
	struct touch_probe tp = {0};
	touch_probe(&tp);
	LOG_INF("head %s (%d%s), system heap %d bytes free (%d the most ever used); touch bar: %u interrupts, signal %d, line %d, "
		"controller 0x%08x, its firmware %s",
		up ? "up" : "down", deg, headcal_valid() ? "% of the calibrated angle" : " degrees", heap_free(), heap_peak(),
		touch_irqs(), (int)tp.signal, (int)tp.line, tp.firmware,
		touch_repaired() > 0 ? "written again at start" : touch_repaired() < 0 ? "NOT written (failed)" : "as it was");
	k_mutex_lock(&lock, K_FOREVER);
	gsys_head(&gs, up, now);
	publish();
	k_mutex_unlock(&lock);
}

/* ── the link: one link v2 message from the host (link.c) ──────────────── */

/* ── diagnostics over the link (scripts/glasses.sh), from either arm ───────── */

/* An answer from this arm, whichever it is: [0xA8] [message]. */
static void reply(const uint8_t *msg, size_t len)
{
	uint8_t p[200];
	if (len + 1 > sizeof p) {
		return;
	}
	p[0] = GLYPHOS_LINK_EVENT;
	memcpy(p + 1, msg, len);
	radio_link_send(p, (uint16_t)(len + 1));
}

static void put16(uint8_t *p, uint32_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }
static void put32(uint8_t *p, uint32_t v) { put16(p, v); put16(p + 2, v >> 16); }

/* The DIAG bytes (link_v2.h, 0x90 first), for the link and for SMP (smp_diag.c). */
size_t server_diag(uint8_t *d, size_t cap)
{
	uint16_t id = 0;
	int derr = display_status(&id);
	struct glyphos_stats st = shown;
	sys_stats(&st);
	int pct = board_battery_percent();
	if (cap < 32) {
		return 0;
	}
	memset(d, 0, cap);
	d[0] = L2_DIAG_REPLY;
	d[1] = board_is_right();
	d[2] = (uint8_t)(int8_t)derr;
	put16(d + 3, id);
	d[5] = (uint8_t)(int8_t)touch_err;
	d[6] = (uint8_t)(int8_t)imu_err;
	d[7] = (uint8_t)(int8_t)(last_tilt > 127 ? 127 : last_tilt < -127 ? -127 : last_tilt);
	d[8] = head_up;
	struct gsys_view v = gsys_view(&gs);
	d[9] = v.on;
	d[10] = v.tab;
	d[11] = v.page;
	put32(d + 12, (uint32_t)(k_uptime_get() / 1000));
	put32(d + 16, stat_frames);
	put16(d + 20, touch_events);
	put16(d + 22, gesture_count);
	put16(d + 24, (uint32_t)(heap_free() < 0 ? 0 : heap_free() / 1024));
	d[26] = pct < 0 ? 255 : (uint8_t)pct;
	put16(d + 27, link_messages);
	/* Since 0.6.4: the tilt in full, and the touch bar's chip ID; then the version. */
	put16(d + 29, (uint16_t)(int16_t)(last_tilt == 127 ? INT16_MIN : last_tilt));
	put32(d + 31, touch_chip_id());
	size_t n = 35;
	const char *ver = recovery_safe_mode() ? GLYPHOS_VERSION " SAFE MODE" : GLYPHOS_VERSION;
	for (; *ver && n < cap; ver++) {
		d[n++] = (uint8_t)*ver;
	}
	/* Since 0.44: after the version and a 0, the numbers for the phone's technical page: frame
	 * time (10 us), lenses in sync, the other arm's round trip (ms), the phone's connection
	 * interval (1.25 ms), sound pieces lost, microphone on, connections. */
	if (n + 12 <= cap) {
		d[n++] = 0;
		put16(d + n, (uint16_t)(st.frame_us / 10));
		n += 2;
		d[n++] = lens_synced();
		int rtt = lens_rtt();
		d[n++] = (uint8_t)(rtt < 0 ? 0 : rtt > 255 ? 255 : rtt);
		put16(d + n, radio_interval());
		n += 2;
		uint32_t lost = mic_dropped();
		put16(d + n, (uint16_t)(lost > 65535 ? 65535 : lost));
		n += 2;
		d[n++] = mic_on();
		d[n++] = radio_connected();
	}
	return n;
}

static void send_diag(void)
{
	uint8_t d[64];
	reply(d, server_diag(d, sizeof d));
}

/* True if `msg` was a diagnostics message (handled here, not by the system). */
/* The debug messages must never take the draw protocol's numbers (an upload is 21). */
BUILD_ASSERT(L2_POWER_OFF > 28 && L2_HEADUP > 28 && L2_TOUCH > 28 && L2_DISPLAY_RETRY < 21);

static bool debug_message(const uint8_t *msg, uint32_t len)
{
	switch (msg[0]) {
	case L2_DIAG:
		send_diag();
		return true;
	case L2_WAKE:
		if (len >= 2) {
			k_mutex_lock(&lock, K_FOREVER);
			last_input = k_uptime_get();
			gsys_screen(&gs, msg[1] != 0, last_input);
			publish();
			k_mutex_unlock(&lock);
		}
		return true;
	case L2_GESTURE:
		/*
		 * The phone's touch bars (the app's two buttons): [gesture, side 0 right / 1 left], the
		 * let-go too (a hold there: Juno listens until it is let go). The master decides.
		 */
		if (len >= 2 && msg[1] >= GESTURE_TAP && msg[1] <= GESTURE_RELEASE) {
			bool left = len >= 3 && msg[2] == 1;
			k_mutex_lock(&lock, K_FOREVER);
			if (board_is_right()) {
				LOG_INF("%s on the %s bar, from the phone", gesture_name((enum gesture)msg[1]), left ? "left" : "right");
				gesture_count++;
				act((enum gesture)msg[1], left);
			} else {
				gesture((enum gesture)msg[1]); /* to the master, as this arm's own */
			}
			k_mutex_unlock(&lock);
		}
		return true;
	case L2_LOG: {
		uint32_t from = len >= 5 ? (uint32_t)msg[1] | (uint32_t)msg[2] << 8 | (uint32_t)msg[3] << 16 |
						   (uint32_t)msg[4] << 24
					 : 0;
		uint8_t r[9 + 150] = {L2_LOG_REPLY};
		uint32_t at, total;
		size_t n = debug_log_read(from, r + 9, 150, &at, &total);
		put32(r + 1, at);
		put32(r + 5, total);
		reply(r, 9 + n);
		return true;
	}
	case L2_DISPLAY_RETRY:
		k_mutex_lock(&lock, K_FOREVER);
		display_init();
		memset(sums, 0xff, sizeof sums);
		k_mutex_unlock(&lock);
		send_diag();
		return true;
	case L2_ANCS:
		radio_pair_writer();
		return true;
	case L2_NOTIFY_ACT:
		if (len >= 6 && board_is_right()) {
			ancs_act(sys_get_le32(msg + 1), msg[5] != 0);
		}
		return true;
	case L2_PEEK:
		/*
		 * A notification to read: the screen on for it, and off again after. Only a screen that
		 * was off (one in use stays as it is), and only if nothing else happened meanwhile: the
		 * head went up, a bar was touched (then the usual rules).
		 */
		if (len >= 2 && board_is_right()) {
			k_mutex_lock(&lock, K_FOREVER);
			int64_t t = k_uptime_get();
			if (msg[1]) {
				if (!gs.v.on && !in_case) {
					peeking = true;
					peek_began = t;
					gsys_screen(&gs, true, t);
				}
				if (peeking) {
					peek_until = t + msg[1] * 1000;
				}
			} else if (peeking) {
				peek_until = t; /* over: off at the next look (the loop) */
			}
			publish();
			k_mutex_unlock(&lock);
		}
		return true;
	case L2_MIC:
		/* The host says: Juno's safety (gsys_frame's 30 s) no longer turns off a microphone that
		 * an app (Transcribe, Translate) turned on after it. */
		gs.juno_mic_open = false;
		if (len >= 2 && board_is_right()) {
			mic_listen(msg[1] != 0);
		}
		return true;
	case L2_MIRROR:
		if (len >= 2 && board_is_right()) {
			lens_host_view(msg[1] != 0);
			atomic_set(&mirror_on, msg[1] == 2); /* the pixels too: only if asked (Bluetooth) */
			for (int i = 0; i < ARRAY_SIZE(mirror_rows); i++) {
				atomic_set(&mirror_rows[i], msg[1] == 2 ? -1 : 0); /* on: the whole picture first */
			}
		}
		return true;
	case L2_BRIGHTNESS:
		if (len >= 2 && board_is_right()) {
			set_brightness(msg[1]);
			/* Set from the phone: the glasses' brightness screen a moment, at that level. */
			k_mutex_lock(&lock, K_FOREVER);
			last_input = k_uptime_get();
			int step = msg[1] == 255 ? 0 : 1 + (msg[1] > 42 ? 42 : msg[1]) * 6 / 42;
			gsys_preview(&gs, GSYS_PREVIEW_BRIGHT, step, last_input);
			preview_until = last_input + 2500;
			publish();
			k_mutex_unlock(&lock);
		}
		return true;
	case L2_HEADUP: {
		uint8_t step = len >= 2 ? msg[1] : 3;
		bool ok = true;
		if (step <= 1) {
			ok = board_is_right() && headcal_record(step);
		} else if (step == 2) {
			headcal_clear();
		}
		/* From the phone: the steps on the glasses too (4: "look straight ahead"). */
		if (board_is_right() && (step <= 1 || step == 4)) {
			k_mutex_lock(&lock, K_FOREVER);
			int stage = step == 4 ? 0 : !ok ? 3 : step == 0 ? 1 : 2;
			gsys_preview(&gs, GSYS_PREVIEW_CAL, stage, k_uptime_get());
			preview_until = stage >= 2 ? k_uptime_get() + 2500 : 0;
			last_input = k_uptime_get();
			publish();
			k_mutex_unlock(&lock);
		}
		int span = headcal_span();
		uint8_t r[7] = {L2_HEADUP_REPLY, ok, headcal_valid(), (uint8_t)span, (uint8_t)(span >> 8),
				(uint8_t)last_tilt, (uint8_t)((uint16_t)(int16_t)last_tilt >> 8)};
		reply(r, sizeof r);
		return true;
	}
	case L2_TOUCH: {
		struct touch_probe t = {0};
		bool present = !touch_err && touch_probe(&t) == 0;
		uint8_t r[17] = {L2_TOUCH_REPLY, present, t.line};
		memcpy(r + 3, &t.mode, 4);
		memcpy(r + 7, &t.signal, 4);
		memcpy(r + 11, &t.firmware, 4);
		r[15] = (uint8_t)touch_events;
		r[16] = (uint8_t)(touch_events >> 8);
		reply(r, sizeof r);
		return true;
	}
	case L2_POWER_OFF:
		if (len >= 4 && msg[1] == 'O' && msg[2] == 'F' && msg[3] == 'F') {
			LOG_WRN("power off: ship mode, back when the arm goes in the case");
			k_msleep(300); /* the write's acknowledgement goes out first */
			int err = board_ship_mode();
			k_msleep(500);
			/* Still here: VBUS is there (charging), or the PMIC said no. */
			LOG_ERR("ship mode did not happen (%d): take the arm out of the case", err);
			k_mutex_lock(&lock, K_FOREVER);
			display_init();
			memset(sums, 0xff, sizeof sums);
			k_mutex_unlock(&lock);
		}
		return true;
	default:
		return false;
	}
}

/*
 * A message from the host arrives on Bluetooth's receive thread, whose stack
 * is small: it is copied and handed to the server's thread, which has room to
 * draw (a hello can draw a whole screen). The link says "applied" once it is
 * queued; a message the system refuses is logged.
 */
struct link_item {
	uint8_t *msg;
	uint32_t len;
};
K_MSGQ_DEFINE(link_q, sizeof(struct link_item), 48, 4);

int glyphos_link_message(const uint8_t *msg, uint32_t len)
{
	if (!len) {
		return -1;
	}
	struct link_item it = {.msg = k_malloc(len), .len = len};
	if (!it.msg) {
		LOG_ERR("link: no memory for a message of %u bytes", len);
		return -1;
	}
	memcpy(it.msg, msg, len);
	if (k_msgq_put(&link_q, &it, K_NO_WAIT)) {
		k_free(it.msg);
		LOG_ERR("link: too many messages waiting");
		return -1;
	}
	uint8_t ev = EV_HOST;
	k_msgq_put(&events, &ev, K_NO_WAIT);
	return 0;
}

/* On the server's thread: the messages that came in. */
static void host_messages(void)
{
	struct link_item it;
	while (k_msgq_get(&link_q, &it, K_NO_WAIT) == 0) {
		if (!debug_message(it.msg, it.len)) {
			k_mutex_lock(&lock, K_FOREVER);
			bool ok = gsys_host_message(&gs, it.msg, it.len, k_uptime_get());
			link_messages++;
			atomic_set(&host_seen_s, k_uptime_get() / 1000 ? k_uptime_get() / 1000 : 1);
			publish();
			k_mutex_unlock(&lock);
			if (!ok) {
				LOG_WRN("host message %u (%u bytes) refused", it.msg[0], it.len);
			}
		}
		k_free(it.msg);
	}
}

void glyphos_link_reply(const uint8_t *reply, uint32_t len)
{
	radio_link_send(reply, (uint16_t)len);
}

/*
 * A panel that does not answer even after its rails were cycled needs a real
 * power cut. That can only happen off power, so: when the arm leaves the case
 * (VBUS goes away) with the panel silent, a cold restart of the whole arm
 * (3 s of hibernate). Only on that edge, never at start: an arm that woke
 * from it and still has a silent panel does not loop.
 */
static void panel_rescue(void)
{
	static int64_t next;
	static int was_on_power = -1;
	int64_t now = k_uptime_get();
	if (now < next) {
		return;
	}
	next = now + 1000;
	int on_power = board_vbus_present();
	if (on_power < 0) {
		return;
	}
	bool left_case = was_on_power == 1 && on_power == 0;
	was_on_power = on_power;
	if (left_case && !display_answers()) {
		LOG_WRN("panel silent and the arm left the case: everything off for 3 s, then a cold start");
		k_msleep(200);
		int err = board_power_cycle(3000);
		k_msleep(500);
		LOG_ERR("cold restart did not happen (%d)", err);
		k_mutex_lock(&lock, K_FOREVER);
		display_init();
		memset(sums, 0xff, sizeof sums);
		k_mutex_unlock(&lock);
	}
}

/*
 * After the splash, the first start of a new glyphOS (an update just came in): "GLYPHOS v0.4.7",
 * "INSTALLED", a full bar, for a moment; then kept, so it is said once.
 */
static void installed_screen(void)
{
	int ma = 0, mi = 0, pa = 0;
	if (sscanf(GLYPHOS_VERSION, "%d.%d.%d", &ma, &mi, &pa) != 3) {
		return;
	}
	uint16_t now = (uint16_t)((ma & 0xf) << 12 | (mi & 0x3f) << 6 | (pa & 0x3f));
	if (prefs_version() == now) {
		return;
	}
	prefs_set_version(now);
	uint16_t id;
	if (display_status(&id)) {
		return;
	}
	memset(fb, 0, sizeof fb);
	memset(sums, 0xff, sizeof sums);
	char title[32];
	snprintf(title, sizeof title, "GLYPHOS v%s", GLYPHOS_VERSION);
	fb_text(tr("SOFTWARE UPDATE"), DISPLAY_W / 2, 24, 2, 7);
	fb_text(title, DISPLAY_W / 2, 52, 4, 15);
	const int x0 = 100, w = 440, y0 = 100;
	for (int x = x0; x < x0 + w; x++) {
		for (int y = y0; y < y0 + 8; y++) {
			fb_px(x, y, 14);
		}
	}
	fb_text(tr("INSTALLED"), DISPLAY_W / 2, 124, 3, 12);
	push(k_cycle_get_32());
	LOG_INF("glyphOS %s installed", GLYPHOS_VERSION);
	for (int i = 0; i < 6; i++) {
		k_msleep(500);
		recovery_feed();
	}
	memset(fb, 0, sizeof fb);
	memset(sums, 0xff, sizeof sums);
	display_clear();
}

/* ── the thread ────────────────────────────────────────────────────────── */

static void splash(void)
{
	uint16_t id;
	if (display_status(&id)) {
		LOG_ERR("no splash: the panel did not come up (%d, ID 0x%04x)", display_status(&id), id);
		return;
	}
	struct gx_ctx *c = k_calloc(1, sizeof *c);
	glyphos_list_buf = k_malloc(GLYPHOS_LIST_CAP);
	if (c && glyphos_list_buf) {
		gx_init(c, DISPLAY_W, DISPLAY_H, NULL, 48 * 1024);
		c->lens = board_is_right() ? 1 : 0;
		memset(sums, 0xff, sizeof sums);
		if (glyphos_splash_present(c) == 0) {
			int64_t start = k_uptime_get();
			uint32_t frames = 0;
			bool moving = true;
			while (moving && k_uptime_get() - start < SPLASH_MAX_MS) {
				uint32_t c0 = k_cycle_get_32();
				moving = gx_frame(c, (double)(k_uptime_get() - start), fb) && !c->refused;
				push(c0);
				frames++;
				k_msleep(GX_FRAME_MS);
			}
			LOG_INF("splash: %u frames in %lld ms", frames, k_uptime_get() - start);
		}
		gx_reset(c);
	}
	k_free(c);
	k_free(glyphos_list_buf);
	glyphos_list_buf = NULL;
	memset(fb, 0, sizeof fb);
	memset(sums, 0xff, sizeof sums);
	display_clear();
}

static void run(void *a, void *b, void *c)
{
	recovery_feed();
	/* The time of day from before a restart (an update, a reset): a few seconds lost at most. */
	uint32_t kept = recovery_clock();
	if (kept) {
		clock_base = kept + 3 - (uint32_t)(k_uptime_get() / 1000);
	}
	splash();
	recovery_feed();
	/* The IMU and microphone rail: Even's firmware powers it on both arms; the I2C bus with the touch bar needs it. */
	board_imu_power(true);
	k_msleep(5);
	touch_err = touch_init(touch_irq);
	if (touch_err) {
		/* Not there at boot (the controller still starting, the rail late): tried again, quietly. */
		LOG_WRN("no touch bar: %d, trying again in a moment", touch_err);
		k_work_init_delayable(&touch_retry, touch_retry_run);
		k_work_schedule(&touch_retry, K_SECONDS(5));
	}
	imu_err = board_is_right() ? imu_init() : -ENOTSUP;
	if (board_is_right() && imu_err) {
		LOG_WRN("no IMU: %d", imu_err);
	}
	prefs_load(&prefs); /* both arms: the language; the master: the brightness too */
	shell_lang = prefs.lang;
	installed_screen();
	if (board_is_right()) {
		headcal_load();
		static const uint8_t levels[8] = {PREFS_BRIGHTNESS_AUTO, 3, 6, 12, 19, 26, 34, 42};
		for (uint8_t k = 0; k < 8; k++) {
			if (levels[k] == prefs.brightness) {
				gs.bright_step = k;
			}
		}
	}
	light_err = light_init();
	if (board_is_right()) {
		int merr = mic_init();
		if (merr) {
			LOG_WRN("no microphone: %d", merr);
		}
	}
	lens_on_peer(on_peer);
	lens_init(on_follow, on_slave_gesture);
	lens_on_touch(mic_prime); /* the left bar touched: the right arm's microphone records */

	for (;;) {
		uint8_t ev;
		recovery_feed();
		if (k_uptime_get() > 60000) {
			recovery_healthy();
		}
		if (clock_base) {
			recovery_keep_clock(sys_now());
		}
		panel_rescue();
		k_mutex_lock(&lock, K_FOREVER);
		power_tick();
		k_mutex_unlock(&lock);
		{
			/*
			 * The link rests with the lens: asleep for twenty seconds, no update coming in and the
			 * microphone off, the radio answers the phone one turn in five (radio_rest). Awake, an
			 * update, the microphone: every turn again, at once. (Outside the lock: it talks to
			 * the Bluetooth stack.)
			 */
			static int64_t quiet_since = -1, asked;
			static bool resting_link;
			int64_t t = k_uptime_get();
			bool quiet = display_asleep() && atomic_get(&update_pm) < 0 && !(board_is_right() && mic_on());
			quiet_since = !quiet ? -1 : quiet_since < 0 ? t : quiet_since;
			bool want = quiet && t - quiet_since > 20000;
			/* When it changes, and once a second besides (a phone that connected since). */
			if (want != resting_link || t - asked >= 1000) {
				asked = t;
				resting_link = want;
				radio_rest(want);
			}
		}
		/*
		 * While something moves, the next frame as soon as it is due: GX_FRAME_MS after the last
		 * one began, at once if that one took longer. Every frame draws the moment it will be seen
		 * (below), so the two lenses agree without waiting on shared ticks, and none is lost.
		 */
		static int64_t frame_began;
		int64_t due = frame_began + GX_FRAME_MS - k_uptime_get();
		/* Never 0: 2 ms at least, so the threads below this one (the mirror, the radio's work) run too. */
		/*
		 * The lens asleep and the bar not touched lately: seldom. A touch, a message from the
		 * phone or the other arm's view wake the loop at once (they are events); only the head
		 * is looked at by the clock, on the master, and its angle has to hold a quarter of a
		 * second anyway. Fifty times a second all day, for nothing, was battery too.
		 */
		bool resting = display_asleep() && k_uptime_get() - last_input > 3000 && !gsys_calibrating(&gs);
		int idle = !resting ? IDLE_POLL_MS
			   : !board_is_right() || in_case ? REST_POLL_SLAVE_MS
			   : k_uptime_get() - moved_at > STILL_POLL_AFTER_MS ? REST_POLL_STILL_MS : REST_POLL_MS;
		k_timeout_t wait = gsys_animating(&gs) || gsys_overlay_moving(&gs) || level_at >= 0 ? K_MSEC(due > 2 ? due : 2)
									      : K_MSEC(idle);
		while (k_msgq_get(&events, &ev, wait) == 0) {
			wait = K_NO_WAIT; /* the rest of the events at once */
			k_mutex_lock(&lock, K_FOREVER);
			if (ev == EV_TOUCH) {
				if (!touch_err) {
					handle_touch();
				}
			} else if (ev == EV_HOST) {
				k_mutex_unlock(&lock);
				host_messages(); /* takes the lock itself */
				k_mutex_lock(&lock, K_FOREVER);
			} else if (ev == EV_FOLLOW) {
				follow();
			} else if (ev == EV_PEER) {
				atomic_val_t r = atomic_set(&peer_report, 0);
				if (r & (1 << 16)) {
					gsys_peer(&gs, (uint8_t)(r >> 8), (uint8_t)r, k_uptime_get());
					publish();
				}
			} else if (ev == EV_SLAVE_GESTURE) {
				for (int g = GESTURE_TAP; g <= GESTURE_HOME; g++) {
					for (atomic_val_t n = atomic_set(&slave_gestures[g], 0); n > 0; n--) {
						LOG_INF("%s on the left arm", gesture_name((enum gesture)g));
						act((enum gesture)g, true);
					}
				}
			}
			k_mutex_unlock(&lock);
		}
		/*
		 * The host's messages, every time round, not only on their event: with the event queue
		 * full (the other lens's views, touches), an EV_HOST was dropped and an app's drawing
		 * waited in link_q until the next message came: "Opening" until the app was opened again.
		 */
		host_messages();
		poll_head();

		k_mutex_lock(&lock, K_FOREVER);
		/* The touch bar's line, looked at directly too: no event is lost if an interrupt is. */
		if (!touch_err && touch_pending()) {
			handle_touch();
		}
		gesture(gesture_tick(&bar, k_uptime_get()));
		int64_t now = k_uptime_get();
		/*
		 * With the head down: an app stays (you are using it); the Dashboard follows the head (off
		 * a few seconds after the last touch, e.g. coming back from an app with the head down);
		 * the carousel and the settings screens after a while.
		 */
		if (board_is_right() && gs.v.on && !head_up && !gsys_calibrating(&gs) && !gs.juno) {
			bool in_app = gs.v.tab != 0 && !gs.v.switcher;
			int64_t limit = gs.v.switcher ? IDLE_CLOSE_MS : DASH_IDLE_MS;
			if (!in_app && now - last_input > limit && !peeking) {
				gsys_screen(&gs, false, now);
				publish();
			}
		}
		if (peeking && now >= peek_until) {
			peeking = false;
			if (board_is_right() && gs.v.on && !head_up && last_input <= peek_began) {
				gsys_screen(&gs, false, now);
				publish();
			}
		}
		if (preview_until && now > preview_until) {
			preview_until = 0;
			gsys_preview(&gs, GSYS_PREVIEW_CLOSE, 0, now);
			publish();
		}
		uint32_t c0 = k_cycle_get_32();
		frame_began = k_uptime_get();
		bool moving;
		/*
		 * A frame is seen once it is drawn and sent to the panel, which takes each arm its own
		 * time (the right one does more: the IMU, the computer's Bluetooth). So each draws the
		 * moment its frame will be seen, not the moment it starts: both lenses then show the
		 * same instant of every transition, whichever arm is slower.
		 */
		/*
		 * An update coming in, on this arm or on the other one (it says so over the arms' link): its
		 * screen only on both lenses, redrawn as it goes, "restarting" once it is all there. Back to
		 * normal if it stops (it failed, or ended and the glasses did not restart).
		 */
		static int update_drawn = -1;
		static bool updating;
		int pm = (int)atomic_get(&update_pm);
		uint32_t quiet = (uint32_t)now - (uint32_t)atomic_get(&update_at);
		if (pm >= 0 && quiet > (pm >= 1000 ? 60000u : 15000u)) {
			atomic_set(&update_pm, -1);
			pm = -1;
			/* Over for the other arm too: it was told "updating, 100%" for ever ("RIAVVIO" stuck). */
			lens_set_own(255, 0);
		}
		/*
		 * The update as one device: one figure on both lenses (the master's, the slower arm's), not
		 * each arm its own. Shown while this arm, or the other, is being updated.
		 */
		uint8_t all = lens_update_overall();
		bool other = lens_peer_update() != 0 || (!board_is_right() && all != 0);
		if (pm >= 0 || other) {
			pm = all ? (all - 1) * 10 : (pm >= 0 ? pm : 0);
		}
		if (pm >= 0) {
			updating = true;
			/* Redrawn every tenth of the way, not every hundredth: pushing a whole frame to the
			 * lens while the external flash is being written is what knocked the arm over. */
			int key = pm / 100;
			if (key != update_drawn) {
				update_drawn = key;
				update_screen(pm);
				push(c0);
			}
			k_mutex_unlock(&lock);
			continue;
		}
		if (updating) { /* over: the apps again, drawn afresh */
			updating = false;
			update_drawn = -1;
			memset(sums, 0xff, sizeof sums);
			gsys_screen(&gs, true, now);
		}
		gs.sync_ms = board_is_right() ? lens_sync_lead() : 0;
		level_tick(now);
		uint32_t lead_ms = MIN(drawn_us / 1000, 150u);
		bool drew = gsys_frame(&gs, now + lead_ms, fb, &moving);
		/* The master's local Juno changed (no app: listening, then "the app is needed"): the slave told. */
		static uint8_t juno_was;
		if (board_is_right() && gsys_juno_local(&gs) != juno_was) {
			juno_was = gsys_juno_local(&gs);
			publish();
		}
		if (gsys_overlay(&gs, now, fb, drew) || drew) {
			push(c0);
		}
		static const struct gx_ctx *refused_shown;
		const struct gx_ctx *r = gs.showing && gs.showing->refused ? gs.showing : NULL;
		if (r && r != refused_shown) {
			LOG_ERR("list refused: %s", r->why ? r->why : "?");
		}
		refused_shown = r;
		publish(); /* refreshes and numbers too */
		panel_rest(now);
		k_mutex_unlock(&lock);
	}
}

K_THREAD_STACK_DEFINE(stack, 8192);
static struct k_thread thread;

/* The mirror's sender: rows that changed, run-length coded, at most ~8 times a second. */
#define MIRROR_MSG 200
static void mirror_run(void *a, void *b, void *c)
{
	static uint8_t row[DISPLAY_STRIDE];
	static uint8_t msg[2 + 4 + MIRROR_MSG] = {GLYPHOS_LINK_EVENT, L2_FRAME};
	for (;;) {
		k_msleep(120);
		if (!atomic_get(&mirror_on) || !radio_connected()) {
			continue;
		}
		for (int y = 0; y < DISPLAY_H && atomic_get(&mirror_on); y++) {
			if (!(atomic_and(&mirror_rows[y / 32], ~BIT(y % 32)) & BIT(y % 32))) {
				continue;
			}
			k_mutex_lock(&lock, K_FOREVER);
			memcpy(row, fb + (size_t)y * DISPLAY_STRIDE, sizeof row);
			k_mutex_unlock(&lock);
			int x = 0;
			while (x < DISPLAY_STRIDE) {
				msg[2] = (uint8_t)y;
				msg[3] = (uint8_t)(x & 0xff);
				msg[4] = (uint8_t)(x >> 8);
				size_t n = 5;
				while (x < DISPLAY_STRIDE && n + 2 <= sizeof msg) {
					uint8_t v = row[x];
					int run = 1;
					while (x + run < DISPLAY_STRIDE && row[x + run] == v && run < 255) {
						run++;
					}
					msg[n++] = (uint8_t)run;
					msg[n++] = v;
					x += run;
				}
				radio_link_send(msg, (uint16_t)n);
			}
		}
	}
}

K_THREAD_STACK_DEFINE(mirror_stack, 1024);
static struct k_thread mirror_thread;

int server_start(void)
{
	struct gsys_port port = {
		.sys = &sys,
		.send = board_is_right() ? to_host : NULL, /* the master speaks for the pair */
		.set_time = set_time,
		.instance = 0,
		.right = board_is_right(),
		.calibrate = port_calibrate,
		.brightness = port_brightness,
		.listen = port_listen,
		.mic_level = port_mic_level,
		.set_lang = port_set_lang,
		.report = board_is_right() ? NULL : port_report,
		.paired = board_is_right(),
	};
	gsys_init(&gs, &port);
	k_thread_create(&thread, stack, K_THREAD_STACK_SIZEOF(stack), run, NULL, NULL, NULL, 6, 0, K_NO_WAIT);
	k_thread_name_set(&thread, "glyphos");
	if (board_is_right()) {
		k_thread_create(&mirror_thread, mirror_stack, K_THREAD_STACK_SIZEOF(mirror_stack), mirror_run, NULL, NULL,
				NULL, 9, 0, K_NO_WAIT);
		k_thread_name_set(&mirror_thread, "mirror");
	}
	return 0;
}
