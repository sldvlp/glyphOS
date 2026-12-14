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

#include <zephyr/linker/section_tags.h>

/*
 * The ring is in RAM that a restart leaves alone (.noinit), so what the arm logged before it
 * fell over is still there to read afterwards: the last lines before "*** Booting" are why. It
 * was plain RAM once, wiped at every start, and the one failure that mattered (1.0.0 falling
 * over mid-update) took two days to find because its last words were always gone. A power cut
 * loses it, and the mark says whether what is there is a log at all.
 */
#define RING 6144
#define MARK 0x4c4f4721u /* "LOG!" */
static __noinit struct {
	uint32_t mark, written, check; /* written: bytes ever; the ring holds the last RING of them */
	uint8_t ring[RING];
} kept;
static struct k_spinlock lock;

static bool looked; /* (plain RAM: false again at every start) */
static void debug_keep(void)
{
	if (looked) {
		return;
	}
	looked = true;
	if (kept.mark != MARK || kept.check != (kept.written ^ 0x5a5a5a5au)) {
		kept.mark = MARK;
		kept.written = 0;
		memset(kept.ring, 0, sizeof kept.ring);
	}
	kept.check = kept.written ^ 0x5a5a5a5au;
}

static int out(uint8_t *data, size_t len, void *ctx)
{
	ARG_UNUSED(ctx);
	k_spinlock_key_t key = k_spin_lock(&lock);
	debug_keep();
	for (size_t i = 0; i < len; i++) {
		kept.ring[kept.written++ % RING] = data[i];
	}
	kept.check = kept.written ^ 0x5a5a5a5au;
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
	debug_keep();
	uint32_t oldest = kept.written > RING ? kept.written - RING : 0;
	if (from < oldest) {
		from = oldest; /* what was older is gone */
	}
	size_t n = 0;
	while (from + n < kept.written && n < cap) {
		uint8_t c = kept.ring[(from + n) % RING];
		dst[n] = c == '\n' || c == '\r' || (c >= 0x20 && c < 0x7f) ? c : '?'; /* kept RAM may hold anything */
		n++;
	}
	*at = from;
	*total = kept.written;
	k_spin_unlock(&lock, key);
	return n;
}
