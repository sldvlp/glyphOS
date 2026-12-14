/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS on the G1: the touch bar on the arm (an Awinic AW93203). */
#ifndef GLYPHOS_TOUCH_H_
#define GLYPHOS_TOUCH_H_
#include <stdint.h>
#include <stdbool.h>

enum touch_event { TOUCH_NONE, TOUCH_DOWN, TOUCH_UP };

/* Brings the controller up; `irq` is called (in an interrupt) when it has an event to read. */
int touch_init(void (*irq)(void));

/* The controller has an event waiting (its interrupt line is low): read it. */
bool touch_pending(void);
/* The controller's interrupts so far (the debug log: does the right bar signal at all?). */
uint32_t touch_irqs(void);

/* Reads what happened (once per interrupt). */
enum touch_event touch_read(void);

/* The touch bar's chip ID as read at start (0 if it did not answer). */
uint32_t touch_chip_id(void);

/* The controller as it is now, for the diagnostics (scripts/glasses.sh touch). */
struct touch_probe {
	uint8_t line;      /* the interrupt line: 1 an event is waiting */
	uint32_t mode;     /* 0x01000000 active, 0x03000000 sleep, 0 deep sleep */
	int32_t signal;    /* channel 0's signal (diff >> 10): rises with a finger */
	uint32_t firmware; /* the controller's own firmware version */
};
int touch_probe(struct touch_probe *p);

/* the controller's own firmware at start: 0 fine, 1 written again, -1 writing it failed */
int touch_repaired(void);

/* What went wrong starting the controller ("" if nothing): kept, for the log to say again. */
const char *touch_notes(void);

#endif
