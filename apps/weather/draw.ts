// SPDX-License-Identifier: GPL-3.0-or-later
// The weather, drawn: icons from boxes and lines (sun, clouds, rain, snow, fog, storm), and a
// temperature with its degree ring. Shared by the Weather app and the assistant's answers.
import type { UI } from "../../runtime/src/api.ts";

type Screen = ReturnType<UI["screen"]>;

const WORDS: [number, string][] = [
  [0, "Clear"], [1, "Mostly clear"], [2, "Partly cloudy"], [3, "Overcast"], [45, "Fog"], [48, "Fog"],
  [51, "Drizzle"], [53, "Drizzle"], [55, "Drizzle"], [56, "Freezing drizzle"], [57, "Freezing drizzle"],
  [61, "Light rain"], [63, "Rain"], [65, "Heavy rain"], [66, "Freezing rain"], [67, "Freezing rain"],
  [71, "Light snow"], [73, "Snow"], [75, "Heavy snow"], [77, "Snow grains"],
  [80, "Showers"], [81, "Showers"], [82, "Violent showers"], [85, "Snow showers"], [86, "Snow showers"],
  [95, "Thunderstorm"], [96, "Thunderstorm, hail"], [99, "Thunderstorm, hail"],
];
export const word = (code: number) => WORDS.find(([c]) => c === code)?.[1] ?? "";

type Kind = "sun" | "partly" | "cloud" | "fog" | "rain" | "snow" | "storm";
export function kindOf(code: number): Kind {
  if (code <= 1) return "sun";
  if (code === 2) return "partly";
  if (code === 3) return "cloud";
  if (code <= 48) return "fog";
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  return "rain";
}

/**
 * An icon `size` px square at (x, y), its top left: the same pictures as the glasses' Dashboard
 * (shell.c weather_icon). Sun and cloud apart: their shapes never cross.
 */
export function icon(s: Screen, ui: UI, code: number, x: number, y: number, size = 40, level = 15): void {
  void ui;
  const k = kindOf(code), U = (v: number) => Math.round((v * size) / 40);
  const disc = (cx: number, cy: number, r: number, lv = level) => s.box(cx - r, cy - r, 2 * r, 2 * r, { fill: lv, radius: r });
  const seg = (x0: number, y0: number, x1: number, y1: number) => {
    s.line(x0, y0, x1, y1, level);
    s.line(x0 + 1, y0, x1 + 1, y1, level);
  };
  const rays: [number, number][] = [[10, 0], [7, 7], [0, 10], [-7, 7], [-10, 0], [-7, -7], [0, -10], [7, -7]];
  if (k === "sun") {
    disc(x + U(20), y + U(20), U(8));
    for (const [dx, dy] of rays) seg(x + U(20) + U(dx * 1.2), y + U(20) + U(dy * 1.2), x + U(20) + U(dx * 1.7), y + U(20) + U(dy * 1.7));
    return;
  }
  if (k === "fog") {
    for (let i = 0; i < 4; i++) s.box(x + U(i % 2 ? 8 : 3), y + U(9 + i * 7), U(29), Math.max(2, U(3)), { fill: level, radius: Math.max(1, U(2)) });
    return;
  }
  const partly = k === "partly";
  if (partly) {
    disc(x + U(12), y + U(12), U(6));
    for (const i of [3, 4, 5, 6, 7]) {
      const [dx, dy] = rays[i];
      seg(x + U(12) + U(dx * 0.9), y + U(12) + U(dy * 0.9), x + U(12) + U(dx * 1.3), y + U(12) + U(dy * 1.3));
    }
  }
  const ox = partly ? U(6) : 0, oy = partly ? U(6) : 0, lv = k === "cloud" ? Math.max(1, level - 3) : level;
  s.box(x + U(6) + ox, y + U(18) + oy, U(28), U(10), { fill: lv, radius: U(5) });
  disc(x + U(14) + ox, y + U(18) + oy, U(6), lv);
  disc(x + U(23) + ox, y + U(15) + oy, U(8), lv);
  if (k === "cloud" || partly) return;
  const by = y + U(32) + oy;
  if (k === "storm") {
    seg(x + U(22), by, x + U(17), by + U(5));
    seg(x + U(17), by + U(5), x + U(23), by + U(5));
    seg(x + U(23), by + U(5), x + U(18), by + U(10));
  } else if (k === "snow") {
    for (let i = 0; i < 3; i++) disc(x + U(11 + i * 9), by + U(2 + (i % 2) * 4), Math.max(1, U(2)));
  } else {
    for (let i = 0; i < 3; i++) seg(x + U(12 + i * 8), by, x + U(9 + i * 8), by + U(7));
  }
}

/** A rain drop, `size` px tall, at (x, y). */
export function drop(s: Screen, x: number, y: number, size = 12, level = 12): void {
  const r = Math.round(size * 0.32);
  s.box(x, y + size - 2 * r, 2 * r, 2 * r, { fill: level, radius: r });
  s.line(x + r, y, x, y + size - r - 1, level);
  s.line(x + r, y, x + 2 * r, y + size - r - 1, level);
  s.line(x + r, y + 1, x + r, y + size - r, level);
}

/** Short words for the sky, to go under an icon. */
export function short(code: number): string {
  return ({ sun: "Sunny", partly: "Partly cloudy", cloud: "Cloudy", fog: "Fog", rain: "Rain", snow: "Snow", storm: "Storm" } as Record<string, string>)[kindOf(code)];
}

/** "12" and a small degree ring (the fonts have no degree sign). Its width. */
export function temp(s: Screen, ui: UI, t: number, x: number, y: number, font: "clock" | "digits" | "text" | "small" = "text", level = 15): number {
  const text = String(Math.round(t));
  s.text(text, x, y, { font, level });
  const w = ui.measure(text, font);
  const r = font === "clock" ? 6 : font === "digits" ? 4 : font === "text" ? 3 : 2;
  const dy = font === "clock" ? 8 : font === "digits" ? 6 : 5;
  s.box(x + w + r, y + dy, 2 * r, 2 * r, { fill: 0, border: level, radius: r });
  return w + 3 * r + 2;
}

export interface Day { date: string; day: string; max: number; min: number; code: number; rain: number }

/**
 * One day, as a column `w` wide: the day; the icon and what it is; low and high, labelled; the
 * rain, a drop and its chance. Nothing reaches the column's right edge (a line goes there).
 */
export function dayColumn(s: Screen, ui: UI, d: Day, x: number, w: number, top = 46): void {
  s.text(d.day, x, top, { font: "small", level: 9 });
  icon(s, ui, d.code, x, top + 18, 30);
  // The words beside the icon if they fit (in any language): else a shorter way to say it, else none.
  const room0 = w - 22 - 36;
  const words = [short(d.code), kindOf(d.code) === "partly" ? "Some sun" : ""].find(t => t && ui.measure(t, "small") <= room0);
  if (words) s.text(words, x + 36, top + 28, { font: "small", level: 11 });
  // Low on the left, high on the right, each with its label under it.
  const room = w - 22;
  temp(s, ui, d.min, x, top + 54, "text", 8);
  s.text("LOW", x, top + 82, { font: "small", level: 5 });
  const hx = x + Math.min(56, Math.round(room / 2));
  temp(s, ui, d.max, hx, top + 54, "text", 15);
  s.text("HIGH", hx, top + 82, { font: "small", level: 5 });
  drop(s, x + 1, top + 102, 11, d.rain >= 50 ? 14 : 8);
  s.text(`RAIN ${d.rain}%`, x + 14, top + 101, { font: "small", level: d.rain >= 50 ? 13 : 6 });
}

/** Open-Meteo's forecast (free, no key): now, the next 12 hours, and `days` days (up to 16). */
export async function forecast(latitude: number, longitude: number, days = 16) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m" +
    "&hourly=temperature_2m,precipitation_probability" +
    "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max" +
    `&timezone=auto&forecast_days=${Math.max(1, Math.min(16, days))}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo: ${r.status}`);
  const j = await r.json();
  const names = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const nowIso: string = j.current.time;
  const from = Math.max(0, (j.hourly.time as string[]).findIndex(t => t >= nowIso.slice(0, 13)));
  return {
    now: { temp: j.current.temperature_2m as number, feels: j.current.apparent_temperature as number, wind: j.current.wind_speed_10m as number, code: j.current.weather_code as number },
    hours: (j.hourly.time as string[]).slice(from, from + 12).map((t, i) => ({
      hour: +t.slice(11, 13), temp: j.hourly.temperature_2m[from + i] as number, rain: (j.hourly.precipitation_probability[from + i] ?? 0) as number,
    })),
    days: (j.daily.time as string[]).map((t, i): Day => {
      const d = new Date(t + "T12:00");
      return {
        date: t, day: i === 0 ? "TODAY" : i === 1 ? "TOMORROW" : `${names[d.getDay()]} ${d.getDate()}`,
        max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], code: j.daily.weather_code[i],
        rain: j.daily.precipitation_probability_max[i] ?? 0,
      };
    }),
    at: Date.now(),
  };
}
