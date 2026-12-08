/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the arm itself. Control lines, the role strap, the power
 * rails of the nPM1300, the battery. docs/hardware.md has the facts.
 */
#ifndef GLYPHOS_BOARD_H_
#define GLYPHOS_BOARD_H_
#include <stdint.h>
#include <stdbool.h>

int board_init(void);

/* The master is the right arm (role strap low). */
bool board_is_right(void);

/* The display's three rails (1.8 V, 1.2 V, -2 V), in the order the panel needs. */
int board_display_power(bool on);

/* The IMU and the microphone. */
int board_imu_power(bool on);
/* Everything off until the arm goes back in the case (nPM1300 ship mode). */
int board_ship_mode(void);
/* 1 on power (in the case), 0 not, -1 unknown. */
int board_vbus_present(void);
/* Everything off for time_ms, then a cold start (nPM1300 hibernate); not while on power. */
int board_power_cycle(uint32_t time_ms);
/* The panel's power, as the PMIC reports it, to the log. */
void board_display_power_report(void);

/* State of charge, 0..100, or -1 if the battery cannot be read. */
int board_battery_percent(void);

#endif
