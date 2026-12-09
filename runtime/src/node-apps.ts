// SPDX-License-Identifier: GPL-3.0-or-later
/** On a computer: every app in apps/, each pair of glasses with its own module instance (so two pairs do not share a counter). */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { App } from "./api.ts";
import type { AppLoader } from "./glasses.ts";

export function nodeApps(dir: string): AppLoader {
  let version = 0;
  return async glasses => {
    const found: { dir: string; app: App }[] = [];
    const v = ++version;
    for (const name of readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
      const file = join(dir, name, "app.ts");
      if (!existsSync(file)) continue;
      try {
        const mod = await import(`${pathToFileURL(file).href}?glasses=${encodeURIComponent(glasses)}&v=${v}.${Date.now()}`);
        const app = mod.default as App;
        if (!app?.name || typeof app.start !== "function") throw new Error("the default export is not an App");
        found.push({ dir: name, app });
      } catch (e) {
        console.error(`apps/${name}: ${(e as Error).message}`);
      }
    }
    return found;
  };
}
