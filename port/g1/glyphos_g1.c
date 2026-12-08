/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the Even G1: the bridge between the display-list core and the
 * G1's JBD013 micro-LED panel, the display server, and the link.
 *
 * The core renders each frame straight into the panel buffer, in the panel's
 * own format (4 bits a pixel, high nibble first); only the rows a frame
 * changed go to the panel.
 *
 * Memory. The stock firmware's newlib heap ends at the 448 KB mark and its
 * own boot allocations leave nothing to spare, so glyphOS keeps almost no
 * static RAM (about 1 KB) and borrows what it needs from Zephyr's system
 * heap (heap.c) only while the splash, the shell or the link is up.
 *
 * Threads. glyphOS does its work on a thread of its own, started the first
 * time the dashboard opens, with an 8 KB stack taken from the system heap
 * (not static RAM: every static byte is a byte less for newlib's heap, which
 * the stock firmware nearly fills). The firmware's display thread, which owns
 * the screens, only posts events here. Not the main thread: on the master lens
 * the stock firmware streams the microphone from it while the dashboard is
 * open. The stack's deepest use so far is logged as a warning when it grows.
 */
#include "glyphos_g1.h"

#include <malloc.h>
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/atomic.h>

#include "g1_log.h"
#include "glasses_state.h"
#include "main.h"
#include "panel.h"
#include "ui.h"

#include "../../core/gx_list.h"
#include "../../shell/buffers.h"
#include "../../shell/shell.h"
#include "../../shell/splash.h"
#include "fonts_g1.h"
#include "link.h"

/* The firmware's own, declared where it keeps them. */
uint32_t get_date(void);
uint8_t get_glasses_ble_status(void);
void report_event_to_phone(int cmd);
void jbd_clear_cache_sync(uint8_t val);
struct ble_context *get_ble_context(void); /* struct ble_context is in glasses_state.h */
extern atomic_t dashboard_head_up_opened;
int32_t glyphos_heap_free(void);

#define GX_W 640
#define GX_H PANEL_FB_ROWS /* 200 rows on the G1 */

/* Static, and small. */
static uint32_t sums[GX_H];          /* a checksum per panel row, to send only what changed */
static K_MUTEX_DEFINE(gx_lock);      /* the cores and the panel buffer */
K_MSGQ_DEFINE(gx_events, sizeof(uint8_t), 16, 1);
static volatile bool shell_on, animating;
static int64_t presented_at;
static uint32_t stat_frames, stat_frame_us, link_messages, anim_frames, anim_rows;
static uint64_t anim_us;
static int64_t anim_started;

/* Borrowed from the system heap. */
static struct gx_ctx *ctx;           /* the splash, then the shell */
static struct gx_ctx *remote;        /* what a phone draws over the link */
static struct gx_ctx *showing;

enum { EV_ENTER = 1, EV_INPUT, EV_REFRESH, EV_REMOTE };

/* ── memory ────────────────────────────────────────────────────────────── */

static bool borrow(void)
{
	if (!ctx) {
		ctx = k_calloc(1, sizeof *ctx);
	}
	if (!glyphos_list_buf) {
		glyphos_list_buf = k_malloc(GLYPHOS_LIST_CAP);
	}
	if (!ctx || !glyphos_list_buf) {
		G1_LOG_ERR("glyphOS: system heap: no room for %u + %u bytes\n", (unsigned)sizeof *ctx,
			   GLYPHOS_LIST_CAP);
		return false;
	}
	return true;
}

static void give_back(void)
{
	if (ctx) {
		gx_reset(ctx);
		k_free(ctx);
		ctx = NULL;
	}
	k_free(glyphos_list_buf);
	glyphos_list_buf = NULL;
}

/* ── the panel ─────────────────────────────────────────────────────────── */

static uint32_t row_sum(const uint8_t *row)
{
	uint32_t h = 2166136261u;
	for (int i = 0; i < GX_W / 2; i++) {
		h = (h ^ row[i]) * 16777619u;
	}
	return h;
}

/* Renders the frame `t_ms` of `c` into the panel buffer and sends the rows that changed. */
static bool draw_frame(struct gx_ctx *c, struct jbd_panel_context *p, int64_t t_ms, uint32_t *rows)
{
	bool moving = gx_frame(c, (double)t_ms, p->panel_buffer[0]);
	if (c->refused) {
		G1_LOG_ERR("glyphOS: list refused: %s\n", c->why);
		return false;
	}
	int first = -1, last = -1;
	for (int y = 0; y < GX_H; y++) {
		uint32_t h = row_sum(p->panel_buffer[y]);
		if (h != sums[y]) {
			sums[y] = h;
			if (first < 0) {
				first = y;
			}
			last = y;
		}
	}
	if (first >= 0) {
		_reflash_fb_data_to_lcd(p->current_row, p->current_column, 0, first, GX_W, last);
		*rows += (uint32_t)(last - first + 1);
	}
	return moving;
}

static void place_canvas(struct jbd_panel_context *p)
{
	int x_off = 0, y_off = 0;
	cal_panel_canvas_coord(&x_off, &y_off);
	p->current_row = 0;
	p->current_column = (uint32_t)y_off;
}

static void panel_blank(struct jbd_panel_context *p)
{
	memset(p->panel_buffer[0], 0, PANEL_FB_SIZE);
	memset(sums, 0xff, sizeof sums);
	jbd_clear_cache_sync(0);
}

/* ── the boot splash ───────────────────────────────────────────────────── */

int glyphos_boot_splash(struct GlassesState *s, uint32_t max_ms)
{
	struct jbd_panel_context *p = &s->panel;
	if (!p->init_done) {
		G1_LOG_ERR("glyphOS: panel not ready, no splash\n");
		return -1;
	}
	if (!borrow()) {
		return -1;
	}
	gx_init(ctx, GX_W, GX_H, NULL, 48 * 1024);
	ctx->lens = getDeviceRole() == 0 ? 1 : 0; /* the master is the right lens */
	place_canvas(p);
	memset(sums, 0xff, sizeof sums);

	int ret = glyphos_splash_present(ctx);
	if (ret == 0) {
		int64_t start = k_uptime_get();
		uint32_t frames = 0, rows = 0;
		for (;;) {
			int64_t now = k_uptime_get() - start;
			if (now > max_ms) {
				break;
			}
			bool moving = draw_frame(ctx, p, now, &rows);
			frames++;
			if (!moving || ctx->refused) {
				break;
			}
			k_msleep(GX_FRAME_MS);
		}
		G1_LOG_INF("glyphOS: splash %u frames, %u rows sent, %lld ms\n", frames, rows,
			   k_uptime_get() - start);
	}
	panel_blank(p);
	give_back();
	return ret;
}

/* ── the shell ─────────────────────────────────────────────────────────── */

static uint32_t sys_now(void) { return get_date(); }
static int sys_battery(void)
{
	int v = get_dashboard_state()->battery_left;
	return v > 100 ? 100 : v;
}
static bool sys_phone(void) { return get_glasses_ble_status() != 0; }
static bool sys_right(void) { return getDeviceRole() == 0; }

extern char _end[]; /* newlib's heap starts here and ends at the 448 KB mark */

static void sys_stats(struct glyphos_stats *st)
{
	st->uptime_s = (uint32_t)(k_uptime_get() / 1000);
	st->frames = stat_frames;
	st->frame_us = stat_frame_us;
	st->heap_free = glyphos_heap_free();
	struct mallinfo mi = mallinfo();
	int32_t total = (int32_t)((char *)(CONFIG_SRAM_BASE_ADDRESS + CONFIG_SRAM_SIZE * 1024) - _end);
	st->libc_free = total - (int32_t)mi.arena + (int32_t)mi.fordblks;
	st->link_messages = link_messages;
}

static const struct glyphos_sys sys = {
	.now = sys_now,
	.battery = sys_battery,
	.phone = sys_phone,
	.is_right = sys_right,
	.text = &g1_font_text,
	.digits = &g1_font_digits,
	.stats = sys_stats,
};

/* An event, on the main thread. True if a new list is up, to be played. */
static bool handle(uint8_t ev)
{
	struct jbd_panel_context *panel = &get_dashboard_state()->panel;
	bool presented = false;

	k_mutex_lock(&gx_lock, K_FOREVER);
	if (ev == EV_ENTER && !shell_on) {
		if (borrow()) {
			G1_LOG_INF("glyphOS: shell enter, system heap %d bytes free\n", glyphos_heap_free());
			gx_init(ctx, GX_W, GX_H, NULL, 48 * 1024);
			ctx->lens = getDeviceRole() == 0 ? 1 : 0;
			shell_init(ctx, &sys);
			place_canvas(panel);
			memset(panel->panel_buffer[0], 0, PANEL_FB_SIZE);
			memset(sums, 0xff, sizeof sums);
			shell_on = true;
			showing = ctx;
			presented = shell_enter();
		}
	} else if (ev == EV_REMOTE) {
		/* A phone presented a list: it goes over the shell until the next tap. */
		if (shell_on && remote && remote->root != GX_SCREEN) {
			showing = remote;
			presented = true;
		}
	} else if (shell_on && ev == EV_INPUT) {
		showing = ctx;
		presented = shell_input(SHELL_TAP);
	} else if (shell_on && showing == ctx && ev == EV_REFRESH) {
		presented = shell_tick();
	}
	if (presented) {
		presented_at = k_uptime_get();
	}
	k_mutex_unlock(&gx_lock);
	return presented;
}

/* ── the display server ────────────────────────────────────────────────── */

static void post(uint8_t ev)
{
	if (k_msgq_put(&gx_events, &ev, K_NO_WAIT) != 0 && ev != EV_REFRESH) {
		G1_LOG_ERR("glyphOS: event queue full\n");
	}
}

#define SERVER_STACK 8192
#define STACK_FILL 0xA5
static struct k_thread server_thread;
static uint8_t *server_stack;
static uint32_t stack_peak;

/* How deep the stack has gone: the fill pattern is untouched below that. */
static void check_stack(void)
{
	uint32_t untouched = 0;
	while (untouched < SERVER_STACK && server_stack[untouched] == STACK_FILL) {
		untouched++;
	}
	uint32_t used = SERVER_STACK - untouched;
	if (used >= stack_peak + 256) {
		stack_peak = used;
		G1_LOG_WRN("glyphOS: stack peak %u of %u bytes\n", used, SERVER_STACK);
	}
}

static void display_server(void *a, void *b, void *c)
{
	struct jbd_panel_context *p = &get_dashboard_state()->panel;
	ARG_UNUSED(a); ARG_UNUSED(b); ARG_UNUSED(c);

	for (;;) {
		/* While something moves, a frame every 11 ms; otherwise sleep until an event. */
		uint8_t ev;
		k_timeout_t wait = animating ? K_MSEC(GX_FRAME_MS) : K_FOREVER;
		while (k_msgq_get(&gx_events, &ev, wait) == 0) {
			wait = K_NO_WAIT;
			bool moved = handle(ev);
			check_stack();
			if (moved && !animating) {
				animating = true;
				anim_frames = anim_rows = 0;
				anim_us = 0;
				anim_started = k_uptime_get();
			}
		}
		if (!animating) {
			continue;
		}
		k_mutex_lock(&gx_lock, K_FOREVER);
		if (shell_on && showing) {
			uint32_t c0 = k_cycle_get_32();
			animating = draw_frame(showing, p, k_uptime_get() - presented_at, &anim_rows);
			anim_us += k_cyc_to_us_floor64(k_cycle_get_32() - c0);
			anim_frames++;
			if (anim_frames == 1) {
				check_stack();
			}
		} else {
			animating = false;
		}
		k_mutex_unlock(&gx_lock);
		if (!animating && anim_frames) {
			stat_frames = anim_frames;
			stat_frame_us = (uint32_t)(anim_us / anim_frames);
			G1_LOG_INF("glyphOS: played %u frames in %lld ms (%u us each to draw and send), %u rows sent\n",
				   anim_frames, k_uptime_get() - anim_started, stat_frame_us, anim_rows);
		}
	}
}

static bool start_server(void)
{
	if (server_stack) {
		return true;
	}
	server_stack = k_aligned_alloc(8, SERVER_STACK);
	if (!server_stack) {
		G1_LOG_ERR("glyphOS: no memory for the display server's stack\n");
		return false;
	}
	memset(server_stack, STACK_FILL, SERVER_STACK);
	k_thread_create(&server_thread, (k_thread_stack_t *)server_stack, SERVER_STACK,
			display_server, NULL, NULL, NULL, 6, 0, K_NO_WAIT);
	k_thread_name_set(&server_thread, "glyphos");
	return true;
}

/* Called by the firmware's display thread (display_thread.c, screen 6). Only posts. */
int glyphos_screen_task(struct jbd_panel_context *panel, void *arg, int event)
{
	ARG_UNUSED(arg);

	if (!start_server()) {
		return 0;
	}
	switch (event) {
	case UI_EVT_ENTER:
	case UI_EVT_POWER_RESUME:
		if (!shell_on) {
			report_event_to_phone(0x1e);
		}
		post(EV_ENTER);
		break;
	case UI_EVT_INPUT:
		post(EV_INPUT);
		break;
	case UI_EVT_REFRESH:
		post(EV_REFRESH);
		break;
	case UI_EVT_EXIT:
	case UI_EVT_MASTER_CLOSE:
	case UI_EVT_LOW_POWER:
		/*
		 * Synchronous: the firmware may draw its next screen as soon as this
		 * returns, so glyphOS lets go of the panel first (after the frame in
		 * flight, which holds the lock) and gives its memory back.
		 */
		k_mutex_lock(&gx_lock, K_FOREVER);
		if (shell_on) {
			G1_LOG_INF("glyphOS: shell exit\n");
			shell_on = false;
			animating = false;
			showing = NULL;
			panel_blank(panel);
			give_back();
			get_dashboard_state()->dashboard_ts->dashboard_on = 0;
			report_event_to_phone(0x1f);
			atomic_clear_bit(&dashboard_head_up_opened, 1);
		}
		k_mutex_unlock(&gx_lock);
		k_msgq_purge(&gx_events);
		break;
	default:
		break;
	}
	return 0;
}

/* ── the link: a phone drawing on the lens (link.h) ────────────────────── */

int glyphos_link_message(const uint8_t *msg, uint32_t len)
{
	k_mutex_lock(&gx_lock, K_FOREVER);
	if (!remote) {
		remote = k_calloc(1, sizeof *remote);
		if (remote) {
			gx_init(remote, GX_W, GX_H, NULL, 16 * 1024);
			remote->lens = getDeviceRole() == 0 ? 1 : 0;
		}
	}
	bool ok = remote && gx_apply(remote, msg, len);
	link_messages++;
	k_mutex_unlock(&gx_lock);
	if (ok && len >= 1 && (msg[0] & 127) == GX_MSG_PRESENT) {
		post(EV_REMOTE);
	}
	return ok ? 0 : -1;
}

void glyphos_link_reply(const uint8_t *reply, uint32_t len)
{
	struct ble_context *b = get_ble_context();
	if (b && b->write) {
		b->write(reply, (uint16_t)len);
	}
}
