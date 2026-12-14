// SPDX-License-Identifier: GPL-3.0-or-later
/** On a computer: every app in apps/ (or the ones GLYPHOS_APPS names), each pair of glasses with its own module instance (so two pairs do not share a counter). */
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
    // GLYPHOS_APPS="navigator,news,weather": only these, in this order (as a phone has them); else all of apps/.
    const only = process.env.GLYPHOS_APPS?.split(",").map(x => x.trim()).filter(Boolean);
    const all = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
    for (const name of only ? only.filter(n => all.includes(n)) : all) {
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
