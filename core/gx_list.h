/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * GlyphOS - display lists and the resource cache.
 *
 * The glasses keep images and display lists as resources; a root list composes
 * each frame over the screen buffer, and is redrawn for as long as any of its
 * expressions is still moving. Wire-compatible with Glyph CFW (src/cfw/list.ts,
 * glasses.ts) and g2flash's patches/display_list.c, so anything Glyph builds
 * for the G2's custom firmware draws the same here.
 *
 * Pixels are gray levels 0..15, packed two to a byte, high nibble first, each
 * row starting on a byte: the panel's format, and the image resources' format.
 */
#ifndef GX_LIST_H_
#define GX_LIST_H_

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define GX_SCREEN 65535u  /* resource id: the screen buffer */
#define GX_CURRENT 65534u /* resource id: what this list has drawn */

/* Resource slots. 512 is the protocol's number; a build that only shows its own screens can keep fewer. */
#ifndef GX_MAX_RESOURCES
#define GX_MAX_RESOURCES 512
#endif
#define GX_MAX_RESOURCE_BYTES 65536
#define GX_MAX_CALLS 4096
#define GX_MAX_DEPTH 8
#define GX_FRAME_MS 17 /* 60 frames a second at most: more would not show on the lens */
#define GX_MAX_WIDTH 640

enum gx_draw {
	GX_DRAW_BOUNDING_BOX = 1, GX_DRAW_RECT_COPY = 2, GX_DRAW_STOCK_FONT_STRING = 3,
	GX_DRAW_IMAGE = 4, GX_DRAW_TEXT = 5, GX_DRAW_REMAP_COLORS = 6, GX_DRAW_DISPLAY_LIST = 7,
	GX_DRAW_ROUNDED_RECT = 8, GX_DRAW_CLEAR = 9, GX_DRAW_LINE = 10,
};

enum gx_flag { GX_FLAG_RESOURCE_TARGET = 1, GX_FLAG_DEPTH = 2, GX_FLAG_CLIP = 4, GX_FLAG_CLIP_ANIMATED = 8 };

enum gx_res_type { GX_RES_IMAGE = 0, GX_RES_FONT = 1, GX_RES_DISPLAY_LIST = 2, GX_RES_LARGE = 4, GX_RES_RLE = 8 };

/* Message types of the draw protocol. */
enum gx_msg { GX_MSG_UPLOAD = 21, GX_MSG_EVICT = 22, GX_MSG_DRAW_SCREEN = 26, GX_MSG_SET_ROOT = 27, GX_MSG_PRESENT = 28 };

struct gx_resource {
	uint8_t *data;    /* as uploaded */
	uint32_t length;
	uint8_t *pixels;  /* an image's packed pixels, inside `data` (drawing into it changes it) */
	uint16_t width, height;
	bool borrowed;    /* `data` belongs to the caller (in flash, say): never freed, never drawn into */
};

struct gx_partial {
	uint8_t *data;
	uint32_t total;
};

struct gx_ctx {
	uint16_t width, height;     /* the canvas */
	uint8_t *screen;            /* the screen buffer, packed; may be NULL (then it is black) */
	uint32_t cache_limit;       /* bytes the resources may take, with a 16-byte header each */
	uint16_t root;              /* root list, or GX_SCREEN for none */
	struct gx_resource res[GX_MAX_RESOURCES + 1]; /* the last one: a type-26 draw */
	struct gx_partial partial[GX_MAX_RESOURCES];
	/* While drawing */
	int calls;
	bool pending;
	bool refused;
	const char *why;
	double elapsed;
	float fade;
	bool fade_moving;
	int lens;                   /* 0 left, 1 right: which way stereo depth shifts */
};

/* Memory, so the firmware can give its own heap. */
void *gx_alloc(size_t size);
void gx_free(void *p);

/* `screen` is ((width + 1) / 2) * height bytes owned by the caller, or NULL. */
void gx_init(struct gx_ctx *c, uint16_t width, uint16_t height, uint8_t *screen, uint32_t cache_limit);
void gx_reset(struct gx_ctx *c);

/* Keep a resource (a copy is taken). Returns false if refused. */
bool gx_upload(struct gx_ctx *c, uint16_t id, const uint8_t *data, uint32_t length);
/*
 * Keep a resource without copying it: `data` must outlive the context and is
 * never written (an image kept this way cannot be drawn into). For art in flash.
 */
bool gx_upload_ref(struct gx_ctx *c, uint16_t id, const uint8_t *data, uint32_t length);
/* Keep packed pixels without a resource header (a font's glyph, say) as a read-only image. */
bool gx_upload_pixels_ref(struct gx_ctx *c, uint16_t id, const uint8_t *pixels, uint16_t w, uint16_t h);
void gx_evict(struct gx_ctx *c, uint16_t id);
uint32_t gx_cache_bytes(const struct gx_ctx *c);

/* Apply one protocol message (21, 22, 26, 27, 28). Returns false if refused. */
bool gx_apply(struct gx_ctx *c, const uint8_t *msg, size_t length);

/*
 * Draw the frame `elapsed_ms` after the root list was presented into `out`
 * (packed, ((width + 1) / 2) * height bytes). Returns true if something is still moving, so another
 * frame is due GX_FRAME_MS later. If the list is refused the screen buffer is
 * shown and c->refused / c->why say so.
 */
bool gx_frame(struct gx_ctx *c, double elapsed_ms, uint8_t *out);

#endif /* GX_LIST_H_ */
