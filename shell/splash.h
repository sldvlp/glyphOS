/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef GLYPHOS_SPLASH_H_
#define GLYPHOS_SPLASH_H_

struct gx_ctx;

/* Uploads the boot splash and makes it the root list. Time starts at the next frame 0. */
int glyphos_splash_present(struct gx_ctx *c);

#endif
