// SPDX-License-Identifier: GPL-3.0-or-later
/** runtime/config.json, on a computer (see config.example.json). */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setConfig, setConfigSaver, type Config } from "./config.ts";

// GLYPHOS_CONFIG: another file (a demo's, a test's) instead of runtime/config.json.
const file = process.env.GLYPHOS_CONFIG ? pathToFileURL(resolve(process.env.GLYPHOS_CONFIG)) : new URL("../config.json", import.meta.url);

export function loadConfig(): boolean {
  // What Juno changes (stocks, feeds, the Dashboard): kept in the file too.
  setConfigSaver(async c => writeFileSync(file, JSON.stringify(c, null, 2)));
  if (!existsSync(file)) return false;
  try {
    setConfig(JSON.parse(readFileSync(file, "utf8")) as Config);
  } catch (e) {
    console.error(`runtime/config.json: ${(e as Error).message} (using the defaults)`);
  }
  return true;
}
