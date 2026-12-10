#ifndef _AW_CAP_CONFIG_H_
#define _AW_CAP_CONFIG_H_
/* glyphOS port (Zephyr): only the errors reach the log */
#include <zephyr/logging/log.h>
#define AW_DEBUG_PRINTF        (0)
#define AW_DEBUG_PRINTF_DATA      (0)
#define AWLOGD(fmt, ...)
#define AWLOGE(fmt, ...) LOG_WRN(fmt, ##__VA_ARGS__)
#endif
