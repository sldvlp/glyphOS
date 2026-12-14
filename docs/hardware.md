# Even Realities G1: hardware notes

What glyphOS's firmware needs to know about one G1 arm (a "lens"), written down
as facts: chips, buses, pins, register sequences, memory layout. Gathered from
the chips' datasheets, the Renode G1 simulator's hardware models
([Even-G1-Simulator](https://github.com/JohnRThomas/Even-G1-Simulator)) and by
reading JohnRThomas's reconstructed G1 firmware
([Even-G1-Firmware](https://github.com/JohnRThomas/Even-G1-Firmware)). glyphOS's application core is written from
scratch; its network core (`firmware/net_core/`) is his code, taken from that repository.

## The SoC

Each arm is one **nRF5340**: an application core (Cortex-M33, 1 MB flash,
512 KB RAM) and a network core (radio, Bluetooth controller). The two arms are
independent computers; one is the **master** (right arm), the other the
**slave** (left arm).

| Strap | Meaning |
|---|---|
| P0.26 | role: low = master (right arm), high = slave (left arm) |
| P0.25, P0.27, P0.28 | hardware-id straps, inputs |

## Buses

| Bus | Peripheral | Pins | Devices |
|---|---|---|---|
| I2C 400 kHz | TWIM1 (0x50009000) | SDA P0.05, SCL P0.04 | nPM1300 PMIC @0x6B, OPT3007 light sensor @0x45, ST25DV NFC @0x53/0x57 |
| I2C 400 kHz | TWIM2 (0x5000B000) | SDA P1.02, SCL P1.03 | LSM6DSO IMU @0x6B, AW93203 touch bar @0x12 |
| SPI 32 MHz, mode 0, through nrfx as Even's firmware (high drive, RX delay 2) | SPIM4 (0x5000A000) | SCK P0.08, MOSI P0.09, MISO P0.10, CS P0.11 | JBD013VGA display |
| QSPI | QSPI | SCK P0.17, IO0-3 P0.13-P0.16, CS P0.18 | Macronix MX25U256 NOR, 32 MiB (JEDEC c2 25 39) |
| UART 115200 | UARTE0 | TX P0.20, RX P0.22 | debug console |
| PDM | PDM0 | CLK P1.13, DIN P1.14 | microphone |

## GPIO lines

| Pin | Direction | Function | At boot |
|---|---|---|---|
| P0.24 | out | display −2 V rail enable (high = on) | low |
| P0.30 | out | touch bar power (high = on) | high |
| P0.23 | out | PMIC reset line | low |
| P0.19 | out | unused by glyphOS | low |
| P0.21 | out | NFC low-power-detect | low |
| P1.09 | in, pull-up | touch bar interrupt, active low | |
| P1.10 | in, pull-up | NFC GPO interrupt, active low | |

## Power: nPM1300

Registers are addressed as (page, offset); the I2C write is
`[page, offset, data]`.

| Rail | Feeds | On | Off |
|---|---|---|---|
| LDSW1 | display 1.8 V | write 0x08/0x00 = 1 | write 0x08/0x01 = 1 |
| BUCK2 | display 1.2 V core | 0x04/0x0A = 2 (1.2 V), 0x04/0x0F bit 1 = 1 (software voltage select), then 0x04/0x02 = 1 | 0x04/0x03 = 1 |
| LDSW2 | IMU and microphone | 0x08/0x02 = 1 | 0x08/0x03 = 1 |

Display power-up order: LDSW1, 1 ms, BUCK2 at 1.2 V, 1 ms, P0.24 high (−2 V),
15 ms, then the panel's SPI init. Power-down is the reverse: P0.24 low, 16 ms,
BUCK2 off, 5 ms, LDSW1 off.

Battery and charger: 4.4 V termination (4.1 V when warm), 40 mA charge
current, 1 A discharge limit, 500 mA VBUS limit, NTC 100 kΩ / β 4250. These
must be programmed as they are: they protect the cell.

The PMIC watchdog (page 0x07) power-cycles the arm when it expires, if it has
been started; glyphOS does not start it yet.

## Display: JBD013VGA

A 640 × 480 micro-LED panel, 4 bits per pixel (two pixels a byte, the left
pixel in the high nibble), 320 bytes a row. The image the wearer sees is a
640 × 200 band of it. ID: 0x4010.

Commands (first byte of an SPI transaction):

| Byte | Command |
|---|---|
| 0x06 | write enable |
| 0x01 | write status register 1 (+1 byte) |
| 0x31 | write status register 2 (+1 byte) |
| 0x46 | write current register (+1 byte, 0-63) |
| 0x36 | write luminance register (+2 bytes, big-endian) |
| 0xC0 | write offset register (+row, +column) |
| 0x9F | read ID: send 0x9F and three dummy bytes, the ID is the last two bytes read |
| 0x97 | sync: show what was written |
| 0x66, 0x99 | reset enable, reset |
| 0xA3, 0xA9 | display on, display off |
| 0x71 | default display mode |
| 0x73 | display mode RL |
| 0xB9 | deep power-down |
| 0x02 | write pixels |

Pixel write: `0x02, a2, a1, a0, 0xFF, pixels..., one trailing byte`, where
`a = ((y << 10) & 0x7FC00) | (x & 0x3FF)` sent big-endian. Pixels run on from
(x, y) row after row. One transaction carries at most 0xF000 bytes of pixels
(192 rows); a sync (0x97) after the writes shows them.

Init: wait 1 ms, 0x66, 1 ms, 0x99, 10 ms, 0x06, status 1 = 0x10, clear the
panel (all rows to 0), offsets (0,0) (0,20) (24,0) (24,20) (12,10) each
followed by a sync and 1 ms, 0x71 + sync, 0x73 + sync, current = 15, status 2 =
0x04, 0xA3 + sync.

## Touch bar: Awinic AW93203

I2C at 0x12 on TWIM2. 16-bit register addresses and 32-bit values, both
big-endian. Write: `[reg_hi, reg_lo, v3, v2, v1, v0]`. Read: write
`[reg_hi, reg_lo]` without a stop, then read 4 bytes.

| Register | Meaning |
|---|---|
| 0xFF00 | chip ID: 0x20223203 (also 0x20223205, 0x20223207) |
| 0xFF20 | access key: write 0x3C00F091 to unlock |
| 0x4700 | wake: 0x110, later 0x102 |
| 0x4444 | mode config: 0 |
| 0xFF18 | reset all: 0x3C |
| 0x4408 | command: 1 = active |
| 0x4410 | interrupt source, read to clear: bit 0 controller reset (load the configuration again), bit 1 touch down, bit 2 touch up |
| 0x4414 | interrupt enable: 0x40F |
| 0x1C04 | channel 0 signal |

Bring-up: P0.30 high; unlock; wake 0x110; 1 ms; mode 0; 20 ms; reset all;
20 ms; wake 0x102; wait for bit 0 in 0x4410; write the configuration table
below; command = 1; interrupt enable = 0x40F. Then every falling edge on P1.09
means one event in 0x4410. A touch-down whose signal (0x1C04 >> 10) is below
20000 is noise.

Configuration table (register, value), from Awinic's AW9320x driver
(GPL-2.0-or-later), as tuned for the G1:

```
1BA0 000A0101  1BC8 0C830001  1BCC 3F000000  1BD0 B4250A09  1BD4 00010000
1C20 09500000  1C24 3F000000  1C28 D81C0207  1C2C 00010000  1C78 09500000
1C7C 3F000000  1C80 D81C0207  1C84 00010000  1BD8 00000005  1BDC 00000000
1BE0 00007300  1BE4 FF001964  1BE8 017C2C00  1BEC 0000EA60  1BF0 0000EA60
1C30 00000004  1C34 00000000  1C38 00006400  1C3C FF000000  1C40 00000000
1C44 00000000  1C48 00000000  1C88 00000004  1C8C 00000000  1C90 00006400
1C94 FF000000  1C98 00000000  1C9C 00000000  1CA0 00000000  FF84 00000000
FF88 00000000  FF8C 00000000  1BB4 0000FEFF  1E88 00000064  1E8C 00000000
1E90 00140014  1E94 0019000D  1E98 0096004B
```

## IMU: LSM6DSO

I2C at 0x6B on TWIM2, powered from LDSW2 (off at boot). WHO_AM_I (0x0F) reads
0x6C. Accelerometer: CTRL1_XL (0x10), CTRL3_C (0x12, 0x44 = block data update
and address auto-increment), output from 0x28 (X, Y, Z, 16-bit little-endian),
0.061 mg per bit at ±2 g.

Worn on the head, gravity reads along +X when the wearer looks up and along
+Z when the glasses lie flat: about (0.62, 0, 0.78) g looking ahead and
(0.99, 0, 0.16) g looking up.

## Memory layout (what the bootloader expects)

The arm boots MCUboot (overwrite-only, two images, RSA-2048 signatures with
MCUboot's published development key). The application must be linked for its
slot.

| Area | Where |
|---|---|
| MCUboot | 0x00000-0x0C000 |
| application slot (header 0x200, image at 0xC200) | 0x0C000-0xFC000 |
| settings | 0xFC000-0xFE000 |
| update slot, application | external flash 0x000000-0x0F0000 |
| update slot, network core | external flash 0x0F0000-0x130000 |
| system settings | external flash 0x130000-0x140000 |
| network core application (behind its b0n bootloader) | 0x01008800 |

An update package (`dfu_application.zip`) holds the signed application image
and the signed network core image; MCUboot copies the network core image over
when it boots.

The network core's bootloader (b0n) checks the network core image's
signature (an ECDSA P-256 key in the image's validation block, checked against
a hash provisioned in the chip). Even's network core images carry a public key
starting `7d5dea1a516b255a`; an image built here carries another, so b0n would
most likely refuse it on real glasses. The simulator does not run b0n.

## Pin ownership

The nRF5340 gives each pin to one core. Only P1.00 and P1.01 go to the network
core (Even's firmware: `soc_secure_gpio_pin_mcu_select`). The nRF5340 DK's
board file also forwards P0.10 and P0.11, which on the G1 are the panel's MISO
and CS: a build from the DK board must take them back (`&gpio_fwd` in the overlay).
