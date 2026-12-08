/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * Renders a GlyphOS scene on the computer, frame by frame, exactly as the
 * glasses will: one raw 8-bit frame per 17 ms tick, for tools/film.py.
 *
 *   ./preview splash 3000 out.raw
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../core/gx_list.h"
#include "../shell/splash.h"

#define W 640
#define H 200

int main(int argc, char **argv)
{
	int ms = argc > 2 ? atoi(argv[2]) : 3000;
	const char *path = argc > 3 ? argv[3] : "out.raw";
	static uint8_t frame[W / 2 * H], levels[W * H];
	static struct gx_ctx ctx;
	gx_init(&ctx, W, H, NULL, 64 * 1024);
	if (glyphos_splash_present(&ctx) != 0) {
		fprintf(stderr, "splash: refused\n");
		return 1;
	}
	FILE *f = fopen(path, "wb");
	int frames = 0, last_moving = 0;
	for (int t = 0; t <= ms; t += GX_FRAME_MS) {
		bool moving = gx_frame(&ctx, t, frame);
		if (ctx.refused) {
			fprintf(stderr, "frame %d refused: %s\n", t, ctx.why);
			return 1;
		}
		for (int k = 0; k < W * H; k++) levels[k] = (k & 1) ? (frame[k >> 1] & 15) : (frame[k >> 1] >> 4);
		fwrite(levels, 1, sizeof levels, f);
		frames++;
		if (moving) {
			last_moving = t;
		}
	}
	fclose(f);
	printf("%d frames of %dx%d, still moving at %d ms, cache %u bytes\n", frames, W, H, last_moving,
	       gx_cache_bytes(&ctx));
	return 0;
}
