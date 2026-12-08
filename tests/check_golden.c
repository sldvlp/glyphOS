/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * Replays golden data made by golden.ts (Glyph CFW's own code) through the
 * GlyphOS core and checks every value and every frame.
 *
 *   ./check_golden golden.bin
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../core/gx_expr.h"
#include "../core/gx_list.h"

static const uint8_t *p, *end;

static uint8_t u8(void) { if (p >= end) { fprintf(stderr, "truncated golden\n"); exit(2); } return *p++; }
static uint16_t u16(void) { uint16_t a = u8(); return (uint16_t)(a | (u8() << 8)); }
static uint32_t u32(void) { uint32_t a = u16(); return a | ((uint32_t)u16() << 16); }
static double f64(void) { uint8_t b[8]; for (int i = 0; i < 8; i++) b[i] = u8(); double d; memcpy(&d, b, 8); return d; }

static void fnv(const uint8_t *lv, size_t n, uint32_t *h1, uint32_t *h2)
{
	uint32_t a = 0x811c9dc5u, b = 0x01000193u;
	for (size_t i = 0; i < n; i++) {
		a = (a ^ lv[i]) * 0x01000193u;
		b = (b ^ lv[i] ^ (uint32_t)(i & 0xff)) * 0x01000193u;
	}
	*h1 = a;
	*h2 = b;
}

int main(int argc, char **argv)
{
	FILE *f = fopen(argc > 1 ? argv[1] : "golden.bin", "rb");
	if (!f) { perror("golden"); return 2; }
	fseek(f, 0, SEEK_END);
	long size = ftell(f);
	fseek(f, 0, SEEK_SET);
	uint8_t *buf = malloc((size_t)size);
	if (fread(buf, 1, (size_t)size, f) != (size_t)size) { return 2; }
	fclose(f);
	p = buf;
	end = buf + size;

	static uint8_t screen[320 * 480], frame[320 * 480], levels[640 * 480];
	static struct gx_ctx ctx;
	int exprs = 0, expr_fail = 0, scenes = 0, frames = 0, frame_fail = 0, refused = 0, moving = 0;

	while (p < end) {
		uint8_t tag = u8();
		if (tag == 0x45) {
			uint16_t len = u16();
			const uint8_t *prog = p;
			p += len;
			int n = u8();
			for (int i = 0; i < n; i++) {
				double t = f64();
				int32_t want = (int32_t)u32();
				int pend = u8();
				struct gx_eval e = gx_expr_eval(prog, len, t, 0.5f, true);
				if (e.value != want || (int)e.pending != pend) {
					if (expr_fail < 10) {
						printf("EXPR FAIL #%d t=%.1f want %d/%d got %d/%d  prog:", exprs, t, want, pend, e.value, e.pending);
						for (int k = 0; k < len && k < 48; k++) printf(" %02x", prog[k]);
						printf("\n");
					}
					expr_fail++;
				}
			}
			exprs++;
		} else if (tag == 0x53) {
			gx_init(&ctx, 640, 480, screen, 320 * 1024);
			int nm = u16();
			for (int i = 0; i < nm; i++) {
				uint32_t len = u32();
				gx_apply(&ctx, p, len);
				p += len;
			}
			int nt = u8();
			for (int i = 0; i < nt; i++) {
				double t = f64();
				int want_moving = u8(), want_refused = u8();
				uint32_t w1 = u32(), w2 = u32();
				bool mv = gx_frame(&ctx, t, frame);
				uint32_t h1, h2;
				for (int k = 0; k < 640 * 480; k++) levels[k] = (k & 1) ? (frame[k >> 1] & 15) : (frame[k >> 1] >> 4);
				fnv(levels, sizeof levels, &h1, &h2);
				refused += want_refused;
				moving += want_moving;
				if (h1 != w1 || h2 != w2 || (int)mv != want_moving || (int)ctx.refused != want_refused) {
					if (frame_fail < 10) {
						printf("FRAME FAIL scene %d t=%.1f: moving %d/%d refused %d/%d (%s) hash %s\n",
						       scenes, t, mv, want_moving, ctx.refused, want_refused,
						       ctx.why ? ctx.why : "-", (h1 == w1 && h2 == w2) ? "ok" : "DIFF");
					}
					frame_fail++;
				}
				frames++;
			}
			gx_reset(&ctx);
			scenes++;
		} else {
			fprintf(stderr, "bad tag %02x\n", tag);
			return 2;
		}
	}
	printf("expressions: %d programs, %d mismatches\n", exprs, expr_fail);
	printf("scenes:      %d scenes, %d frames (%d moving, %d refused), %d mismatches\n",
	       scenes, frames, moving, refused, frame_fail);
	return (expr_fail || frame_fail) ? 1 : 0;
}
