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
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/mgmt/mcumgr/grp/img_mgmt/img_mgmt.h>
#include <zephyr/mgmt/mcumgr/grp/img_mgmt/img_mgmt_callbacks.h>

void server_update_progress(int per_mille); /* server.c: the lens shows the update */
void server_update_version(int major, int minor, int revision); /* server.c: which version comes */

/* An update coming in (scripts/ota.sh): how far, for the lens, instead of stuttering frames. */
static enum mgmt_cb_return upload_chunk(uint32_t event, enum mgmt_cb_return prev, int32_t *rc, uint16_t *group,
					bool *abort_more, void *data, size_t size)
{
	ARG_UNUSED(event); ARG_UNUSED(prev); ARG_UNUSED(rc); ARG_UNUSED(group); ARG_UNUSED(abort_more);
	if (size == sizeof(struct img_mgmt_upload_check)) {
		const struct img_mgmt_upload_check *u = data;
		unsigned long long total = u->action->size;
		size_t at = u->req->off + u->req->img_data.len;
		/* The first chunk: MCUboot's header (magic 0x96f3b83d), the version at byte 20. */
		const uint8_t *h = u->req->img_data.value;
		if (u->req->off == 0 && u->req->img_data.len >= 24 && h[0] == 0x3d && h[1] == 0xb8 && h[2] == 0xf3 && h[3] == 0x96) {
			server_update_version(h[20], h[21], h[22] | h[23] << 8);
		}
		if (total) {
			server_update_progress((int)(at * 1000ULL / total));
		}
	}
	return MGMT_CB_OK;
}
static struct mgmt_callback upload_cb = {.callback = upload_chunk, .event_id = MGMT_EVT_OP_IMG_MGMT_DFU_CHUNK};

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
	mgmt_callback_register(&upload_cb);
	mgmt_register_group(&group);
	return 0;
}
SYS_INIT(smp_diag_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);
