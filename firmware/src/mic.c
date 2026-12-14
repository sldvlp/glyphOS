/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "mic.h"

#include <math.h>
#include <string.h>
#include <hal/nrf_pdm.h>
#include <zephyr/audio/dmic.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>

#include "link.h"
#include "link_v2.h"
#include "radio.h"

LOG_MODULE_REGISTER(mic, LOG_LEVEL_INF);

#define RATE 16000
#define SAMPLES 320 /* 20 ms */
#define BLOCK_BYTES (SAMPLES * 2)
/* Even's firmware: +12 dB (0.5 dB steps, 0x28 is 0 dB). */
#define GAIN 0x40

/*
 * The driver's blocks: made afresh each time the microphone starts (start). The PDM driver can keep
 * a block when it is stopped (one in flight); stop after stop, the slab ran dry, and the
 * microphone gave a few pieces (0.1 s) and then nothing, until the glasses were restarted.
 */
#define BLOCKS 8
static char __aligned(4) block_buf[BLOCKS * BLOCK_BYTES];
static struct k_mem_slab blocks;

/*
 * The microphone never waits for Bluetooth: if it did, the PDM driver would run out of blocks
 * and stop for good (that was the "too short"). The encoded pieces wait here, 1.3 s of them,
 * and a thread of their own sends them; when Bluetooth is slower still, the oldest go.
 */
#define PIECE (2 + 4 + SAMPLES / 2)
struct piece {
	uint8_t len;
	bool live; /* recorded while Juno (or an app) listened: always sent, even after it stopped */
	uint8_t data[PIECE];
};
/*
 * 1.3 s of sound waiting for Bluetooth. It was tried at 128 pieces (2.6 s), which is 10 KB more
 * of static RAM and took the arm to 88.85% of what it has; a left arm then would not come up at
 * all. Not worth it: at a 15 ms connection the queue hardly fills in the first place.
 */
K_MSGQ_DEFINE(pieces, sizeof(struct piece), 64, 4);
static uint32_t dropped, waited;

static const struct device *const dmic = DEVICE_DT_GET(DT_NODELABEL(pdm0));
static atomic_t want, primed, level;
static bool running, ready;
static K_SEM_DEFINE(wake, 0, 1);

/* ── IMA ADPCM: 4 bits a sample ─────────────────────────────────────────── */

static const int16_t steps[89] = {
	7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66,
	73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408,
	449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
	2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630,
	9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767};
static const int8_t index_move[16] = {-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8};

struct adpcm {
	int predictor;
	int index;
};

static uint8_t adpcm_sample(struct adpcm *st, int16_t sample)
{
	int step = steps[st->index], diff = sample - st->predictor, code = 0;
	if (diff < 0) {
		code = 8;
		diff = -diff;
	}
	int delta = step >> 3;
	if (diff >= step) { code |= 4; diff -= step; delta += step; }
	step >>= 1;
	if (diff >= step) { code |= 2; diff -= step; delta += step; }
	step >>= 1;
	if (diff >= step) { code |= 1; delta += step; }
	st->predictor += (code & 8) ? -delta : delta;
	st->predictor = st->predictor > 32767 ? 32767 : st->predictor < -32768 ? -32768 : st->predictor;
	st->index += index_move[code];
	st->index = st->index < 0 ? 0 : st->index > 88 ? 88 : st->index;
	return (uint8_t)code;
}

/* ── capture ──────────────────────────────────────────────────────────────── */

static int start(void)
{
	struct pcm_stream_cfg stream = {
		.pcm_rate = RATE,
		.pcm_width = 16,
		.block_size = BLOCK_BYTES,
		.mem_slab = &blocks,
	};
	struct dmic_cfg cfg = {
		.io = {
			.min_pdm_clk_freq = 1000000,
			.max_pdm_clk_freq = 3500000,
			.min_pdm_clk_dc = 40,
			.max_pdm_clk_dc = 60,
		},
		.streams = &stream,
		.channel = {.req_num_streams = 1, .req_num_chan = 1},
	};
	cfg.channel.req_chan_map_lo = dmic_build_channel_map(0, 0, PDM_CHAN_LEFT);
	/* Stopped, the driver holds none of them: all eight back, whatever an earlier stop kept. */
	uint32_t free_before = k_mem_slab_num_free_get(&blocks);
	k_mem_slab_init(&blocks, block_buf, BLOCK_BYTES, BLOCKS);
	if (free_before != BLOCKS && free_before != 0) {
		LOG_WRN("microphone: %u of %u blocks were lost at the last stop (made anew)", BLOCKS - free_before, BLOCKS);
	}
	int err = dmic_configure(dmic, &cfg);
	if (!err) {
		nrf_pdm_gain_set(NRF_PDM0, GAIN, GAIN); /* the driver always sets 0 dB */
		err = dmic_trigger(dmic, DMIC_TRIGGER_START);
	}
	return err;
}

static void stop_pdm(void)
{
	dmic_trigger(dmic, DMIC_TRIGGER_STOP);
	k_msleep(30);
	void *buf;
	size_t size;
	while (!dmic_read(dmic, 0, &buf, &size, 0)) {
		k_mem_slab_free(&blocks, buf); /* what was left in the driver's queue */
	}
}

static void run(void *a, void *b, void *c)
{
	struct piece p = {.data = {GLYPHOS_LINK_EVENT, L2_AUDIO}};
	uint8_t seq = 0;
	struct adpcm st = {0};
	int misses = 0;
	bool fast = false; /* the phone's connection asked quicker (radio_fast), from this thread only */
	for (;;) {
		if (atomic_get(&want) != fast) {
			fast = !fast;
			radio_fast(fast);
		}
		if (!atomic_get(&want) && !atomic_get(&primed)) {
			if (running) {
				stop_pdm();
				running = false;
				if (dropped || waited) {
					LOG_INF("microphone off (%u pieces dropped, %u waits)", dropped, waited);
				}
			}
			k_sem_take(&wake, K_FOREVER);
			continue;
		}
		if (!running) {
			int err = start();
			if (err) {
				LOG_ERR("microphone: %d", err);
				atomic_set(&want, 0);
				continue;
			}
			running = true;
			misses = 0;
			dropped = 0;
			waited = 0;
			st = (struct adpcm){0};
			LOG_DBG("microphone on");
		}
		void *buf;
		size_t size;
		if (dmic_read(dmic, 0, &buf, &size, 100)) {
			if (++misses >= 2 && (atomic_get(&want) || atomic_get(&primed))) {
				/* The driver stopped (it had no block): start it again. */
				LOG_WRN("microphone stalled, restarting");
				stop_pdm();
				running = false;
			}
			continue;
		}
		misses = 0;
		const int16_t *pcm = buf;
		size_t n = size / 2 > SAMPLES ? SAMPLES : size / 2;
		p.data[2] = seq++;
		p.data[3] = (uint8_t)(st.predictor & 0xff);
		p.data[4] = (uint8_t)((uint16_t)st.predictor >> 8);
		p.data[5] = (uint8_t)st.index;
		uint8_t *out = p.data + 6;
		for (size_t i = 0; i + 1 < n; i += 2) {
			uint8_t lo = adpcm_sample(&st, pcm[i]), hi = adpcm_sample(&st, pcm[i + 1]);
			*out++ = (uint8_t)(lo | hi << 4);
		}
		/* How loud, as the ear hears it (as the app reckons it): Juno's bars with no phone. */
		{
			uint64_t sum = 0;
			for (size_t i = 0; i < n; i++) {
				sum += (int32_t)pcm[i] * pcm[i];
			}
			float rms = sqrtf((float)sum / (float)(n ? n : 1));
			rms = rms > 8000.0f ? 8000.0f : rms; /* the app's scale (audio.ts, level) */
			float db = 20.0f * log10f(rms + 1.0f);
			float l = (db - 42.0f) / 30.0f;
			int v = (int)(255.0f * (l < 0 ? 0 : l > 1 ? 1 : l));
			int was = (int)atomic_get(&level);
			atomic_set(&level, v > was ? v : was * 4 / 5);
		}
		k_mem_slab_free(&blocks, buf);
		p.len = (uint8_t)(out - p.data);
		p.live = atomic_get(&want);
		while (k_msgq_put(&pieces, &p, K_NO_WAIT)) {
			struct piece old;
			k_msgq_get(&pieces, &old, K_NO_WAIT);
			dropped++;
		}
	}
}

/*
 * Each piece waits for Bluetooth to have room (it used to be thrown away when the radio's
 * buffers were busy: words went missing, "ciao juno come va" arrived as "ciao"). Meanwhile the
 * capture goes on into the queue above (1.3 s of it); only if Bluetooth stalls longer than
 * that do pieces go, the oldest first, counted.
 */
static void send_run(void *a, void *b, void *c)
{
	struct piece p;
	for (;;) {
		k_msgq_get(&pieces, &p, K_FOREVER);
		/*
		 * Recorded ahead (a finger on the bar): kept until Juno listens, or thrown away. Recorded
		 * while listening: sent even once the microphone was closed (the end of the sentence,
		 * still waiting for Bluetooth, used to be thrown away: "…a Como" lost).
		 */
		if (!p.live) {
			while (!atomic_get(&want) && atomic_get(&primed)) {
				k_msleep(5);
			}
			if (!atomic_get(&want)) {
				continue;
			}
		}
		for (int tries = 0;; tries++) {
			int err = radio_link_try(p.data, p.len);
			if (err != -EAGAIN || tries >= 250) { /* sent, no one listening, or 1 s stuck */
				if (err == -EAGAIN) {
					dropped++;
				}
				break;
			}
			waited++;
			k_msleep(4);
		}
	}
}

K_THREAD_STACK_DEFINE(send_stack, 1536);
static struct k_thread send_thread;
K_THREAD_STACK_DEFINE(mic_stack, 1536);
static struct k_thread thread;

static void unprime(struct k_work *w)
{
	ARG_UNUSED(w);
	if (atomic_set(&primed, 0)) {
		LOG_INF("microphone: primed for 4 s and no Juno: off");
		k_sem_give(&wake);
	}
}
static K_WORK_DELAYABLE_DEFINE(unprime_work, unprime);

int mic_init(void)
{
	if (!device_is_ready(dmic)) {
		return -ENODEV;
	}
	ready = true;
	/*
	 * Above the screen's thread (6): while something moves on the lens (Juno's bars) that one
	 * draws frame after frame without stopping, and at 7 and 8 the microphone got the processor
	 * once every two seconds or so: one piece of 20 ms each time, the driver stalling in between
	 * (a 9 s sentence reached the phone as 3 pieces, none lost). Their work is little: 20 ms of
	 * sound packed, then handed to Bluetooth.
	 */
	k_thread_create(&thread, mic_stack, K_THREAD_STACK_SIZEOF(mic_stack), run, NULL, NULL, NULL, 4, 0, K_NO_WAIT);
	k_thread_name_set(&thread, "mic");
	k_thread_create(&send_thread, send_stack, K_THREAD_STACK_SIZEOF(send_stack), send_run, NULL, NULL, NULL, 5, 0, K_NO_WAIT);
	k_thread_name_set(&send_thread, "mic send");
	return 0;
}

void mic_listen(bool on)
{
	if (!ready) {
		return;
	}
	atomic_set(&want, on);
	k_sem_give(&wake);
}

void mic_prime(bool on)
{
	if (!ready) {
		return;
	}
	atomic_set(&primed, on); /* a tap: what it recorded goes (send_run) */
	/*
	 * A finger on a bar records ahead for Juno, and Juno opens within two seconds of it or not at
	 * all. The left bar's "finger off" comes over the arms' radio as two counters, and one lost
	 * count left the microphone primed for good: on all day, with Juno idle ("micOn" in the app's
	 * debug page), the battery going with it. So priming ends by itself.
	 */
	if (on) {
		k_work_reschedule(&unprime_work, K_MSEC(4000));
	} else {
		k_work_cancel_delayable(&unprime_work);
	}
	k_sem_give(&wake);
}

uint32_t mic_dropped(void)
{
	return dropped;
}

uint8_t mic_level(void)
{
	return running ? (uint8_t)atomic_get(&level) : 0;
}

bool mic_on(void)
{
	return running;
}
