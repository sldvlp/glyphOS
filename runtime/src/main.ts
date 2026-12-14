// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * glyphOS runtime: runs the apps in ../../apps, one tab each, and draws them on
 * every pair of glasses it reaches:
 *
 *   glyphsim      tools/glyphsim, TCP port 8342       (--sim host:port, --sim off)
 *   the emulator  scripts/sim.sh, http://127.0.0.1:8340, through its virtual
 *                 phones, the firmware's Bluetooth link  (--emulator url, --emulator off)
 *
 * Both are looked for all the time: start them in any order. Each gets its
 * own copy of the apps. Apps reload by themselves when their files change.
 * The Dashboard's calendar, notifications, stocks and news come from here too
 * (dashboard.ts, runtime/config.json).
 */
import { watch } from "node:fs";
import { resolve } from "node:path";
import { config } from "./config.ts";
import { Dashboard } from "./dashboard.ts";
import { nodeApps } from "./node-apps.ts";
import { loadConfig } from "./node-config.ts";
import { listenNotify } from "./node-notify.ts";
import { useNodePlatform } from "./node-platform.ts";
import { EmulatorLink } from "./emulator.ts";
import { Glasses } from "./glasses.ts";
import { SimLink } from "./sim.ts";

const APPS = resolve(new URL("../../apps", import.meta.url).pathname);
useNodePlatform();
const hasConfig = loadConfig();
const loader = nodeApps(APPS);
const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};

const pairs: Glasses[] = [];

const sim = arg("--sim", "127.0.0.1:8342");
let simLink: SimLink | null = null;
if (sim !== "off") {
  const [host, port] = sim.split(":");
  simLink = new SimLink(host, Number(port));
  simLink.glasses = new Glasses("glyphsim", simLink, loader);
  pairs.push(simLink.glasses);
}

const emu = arg("--emulator", "http://127.0.0.1:8340");
let emulator: EmulatorLink | null = null;
if (emu !== "off") {
  emulator = new EmulatorLink(emu.replace(/\/$/, ""));
  emulator.glasses = new Glasses("emulator", emulator, loader);
  pairs.push(emulator.glasses);
}

// The Dashboard's lines: to every pair of glasses, as they change.
const dashboard = new Dashboard(config(), msg => pairs.forEach(g => g.send(msg)));
for (const g of pairs) g.host = dashboard;
if (!hasConfig) console.log("[dashboard] no runtime/config.json: default stocks and news, no calendar (see config.example.json)");
listenNotify(dashboard, 8343, app => pairs.forEach(g => g.open(app, true)), pcm => pairs.forEach(g => g.heard(pcm)));
dashboard.start();

const names = (await Promise.all(pairs.map(g => g.load())))[0] ?? [];
console.log(`apps: ${names.join(", ") || "none"}`);
simLink?.connect();
emulator?.start();

// Edit an app, save, and it is back on the glasses.
let pending: ReturnType<typeof setTimeout> | null = null;
watch(APPS, { recursive: true }, () => {
  if (pending) clearTimeout(pending);
  pending = setTimeout(async () => {
    pending = null;
    for (const g of pairs) {
      const n = await g.load();
      if (g === pairs[0]) console.log(`apps: ${n.join(", ") || "none"}`);
      await g.reloaded();
    }
  }, 150);
});
setInterval(() => pairs.forEach(g => g.tick()), 60_000);
