// SPDX-License-Identifier: GPL-3.0-or-later
// The weather where you are (runtime/config.json, "weather"; Milano if not set), from
// Open-Meteo (free, no key). Tap: now and the next 12 hours / the next days. Double tap: refresh.
import type { App, UI } from "../../runtime/src/api.ts";
import { config } from "../../runtime/src/config.ts";
import { takeIntent } from "../../runtime/src/intent.ts";

const WORDS: [number, string][] = [
  [0, "Clear"], [1, "Mostly clear"], [2, "Partly cloudy"], [3, "Overcast"], [45, "Fog"], [48, "Fog"],
  [51, "Drizzle"], [53, "Drizzle"], [55, "Drizzle"], [56, "Freezing drizzle"], [57, "Freezing drizzle"],
  [61, "Light rain"], [63, "Rain"], [65, "Heavy rain"], [66, "Freezing rain"], [67, "Freezing rain"],
  [71, "Light snow"], [73, "Snow"], [75, "Heavy snow"], [77, "Snow grains"],
  [80, "Showers"], [81, "Showers"], [82, "Violent showers"], [85, "Snow showers"], [86, "Snow showers"],
  [95, "Thunderstorm"], [96, "Thunderstorm, hail"], [99, "Thunderstorm, hail"],
];
const word = (code: number) => WORDS.find(([c]) => c === code)?.[1] ?? "";
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

interface Weather {
  now: { temp: number; feels: number; wind: number; code: number };
  hours: { hour: number; temp: number; rain: number }[];
  days: { day: string; max: number; min: number; code: number; rain: number }[];
  at: number;
}
let data: Weather | null = null;
let error = "";
let showDays = false;

async function fetchWeather(): Promise<void> {
  const { latitude, longitude } = config().weather;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m" +
    "&hourly=temperature_2m,precipitation_probability" +
    "&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max" +
    "&timezone=auto&forecast_days=5";
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo: ${r.status}`);
  const j = await r.json();
  const nowIso: string = j.current.time; // local, "2026-12-08T16:00"
  const from = Math.max(0, (j.hourly.time as string[]).findIndex(t => t >= nowIso.slice(0, 13)));
  data = {
    now: { temp: j.current.temperature_2m, feels: j.current.apparent_temperature, wind: j.current.wind_speed_10m, code: j.current.weather_code },
    hours: (j.hourly.time as string[]).slice(from, from + 12).map((t, i) => ({
      hour: +t.slice(11, 13), temp: j.hourly.temperature_2m[from + i], rain: j.hourly.precipitation_probability[from + i] ?? 0,
    })),
    days: (j.daily.time as string[]).slice(0, 4).map((t, i) => ({
      day: i === 0 ? "TODAY" : DAYS[new Date(t + "T12:00").getDay()],
      max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], code: j.daily.weather_code[i],
      rain: j.daily.precipitation_probability_max[i] ?? 0,
    })),
    at: Date.now(),
  };
  error = "";
}

/** "12" and a small degree ring, as the fonts have no degree sign. */
function temp(s: ReturnType<UI["screen"]>, ui: UI, t: number, x: number, y: number, font: "clock" | "text" = "clock", level = 15) {
  const text = String(Math.round(t));
  s.text(text, x, y, { font, level });
  const w = ui.measure(text, font), big = font === "clock";
  s.box(x + w + (big ? 6 : 3), y + (big ? 8 : 5), big ? 12 : 6, big ? 12 : 6, { fill: 0, border: level, radius: big ? 6 : 3 });
}

function draw(ui: UI) {
  const place = config().weather.place;
  if (!data) {
    ui.show(ui.screen().header("Weather", place).text(error || "Looking at the sky...", 320, 84, { center: true, level: error ? 8 : 12 }));
    return;
  }
  const s = ui.screen().header("Weather", place);
  if (!showDays) {
    const n = data.now;
    temp(s, ui, n.temp, 40, 44);
    s.text(word(n.code), 230, 52, { level: 14 });
    s.text(`FEELS ${Math.round(n.feels)}   WIND ${Math.round(n.wind)} KM/H`, 230, 86, { font: "small", level: 7 });
    // The next 12 hours: bars that grow to the temperature, and the chance of rain under them.
    const temps = data.hours.map(h => h.temp), lo = Math.min(...temps) - 1, hi = Math.max(...temps) + 1;
    data.hours.forEach((h, i) => {
      const x = 236 + i * 30, height = Math.round(8 + ((h.temp - lo) / (hi - lo)) * 30);
      s.box(x, ui.move(150, 150 - height, 500, { delay: i * 35, curve: "outCubic" }), 14, height,
        { fill: h.rain >= 50 ? 6 : 12, radius: 2 });
      if (i % 3 === 0) s.text(String(h.hour).padStart(2, "0"), x - 1, 156, { font: "small", level: 5 });
    });
    s.text("NEXT 12 H", 40, 140, { font: "small", level: 5 });
  } else {
    data.days.forEach((d, i) => {
      const x = 40 + i * 145;
      s.text(d.day, x, 50, { font: "small", level: 7 });
      temp(s, ui, d.max, x, 70, "text", 15);
      s.text(`/ ${Math.round(d.min)}`, x + ui.measure(String(Math.round(d.max))) + 16, 70, { level: 7 });
      s.text(word(d.code), x, 104, { font: "small", level: 11 });
      s.text(`RAIN ${d.rain}%`, x, 124, { font: "small", level: d.rain >= 50 ? 12 : 5 });
      if (i) s.box(x - 16, 52, 1, 86, { fill: 3 });
    });
  }
  s.hints(["tap", showDays ? "now" : "next days"], ["double", "refresh"]);
  ui.show(s);
}

async function refresh(ui: UI) {
  try {
    await fetchWeather();
  } catch (e) {
    error = `No weather: ${(e as Error).message === "fetch failed" ? "no connection" : (e as Error).message}`;
  }
  draw(ui);
}

export default {
  name: "Weather",
  async start(ui) {
    // Opened by the assistant "for the next days", or "for today".
    const intent = takeIntent("Weather");
    if (intent?.view) showDays = intent.view === "days";
    draw(ui);
    if (!data || Date.now() - data.at > 10 * 60_000) await refresh(ui);
    ui.every(10 * 60_000, () => void refresh(ui));
  },
  async input(gesture, ui) {
    if (gesture === "tap") {
      showDays = !showDays;
      draw(ui);
    } else {
      await refresh(ui);
    }
  },
} satisfies App;
