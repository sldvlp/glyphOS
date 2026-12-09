// SPDX-License-Identifier: GPL-3.0-or-later
// This computer, on the glasses: time, CPU load, memory and battery, every 2 seconds.
import { execFile } from "node:child_process";
import { cpus, freemem, hostname, loadavg, totalmem } from "node:os";
import type { App, UI } from "../../runtime/src/api.ts";

let battery = "";
function readBattery() {
  // macOS: pmset; elsewhere nothing.
  execFile("pmset", ["-g", "batt"], (err, out) => {
    const m = !err && /(\d+)%/.exec(out);
    battery = m ? `${m[1]}%` : "";
  });
}

let last = { cpu: 0, mem: 0 };

function draw(ui: UI, first: boolean) {
  const cpu = Math.min(100, Math.round((loadavg()[0] / cpus().length) * 100));
  const mem = Math.round((1 - freemem() / totalmem()) * 100);
  const time = new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const s = ui.screen().header(hostname().replace(/\.local$/, ""), battery ? `${time}   ${battery}` : time);

  // Two bars that grow from the last reading to the new one, on the glasses' clock.
  const bars: [string, number, number][] = [["CPU", cpu, last.cpu], ["MEMORY", mem, last.mem]];
  bars.forEach(([label, value, before], i) => {
    const y = 52 + i * 58;
    s.text(label, 40, y + 8, { font: "small", level: 6 });
    s.text(`${value}%`, 600 - ui.measure(`${value}%`), y, { level: 15 });
    s.box(40, y + 34, 560, 4, { fill: 2, radius: 2 });
    const from = first ? 0 : Math.round((before / 100) * 560);
    const to = Math.round((value / 100) * 560);
    // The full bar, seen through a window that slides from the old value to the new.
    s.box(40, y + 34, 560, 4, {
      fill: 13, radius: 2,
      clip: { x: 40, y: y + 32, width: ui.move(from, to, 700, { curve: "outCubic", delay: first ? 300 : 0 }), height: 10 },
    });
  });
  last = { cpu, mem };
  ui.show(s);
}

export default {
  name: "Mac",
  // What Juno can do with it ("cosa sai fare?" lists it).
  juno: {
    does: {"en": ["The Mac's CPU, memory and battery"], "it": ["CPU, memoria e batteria del Mac"]},
    say: {"en": ["open mac"], "it": ["apri il mac"]},
  },
  desktop: true,
  start(ui) {
    readBattery();
    draw(ui, true);
    ui.every(2000, () => { readBattery(); draw(ui, false); });
  },
} satisfies App;
