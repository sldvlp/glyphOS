/* SPDX-License-Identifier: GPL-3.0-or-later */
/* glyphOS on the G1: the LSM6DSO's accelerometer, for looking up and down. */
#ifndef GLYPHOS_IMU_H_
#define GLYPHOS_IMU_H_

int imu_init(void);

/*
 * How far the head is tilted up, in degrees: about 0 with the glasses flat on
 * a table, 40 looking ahead, 80 looking up. Returns 0 or a negative error.
 */
int imu_tilt(int *degrees);

/* The accelerometer as it reads (gravity, in its own axes, any scale). */
int imu_gravity(float g[3]);

#endif
