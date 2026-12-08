/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS on the G1: the display server. One thread owns the panel: it plays
 * the boot splash, then runs the system (shell/system.h): the head turns the
 * screen on and off, gestures drive Home, the tab carousel and the app tabs,
 * and a host (phone or computer) draws the apps over the link (link v2).
 */
#ifndef GLYPHOS_SERVER_H_
#define GLYPHOS_SERVER_H_

/* Starts the server; the splash plays straight away. */
int server_start(void);

#endif
