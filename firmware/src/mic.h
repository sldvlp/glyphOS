/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the microphone (PDM, the right arm), to the host as
 * AUDIO events (shell/link_v2.h): 16 kHz, IMA ADPCM, 20 ms a message.
 */
#ifndef GLYPHOS_MIC_H_
#define GLYPHOS_MIC_H_
#include <stdbool.h>

int mic_init(void);
void mic_listen(bool on);
bool mic_on(void);

#endif
