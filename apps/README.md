# glyphOS apps

Each folder here is one app: a page of its own on the glasses, after the Dashboard and Status
(its icon, its name, a glance; a tap on the right bar opens the app). While it is open the taps
on both touch bars are the app's (`input("tap" | "double", ui)`); the long press never is: the
right bar held is Juno, glyphOS's assistant, listening over the app (its answer in a panel at the
bottom); the left bar held goes back to the app's page. An app runs on the phone or a computer in the glyphOS runtime (`runtime/`); the glasses only
show what it draws. `ui.screen(1)` / `ui.screen(-1)`: a new page, sliding in as the glasses' own do.

```
apps/
  my-app/
    app.ts      export default { name, start(ui), input?(gesture, ui), stop?() }
```

The API is in [`runtime/src/api.ts`](../runtime/src/api.ts). Save a file and
the runtime reloads the app on the glasses at once.

| App | What it shows |
|---|---|
| `juno` | Juno as an app: tap to talk, the conversation on show (Juno itself is `runtime/src/juno.ts`) |
| `navigator` | Turn by turn from the phone's GPS, a head-up map that zooms with the speed, saved places |
| `news` | Your feeds' headlines, translated; double tap opens the article |
| `stocks` | Your watchlist; double tap: five days drawn, then the company (ranges, volume, who it is) |
| `notifications` | The iPhone's notifications and the apps', newest first |
| `translate`, `captions` | What is said around you, translated into your language or written as it is said; they listen from the moment they open |
| `timer` | A focus timer: the bar empties on the glasses by itself; a notification when done |
| `notes` | Your Markdown as slides (`~/Documents/glyphOS/notes.md`): talks, recipes, checklists |
| `weather` | Now, the next 12 hours, the next days (Open-Meteo, no key; your place in `runtime/config.json`) |
| `music` | Spotify or Music on this Mac: the track, its progress, play/pause, next |
| `mac` | This computer: time, CPU load, memory, battery, updated every 2 s |
| `pi` | The pi coding agent in Termux: its conversation paged on the lenses, your voice (transcribed on the phone) back to it; it sets up its Termux bridge itself (Android) |

## Looking like the rest of glyphOS

```ts
const s = ui.screen().header("Weather");        // the top bar (dot, name, time) and the page indicator
s.text("18", 320, 48, { font: "clock", center: true });          // 76 px digits
s.text("MILANO", 320, 134, { font: "small", center: true, level: 7 }); // labels: small capitals
ui.show(s);
```

Fonts: `text` (26 px), `small` (16 px, for labels in capitals), `digits` (39 px)
and `clock` (76 px, digits and `:`). Margins are 40 px; content sits between
y = 44 and 172. Levels carry the hierarchy: 15 what matters, 10-13 values,
6-7 labels, 2-4 lines and tracks.

An app's first screen rises into place, as the glasses' own pages do:
everything drawn through `text`, `box` and `line` does. `screen.hints()`
draws the gesture hints the system's screens have; `ui.wrap()` breaks text
into lines; `ui.notify()` puts a notification on the Dashboard; the user's
settings are in `runtime/src/config.ts`.

The smallest app, a counter that taps move, is in `examples/hello`: start there (copy it into `apps/` to run it).
