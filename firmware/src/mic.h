/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the microphone (PDM, the right arm), to the host as
 * AUDIO events (shell/link_v2.h): 16 kHz, IMA ADPCM, 20 ms a message.
 */
#ifndef GLYPHOS_MIC_H_
#define GLYPHOS_MIC_H_
#include <stdbool.h>
#include <stdint.h>

int mic_init(void);
void mic_listen(bool on);
/*
 * A finger on a touch bar (either arm): the microphone starts recording, nothing sent; held long
 * enough (Juno, mic_listen), what it recorded since the touch goes first, so the words said
 * before the long press (0.55 s) are not lost. Lifted without that: thrown away.
 */
void mic_prime(bool on);
bool mic_on(void);
/* The voice the microphone hears now, 0-255 (Juno's bars with no phone). */
uint8_t mic_level(void);
/* Pieces of sound lost since the microphone was last turned on. */
uint32_t mic_dropped(void);

#endif
