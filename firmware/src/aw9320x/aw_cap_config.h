#ifndef _AW_CAP_CONFIG_H_
#define _AW_CAP_CONFIG_H_
/* glyphOS port (Zephyr): only the errors reach the log */
#include <zephyr/logging/log.h>
#define AW_DEBUG_PRINTF        (0)
#define AW_DEBUG_PRINTF_DATA      (0)
#define AWLOGD(fmt, ...)
/* To the log, and kept (touch.c): the arm's log turns over in minutes, and these are the lines that
 * say why a controller's firmware could not be written. */
void touch_note(const char *fmt, ...);
#define AWLOGE(fmt, ...) do { LOG_WRN(fmt, ##__VA_ARGS__); touch_note(fmt, ##__VA_ARGS__); } while (0)
#endif
