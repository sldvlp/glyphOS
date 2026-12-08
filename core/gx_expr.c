/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - expression machine. See gx_expr.h.
 */
#include "gx_expr.h"

#include <math.h>
#include <string.h>


bool gx_read_extended(const uint8_t **p, const uint8_t *end, bool is_signed, int64_t *out)
{
	if (*p >= end) {
		return false;
	}
	uint8_t first = *(*p)++;
	int size = first < 0x80 ? 1 : first < 0xc0 ? 2 : first < 0xe0 ? 3 : first < 0xf0 ? 4
		 : first == 0xf0 ? 5 : 0;
	if (size == 0) {
		return false;
	}
	uint32_t value = size == 5 ? 0 : (uint32_t)(first & ((1u << (8 - size)) - 1));
	for (int i = 1; i < size; i++) {
		if (*p >= end) {
			return false;
		}
		value = (value << 8) | *(*p)++;
	}
	static const int bits_for[] = {7, 14, 21, 28, 32};
	int bits = bits_for[size - 1];
	int64_t v = value;
	if (is_signed) {
		if (bits < 32 && (value & (1u << (bits - 1)))) {
			v -= (int64_t)1 << bits;
		} else if (bits == 32) {
			v = (int32_t)value;
		}
	}
	*out = v;
	return true;
}

static float read_f32(const uint8_t *p)
{
	uint32_t u = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
	float f;
	memcpy(&f, &u, sizeof f);
	return f;
}

struct slot {
	bool is_float;
	int32_t i;
	float f;
};

static bool in_i32_range(float a)
{
	return isfinite(a) && (double)a >= -2147483648.0 && (double)a < 2147483648.0;
}

struct gx_eval gx_expr_eval(const uint8_t *program, size_t length, double elapsed_ms,
			    float fade, bool fade_moving)
{
	const struct gx_eval zero = {0, false};
	if (length > GX_EXPR_MAX_BYTES) {
		return zero;
	}
	struct slot st[GX_EXPR_MAX_STACK];
	int n = 0;
	bool pending = false;
	const uint8_t *p = program, *end = program + length;

	while (p < end) {
		uint8_t op = *p++;
		struct slot r = {false, 0, 0.0f};

		if (op == GX_OP_PUSH_I32) {
			int64_t v;
			if (!gx_read_extended(&p, end, true, &v)) {
				return zero;
			}
			r.i = (int32_t)v;
		} else if (op == GX_OP_PUSH_F32) {
			if (end - p < 4) {
				return zero;
			}
			r.is_float = true;
			r.f = read_f32(p);
			p += 4;
		} else if (op == GX_OP_DUP) {
			if (n == 0) {
				return zero;
			}
			r = st[n - 1];
		} else if (op == GX_OP_DROP) {
			if (n == 0) {
				return zero;
			}
			n--;
			continue;
		} else if (op == GX_OP_SWAP) {
			if (n < 2) {
				return zero;
			}
			struct slot t = st[n - 1];
			st[n - 1] = st[n - 2];
			st[n - 2] = t;
			continue;
		} else if (op >= GX_OP_IADD && op <= GX_OP_IMAX) {
			if (n == 0 || st[n - 1].is_float) {
				return zero;
			}
			int32_t b = st[--n].i;
			if (op == GX_OP_INEG) {
				r.i = (int32_t)(0u - (uint32_t)b);
			} else {
				if (n == 0 || st[n - 1].is_float) {
					return zero;
				}
				int32_t a = st[--n].i;
				switch (op) {
				case GX_OP_IADD: r.i = (int32_t)((uint32_t)a + (uint32_t)b); break;
				case GX_OP_ISUB: r.i = (int32_t)((uint32_t)a - (uint32_t)b); break;
				case GX_OP_IMUL: r.i = (int32_t)((uint32_t)a * (uint32_t)b); break;
				case GX_OP_IDIV:
				case GX_OP_IMOD:
					if (b == 0) {
						return zero;
					}
					if (a == INT32_MIN && b == -1) {
						r.i = op == GX_OP_IDIV ? a : 0;
					} else {
						r.i = op == GX_OP_IDIV ? a / b : a % b;
					}
					break;
				case GX_OP_IMIN: r.i = a < b ? a : b; break;
				default: r.i = a > b ? a : b; break;
				}
			}
		} else if (op >= GX_OP_FADD && op <= GX_OP_FMAX) {
			if (n == 0 || !st[n - 1].is_float) {
				return zero;
			}
			float b = st[--n].f;
			r.is_float = true;
			if (op == GX_OP_FNEG) {
				r.f = -b;
			} else {
				if (n == 0 || !st[n - 1].is_float) {
					return zero;
				}
				float a = st[--n].f;
				switch (op) {
				case GX_OP_FADD: r.f = a + b; break;
				case GX_OP_FSUB: r.f = a - b; break;
				case GX_OP_FMUL: r.f = a * b; break;
				case GX_OP_FDIV:
					if (b == 0.0f) {
						return zero;
					}
					r.f = a / b;
					break;
				case GX_OP_FMIN: r.f = a < b ? a : b; break;
				default: r.f = a > b ? a : b; break;
				}
			}
		} else if (op == GX_OP_I2F || op == GX_OP_F2I || op == GX_OP_TIME) {
			if (n == 0 || st[n - 1].is_float != (op == GX_OP_F2I)) {
				return zero;
			}
			struct slot a = st[--n];
			if (op == GX_OP_I2F) {
				r.is_float = true;
				r.f = (float)a.i;
			} else if (op == GX_OP_F2I) {
				if (!in_i32_range(a.f)) {
					return zero;
				}
				r.i = (int32_t)a.f; /* truncates toward zero */
			} else {
				if (a.i < 0) {
					return zero;
				}
				double now = floor(elapsed_ms);
				if (now < 0) {
					now = 0;
				}
				r.i = now < (double)a.i ? (int32_t)now : a.i;
				if (r.i != a.i) {
					pending = true;
				}
			}
		} else if (op == GX_OP_FADE) {
			r.is_float = true;
			r.f = fade;
			if (fade_moving) {
				pending = true;
			}
		} else if (op == GX_OP_LERP) {
			if (n < 3 || !st[n - 1].is_float || !st[n - 2].is_float || !st[n - 3].is_float) {
				return zero;
			}
			float t = st[n - 1].f, b = st[n - 2].f, a = st[n - 3].f;
			n -= 3;
			float d = b - a;
			float m = d * t;
			r.is_float = true;
			r.f = a + m;
		} else if (op >= GX_OP_SMOOTHSTEP && op <= GX_OP_EASE_IN_OUT_CUBIC) {
			if (n == 0 || !st[n - 1].is_float) {
				return zero;
			}
			float t = st[--n].f;
			t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
			float u = 1.0f - t;
			float x, y;
			r.is_float = true;
			switch (op) {
			case GX_OP_SMOOTHSTEP: x = t * t; y = 2.0f * t; y = 3.0f - y; r.f = x * y; break;
			case GX_OP_EASE_IN_QUAD: r.f = t * t; break;
			case GX_OP_EASE_OUT_QUAD: x = u * u; r.f = 1.0f - x; break;
			case GX_OP_EASE_IN_OUT_QUAD:
				if (t < 0.5f) {
					x = 2.0f * t; r.f = x * t;
				} else {
					x = 2.0f * u; x = x * u; r.f = 1.0f - x;
				}
				break;
			case GX_OP_EASE_IN_CUBIC: x = t * t; r.f = x * t; break;
			case GX_OP_EASE_OUT_CUBIC: x = u * u; x = x * u; r.f = 1.0f - x; break;
			default:
				if (t < 0.5f) {
					x = 4.0f * t; x = x * t; r.f = x * t;
				} else {
					x = 4.0f * u; x = x * u; x = x * u; r.f = 1.0f - x;
				}
				break;
			}
		} else {
			return zero;
		}
		if (n == GX_EXPR_MAX_STACK || (r.is_float && !isfinite(r.f))) {
			return zero;
		}
		st[n++] = r;
	}
	if (n == 0) {
		return zero;
	}
	struct gx_eval out = {0, pending};
	if (st[n - 1].is_float) {
		if (!in_i32_range(st[n - 1].f)) {
			return zero;
		}
		out.value = (int32_t)st[n - 1].f;
	} else {
		out.value = st[n - 1].i;
	}
	return out;
}
