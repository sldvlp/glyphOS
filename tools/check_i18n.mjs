// Every English text of the phone app has its Italian, Spanish, French, German and Portuguese:
// the page's own texts (companion/static/index.html) and the ones set from code (t("..."),
// toast("...")). Run: node tools/check_i18n.mjs   (exit 1 and the list when something is missing)
import { readFileSync } from "node:fs";

const here = new URL("..", import.meta.url).pathname;
const src = readFileSync(`${here}companion/src/i18n.ts`, "utf8");
const dicts = { IT: {}, ES: {}, FR: {}, DE: {}, PT: {} };
for (const m of src.matchAll(/^const (IT|ES|FR|DE|PT): Record<string, string> = (\{[\s\S]*?\});$/gm)) Object.assign(dicts[m[1]], Function(`return ${m[2]}`)());
for (const m of src.matchAll(/^Object\.assign\((IT|ES|FR|DE|PT), (\{.*\})\);\s*$/gm)) Object.assign(dicts[m[1]], Function(`return ${m[2]}`)());
const names = /const APP_NAMES[^=]*= (\{[\s\S]*?\n\});/.exec(src);
if (names) for (const [code, d] of Object.entries(Function(`return ${names[1]}`)())) Object.assign(dicts[code.toUpperCase()], d);

const wanted = new Map(); // text -> where
const want = (t, where) => { const k = t.trim().replace(/\s+/g, " "); if (k && /[A-Za-z]{2}/.test(k) && !wanted.has(k)) wanted.set(k, where); };
const decode = s => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");

// The page: text between tags (not scripts, styles, or what is marked translate="no"), placeholders, labels.
let html = readFileSync(`${here}companion/static/index.html`, "utf8")
  .replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "")
  .replace(/<[^>]*translate="no"[^>]*>[^<]*/g, "")
  // The languages' own names (the language picker): never translated.
  .replace(/>(Italiano|English|Español|Français|Deutsch|Português)</g, "><");
for (const m of html.matchAll(/(?:placeholder|aria-label)="([^"]*)"/g)) want(decode(m[1]), "index.html attribute");
for (const m of html.matchAll(/>([^<]+)</g)) want(decode(m[1]), "index.html");

// The code: what it says through t() and toast().
const code = readFileSync(`${here}companion/src/main.ts`, "utf8");
for (const m of code.matchAll(/\b(?:t|toast)\(\s*"((?:[^"\\]|\\.)*)"/g)) want(JSON.parse(`"${m[1]}"`), "main.ts");
// And the texts it sets as they are (the page translates them as they appear).
for (const m of code.matchAll(/\.(?:textContent|placeholder|title)\s*=\s*([^;\n]*);/g)) {
  for (const q of m[1].matchAll(/(?<![\w$\]\)])"((?:[^"\\]|\\.)+)"/g)) want(JSON.parse(`"${q[1]}"`), "main.ts text");
}
const about = /const ABOUT[^=]*= \{([\s\S]*?)\n\};/.exec(code);
if (about) for (const m of about[1].matchAll(/:\s*"((?:[^"\\]|\\.)*)"/g)) want(JSON.parse(`"${m[1]}"`), "main.ts ABOUT");

// Not words: addresses, model names, examples of what to type.
const skip = t => t === "data.price or items.0.name" || t === "off" || t === "new" || /^(https?:|[\d.:/ -]+$|sk-|thinqpat|glyphOS$|IT$|[A-Z]{2,5}$|bartowski|qwen|Ollama$|Whisper$|Juno$|×|✕|…$|–|\+|[A-Za-z]+=[\d.]+)/.test(t) || !/[a-z]{3}/.test(t);
let bad = 0;
for (const [text, where] of wanted) {
  if (skip(text)) continue;
  const lack = Object.entries(dicts).filter(([, d]) => !(text in d)).map(([k]) => k);
  if (lack.length) { bad++; console.log(`${lack.join(",")}  [${where}]  ${text}`); }
}
console.log(bad ? `${bad} texts without a translation` : `all ${wanted.size} texts translated`);
process.exit(bad ? 1 : 0);
