// SPDX-License-Identifier: GPL-3.0-or-later
// The weather where you are (the Dashboard's city), from Open-Meteo (free, no key).
// Tap: the next page (now and the next hours, then the days four by four, 16 days). Double tap: back
// to now. The assistant can open it on a day ("what's the weather on Saturday?").
import type { App, UI } from "../../runtime/src/api.ts";
import { config } from "../../runtime/src/config.ts";
import { takeIntent } from "../../runtime/src/intent.ts";
import { dayColumn, drop, forecast, icon, short, temp } from "./draw.ts";

let data: Awaited<ReturnType<typeof forecast>> | null = null;
let error = "";
let page = 0; // 0 now; 1.. the days, four a page
let turn: -1 | 0 | 1 = 0; // the next draw is a new page: it slides in (ui.screen)
const page_ = (ui: UI) => { const t = turn; turn = 0; return ui.screen(t); };

const pages = () => 1 + Math.ceil((data?.days.length ?? 0) / 4);
/** Another city, asked of Juno ("aprimi il meteo di Roma"): until the app is opened again without one. */
let elsewhere: { place: string; latitude: number; longitude: number } | null = null;
const where = () => elsewhere ?? config().weather;

/** The hours' bars grow on the first draw after opening only. */
let grow = false;

function draw(ui: UI) {
  const place = where().place;
  const s = page_(ui).header("Weather", data ? `${page + 1} / ${pages()}` : "");
  if (!data) {
    s.text(place, 40, 50, { level: 9 });
    s.text(error || "Looking at the sky...", 40, 84, { level: error ? 8 : 12 });
    ui.show(s);
    return;
  }
  if (page === 0) {
    const n = data.now, today = data.days[0];
    // The city; the sky and the temperature the same size; what it is; low, high, rain, wind.
    s.text(place.toUpperCase(), 40, 44, { font: "small", level: 9 });
    icon(s, ui, n.code, 40, 66, 42);
    temp(s, ui, n.temp, 92, 68, "digits");
    s.text(short(n.code), 40, 118, { level: 13 });
    if (today) {
      // LOW 1°  HIGH 8°  (drop) 0%, one after the other, never crossing the line at 272.
      let x = 40;
      s.text("LOW", x, 150, { font: "small", level: 5 });
      x += ui.measure("LOW", "small") + 6;
      x += temp(s, ui, today.min, x, 150, "small", 9) + 12;
      s.text("HIGH", x, 150, { font: "small", level: 5 });
      x += ui.measure("HIGH", "small") + 6;
      x += temp(s, ui, today.max, x, 150, "small", 14) + 12;
      if (x + 40 < 264) {
        drop(s, x, 150, 11, today.rain >= 50 ? 14 : 8);
        s.text(`${today.rain}%`, x + 14, 150, { font: "small", level: today.rain >= 50 ? 13 : 7 });
      }
    }
    s.box(272, 50, 1, 116, { fill: 3 });
    s.text(`FEELS ${Math.round(n.feels)}   WIND ${Math.round(n.wind)} KM/H`, 290, 50, { font: "small", level: 7 });
    // The next 12 hours: bars to the temperature, dim where rain is likely.
    const temps = data.hours.map(h => h.temp), lo = Math.min(...temps) - 1, hi = Math.max(...temps) + 1;
    s.text("NEXT 12 HOURS", 290, 74, { font: "small", level: 5 });
    data.hours.forEach((h, i) => {
      const x = 290 + i * 25, height = Math.round(8 + ((h.temp - lo) / (hi - lo)) * 40);
      // The bars grow once, when the app opens; after that they are just there (lighter, faster).
      const y = grow ? ui.move(150, 150 - height, 400, { delay: i * 20, curve: "outCubic" }) : 150 - height;
      s.box(x, y, 12, height, { fill: h.rain >= 50 ? 6 : 12, radius: 2 });
      if (i % 3 === 0) s.text(String(h.hour).padStart(2, "0"), x - 1, 153, { font: "small", level: 5 });
    });
  } else {
    data.days.slice((page - 1) * 4, page * 4).forEach((d, i) => {
      const x = 40 + i * 145;
      if (i) s.box(x - 14, 50, 1, 116, { fill: 3 });
      dayColumn(s, ui, d, x, 145);
    });
  }
  s.hints(["tap", page + 1 < pages() ? "next" : "now"], ["double", page ? "previous" : "now"]);
  ui.show(s);
  if (data && page === 0) grow = false;
}

async function refresh(ui: UI) {
  try {
    const { latitude, longitude } = where();
    data = await forecast(latitude, longitude, 16);
    error = "";
  } catch (e) {
    error = `No weather: ${(e as Error).message === "fetch failed" ? "no connection" : (e as Error).message}`;
  }
  draw(ui);
}

export default {
  name: "Weather",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["The weather now and for 16 days, in any city, as a table", "Opens on a city and a day"], "it": ["Il meteo di adesso e dei prossimi 16 giorni, in qualsiasi città, in tabella", "Si apre su una città e un giorno"]},
    say: {"en": ["what's the weather in Rome tomorrow", "open the weather in Turin for Saturday"], "it": ["che tempo fa a Roma domani", "aprimi il meteo di Torino per sabato"]},
  },
  async start(ui) {
    // Opened by the assistant: "days" (from today), or a date (its page).
    const intent = takeIntent("Weather");
    const asked = intent?.place && typeof intent.latitude === "number" ? { place: String(intent.place), latitude: Number(intent.latitude), longitude: Number(intent.longitude) } : null;
    const moved = JSON.stringify(asked) !== JSON.stringify(elsewhere);
    elsewhere = asked;
    // At once with what it has (the same city): the forecast is brought up to date behind it.
    grow = true;
    if (!data || moved) { data = null; draw(ui); await refresh(ui); }
    else if (Date.now() - data.at > 10 * 60_000) void refresh(ui);
    if (intent?.view === "days") page = 1;
    else if (intent?.view === "hours") page = 0;
    if (typeof intent?.date === "string" && data) {
      const k = data.days.findIndex(d => d.date === intent.date);
      if (k >= 0) page = 1 + Math.floor(k / 4);
    }
    draw(ui);
    ui.every(10 * 60_000, () => void refresh(ui));
  },
  async input(gesture, ui) {
    if (gesture === "tap") {
      // At once, no slide: the slide sent both pages and took 0.3 s more (a tap felt a second late).
      page = (page + 1) % pages();
      draw(ui);
    } else if (gesture === "double") {
      // Back a page (from the first: stays on now).
      if (page) page--;
      draw(ui);
    }
  },
} satisfies App;
