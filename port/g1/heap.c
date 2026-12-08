/* SPDX-License-Identifier: GPL-3.0-or-later */
/*
 * glyphOS's memory on the G1: Zephyr's system heap (CONFIG_HEAP_MEM_POOL_SIZE,
 * 64 KB), not newlib's malloc. The stock firmware's newlib heap ends at the
 * 448 KB mark and its own allocations at boot (the 64 KB panel buffer among
 * them) leave nothing to spare; the system heap is a separate pool. glyphOS
 * borrows from it only while the splash, the shell or the link is up.
 * Built with -DGX_CUSTOM_ALLOC.
 */
#include <stddef.h>
#include <stdint.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/sys_heap.h>

void *gx_alloc(size_t size) { return k_malloc(size); }
void gx_free(void *p) { k_free(p); }

extern struct k_heap _system_heap;

/* Free bytes in the system heap, or -1 if the build keeps no statistics. */
int32_t glyphos_heap_free(void)
{
#ifdef CONFIG_SYS_HEAP_RUNTIME_STATS
	struct sys_memory_stats st;
	if (sys_heap_runtime_stats_get(&_system_heap.heap, &st) == 0) {
		return (int32_t)st.free_bytes;
	}
#endif
	return -1;
}
