/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS link v2: what the host (a phone or a computer, where the apps run)
 * and the glasses say to each other. Each message is one type byte and its
 * payload; the transport frames them (TCP to the simulator: a 16-bit
 * little-endian length first; Bluetooth: link.h's pieces).
 *
 * Host -> glasses
 *   0x01 HELLO       [version]
 *   0x02 TABS        [count] { [len] [name, UTF-8] }   the app tabs, in order (the carousel)
 *   0x03 TIME        [u32 LE: seconds since 1970, local time]
 *   0x04 SELECT      [tab]                            0 the glasses' pages, 1.. the apps
 *   0x05 DASH        [section] [total] [count] { [len] [line, ASCII] }
 *                    the Dashboard's lines (shell.h): 0 calendar, 1 notifications,
 *                    2 stocks, 3 news; total: how many there are in all
 *   0x06 BEGIN       [tab]   the host starts drawing this tab: what the last app left goes
 *   21/22/26/27/28   the draw protocol (Glyph CFW's), for the app tab on show
 *
 * Host -> glasses, for looking into real glasses (scripts/glasses.sh); each arm answers
 *   0x10 DIAG                                         -> 0x90
 *   0x11 WAKE        [1 on, 0 off]                    the screen, as if the head went up / down
 *   0x12 GESTURE     [1 tap, 2 double tap, 3 long press] as if on the touch bar
 *   0x13 LOG         [u32 LE: from byte]              -> 0x91, a piece of the log
 *   0x14 DISPLAY     bring the panel up again         -> 0x90
 *   0x30 OFF         ['O' 'F' 'F']                    everything off (PMIC ship mode) until the
 *                    arm goes back in the case; not while it charges
 *   0x31 HEADUP      [0 ahead now, 1 up now (saves), 2 forget, 3 ask] -> 0x92 [ok] [calibrated]
 *                    [u16 LE degrees between the two] [i16 LE now: % of the way, or degrees]
 *   0x32 TOUCH       the touch bar's controller as it is      -> 0x93 [present] [line]
 *                    [u32 LE mode] [i32 LE signal] [u32 LE firmware] [u16 LE events]
 *
 * Glasses -> host
 *   0x81 HELLO       [version] [lens: 0 left, 1 right] [u16 LE width] [u16 LE height] [firmware version, UTF-8]
 *   0x82 TAB         [tab]                            the tab on show changed: draw it from scratch
 *   0x83 INPUT       [gesture: 1 tap, 2 double tap] in the app tab on show (a long press
 *                    opens the carousel)
 *   0x84 HEAD        [1 up, 0 down]
 *   0x90 DIAG        [right] [display err] [u16 panel ID] [touch err] [IMU err] [tilt deg]
 *                    [head up] [screen on] [tab] [page] [u32 uptime s] [u32 frames]
 *                    [u16 touch events] [u16 gestures] [u16 free heap KB] [battery %]
 *                    [u16 link messages] [version]      (errors: int8, 0 fine)
 *   0x91 LOG         [u32 at] [u32 logged so far] [text]
 */
#ifndef GLYPHOS_LINK_V2_H_
#define GLYPHOS_LINK_V2_H_

#define LINK_V2_VERSION 1

enum {
	L2_HELLO = 0x01,
	L2_TABS = 0x02,
	L2_TIME = 0x03,
	L2_SELECT = 0x04,
	L2_DASH = 0x05,
	L2_BEGIN = 0x06,
	L2_DIAG = 0x10,
	L2_WAKE = 0x11,
	L2_GESTURE = 0x12,
	L2_LOG = 0x13,
	L2_DISPLAY_RETRY = 0x14,
	/* 0x15..0x1C are the draw protocol's (21 upload, 22 evict, 26, 27, 28): never here. */
	L2_POWER_OFF = 0x30,
	L2_HEADUP = 0x31,
	L2_TOUCH = 0x32,
	L2_HELLO_GLASSES = 0x81,
	L2_TAB = 0x82,
	L2_INPUT = 0x83,
	L2_HEAD = 0x84,
	L2_DIAG_REPLY = 0x90,
	L2_LOG_REPLY = 0x91,
	L2_HEADUP_REPLY = 0x92,
	L2_TOUCH_REPLY = 0x93,
};

#endif
