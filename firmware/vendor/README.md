# firmware/vendor

Files that are not glyphOS's to publish. This folder is in `.gitignore` (but for this note).

## `aw9320x_fw_info.h`: the touch controller's own firmware

Each arm's touch bar has its own small chip, an Awinic AW93203, which runs its own firmware from
its own flash. That firmware is Awinic's. It is already inside every G1.

glyphOS never needs to write it on glasses whose touch bars work. It can write it again into a
controller that does not start (`firmware/src/touch.c`), and for that the image has to be built
in: if `firmware/vendor/aw9320x_fw_info.h` is there, the build takes it; if it is not, glyphOS
builds and runs the same, and a controller that does not start is left as it is (the arm's log
says so).

The file is a C header with one array, `static const unsigned char fw_para_data[] = { ... };`, in
the format of Awinic's `AW9320X_Driver_MCU` package. It is not in this repository because it is
not open source: I have no licence to hand it on. The driver around it
(`firmware/src/aw9320x/`) is Awinic's too, and that one is GPL-2.0-or-later.
