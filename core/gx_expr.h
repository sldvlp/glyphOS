/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - expression machine.
 *
 * The small programs a display list carries for its moving coordinates: a
 * typed stack of i32 and f32 values, at most 32 deep, at most 1024 bytes of
 * program. Wire-compatible with Glyph CFW (src/cfw/expr.ts), which follows
 * g2flash's patches/draw_expression.c; anything that goes wrong evaluates to 0.
 *
 * Build with -ffp-contract=off: every f32 operation is rounded on its own,
 * exactly as the reference does it, so a preview in Glyph is pixel-exact.
 */
#ifndef GX_EXPR_H_
#define GX_EXPR_H_

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define GX_EXPR_MAX_BYTES 1024
#define GX_EXPR_MAX_STACK 32

enum gx_op {
	GX_OP_PUSH_I32 = 1, GX_OP_PUSH_F32 = 2, GX_OP_DUP = 3, GX_OP_DROP = 4, GX_OP_SWAP = 5,
	GX_OP_IADD = 16, GX_OP_ISUB, GX_OP_IMUL, GX_OP_IDIV, GX_OP_IMOD, GX_OP_INEG, GX_OP_IMIN, GX_OP_IMAX,
	GX_OP_FADD = 32, GX_OP_FSUB, GX_OP_FMUL, GX_OP_FDIV, GX_OP_FNEG, GX_OP_FMIN, GX_OP_FMAX,
	GX_OP_I2F = 48, GX_OP_F2I = 49, GX_OP_TIME = 50, GX_OP_FADE = 51,
	GX_OP_LERP = 64, GX_OP_SMOOTHSTEP, GX_OP_EASE_IN_QUAD, GX_OP_EASE_OUT_QUAD, GX_OP_EASE_IN_OUT_QUAD,
	GX_OP_EASE_IN_CUBIC, GX_OP_EASE_OUT_CUBIC, GX_OP_EASE_IN_OUT_CUBIC,
};

struct gx_eval {
	int32_t value;
	/* A time() had not reached its maximum, or the fade was moving: draw another frame. */
	bool pending;
};

/*
 * Run a program. `elapsed_ms` is the time since the list was presented,
 * `fade` the screen's fade (1 = shown) and `fade_moving` whether it is moving.
 */
struct gx_eval gx_expr_eval(const uint8_t *program, size_t length, double elapsed_ms,
			    float fade, bool fade_moving);

/* Read one extended integer at *p (1 to 5 bytes). Returns false if malformed. */
bool gx_read_extended(const uint8_t **p, const uint8_t *end, bool is_signed, int64_t *out);

#endif /* GX_EXPR_H_ */
