/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: talking to the network core (net_core/).
 *
 * Besides Bluetooth (the standard HCI endpoint, used by Zephyr's host), the
 * network core speaks a small protocol on the "ipc0" endpoint: it asks for the
 * arm's role and the pairing of the two arms (ESB channel and addresses, kept
 * in the external flash at 0x130000), reports its MAC and when Bluetooth is up,
 * and carries the ESB radio link to the other arm. The first byte of each
 * message picks a sub-endpoint.
 */
#ifndef GLYPHOS_NETLINK_H_
#define GLYPHOS_NETLINK_H_
#include <stddef.h>
#include <stdint.h>
#include <zephyr/kernel.h>

/* Opens the endpoint; the network core starts its Bluetooth once it has its answers. */
int netlink_init(void);

/* Waits until the network core says Bluetooth is up. */
int netlink_wait_bluetooth(k_timeout_t timeout);

/* Hands a payload (at most 251 bytes) to the ESB link, for the other arm. */
int netlink_esb_send(const uint8_t *payload, size_t len);

/* Called (on the IPC thread) with every payload the other arm sent. */
void netlink_on_esb(void (*cb)(const uint8_t *payload, size_t len));

#endif
