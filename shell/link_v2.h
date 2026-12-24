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
 *   0x05 DASH        [section] [total] [count] { [len] [line, UTF-8] }
 *                    the Dashboard's lines (shell.h): 0 calendar, 1 notifications,
 *                    2 stocks, 3 news; total: how many there are in all
 *   0x06 BEGIN       [tab] [flags]   the host starts drawing this tab: what the last app left goes;
 *                    flags bit 0: the app takes the long press (hold to talk: INPUT 3 down, 4 up;
 *                    double tap opens the carousel instead)
 *   0x07 BRIGHTNESS  [level 0..42, or 255 automatic]   kept across restarts
 *   0x08 MIC         [1 on, 0 off]   the right arm's microphone, as AUDIO events
 *   0x09 ANCS        [1]   pair with this phone (an iPhone) to read its notifications (NOTIFY events)
 *   0x0B BADGE       [u32 LE seconds left, 0: none] [1 running, 0 paused, 2 rang]   a timer's countdown, small,
 *                    at the top of every screen (drawn by the glasses: it counts by itself)
 *   0x0C LANG        [0 English, 1 Italian, 2 Spanish, 3 French, 4 German, 5 Portuguese]   glyphOS's
 *                    own screens in it (kept across restarts)
 *   0x0D JUNO        [state: 0 none, 1 listening, 2 thinking, 3 answer, 4 error] [voice 0-255]
 *                    [page] [pages] [lines, '\n' between, at most 3]   Juno, the assistant, over
 *                    whatever is on show (both lenses draw it: firmware's panel, the host's words)
 *   0x0E JUNO_DRAW   [state] [voice] [page] [pages] [panel height] [ops]   the same panel, with
 *                    what the host drew in it instead of its words (a table, a chart, a recipe).
 *                    The ops, in screen coordinates (640x200), clipped to the panel:
 *                      0x01 TEXT [u16 x] [u8 y] [font 0 read, 1 small, 2 text] [level 0-15]
 *                                [u8 len] [bytes]   (the host measured it: it is not wrapped here)
 *                      0x02 BOX  [u16 x] [u8 y] [u16 w] [u8 h] [level]   filled, 1 px high: a rule
 *                      0x03 LINE [u16 x0] [u8 y0] [u16 x1] [u8 y1] [level]
 *   0x0F WAIT        [u16 seconds] [kind]   at the top right, where the timer's countdown goes.
 *                    kind 0 (or absent): Juno is getting ready on the phone, with the time left,
 *                    counted down by the glasses themselves; 0 seconds takes it away.
 *                    kind 1: Juno is doing something — its sign alone, alive, for `seconds` (the
 *                    phone says so again while it works; 0 takes it away).
 *   0x0A MIRROR      [0 off, 1 the view (VIEW events), 2 the view and the pixels (FRAME events)]
 *                    what the lenses show, for the phone (the right arm; both show the same)
 *   21/22/26/27/28   the draw protocol (Glyph CFW's), for the app tab on show
 *
 * Host -> glasses, for looking into real glasses (scripts/glasses.sh); each arm answers
 *   0x10 DIAG                                         -> 0x90
 *   0x11 WAKE        [1 on, 0 off]                    the screen, as if the head went up / down
 *   0x12 GESTURE     [1 tap, 2 double tap, 3 long press, 4 let go] [0 right, 1 left bar] as if on it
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
 *   0x83 INPUT       [gesture: 1 tap, 2 double tap] in the app tab on show; for Juno: 6 the right
 *                    bar held (listening), 7 let go, 8 a tap on its panel, 9 a double tap on it;
 *                    10 the left bar held while a call rings (CALL): refuse it
 *   0x84 HEAD        [1 up, 0 down]
 *   0x85 AUDIO       [seq] [i16 LE predictor] [u8 step index] [ADPCM, 4 bits a sample, low nibble first]
 *                    the right arm's microphone: 16 kHz, 20 ms (320 samples, 160 bytes) a message
 *   0x33 PEEK        [seconds, 0: over]   the screen on for a notification and off again after
 *                    (only if it was off, and unless the head goes up or a bar is touched meanwhile)
 *   0x34 NOTIFY_ACT  [u32 uid] [1 the positive action, 0 the negative one]   on that notification of
 *                    the iPhone's (ANCS): the negative one of a call refuses it
 *   0x35 CALL        [1 ringing, 0 over]   while it rings, the left bar held is INPUT 10 (refuse)
 *   0x86 NOTIFY      [len] [app] [len] [title] [len] [text] [u32 uid] [old] [category]   an iPhone notification (ANCS;
 *                    old: already in the Notification Centre when the glasses connected)
 *   0x89 NOTIFY_GONE [u32 uid]                        that notification was cleared on the iPhone
 *   0x87 FRAME       [row] [u16 LE first byte] [runs: count, byte]   rows that changed (4 bits a pixel,
 *                    320 bytes a row), run-length coded; a row longer than a message comes in pieces
 *   0x88 VIEW        [the arms' state packet, firmware/src/lens.c] what the lenses show: the phone
 *                    follows it with its own glyphOS (as the left lens does), smooth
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
	L2_BRIGHTNESS = 0x07,
	L2_MIC = 0x08,
	L2_ANCS = 0x09,
	L2_MIRROR = 0x0A,
	L2_BADGE = 0x0B,
	L2_LANG = 0x0C,
	L2_JUNO = 0x0D,
	L2_JUNO_DRAW = 0x0E,
	L2_WAIT = 0x0F,
	L2_DIAG = 0x10,
	L2_WAKE = 0x11,
	L2_GESTURE = 0x12,
	L2_LOG = 0x13,
	L2_DISPLAY_RETRY = 0x14,
	/* 0x15..0x1C are the draw protocol's (21 upload, 22 evict, 26, 27, 28): never here. */
	L2_POWER_OFF = 0x30,
	L2_HEADUP = 0x31,
	L2_TOUCH = 0x32,
	L2_PEEK = 0x33,
	L2_NOTIFY_ACT = 0x34,
	L2_CALL = 0x35,
	L2_HELLO_GLASSES = 0x81,
	L2_TAB = 0x82,
	L2_INPUT = 0x83,
	L2_HEAD = 0x84,
	L2_AUDIO = 0x85,
	L2_NOTIFY = 0x86,
	L2_FRAME = 0x87,
	L2_VIEW = 0x88,
	L2_NOTIFY_GONE = 0x89,
	L2_DIAG_REPLY = 0x90,
	L2_LOG_REPLY = 0x91,
	L2_HEADUP_REPLY = 0x92,
	L2_TOUCH_REPLY = 0x93,
};

#endif
