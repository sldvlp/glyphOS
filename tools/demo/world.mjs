// SPDX-License-Identifier: GPL-3.0-or-later
// A made-up world for filming glyphOS in the simulator (tools/demo.py): the same weather, prices,
// headlines, streets, appliances and "language model" every time, with no network and no keys.
// Loaded before the runtime (node --import): it stands in for fetch, and for nothing else.
//
// The model here is a script: it knows the film's lines and calls the same tools a real one would.
// What the films show of Juno is therefore the real pipeline (the tools, the apps, the lenses) with
// a stand-in for the part that needs a phone's model.
const real = globalThis.fetch;
const json = o => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
const text = (s, type = "text/xml") => new Response(s, { status: 200, headers: { "Content-Type": type } });
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const rand = seed => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

// ── the weather (Open-Meteo's shapes) ────────────────────────────────────────
function weather() {
  const now = new Date(); now.setMinutes(0, 0, 0);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:00`;
  const hours = Array.from({ length: 72 }, (_, i) => new Date(now.getTime() - now.getHours() * 3600e3 + i * 3600e3));
  const days = Array.from({ length: 16 }, (_, i) => new Date(now.getTime() + i * 86400e3));
  const codes = [2, 3, 61, 1, 0, 71, 3, 2, 0, 1, 63, 3, 2, 0, 1, 2];
  const temp = h => Math.round((6.5 + 4.5 * Math.sin(((h % 24) - 9) / 24 * 2 * Math.PI)) * 10) / 10;
  return {
    timezone: "Europe/Rome", utc_offset_seconds: 3600,
    current: { time: iso(now), temperature_2m: temp(now.getHours()), apparent_temperature: temp(now.getHours()) - 2.3, weather_code: 2, wind_speed_10m: 11, relative_humidity_2m: 71, precipitation: 0, is_day: 1 },
    hourly: {
      time: hours.map(iso), temperature_2m: hours.map((_, i) => temp(i)), weather_code: hours.map((_, i) => [2, 2, 3, 3, 61, 61, 3, 2][Math.floor(i / 3) % 8]),
      precipitation_probability: hours.map((_, i) => [5, 10, 20, 35, 70, 80, 40, 15][Math.floor(i / 3) % 8]), precipitation: hours.map((_, i) => ([0, 0, 0, 0, 0.6, 1.1, 0.1, 0][Math.floor(i / 3) % 8])),
    },
    daily: {
      time: days.map(d => iso(d).slice(0, 10)), weather_code: codes, temperature_2m_max: [11, 9, 8, 12, 13, 4, 6, 9, 11, 12, 8, 7, 9, 12, 11, 10],
      temperature_2m_min: [3, 2, 4, 3, 2, -1, 0, 2, 3, 4, 5, 3, 2, 3, 4, 3], precipitation_probability_max: [10, 25, 80, 5, 0, 70, 30, 10, 0, 5, 85, 40, 15, 0, 5, 10],
      sunrise: days.map(d => `${iso(d).slice(0, 10)}T07:52`), sunset: days.map(d => `${iso(d).slice(0, 10)}T16:41`),
    },
  };
}

// ── the stock market (Yahoo's shapes) ────────────────────────────────────────
const STOCKS = {
  AAPL: ["Apple Inc.", 231.4, "USD", "NasdaqGS"], NVDA: ["NVIDIA Corporation", 142.1, "USD", "NasdaqGS"], MSFT: ["Microsoft Corporation", 448.2, "USD", "NasdaqGS"],
  "VWCE.DE": ["Vanguard FTSE All-World UCITS ETF", 131.86, "EUR", "XETRA"], "FTSEMIB.MI": ["FTSE MIB Index", 34210, "EUR", "Milan"], "BTC-EUR": ["Bitcoin EUR", 91234, "EUR", "CCC"],
  "EURUSD=X": ["EUR/USD", 1.0843, "USD", "CCY"], "USDEUR=X": ["USD/EUR", 0.9223, "EUR", "CCY"],
};
function chart(symbol, range) {
  const [name, last, currency, exchange] = STOCKS[symbol] ?? [symbol, 100, "USD", "NYSE"];
  const r = rand(hash(symbol)), n = range === "1d" ? 2 : 85;
  const close = []; let v = last * (0.955 + r() * 0.03);
  for (let i = 0; i < n; i++) { v += (last - v) * 0.045 + (r() - 0.5) * last * 0.012; close.push(Math.round(v * 100) / 100); }
  close[n - 1] = last;
  const prev = Math.round(last * (0.984 + r() * 0.025) * 100) / 100, t0 = Math.floor(Date.now() / 1000) - n * 1800;
  return { chart: { result: [{
    meta: { symbol, currency, shortName: name, longName: name, exchangeName: exchange, fullExchangeName: exchange, instrumentType: symbol.includes("=") ? "CURRENCY" : "EQUITY",
      regularMarketPrice: last, chartPreviousClose: prev, previousClose: prev, regularMarketTime: Math.floor(Date.now() / 1000),
      regularMarketDayHigh: Math.round(last * 1.008 * 100) / 100, regularMarketDayLow: Math.round(last * 0.991 * 100) / 100,
      fiftyTwoWeekHigh: Math.round(last * 1.14 * 100) / 100, fiftyTwoWeekLow: Math.round(last * 0.71 * 100) / 100, regularMarketVolume: 48_210_000 },
    timestamp: close.map((_, i) => t0 + i * 1800), indicators: { quote: [{ close }] },
  }] } };
}
const search = q => ({ quotes: Object.entries(STOCKS).filter(([s, [n]]) => !s.includes("=") && (s + " " + n).toLowerCase().includes(q.toLowerCase().split(" ")[0]))
  .map(([symbol, [name, , , exchange]]) => ({ symbol, shortname: name, longname: name, exchDisp: exchange, exchange, quoteType: "EQUITY", typeDisp: "Equity" })) });

const ABOUT = {
  nvidia: "Nvidia Corporation is an American technology company that designs graphics processors and the chips most artificial intelligence is trained on. It was founded in 1993 and is based in Santa Clara, California.",
  apple: "Apple Inc. is an American technology company that designs the iPhone, the Mac and the software they run. It was founded in 1976 and is based in Cupertino, California.",
  vanguard: "An exchange-traded fund that follows the FTSE All-World index: about four thousand companies in developed and emerging markets, with dividends reinvested.",
  bitcoin: "Bitcoin is a decentralised digital currency, kept on a public ledger and exchanged without a central bank.",
};

// ── the news (RSS) ───────────────────────────────────────────────────────────
const HEADLINES = [
  ["Snow on the way for the north, a yellow alert for Lombardy", "The first real cold of the winter arrives on Tuesday, with snow down to the plains by evening."],
  ["Milan's stock exchange closes higher, led by the banks", "The FTSE MIB gains 0.8% as bond yields ease; utilities lag."],
  ["A new tram line opens between the centre and the south-west", "Line 15 starts running on Monday: twelve stops, every six minutes at rush hour."],
  ["Open-source firmware keeps old smart glasses alive", "Enthusiasts are writing their own software for devices whose makers have moved on."],
  ["The city's Christmas market returns to the cathedral square", "Sixty stalls, open until Epiphany."],
  ["Champions League: a late goal sends Milan through", "A header in the 89th minute settles a tense night at San Siro."],
];
const rss = () => `<?xml version="1.0"?><rss version="2.0"><channel><title>The Daily</title>${HEADLINES.map(([t, d], i) =>
  `<item><title><![CDATA[${t}]]></title><description><![CDATA[${d}]]></description><link>https://news.example/${i}</link><pubDate>${new Date(Date.now() - (i * 47 + 12) * 60e3).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;

// ── the streets (Photon, OSRM, Overpass): a short drive in Milan ─────────────
const ROUTE = [[9.1900, 45.4642], [9.1876, 45.4634], [9.1851, 45.4621], [9.1840, 45.4598], [9.1812, 45.4589], [9.1779, 45.4580], [9.1741, 45.4571], [9.1702, 45.4561], [9.1664, 45.4552], [9.1630, 45.4534], [9.1598, 45.4519]];
const STEPS = [
  [0, "depart", "straight", "Via Torino", 420], [2, "turn", "left", "Via Cesare Correnti", 270], [3, "turn", "right", "Corso Genova", 610],
  [6, "roundabout", "straight", "Via Vigevano", 640, 2], [8, "turn", "slight left", "Via Tortona", 380], [9, "turn", "right", "Via Savona", 300], [10, "arrive", "straight", "Via Savona", 0],
];
const osrm = () => ({ code: "Ok", routes: [{ distance: 2620, duration: 540, geometry: { type: "LineString", coordinates: ROUTE },
  legs: [{ distance: 2620, duration: 540, steps: STEPS.map(([at, type, modifier, name, distance, exit]) => ({ name, distance, duration: distance / 5, maneuver: { type, modifier, location: ROUTE[at], ...(exit ? { exit } : {}) } })) }] }] });
function overpass(q) {
  if (/maxspeed/.test(q)) return { elements: [{ tags: { maxspeed: "50" } }] };
  // The streets around: the route's own, and a grid of side streets across it.
  const ways = [{ geometry: ROUTE.map(([lon, lat]) => ({ lat, lon })) }];
  for (let i = 0; i < ROUTE.length; i++) {
    const [lon, lat] = ROUTE[i];
    ways.push({ geometry: [{ lat: lat + 0.0042, lon: lon + 0.0016 }, { lat, lon }, { lat: lat - 0.0042, lon: lon - 0.0016 }] });
    ways.push({ geometry: [{ lat: lat + 0.0021, lon: lon - 0.0046 }, { lat: lat + 0.0021, lon: lon + 0.0046 }] });
    ways.push({ geometry: [{ lat: lat - 0.0023, lon: lon - 0.0046 }, { lat: lat - 0.0023, lon: lon + 0.0046 }] });
  }
  return { elements: ways };
}
const photon = () => ({ features: [{ geometry: { coordinates: ROUTE.at(-1) }, properties: { name: "Via Savona", street: "Via Savona", city: "Milano", type: "street", osm_value: "residential", country: "Italia" } }] });

// ── LG's appliances (ThinQ Connect's shapes) ─────────────────────────────────
const lg = (path, method) => /devices$/.test(path) ? { response: [{ deviceId: "fridge-1", deviceInfo: { alias: "Fridge", modelName: "GBB92", deviceType: "DEVICE_REFRIGERATOR" } }] }
  : /profile$/.test(path) ? { response: { property: { temperatureInUnits: [{ locationName: "FRIDGE", targetTemperatureC: { type: "range", value: { r: { min: 1, max: 7 } } } }, { locationName: "FREEZER", targetTemperatureC: { type: "range", value: { r: { min: -24, max: -14 } } } }] } } }
  : method === "POST" ? { response: {} }
  : { response: { temperatureInUnits: [{ locationName: "FRIDGE", targetTemperatureC: 4, unit: "C" }, { locationName: "FREEZER", targetTemperatureC: -19, unit: "C" }], doorStatus: [{ locationName: "MAIN", doorState: "CLOSE" }], refrigeration: { expressMode: false }, ecoFriendly: { ecoFriendlyMode: true } } };

// ── the stand-in for the language model ──────────────────────────────────────
const TRANSLATIONS = {
  "Buongiorno, benvenuti a Milano.": "Good morning, welcome to Milan.",
  "Il treno per Venezia parte dal binario sette.": "The train to Venice leaves from platform seven.",
  "Excusez-moi, où est la station de métro la plus proche ?": "Excuse me, where is the nearest metro station?",
  "Die Besprechung beginnt in zehn Minuten.": "The meeting starts in ten minutes.",
};
const LINES = [
  { when: /fridge|freezer/i, call: ["home_status", {}], then: "The fridge is at 4 degrees and the freezer at minus 19, sir. The door is closed and eco mode is on." },
  { when: /planet/i, call: ["show_card", { layout: "table", title: "The largest planets", columns: ["Planet", "Diameter", "Moons"], rows: [["Jupiter", "139,820 km", "95"], ["Saturn", "116,460 km", "146"], ["Uranus", "50,724 km", "28"], ["Neptune", "49,244 km", "16"]] }], then: "Here they are, sir: Jupiter first, by a wide margin." },
  { when: /carbonara/i, call: ["show_card", { layout: "recipe", title: "Carbonara for two", ingredients: ["200 g spaghetti", "100 g guanciale", "3 egg yolks", "40 g pecorino", "black pepper"], steps: ["Crisp the guanciale in its own fat", "Beat the yolks with the pecorino and pepper", "Boil the pasta, keep a cup of its water", "Off the heat, toss it all together"] }], then: "Carbonara for two, sir. No cream, as it should be." },
  { when: /steps|walked/i, call: ["show_card", { layout: "bars", title: "Steps this week", labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], values: [6200, 8400, 7100, 10300, 9200, 12800, 4100], unit: "steps" }], then: "Saturday was your best day, sir: 12,800 steps." },
  { when: /weather|rain/i, call: ["get_weather", { place: "Milano", days: 1, date: new Date(Date.now() + 86400e3).toISOString().slice(0, 10) }], then: "Tomorrow in Milan it will be cloudy, sir: between 2 and 9 degrees, with one chance in four of rain." },
  { when: /add .*(stocks|watchlist)|follow /i, call: ["stock_watchlist", { action: "add", company: "Microsoft" }] },
  { when: /timer/i, call: ["start_timer", { minutes: 10 }] },
  { when: /take me|directions|navigate/i, call: ["navigate_to", { place: "Via Savona", mode: "car" }] },
  { when: /note|write down/i, call: ["create_note", { title: "Ideas for the weekend", text: "- the lake, if it is sunny\n- the new exhibition at the Triennale\n- dinner at Marta's", tags: ["weekend"] }], then: "Written down, sir: \"Ideas for the weekend\"." },
  { when: /./, say: "This is the simulator's stand-in for a language model, sir: it only knows the film's lines." },
];
function model(body) {
  const sys = String(body.messages?.[0]?.content ?? ""), last = body.messages.at(-1);
  let user = String([...body.messages].reverse().find(m => m.role === "user")?.content ?? "");
  // Juno hands the question after what is on the glasses and a line saying "User's question…:": the question alone.
  const asked = /User's question[^\n]*:\s*\n?([\s\S]*?)(?:\n\n|$)/.exec(user);
  if (asked) user = asked[1];
  const say = content => ({ choices: [{ message: { role: "assistant", content } }] });
  if (/translator/i.test(sys)) {
    const numbered = user.match(/^\s*\d+[.)]\s/m);
    return say(numbered ? user : TRANSLATIONS[user.trim()] ?? user);
  }
  const line = LINES.find(l => l.when.test(user));
  if (last.role === "tool") return say(line.then ?? String(last.content));
  if (line.call && body.tools?.some(t => t.function.name === line.call[0])) {
    return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: line.call[0], arguments: JSON.stringify(line.call[1]) } }] } }] };
  }
  return say(line.say ?? line.then ?? "");
}

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input), u = new URL(url);
  const q = u.searchParams;
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return real(input, init);
  if (u.hostname === "api.open-meteo.com") return json(weather());
  if (u.hostname === "geocoding-api.open-meteo.com") return json({ results: [{ name: q.get("name") ?? "Milano", latitude: 45.4642, longitude: 9.19, country: "Italia", admin1: "Lombardia" }] });
  if (u.hostname.endsWith("finance.yahoo.com")) {
    if (u.pathname.includes("/search")) return json(search(q.get("q") ?? ""));
    return json(chart(decodeURIComponent(u.pathname.split("/chart/")[1] ?? ""), q.get("range") ?? "1d"));
  }
  if (u.hostname === "photon.komoot.io") return json(photon());
  if (u.hostname === "routing.openstreetmap.de") return json(osrm());
  if (u.hostname === "overpass-api.de") return json(overpass(q.get("data") ?? ""));
  if (u.hostname.includes("lgthinq.com")) return json(lg(u.pathname, init.method ?? "GET"));
  if (u.hostname === "demo.invalid") return json(model(JSON.parse(String(init.body ?? "{}"))));
  if (u.hostname === "www.gstatic.com") return new Response(null, { status: 204 });
  if (u.hostname.endsWith("wikipedia.org")) {
    if (u.pathname.includes("api.php")) return json({ query: { search: [{ title: q.get("srsearch") ?? "" }] } });
    const name = decodeURIComponent(u.pathname.split("/summary/")[1] ?? "");
    return json({ title: name, extract: ABOUT[Object.keys(ABOUT).find(k => name.toLowerCase().includes(k)) ?? ""] ?? `${name} is a company listed on the stock exchange.` });
  }
  if (/rss|feed|xml/i.test(url)) return text(rss());
  throw new TypeError(`fetch failed (the demo's world has no ${u.hostname})`);
};
