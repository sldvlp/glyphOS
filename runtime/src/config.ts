// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * runtime/config.json: your calendars, stocks, news feed and place. Optional;
 * see config.example.json. Apps can read it too:
 *   import { config } from "../../runtime/src/config.ts";
 */
import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_CONFIG, type Config } from "./dashboard.ts";

const file = new URL("../config.json", import.meta.url);

function load(): Required<Config> {
  if (!existsSync(file)) return DEFAULT_CONFIG;
  try {
    return { ...DEFAULT_CONFIG, ...(JSON.parse(readFileSync(file, "utf8")) as Config) };
  } catch (e) {
    console.error(`runtime/config.json: ${(e as Error).message} (using the defaults)`);
    return DEFAULT_CONFIG;
  }
}

export const config = load();
export const hasConfig = existsSync(file);
