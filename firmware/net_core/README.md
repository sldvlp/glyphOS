# firmware/net_core

The G1's network core: the Bluetooth controller's side (HCI over RPMsg) and the radio link between
the two arms (ESB, in MPSL timeslots).

**This part is not mine.** It is [JohnRThomas](https://github.com/JohnRThomas)'s code, taken from his open-source
firmware for the G1, [Even-G1-Firmware](https://github.com/JohnRThomas/Even-G1-Firmware): his reconstruction of the network core the glasses
ship with. He put it on GitHub so that others could build on it, and glyphOS does: he made his
firmware, I took from it to make mine. Thank you, John.

glyphOS builds it so that the firmware is whole, but does not flash it: the glasses keep the
network core they came with (README, "Real glasses"), and glyphOS's application core talks to it
with the same protocol.
