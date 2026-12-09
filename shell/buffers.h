/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef GLYPHOS_BUFFERS_H_
#define GLYPHOS_BUFFERS_H_

#include <stdint.h>

#define GLYPHOS_LIST_CAP 24576
extern uint8_t *glyphos_list_buf; /* GLYPHOS_LIST_CAP bytes, or NULL while lent out */

#endif
