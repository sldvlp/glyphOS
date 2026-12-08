/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the diagnostics and the log over MCUmgr's SMP, the
 * channel updates use (scripts/glasses.sh). It works whenever updating works,
 * even if the glyphOS link does not.
 *
 *   group 64, command 0 (read)  DIAG  -> {"d": the DIAG bytes of link_v2.h, 0x90 first}
 *   group 64, command 1 (read)  LOG   {"from": byte} -> {"at", "total", "t": text}
 */
#include <zephyr/init.h>
#include <zephyr/kernel.h>
#include <zephyr/mgmt/mcumgr/mgmt/mgmt.h>
#include <zephyr/mgmt/mcumgr/smp/smp.h>
#include <zcbor_common.h>
#include <zcbor_decode.h>
#include <zcbor_encode.h>
#include <mgmt/mcumgr/util/zcbor_bulk.h>

#include "debug.h"

#define GROUP 64

size_t server_diag(uint8_t *out, size_t cap); /* server.c */

static int diag(struct smp_streamer *ctxt)
{
	zcbor_state_t *zse = ctxt->writer->zs;
	uint8_t d[64];
	size_t n = server_diag(d, sizeof d);
	bool ok = zcbor_tstr_put_lit(zse, "d") && zcbor_bstr_encode_ptr(zse, (const char *)d, n);
	return ok ? MGMT_ERR_EOK : MGMT_ERR_EMSGSIZE;
}

static int log_read(struct smp_streamer *ctxt)
{
	zcbor_state_t *zsd = ctxt->reader->zs;
	zcbor_state_t *zse = ctxt->writer->zs;
	uint32_t from = 0;
	size_t decoded;
	struct zcbor_map_decode_key_val keys[] = {
		ZCBOR_MAP_DECODE_KEY_DECODER("from", zcbor_uint32_decode, &from),
	};
	zcbor_map_decode_bulk(zsd, keys, ARRAY_SIZE(keys), &decoded);
	static uint8_t text[512];
	uint32_t at, total;
	size_t n = debug_log_read(from, text, sizeof text, &at, &total);
	bool ok = zcbor_tstr_put_lit(zse, "at") && zcbor_uint32_put(zse, at) &&
		  zcbor_tstr_put_lit(zse, "total") && zcbor_uint32_put(zse, total) &&
		  zcbor_tstr_put_lit(zse, "t") && zcbor_bstr_encode_ptr(zse, (const char *)text, n);
	return ok ? MGMT_ERR_EOK : MGMT_ERR_EMSGSIZE;
}

static const struct mgmt_handler handlers[] = {
	{.mh_read = diag, .mh_write = diag},
	{.mh_read = log_read, .mh_write = log_read},
};

static struct mgmt_group group = {
	.mg_handlers = handlers,
	.mg_handlers_count = ARRAY_SIZE(handlers),
	.mg_group_id = GROUP,
};

static int smp_diag_init(void)
{
	mgmt_register_group(&group);
	return 0;
}
SYS_INIT(smp_diag_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);
