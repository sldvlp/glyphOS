// SPDX-License-Identifier: GPL-3.0-or-later
// The smallest glyphOS app: a counter that taps move. Start here.
import type { App, UI } from "../../runtime/src/api.ts";

let taps = 0;

function draw(ui: UI, dir = 0) {
  const s = ui.screen().header("Hello");
  // The number comes in from the side the tap pushed it.
  s.text(String(taps), dir ? ui.move(320 + dir * 40, 320, 320, { curve: "outCubic" }) : 320, 50, { font: "clock", center: true });
  s.text(taps === 1 ? "TAP SO FAR" : "TAPS SO FAR", 320, 136, { font: "small", center: true, level: 7 });
  s.hints(["tap", "+1"], ["double", "-1"]);
  ui.show(s);
}

export default {
  name: "Hello",
  start(ui) {
    draw(ui);
  },
  input(gesture, ui) {
    const dir = gesture === "tap" ? 1 : -1;
    taps += dir;
    draw(ui, dir);
  },
} satisfies App;
