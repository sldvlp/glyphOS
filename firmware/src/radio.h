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
/*
 * The microphone's pieces: sent now if Bluetooth has room and nothing is waiting before them,
 * else -EAGAIN (try again in a moment: the caller keeps the piece, nothing is lost here);
 * -ENOTCONN when no one listens.
 */
int radio_link_try(const uint8_t *data, uint16_t len);
/* While the microphone streams: ask the phone for a short connection interval (15 ms), more
 * room for the voice; afterwards the usual one again. */
void radio_fast(bool on);
/* The lens asleep and nothing going on: the arm may skip turns of the connection (see radio.c). */
void radio_rest(bool on);
/* How many turns it may skip now (0: none). */
uint16_t radio_latency(void);
/* The phone's connection interval now (1.25 ms units; 0: none). */
uint16_t radio_interval(void);
/* The right arm: pair with the phone that sent the last link message (for ANCS). */
void radio_pair_writer(void);

#endif
