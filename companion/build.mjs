// Bundles src/ (and the runtime's core and the portable apps it imports) into www/.
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
mkdirSync(`${here}www`, { recursive: true });
cpSync(`${here}static`, `${here}www`, { recursive: true });
cpSync(`${here}node_modules/leaflet/dist/leaflet.css`, `${here}www/leaflet.css`);
cpSync(`${here}node_modules/maplibre-gl/dist/maplibre-gl.css`, `${here}www/maplibre-gl.css`);

// The splash and the settings show both versions: glyphOS (shell/version.h) and this app.
const osVersion = /GLYPHOS_VERSION "([^"]+)"/.exec(readFileSync(`${here}../shell/version.h`, "utf8"))?.[1] ?? "?";
const appVersion = JSON.parse(readFileSync(`${here}package.json`, "utf8")).version;

const options = {
  define: { __OS_VERSION__: JSON.stringify(osVersion), __APP_VERSION__: JSON.stringify(appVersion) },
  entryPoints: [`${here}src/main.ts`],
  bundle: true,
  format: "esm",
  target: ["es2022", "safari16"],
  outfile: `${here}www/app.js`,
  sourcemap: true,
  // The runtime's files import Glyph; it is installed here.
  nodePaths: [`${here}node_modules`],
  loader: { ".json": "json" },
  logLevel: "info",
};

if (process.argv.includes("--watch")) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
