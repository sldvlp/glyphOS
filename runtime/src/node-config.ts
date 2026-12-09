// SPDX-License-Identifier: GPL-3.0-or-later
/** runtime/config.json, on a computer (see config.example.json). */
import { existsSync, readFileSync } from "node:fs";
import { setConfig, type Config } from "./config.ts";

const file = new URL("../config.json", import.meta.url);

export function loadConfig(): boolean {
  if (!existsSync(file)) return false;
  try {
    setConfig(JSON.parse(readFileSync(file, "utf8")) as Config);
  } catch (e) {
    console.error(`runtime/config.json: ${(e as Error).message} (using the defaults)`);
  }
  return true;
}
