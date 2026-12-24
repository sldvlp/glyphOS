/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphsim - glyphOS's own simulator: both lenses, in real time, in a browser.
 *
 *   make sim && ./tools/glyphsim        then open http://127.0.0.1:8341
 *
 * The emulator (Renode, scripts/sim.sh) runs the real firmware instruction by
 * instruction: it is the truth, but slow. glyphsim runs the same glyphOS code
 * that draws the screens (core/, shell/: the splash, the shell, the gesture
 * rules, the fonts) natively, at the glasses' own pace, up to 60 frames a second,
 * so you can see what the lenses will look like and how the motion feels.
 * What it does not run is the firmware around that code (drivers, Bluetooth,
 * the radio link between the arms): the two lenses talk directly.
 *
 * Inputs, as on the glasses: head up / head down (the master's IMU), and each
 * arm's touch bar (press and release: tap, double tap, long press).
 *
 * With --emulator PORT [--emulator-log FILE] the page also shows the Renode emulator's own page
 * (scripts/run.sh starts both), and the controls at the top drive both: the
 * real-time lenses here and the emulated glasses there, at once.
 *
 * No dependencies: a C compiler and a browser.
 */
#define _DEFAULT_SOURCE
#define _DARWIN_C_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include "../core/gx_list.h"
#include "../shell/buffers.h"
#include "../shell/fonts.h"
#include "../shell/gesture.h"
#include "../shell/shell.h"
#include "../shell/system.h"
#include "../shell/splash.h"
#include "../shell/version.h"

#define W 640
#define H 200
#define STRIDE (W / 2)
#define PORT 8341
#define MASTER 0 /* the right arm */
#define SLAVE 1

static int64_t now_ms(void)
{
	struct timespec ts;
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}
static int64_t boot_ms;

/* ── a lens ────────────────────────────────────────────────────────────── */

struct lens {
	int index;
	struct gx_ctx splash;      /* the boot splash, before the system takes over */
	uint8_t splash_list[GLYPHOS_LIST_CAP];
	bool booting;
	int64_t boot_at;
	struct gsys sys;           /* shell/system.c: everything after the splash */
	uint8_t fb[STRIDE * H];
	struct gesture_state bar;
	uint32_t frames, frame_us, link_messages;
};
static struct lens lenses[2];
static int32_t clock_offset; /* the host's time minus ours, once it set the clock */
static bool clock_set;

static uint32_t sys_now(void)
{
	time_t t = time(NULL);
	if (clock_set) {
		return (uint32_t)(t + clock_offset);
	}
	struct tm lt;
	localtime_r(&t, &lt);
	return (uint32_t)(t + lt.tm_gmtoff);
}
static int host_fd = -1; /* the host (tools/../runtime), connected on port 8342 */
static int sys_battery(void) { return 87; }
static bool sys_phone(void) { return host_fd >= 0; }
/* The glyphOS app answers: a host connected, or the checks saying so (sim_app). */
static int sim_app = -1; /* -1: as the host; 0/1: the checks decide */
static bool sys_app(void) { return sim_app < 0 ? host_fd >= 0 : sim_app == 1; }
static bool sys_right_master(void) { return true; }
static bool sys_right_slave(void) { return false; }
/*
 * The memory the system takes, counted, so Status shows it as the glasses
 * would: their system heap is 192 KB a lens (firmware/prj.conf), and here the
 * two lenses share one process.
 */
#define HEAP_SIZE (192 * 1024)
static size_t heap_used;
void *gx_alloc(size_t size)
{
	size_t *p = malloc(size + sizeof(size_t) * 2);
	if (!p) {
		return NULL;
	}
	p[0] = size;
	heap_used += size;
	return p + 2;
}
void gx_free(void *ptr)
{
	if (ptr) {
		size_t *p = (size_t *)ptr - 2;
		heap_used -= p[0];
		free(p);
	}
}

static void stats(struct lens *l, struct glyphos_stats *st)
{
	st->uptime_s = (uint32_t)((now_ms() - boot_ms) / 1000);
	st->frames = l->frames;
	st->frame_us = l->frame_us;
	st->heap_size = HEAP_SIZE;
	st->heap_free = HEAP_SIZE - (int32_t)(heap_used / 2);
	st->libc_free = -1;
	st->link_messages = l->link_messages;
}
/*
 * The left lens shows the right one's numbers, the very ones its last Status
 * showed (on the glasses they come over the arms' link, firmware/src/server.c).
 */
static struct glyphos_stats shown_stats;
static void stats_master(struct glyphos_stats *st)
{
	stats(&lenses[MASTER], st);
	shown_stats = *st;
}
static void stats_slave(struct glyphos_stats *st) { *st = shown_stats; }

static const struct glyphos_sys sys[2] = {
	{sys_now, sys_battery, sys_phone, sys_right_master, &glyphos_font_text, &glyphos_font_digits, stats_master, NULL, sys_app},
	{sys_now, sys_battery, sys_phone, sys_right_slave, &glyphos_font_text, &glyphos_font_digits, stats_slave, NULL, sys_app},
};

/* Messages from the system to the host: a 16-bit length, then the message. */
static void to_host(void *user, const uint8_t *msg, size_t len)
{
	(void)user;
	if (host_fd < 0 || len > 0xffff) {
		return;
	}
	uint8_t hdr[2] = {(uint8_t)len, (uint8_t)(len >> 8)};
	if (write(host_fd, hdr, 2) != 2 || write(host_fd, msg, len) != (ssize_t)len) {
		close(host_fd);
		host_fd = -1;
	}
}

static void set_time(void *user, uint32_t local_epoch)
{
	(void)user;
	clock_offset = (int32_t)((int64_t)local_epoch - (int64_t)time(NULL));
	clock_set = true;
}

/* The left lens tells the right one which app frames it has (on the glasses: over the arms' link). */
static void sim_report(void *user, uint8_t tab, uint8_t count)
{
	(void)user;
	gsys_peer(&lenses[MASTER].sys, tab, count, now_ms());
}

/* The simulator has no motion sensor: the calibration's steps just pass. */
static bool sim_calibrate(void *user, int step)
{
	(void)user;
	(void)step;
	return true;
}

static void lens_init(struct lens *l, int index)
{
	l->index = index;
	gx_init(&l->splash, W, H, NULL, 48 * 1024);
	l->splash.lens = index == MASTER ? 1 : 0;
	glyphos_list_buf = l->splash_list;
	l->booting = glyphos_splash_present(&l->splash) == 0;
	l->boot_at = now_ms();
	struct gsys_port port = {&sys[index], index == MASTER ? to_host : NULL, set_time, NULL, index, index == MASTER,
				  sim_calibrate, index == MASTER ? NULL : sim_report, index == MASTER, NULL, NULL};
	gsys_init(&l->sys, &port);
}

static struct gsys_view shown; /* what the slave was last told */

/* The slave shows what the master shows (on the glasses: over the arms' radio link). */
static void follow(void)
{
	struct lens *m = &lenses[MASTER], *s = &lenses[SLAVE];
	if (m->booting || s->booting) {
		return;
	}
	struct gsys_view v = gsys_view(&m->sys);
	if (memcmp(&v, &shown, sizeof v) != 0) {
		shown = v;
		gsys_follow(&s->sys, &v, now_ms());
	}
}

/* A gesture on either arm: the master decides, for both. */
static void act(enum gesture g, int from)
{
	if (g == GESTURE_NONE || lenses[MASTER].booting) {
		return;
	}
	printf("%s on the %s arm\n", gesture_name(g), from == MASTER ? "right" : "left");
	if (g == GESTURE_HOME && from == MASTER) {
		gsys_assist(&lenses[MASTER].sys, now_ms()); /* as the glasses: the right bar, the assistant */
	} else {
		gsys_gesture_arm(&lenses[MASTER].sys, g, from == SLAVE, now_ms());
	}
	follow();
}

static bool head_up;
static void head(bool up)
{
	if (up == head_up) {
		return;
	}
	head_up = up;
	printf("head %s\n", up ? "up" : "down");
	if (!lenses[MASTER].booting) {
		gsys_head(&lenses[MASTER].sys, up, now_ms());
		follow();
	}
}

static void frame(struct lens *l, int64_t now)
{
	struct timespec t0, t1;
	clock_gettime(CLOCK_MONOTONIC, &t0);
	bool drew = false, moving = false;
	if (l->booting) {
		glyphos_list_buf = l->splash_list;
		moving = gx_frame(&l->splash, (double)(now - l->boot_at), l->fb);
		drew = true;
		if (!moving) {
			l->booting = false;
			gx_reset(&l->splash);
			memset(l->fb, 0, sizeof l->fb);
		}
	} else {
		drew = gsys_frame(&l->sys, now, l->fb, &moving);
		drew = gsys_overlay(&l->sys, now, l->fb, drew) || drew;
		if (l->sys.showing && l->sys.showing->refused && l->index == MASTER) {
			fprintf(stderr, "list refused: %s\n", l->sys.showing->why ? l->sys.showing->why : "?");
		}
	}
	if (drew) {
		clock_gettime(CLOCK_MONOTONIC, &t1);
		l->frame_us = (uint32_t)((t1.tv_sec - t0.tv_sec) * 1000000 + (t1.tv_nsec - t0.tv_nsec) / 1000);
		l->frames++;
	}
}

/* ── the host: tools/../runtime, on port 8342 ──────────────────────────── */

#define HOST_PORT 8342
static uint8_t host_buf[70000];
static size_t host_len;

static void host_read(void)
{
	ssize_t n = read(host_fd, host_buf + host_len, sizeof host_buf - host_len);
	if (n <= 0) {
		printf("host disconnected\n");
		close(host_fd);
		host_fd = -1;
		host_len = 0;
		return;
	}
	host_len += (size_t)n;
	size_t at = 0;
	while (host_len - at >= 2) {
		size_t len = host_buf[at] | (size_t)host_buf[at + 1] << 8;
		if (host_len - at - 2 < len) {
			break;
		}
		const uint8_t *msg = host_buf + at + 2;
		int64_t now = now_ms();
		/* The host talks to both arms: here, both lenses get every message. */
		for (int l = 0; l < 2; l++) {
			lenses[l].link_messages++;
			if (!gsys_host_message(&lenses[l].sys, msg, len, now) && l == MASTER) {
				fprintf(stderr, "host message %u (%zu bytes) refused%s%s\n", msg[0], len,
					lenses[l].sys.app && lenses[l].sys.app->why ? ": " : "",
					lenses[l].sys.app && lenses[l].sys.app->why ? lenses[l].sys.app->why : "");
			}
		}
		at += 2 + len;
	}
	memmove(host_buf, host_buf + at, host_len - at);
	host_len -= at;
	follow();
}

/* ── the emulator: the same inputs, sent to its page's API ──────────────── */

static int emu_port; /* 0: no emulator */

/* POSTs a JSON body to the emulator, from a child process so the frames here never wait. */
static void emu_post(const char *path, const char *json)
{
	if (!emu_port || fork() != 0) {
		return;
	}
	int fd = socket(AF_INET, SOCK_STREAM, 0);
	struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)emu_port)};
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	if (fd >= 0 && connect(fd, (struct sockaddr *)&a, sizeof a) == 0) {
		char req[512];
		int n = snprintf(req, sizeof req,
				 "POST %s HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n"
				 "Content-Length: %zu\r\nConnection: close\r\n\r\n%s",
				 path, strlen(json), json);
		if (write(fd, req, (size_t)n) > 0) {
			char buf[256];
			while (read(fd, buf, sizeof buf) > 0) {
			}
		}
	}
	_exit(0);
}

static bool emu_worn; /* the first head-up puts the glasses on ("don"), later ones only tilt */
static void emu_head(bool up)
{
	char b[128];
	const char *g = up ? (emu_worn ? "head_up" : "don") : "head_down";
	emu_worn = true;
	snprintf(b, sizeof b, "{\"lens\":\"master\",\"what\":\"gesture\",\"name\":\"%s\"}", g);
	emu_post("/api/inject", b);
}

static void emu_touch(int lens, bool down)
{
	char b[128];
	snprintf(b, sizeof b, "{\"id\":\"touch\",\"action\":\"%s\",\"lens\":\"%s\"}", down ? "press" : "release",
		 lens == MASTER ? "master" : "slave");
	emu_post("/api/press", b);
}

/* ── the page ──────────────────────────────────────────────────────────── */

static char *page;      /* tools/glyphsim.html, read at start */
static size_t page_len;
static const char *emu_log; /* the emulator's output, for the page while it starts */

static void load_page(const char *argv0)
{
	char path[1024];
	const char *slash = strrchr(argv0, '/');
	snprintf(path, sizeof path, "%.*sglyphsim.html", slash ? (int)(slash - argv0 + 1) : 0, argv0);
	FILE *f = fopen(path, "rb");
	if (!f) {
		f = fopen("tools/glyphsim.html", "rb");
	}
	if (!f) {
		fprintf(stderr, "glyphsim: glyphsim.html not found next to the program\n");
		exit(1);
	}
	fseek(f, 0, SEEK_END);
	page_len = (size_t)ftell(f);
	fseek(f, 0, SEEK_SET);
	page = malloc(page_len);
	if (fread(page, 1, page_len, f) != page_len) {
		exit(1);
	}
	fclose(f);
}

static bool emu_up(void)
{
	int fd = socket(AF_INET, SOCK_STREAM, 0);
	struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons((uint16_t)emu_port)};
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	bool up = fd >= 0 && connect(fd, (struct sockaddr *)&a, sizeof a) == 0;
	if (fd >= 0) {
		close(fd);
	}
	return up;
}

/* {"up":..,"log":".."}: the last few KB of the emulator's output, JSON-escaped. */
static size_t emu_status(char *out, size_t cap)
{
	size_t n = (size_t)snprintf(out, cap, "{\"up\":%s,\"log\":\"", emu_up() ? "true" : "false");
	FILE *f = emu_log ? fopen(emu_log, "rb") : NULL;
	if (f) {
		char tail[6000];
		fseek(f, 0, SEEK_END);
		long size = ftell(f), from = size > (long)sizeof tail ? size - (long)sizeof tail : 0;
		fseek(f, from, SEEK_SET);
		size_t got = fread(tail, 1, sizeof tail, f);
		fclose(f);
		for (size_t i = 0; i < got && n + 8 < cap; i++) {
			unsigned char ch = (unsigned char)tail[i];
			if (ch == '"' || ch == '\\') {
				out[n++] = '\\';
				out[n++] = (char)ch;
			} else if (ch == '\n') {
				out[n++] = '\\';
				out[n++] = 'n';
			} else if (ch >= 32 && ch < 127) {
				out[n++] = (char)ch;
			}
		}
	}
	n += (size_t)snprintf(out + n, cap - n, "\"}");
	return n;
}

static void reply(int fd, const char *type, const void *body, size_t len)
{
	char head[256];
	int n = snprintf(head, sizeof head,
			 "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\n"
			 "Connection: close\r\n\r\n",
			 type, len);
	if (write(fd, head, (size_t)n) < 0 || (len && write(fd, body, len) < 0)) {
		return;
	}
}

static int query_int(const char *q, const char *key, int fallback)
{
	char k[16];
	snprintf(k, sizeof k, "%s=", key);
	const char *p = strstr(q, k);
	return p ? atoi(p + strlen(k)) : fallback;
}

static void serve(int fd)
{
	char req[2048];
	ssize_t n = read(fd, req, sizeof req - 1);
	if (n <= 0) {
		return;
	}
	req[n] = 0;
	if (!strncmp(req, "GET /f ", 7)) {
		static uint8_t both[2 * STRIDE * H];
		memcpy(both, lenses[MASTER].fb, STRIDE * H);
		memcpy(both + STRIDE * H, lenses[SLAVE].fb, STRIDE * H);
		reply(fd, "application/octet-stream", both, sizeof both);
	} else if (!strncmp(req, "GET /emu ", 9)) {
		char p[96];
		int len = snprintf(p, sizeof p, "{\"port\":%d,\"version\":\"%s\"}", emu_port, GLYPHOS_VERSION);
		reply(fd, "application/json", p, (size_t)len);
	} else if (!strncmp(req, "GET /emu/status ", 16)) {
		static char st[16384];
		reply(fd, "application/json", st, emu_status(st, sizeof st));
	} else if (!strncmp(req, "GET /in?", 8)) {
		const char *q = req + 8;
		bool emu = query_int(q, "emu", 0) != 0;
		int h = query_int(q, "head", -1);
		if (h >= 0) {
			head(h != 0);
			if (emu) {
				emu_head(h != 0);
			}
		}
		int t = query_int(q, "touch", -1);
		if (t >= 0) {
			int l = query_int(q, "l", 0) ? SLAVE : MASTER;
			act(gesture_touch(&lenses[l].bar, t != 0, now_ms()), l);
			if (emu) {
				emu_touch(l, t != 0);
			}
		}
		reply(fd, "text/plain", "", 0);
	} else {
		reply(fd, "text/html; charset=utf-8", page, page_len);
	}
}

/* --check-paging: head up, then taps through the Home pages; any lens black while on is reported. */
static int check_paging(void)
{
	boot_ms = now_ms();
	lens_init(&lenses[MASTER], MASTER);
	lens_init(&lenses[SLAVE], SLAVE);
	int64_t start = now_ms(), next = start, tap_at = 0;
	int taps = 0, blanks = 0, bad_frames = 0;
	unsigned rnd = 1;
	while (taps < 120) {
		int64_t now = now_ms();
		if (now < next) {
			usleep(1000);
			continue;
		}
		next += GX_FRAME_MS;
		if (!head_up && !lenses[MASTER].booting && !lenses[SLAVE].booting && now - start > 4000) {
			head(true);
			tap_at = now + 800;
		}
		if (head_up && now >= tap_at) {
			rnd = rnd * 1103515245 + 12345;
			int arm = (rnd >> 16) & 1;
			act(GESTURE_TAP, arm);
			taps++;
			tap_at = now + 250 + (int64_t)((rnd >> 8) % 900);
		}
		frame(&lenses[MASTER], now);
		follow();
		frame(&lenses[SLAVE], now);
		for (int l = 0; l < 2; l++) {
			struct gsys *g = &lenses[l].sys;
			if (lenses[l].booting || !g->v.on || now - g->fade_at < 400) {
				continue;
			}
			bool black = true;
			for (size_t i = 0; i < sizeof lenses[l].fb; i++) {
				if (lenses[l].fb[i]) { black = false; break; }
			}
			if (black) {
				bad_frames++;
				if (bad_frames < 20) printf("BLACK %s lens, page %d, tab %d, %lld ms after the tap\n",
					l == MASTER ? "right" : "left", g->v.page, g->v.tab, (long long)(now - (tap_at - 250)));
				blanks++;
			}
		}
	}
	printf("%d taps, %d black frames\n", taps, blanks);
	/* Then the head goes down: both lenses must go black. */
	head(false);
	int64_t until = now_ms() + 1500;
	while (now_ms() < until) {
		int64_t now = now_ms();
		frame(&lenses[MASTER], now);
		follow();
		frame(&lenses[SLAVE], now);
		usleep(GX_FRAME_MS * 1000);
	}
	int lit[2] = {0, 0};
	for (int l = 0; l < 2; l++) {
		for (size_t i = 0; i < sizeof lenses[l].fb; i++) {
			lit[l] += lenses[l].fb[i] != 0;
		}
	}
	printf("head down: right %s, left %s\n", lit[0] ? "STILL ON" : "off", lit[1] ? "STILL ON" : "off");
	return blanks || lit[0] || lit[1] ? 1 : 0;
}

/* --check-home: the 3 s hold, and the carousel choosing when let go. */
static void press(int ms)
{
	struct lens *m = &lenses[MASTER];
	int64_t t = now_ms();
	act(gesture_touch(&m->bar, true, t), MASTER);
	while (now_ms() - t < ms) {
		int64_t now = now_ms();
		act(gesture_tick(&m->bar, now), MASTER);
		frame(m, now);
		follow();
		frame(&lenses[SLAVE], now);
		usleep(10000);
	}
	act(gesture_touch(&m->bar, false, now_ms()), MASTER);
	for (int i = 0; i < 40; i++) {
		int64_t now = now_ms();
		act(gesture_tick(&m->bar, now), MASTER);
		frame(m, now);
		follow();
		frame(&lenses[SLAVE], now);
		usleep(10000);
	}
}

/* SHOT=dir: the master lens's screen as a picture (PGM), to look at a page. */
static void shot(const char *name)
{
	const char *dir = getenv("SHOT");
	if (!dir) {
		return;
	}
	for (int k = 0; k < 40; k++) {
		frame(&lenses[MASTER], now_ms());
		usleep(GX_FRAME_MS * 1000);
	}
	char path[256];
	snprintf(path, sizeof path, "%s/%s.pgm", dir, name);
	FILE *f = fopen(path, "wb");
	if (!f) {
		return;
	}
	fprintf(f, "P5 %d %d 15\n", W, H);
	for (int i = 0; i < W * H; i++) {
		uint8_t b = lenses[MASTER].fb[i / 2];
		fputc(i % 2 ? b >> 4 : b & 15, f);
	}
	fclose(f);
}

static int check_home(void)
{
	boot_ms = now_ms();
	lens_init(&lenses[MASTER], MASTER);
	lens_init(&lenses[SLAVE], SLAVE);
	while (lenses[MASTER].booting || lenses[SLAVE].booting) {
		int64_t now = now_ms();
		frame(&lenses[MASTER], now);
		frame(&lenses[SLAVE], now);
		usleep(GX_FRAME_MS * 1000);
	}
	head(true);
	sim_app = 1;
	struct gsys *g = &lenses[MASTER].sys, *l = &lenses[SLAVE].sys;
	int bad = 0;
#define EXPECT(what, cond) do { bool ok_ = (cond); printf("%s %s\n", ok_ ? "ok  " : "FAIL", what); bad += !ok_; } while (0)
	static const uint8_t tabs[] = {0x02, 2, 5, 'N','o','t','e','s', 5, 'T','i','m','e','r'};
	gsys_host_message(g, tabs, sizeof tabs, now_ms());
	gsys_host_message(l, tabs, sizeof tabs, now_ms());
	/*
	 * The pages: the Dashboard, Status, then a page for each app (Notes, Timer). Either bar: a tap
	 * the next, a double tap the one before (round); the left bar held opens what the page is for.
	 * In an app: taps and double taps are its own; the left bar held leaves it, back to its page.
	 */
	act(GESTURE_TAP, SLAVE);
	EXPECT("left tap: Status", g->v.tab == 0 && g->v.page == 1);
	shot("status");
	EXPECT("the left lens too", l->v.tab == 0 && l->v.page == 1);
	act(GESTURE_TAP, MASTER);
	EXPECT("Status, right tap: the next quick setting (head-up)", g->v.page == 1 && g->v.highlight == 1);
	act(GESTURE_TAP, MASTER);
	act(GESTURE_TAP, MASTER);
	EXPECT("and round again (brightness)", g->v.highlight == 0);
	act(GESTURE_LONG_PRESS, SLAVE);
	act(GESTURE_RELEASE, SLAVE);
	EXPECT("Status, left held: the quick setting chosen opens (brightness)", g->v.switcher == 3);
	EXPECT("on the left lens too", l->v.switcher == 3);
	act(GESTURE_LONG_PRESS, MASTER); /* closes it */
	act(GESTURE_RELEASE, MASTER);
	EXPECT("closed: Status again", g->v.switcher == 0 && g->v.page == 1);
	act(GESTURE_TAP, SLAVE);
	EXPECT("tap: the first app's page (Notes)", g->v.tab == 0 && g->v.page == 2);
	act(GESTURE_TAP, SLAVE);
	EXPECT("tap: the next app's page (Timer)", g->v.tab == 0 && g->v.page == 3);
	act(GESTURE_DOUBLE_TAP, MASTER);
	EXPECT("double tap: the page before (Notes)", g->v.tab == 0 && g->v.page == 2);
	act(GESTURE_TAP, MASTER);
	act(GESTURE_LONG_PRESS, SLAVE);
	act(GESTURE_RELEASE, SLAVE);
	EXPECT("left held on an app's page: the app (Timer)", g->v.tab == 2);
	act(GESTURE_TAP, MASTER);
	act(GESTURE_DOUBLE_TAP, SLAVE);
	EXPECT("taps and double taps in the app: the app's (still the app)", g->v.tab == 2);
	act(GESTURE_LONG_PRESS, SLAVE);
	act(GESTURE_RELEASE, SLAVE);
	EXPECT("left held in the app: back to its page", g->v.tab == 0 && g->v.page == 3);
	EXPECT("the left lens too", l->v.tab == 0 && l->v.page == 3);
	act(GESTURE_TAP, MASTER);
	EXPECT("tap on the last page: round to the Dashboard", g->v.tab == 0 && g->v.page == 0);
	/* The app away (closed, the phone locked away): no apps among the pages, the Dashboard. */
	act(GESTURE_TAP, SLAVE);
	act(GESTURE_TAP, SLAVE);
	EXPECT("on Notes' page", g->v.page == 2);
	shot("apps-notes");
	act(GESTURE_TAP, SLAVE);
	shot("apps-timer");
	act(GESTURE_DOUBLE_TAP, SLAVE);
	sim_app = 0;
	for (int k = 0; k < 5; k++) {
		frame(&lenses[MASTER], now_ms());
		frame(&lenses[SLAVE], now_ms());
		usleep(GX_FRAME_MS * 1000);
	}
	EXPECT("the app gone: back to the Dashboard", g->v.tab == 0 && g->v.page == 0);
	act(GESTURE_TAP, SLAVE);
	act(GESTURE_TAP, SLAVE);
	EXPECT("the app gone: the Dashboard, Status, round (no app pages)", g->v.page == 0);
	sim_app = 1;
	for (int k = 0; k < 5; k++) {
		frame(&lenses[MASTER], now_ms());
		frame(&lenses[SLAVE], now_ms());
		usleep(GX_FRAME_MS * 1000);
	}
	/* The left bar held on the Dashboard: Juno; let go, done. */
	act(GESTURE_LONG_PRESS, SLAVE);
	EXPECT("left hold on the Dashboard: Juno listens", g->juno_hold && g->v.tab == 0);
	act(GESTURE_RELEASE, MASTER);
	EXPECT("the right bar let go: still listening (the left holds)", g->juno_hold);
	act(GESTURE_RELEASE, SLAVE);
	EXPECT("the left let go: done", !g->juno_hold && !g->holding);
	/* The right bar held on the Dashboard (long): Juno, the Dashboard stays. */
	press(3300);
	EXPECT("right bar held on the Dashboard: Juno listened, the Dashboard stayed", g->v.tab == 0 && g->v.page == 0 &&
	       !g->juno_hold);
	/* A let-go lost: the next tap ends the listening, nothing stuck. */
	act(GESTURE_LONG_PRESS, MASTER);
	act(GESTURE_TAP, SLAVE);
	EXPECT("a tap after a lost let-go: not listening any more", !g->juno_hold && !g->holding);
	/* An app, opened by Juno or the phone (the host's SELECT). */
	static const uint8_t select[] = {0x04, 2, 0};
	gsys_host_message(g, select, sizeof select, now_ms());
	gsys_host_message(l, select, sizeof select, now_ms());
	follow();
	EXPECT("opened by the host: the app (Timer)", g->v.tab == 2);
	EXPECT("the left lens too", l->v.tab == 2);
	act(GESTURE_TAP, SLAVE);
	act(GESTURE_TAP, MASTER);
	EXPECT("taps on either bar in an app: the app's (still the app)", g->v.tab == 2);
	act(GESTURE_LONG_PRESS, MASTER);
	EXPECT("right hold in an app: Juno listens over it", g->juno_hold && g->v.tab == 2);
	act(GESTURE_HOME, MASTER);
	act(GESTURE_HOME, SLAVE);
	EXPECT("held on for long: still listening, still the app", g->juno_hold && g->v.tab == 2);
	act(GESTURE_RELEASE, MASTER);
	EXPECT("let go: Juno stops listening", !g->juno_hold && !g->holding);
	/* Juno's panel: shown on both lenses; a tap is its own while it shows. */
	static const uint8_t answer[] = {0x0D, 3, 0, 0, 1, 'C','i','a','o','!','\n','D','i','m','m','i',' ','p','u','r','e','.'};
	gsys_host_message(g, answer, sizeof answer, now_ms());
	gsys_host_message(l, answer, sizeof answer, now_ms());
	EXPECT("Juno's answer: two lines, on both lenses", g->juno == 3 && g->juno_n == 2 && l->juno_n == 2 &&
	       !strcmp(g->juno_lines[1], "Dimmi pure."));
	act(GESTURE_TAP, MASTER);
	EXPECT("a tap with Juno on show: Juno's (still the app)", g->v.tab == 2);
	static const uint8_t away[] = {0x0D, 0};
	gsys_host_message(g, away, sizeof away, now_ms());
	gsys_host_message(l, away, sizeof away, now_ms());
	EXPECT("Juno gone", !g->juno && !l->juno);
	/* The left bar held in an app: back to the Dashboard. */
	act(GESTURE_LONG_PRESS, SLAVE);
	act(GESTURE_HOME, SLAVE);
	act(GESTURE_RELEASE, SLAVE);
	EXPECT("left held in an app: back to its page", g->v.tab == 0 && g->v.page == 3);
	EXPECT("the left lens too", l->v.tab == 0 && l->v.page == 3);
	return bad ? 1 : 0;
}

/* Every letter of `s`, read as the glasses do, is one of the Cyrillic letters. */
static bool clean_cyrillic(const char *s)
{
	for (const char *p = s; *p;) {
		uint16_t c = gx_next_char(&p);
		if (!((c >= 0x400 && c <= 0x45F) || c == 0x490 || c == 0x491 || c == ' ' || c == ',')) {
			return false;
		}
	}
	return *s != 0;
}

/* --check-cyrillic: the host speaks UTF-8 with Cyrillic letters, the glasses keep and draw them. */
static int check_cyrillic(void)
{
	boot_ms = now_ms();
	lens_init(&lenses[MASTER], MASTER);
	lens_init(&lenses[SLAVE], SLAVE);
	while (lenses[MASTER].booting || lenses[SLAVE].booting) {
		int64_t now = now_ms();
		frame(&lenses[MASTER], now);
		frame(&lenses[SLAVE], now);
		usleep(GX_FRAME_MS * 1000);
	}
	head(true);
	struct gsys *g = &lenses[MASTER].sys, *l = &lenses[SLAVE].sys;
	int bad = 0;
	/* "Привет, мир" in UTF-8 (two bytes a letter). */
	static const char hello[] = "\xd0\x9f\xd1\x80\xd0\xb8\xd0\xb2\xd0\xb5\xd1\x82, \xd0\xbc\xd0\xb8\xd1\x80";
	/* A Dashboard notification line, and one 120 bytes long: cut at DASH_TEXT it must end at a
	 * whole letter, never half. */
	uint8_t dash[5 + sizeof hello - 1];
	memcpy(dash, (uint8_t[]){ 0x05, 1, 1, 1, sizeof hello - 1 }, 5);
	memcpy(dash + 5, hello, sizeof hello - 1);
	gsys_host_message(g, dash, sizeof dash, now_ms());
	gsys_host_message(l, dash, sizeof dash, now_ms());
	EXPECT("a Dashboard line in Cyrillic is kept whole", !strcmp(g->dash.line[1][0], hello) &&
	       clean_cyrillic(g->dash.line[1][0]));
	uint8_t long_dash[5 + 120] = { 0x05, 3, 1, 1, 120 };
	for (int i = 0; i < 60; i++) { /* "ю" a letter, two bytes */
		long_dash[5 + 2 * i] = 0xD1;
		long_dash[5 + 2 * i + 1] = 0x8E;
	}
	gsys_host_message(g, long_dash, sizeof long_dash, now_ms());
	gsys_host_message(l, long_dash, sizeof long_dash, now_ms());
	size_t kept = strlen(g->dash.line[3][0]);
	EXPECT("a cut Dashboard line ends at a whole letter", kept > 90 && kept <= DASH_TEXT && clean_cyrillic(g->dash.line[3][0]));
	/* App names: one 20 bytes exactly, one 32 bytes cut at 20, in the middle of a letter. */
	static const char name1[] = "\xd0\x9f\xd1\x80\xd0\xb8\xd0\xbb\xd0\xbe\xd0\xb6\xd0\xb5\xd0\xbd\xd0\xb8\xd0\xb5"; /* Приложение */
	static const char name2[] = "\xd0\x9f\xd1\x80\xd0\xb8\xd0\xbb\xd0\xbe\xd0\xb6\xd0\xb5\xd0\xbd\xd0\xb8\xd0\xbf\xd1\x80"
	                            "\xd0\xb8\xd0\xb2\xd0\xb5\xd1\x82"; /* ПриложениеПривет */
	uint8_t tabs[24 + 32] = { 0x02, 2, sizeof name1 - 1 };
	memcpy(tabs + 3, name1, sizeof name1 - 1);
	tabs[23] = sizeof name2 - 1;
	memcpy(tabs + 24, name2, sizeof name2 - 1);
	gsys_host_message(g, tabs, sizeof tabs, now_ms());
	gsys_host_message(l, tabs, sizeof tabs, now_ms());
	EXPECT("an app name kept whole (20 bytes)", !strcmp(g->names[0], "Приложение") && clean_cyrillic(g->names[0]));
	size_t name = strlen(g->names[1]);
	EXPECT("a cut app name ends at a whole letter", name > 0 && name <= GSYS_NAME_MAX && name != GSYS_NAME_MAX - 1 &&
	       clean_cyrillic(g->names[1]));
	/* Juno answers in Cyrillic: the panel keeps the letters (and draws them: the frames below). */
	size_t hl = sizeof hello - 1;
	uint8_t answer[5 + hl];
	answer[0] = 0x0D;
	answer[1] = 3;
	answer[2] = 0;
	answer[3] = 0;
	answer[4] = 1;
	memcpy(answer + 5, hello, hl);
	gsys_host_message(g, answer, sizeof answer, now_ms());
	gsys_host_message(l, answer, sizeof answer, now_ms());
	EXPECT("Juno's answer in Cyrillic: kept whole", g->juno == 3 && g->juno_n == 1 &&
	       !strcmp(g->juno_lines[0], hello) && l->juno_n == 1);
	for (int i = 0; i < 60; i++) { /* the panel and the Dashboard draw: no crash, no black lens */
		int64_t now = now_ms();
		frame(&lenses[MASTER], now);
		follow();
		frame(&lenses[SLAVE], now);
		usleep(GX_FRAME_MS * 1000);
	}
	int lit = 0;
	for (size_t i = 0; i < sizeof lenses[MASTER].fb; i++) {
		lit += lenses[MASTER].fb[i] != 0;
	}
	EXPECT("the lens is on, drawing it", lit > 0);
	shot("cyrillic");
	return bad ? 1 : 0;
}

int main(int argc, char **argv)
{
	if (argc > 1 && !strcmp(argv[1], "--check-cyrillic")) {
		setvbuf(stdout, NULL, _IOLBF, 0);
		return check_cyrillic();
	}
	if (argc > 1 && !strcmp(argv[1], "--check-home")) {
		setvbuf(stdout, NULL, _IOLBF, 0);
		return check_home();
	}
	if (argc > 1 && !strcmp(argv[1], "--check-paging")) {
		setvbuf(stdout, NULL, _IOLBF, 0);
		return check_paging();
	}
	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--emulator") && i + 1 < argc) {
			emu_port = atoi(argv[++i]);
		} else if (!strcmp(argv[i], "--emulator-log") && i + 1 < argc) {
			emu_log = argv[++i];
		}
	}
	load_page(argv[0]);
	signal(SIGPIPE, SIG_IGN);
	signal(SIGCHLD, SIG_IGN); /* the emulator's messengers reap themselves */
	setvbuf(stdout, NULL, _IOLBF, 0);
	int srv = socket(AF_INET, SOCK_STREAM, 0);
	int one = 1;
	setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
	struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(PORT)};
	a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	if (bind(srv, (struct sockaddr *)&a, sizeof a) || listen(srv, 16)) {
		perror("glyphsim: port 8341");
		return 1;
	}
	printf("glyphsim: glyphOS %s, both lenses in real time: http://127.0.0.1:%d\n", GLYPHOS_VERSION, PORT);
	fflush(stdout);

	boot_ms = now_ms();
	lens_init(&lenses[MASTER], MASTER);
	lens_init(&lenses[SLAVE], SLAVE);

	int hsrv = socket(AF_INET, SOCK_STREAM, 0);
	setsockopt(hsrv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
	struct sockaddr_in ha = {.sin_family = AF_INET, .sin_port = htons(HOST_PORT)};
	ha.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
	if (bind(hsrv, (struct sockaddr *)&ha, sizeof ha) || listen(hsrv, 2)) {
		perror("glyphsim: port 8342 (for the host)");
		return 1;
	}

	int64_t next = now_ms();
	for (;;) {
		int64_t now = now_ms();
		if (now >= next) {
			for (int l = 0; l < 2; l++) {
				act(gesture_tick(&lenses[l].bar, now), l);
			}
			frame(&lenses[MASTER], now);
			follow(); /* the master's refreshes, too */
			frame(&lenses[SLAVE], now);
			next += GX_FRAME_MS;
			if (next < now) {
				next = now + GX_FRAME_MS;
			}
		}
		fd_set rd;
		FD_ZERO(&rd);
		FD_SET(srv, &rd);
		FD_SET(hsrv, &rd);
		int maxfd = srv > hsrv ? srv : hsrv;
		if (host_fd >= 0) {
			FD_SET(host_fd, &rd);
			maxfd = host_fd > maxfd ? host_fd : maxfd;
		}
		int64_t wait = next - now_ms();
		struct timeval tv = {0, (suseconds_t)((wait > 0 ? wait : 0) * 1000)};
		if (select(maxfd + 1, &rd, NULL, NULL, &tv) > 0) {
			if (FD_ISSET(srv, &rd)) {
				int fd = accept(srv, NULL, NULL);
				if (fd >= 0) {
					serve(fd);
					close(fd);
				}
			}
			if (FD_ISSET(hsrv, &rd)) {
				int fd = accept(hsrv, NULL, NULL);
				if (fd >= 0) {
					if (host_fd >= 0) {
						close(host_fd);
					}
					host_fd = fd;
					host_len = 0;
					printf("host connected\n");
				}
			}
			if (host_fd >= 0 && FD_ISSET(host_fd, &rd)) {
				host_read();
			}
		}
	}
}
