/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: Bluetooth. The arm advertises as "glyphOS R" or
 * "glyphOS L" and offers two services: MCUmgr's SMP (firmware updates, from
 * the nRF Connect app or `mcumgr`) and the glyphOS link (link.h).
 */
#ifndef GLYPHOS_RADIO_H_
#define GLYPHOS_RADIO_H_
#include <stdbool.h>
#include <stdint.h>

int radio_init(void);

/* A phone (or anything) is connected. */
bool radio_connected(void);

/* Sends a link reply to whoever subscribed to it. */
void radio_link_send(const uint8_t *data, uint16_t len);
/* The right arm: pair with the phone that sent the last link message (for ANCS). */
void radio_pair_writer(void);

#endif
