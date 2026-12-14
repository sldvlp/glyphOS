/* glyphOS: the AW9320x driver's way in (only what touch.c needs). */
#ifndef AW9320X_GLYPH_H_
#define AW9320X_GLYPH_H_

#include <stdbool.h>
#include <stdint.h>

typedef int32_t (*aw9320x_i2c_w_t)(uint8_t *, uint32_t);
typedef int32_t (*aw9320x_i2c_r_t)(uint8_t *, uint8_t, uint8_t *, uint32_t);

/* the controller firmware this build carries (0x06000007), or 0: none built in (firmware/vendor/README.md) */
uint32_t aw9320x_glyph_version(void);
/* writes it into the controller; direct = without comparing the version first. 0 when it started. */
int aw9320x_glyph_repair(aw9320x_i2c_w_t w, aw9320x_i2c_r_t r, bool direct);

#endif
