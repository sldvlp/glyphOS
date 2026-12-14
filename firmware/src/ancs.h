/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the iPhone's notifications (Apple Notification Center
 * Service). An iPhone app cannot read other apps' notifications; a paired
 * Bluetooth accessory can. The right arm, once paired with the iPhone (the
 * phone app asks: link v2 ANCS), reads them and hands each to the host as a
 * NOTIFY event; the host puts it on the Dashboard, for both lenses.
 */
#ifndef GLYPHOS_ANCS_H_
#define GLYPHOS_ANCS_H_
#include <zephyr/bluetooth/conn.h>

int ancs_init(void);
/* The link is encrypted: look for ANCS on this connection. */
void ancs_secured(struct bt_conn *conn);
void ancs_disconnected(struct bt_conn *conn);

/* The iPhone's own action on one of its notifications: the negative one of a call refuses it. */
int ancs_act(uint32_t uid, bool positive);

#endif
