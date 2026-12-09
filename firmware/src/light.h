/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS on the G1: the ambient light sensor (TI OPT3007, I2C1 0x45), for automatic brightness. */
#ifndef GLYPHOS_LIGHT_H_
#define GLYPHOS_LIGHT_H_
#include <stdint.h>

int light_init(void);
/* The light, in lux (0.01 lux steps rounded), or -1. */
int light_lux(void);
/* Even's curve: lux to a brightness level 0..42. */
uint8_t light_level(int lux);

#endif
