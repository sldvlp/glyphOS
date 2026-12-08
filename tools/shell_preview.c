/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * The shell on the computer: a scripted session (look up, tap, tap...) played
 * frame by frame exactly as the glasses draw it, for tools/film.py.
 *
 *   ./shell_preview out.raw
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../core/gx_list.h"
#include "../shell/fonts.h"
#include "../shell/shell.h"

#define W 640
#define H 200

static uint32_t fake_now(void) { return 1796738700u; } /* 2026-12-08 14:05 */
static int fake_battery(void) { return 87; }
static bool fake_phone(void) { return true; }
static bool fake_right(void) { return true; }
static void fake_stats(struct glyphos_stats *st)
{
	*st = (struct glyphos_stats){.uptime_s = 7380, .frames = 412, .frame_us = 4200, .heap_free = 61 * 1024,
				     .libc_free = -1, .link_messages = 128, .heap_size = 128 * 1024};
}

int main(int argc, char **argv)
{
	const char *path = argc > 1 ? argv[1] : "shell.raw";
	static uint8_t frame[W / 2 * H], levels[W * H];
	static struct gx_ctx ctx;
	gx_init(&ctx, W, H, NULL, 64 * 1024);
	static const struct glyphos_sys sys = {fake_now, fake_battery, fake_phone, fake_right,
					       &glyphos_font_text, &glyphos_font_digits, fake_stats};
	shell_init(&ctx, &sys);
	/* What a host would send: an event, notifications, stocks, news. */
	static struct glyphos_dash dash = {
		.count = {2, 2, 3, 1},
		.total = {2, 3, 3, 1},
		.line = {{"10:30|Standup with the team", "14:00|Dentist"},
			 {"WhatsApp|Giada: compro il latte?", "Mail|GitHub: your PR was merged"},
			 {"AAPL|231.40|+1.2%", "NVDA|142.10|-0.8%", "FTSEMIB|34210|+0.3%"},
			 {"ANSA|Neve in arrivo al nord, allerta gialla in Lombardia"}},
	};
	shell_set_dash(&dash);

	/* The script: when, and what happens. */
	struct { int at; int what; } script[] = {
		{0, 0}, {2200, 1}, {2650, 2}, {4400, 1}, {6400, -1},
	};
	FILE *f = fopen(path, "wb");
	int presented = 0, frames = 0, worst = 0;
	size_t step = 0;
	for (int t = 0; t < 6400; t += GX_FRAME_MS) {
		while (step < sizeof script / sizeof *script && script[step].at <= t) {
			bool p = script[step].what == 0 ? shell_enter(0)
				 : script[step].what == 1 ? shell_turn(shell_page() + 1, 1)
				 : script[step].what == 2 ? (shell_wants_tick() && shell_tick()) : false;
			if (p) {
				presented = script[step].at;
				printf("at %5d ms: list of %u bytes (of %u)\n", script[step].at, shell_list_bytes(),
				       shell_list_capacity());
				if ((int)shell_list_bytes() > worst) worst = (int)shell_list_bytes();
			} else if (script[step].what >= 0) {
				printf("at %5d ms: NOT PRESENTED (list too big?)\n", script[step].at);
			}
			step++;
		}
		gx_frame(&ctx, t - presented, frame);
		if (ctx.refused) {
			printf("frame at %d refused: %s\n", t, ctx.why);
			return 1;
		}
		for (int k = 0; k < W * H; k++) levels[k] = (k & 1) ? (frame[k >> 1] & 15) : (frame[k >> 1] >> 4);
		fwrite(levels, 1, sizeof levels, f);
		frames++;
	}
	fclose(f);
	printf("%d frames, largest list %d bytes\n", frames, worst);
	return 0;
}
