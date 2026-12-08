/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: what the firmware logs, kept in RAM, so that it can be
 * read over Bluetooth from glasses that have no serial port to read it from
 * (scripts/glasses.sh log). A Zephyr log backend writing into a ring.
 */
#include "debug.h"

#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log_backend.h>
#include <zephyr/logging/log_output.h>

#define RING 6144
static uint8_t ring[RING];
static uint32_t written; /* bytes ever written; the ring holds the last RING of them */
static struct k_spinlock lock;

static int out(uint8_t *data, size_t len, void *ctx)
{
	ARG_UNUSED(ctx);
	k_spinlock_key_t key = k_spin_lock(&lock);
	for (size_t i = 0; i < len; i++) {
		ring[written++ % RING] = data[i];
	}
	k_spin_unlock(&lock, key);
	return (int)len;
}

static uint8_t line[160];
LOG_OUTPUT_DEFINE(ring_output, out, line, sizeof line);

static void process(const struct log_backend *const backend, union log_msg_generic *msg)
{
	ARG_UNUSED(backend);
	log_output_msg_process(&ring_output, &msg->log, LOG_OUTPUT_FLAG_LEVEL | LOG_OUTPUT_FLAG_TIMESTAMP);
}

static void panic(const struct log_backend *const backend)
{
	ARG_UNUSED(backend);
}

static const struct log_backend_api api = {.process = process, .panic = panic};
LOG_BACKEND_DEFINE(glyphos_ring, api, true);

size_t debug_log_read(uint32_t from, uint8_t *dst, size_t cap, uint32_t *at, uint32_t *total)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	uint32_t oldest = written > RING ? written - RING : 0;
	if (from < oldest) {
		from = oldest; /* what was older is gone */
	}
	size_t n = 0;
	while (from + n < written && n < cap) {
		dst[n] = ring[(from + n) % RING];
		n++;
	}
	*at = from;
	*total = written;
	k_spin_unlock(&lock, key);
	return n;
}
