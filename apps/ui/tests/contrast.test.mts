// Every text and background pair the UI uses, read from globals.css: 4.5:1 for text, 3:1 for focus rings and field borders.
// Also: no translucent rings, no faded disabled text, and dark: classes that always apply.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

type Rgba = [number, number, number, number];
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const root = css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {")));
const vars = new Map([...root.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

function parse(value: string): Rgba {
  const ref = value.match(/^var\(--([\w-]+)\)$/);
  if (ref) return token(ref[1]);
  if (value === "transparent") return [0, 0, 0, 0];
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255).concat(1) as Rgba;
  const ok = value.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
  assert.ok(ok, `unreadable colour ${value}`);
  const [L, C, H] = [Number(ok[1]), Number(ok[2]), (Number(ok[3]) * Math.PI) / 180];
  const [a, b] = [C * Math.cos(H), C * Math.sin(H)];
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const srgb = (x: number) => Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
  return [
    srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    Number(ok[4] ?? 1),
  ];
}
function token(name: string): Rgba {
  const value = vars.get(name);
  assert.ok(value, `missing token --${name}`);
  return parse(value);
}
const over = ([r, g, b, a]: Rgba, under: Rgba, alpha = a): Rgba => [r * alpha + under[0] * (1 - alpha), g * alpha + under[1] * (1 - alpha), b * alpha + under[2] * (1 - alpha), 1];
const luminance = (c: Rgba) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * (c[i] <= 0.04045 ? c[i] / 12.92 : ((c[i] + 0.055) / 1.055) ** 2.4), 0);
function ratio(fg: Rgba, bg: Rgba) {
  const [hi, lo] = [luminance(over(fg, bg)), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

const page = () => token("background");
const surfaces = ["background", "card", "popover", "accent", "secondary", "muted", "sidebar", "field"];
const surface = (name: string) => over(token(name), page());
function check(pairs: [string, Rgba, Rgba][], min: number) {
  const failed = pairs.filter(([, fg, bg]) => ratio(fg, bg) < min).map(([name, fg, bg]) => `${name} ${ratio(fg, bg).toFixed(2)}`);
  assert.deepEqual(failed, []);
}

test("text tokens read at 4.5:1 on every surface", () => {
  const text = ["foreground", "muted-foreground", "faint", "destructive", "warning", "success", "info"];
  check(surfaces.flatMap((s) => text.map((t) => [`${t} on ${s}`, token(t), surface(s)] as [string, Rgba, Rgba])), 4.5);
});

test("text on filled controls reads at 4.5:1", () => {
  const pairs = [["primary-foreground", "primary"], ["primary-foreground", "primary-hover"], ["primary-foreground", "destructive"], ["background", "foreground"]];
  check(pairs.map(([t, s]) => [`${t} on ${s}`, token(t), surface(s)]), 4.5);
});

test("state text reads at 4.5:1 on its own soft background", () => {
  check(["background", "card", "popover"].flatMap((s) => [
    ...["destructive", "warning", "success", "info"].map((t) => [`${t} badge on ${s}`, token(t), over(token(t), surface(s), 0.1)] as [string, Rgba, Rgba]),
    ...["destructive", "warning"].map((t) => [`${t} notice text on ${s}`, over(token("foreground"), over(token(t), surface(s), 0.07), 0.8), over(token(t), surface(s), 0.07)] as [string, Rgba, Rgba]),
    [`search hit on ${s}`, token("foreground"), over(token("primary"), surface(s), 0.28)],
  ]), 4.5);
});

test("code highlighting reads at 4.5:1 on code surfaces and the marked line", () => {
  const colours = [...css.matchAll(/\.(?:hljs|syntax)[^{]*\{\s*color:\s*([^;]+);/g)].map((m) => m[1]);
  assert.ok(colours.length >= 10);
  const code = [surface("background"), surface("card"), over(token("info"), surface("card"), 0.1)];
  check(code.flatMap((bg, i) => colours.map((c) => [`${c} on code ${i}`, parse(c), bg] as [string, Rgba, Rgba])), 4.5);
});

// Controls draw their rings in these two tokens at full strength (checked below), so the tokens are what is on screen.
test("focus rings read at 3:1 on every surface", () => {
  check(surfaces.flatMap((s) => ["ring", "destructive"].map((t) => [`${t} on ${s}`, token(t), surface(s)] as [string, Rgba, Rgba])), 3);
});

test("field borders read at 3:1", () => {
  check(["background", "card", "popover", "sidebar", "field"].map((s) => [`input border on ${s}`, token("input"), surface(s)]), 3);
});

const source = new URL("../src/", import.meta.url);
const sources = (readdirSync(source, { recursive: true }) as string[]).filter((f) => /\.(tsx?|css)$/.test(f));
const read = (file: string) => readFileSync(new URL(file, source), "utf8");

test("no ring or focus outline is translucent or another colour", () => {
  const found = sources.flatMap((f) => [...read(f).matchAll(/(?:ring|outline)-(?:(?!offset)[a-z-]+)\/\d+/g)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(found, []);
  assert.match(css, /:focus-visible \{\s*outline: 2px solid var\(--ring\);/);
});

test("disabled fields, their labels and buttons keep full-strength text", () => {
  const fields = ["input", "select", "input-group", "command", "label", "button", "tabs", "toggle", "dropdown-menu"];
  const fades = /(?:(?<=[\s"])disabled|peer-disabled|(?:group-)?data-\[disabled(?:=true)?\][\w/-]*):opacity-(?!100\b)\d+/g;
  assert.deepEqual(fields.flatMap((f) => (read(`components/ui/${f}.tsx`).match(fades) ?? []).map((m) => `${f}: ${m}`)), []);
});

test("dark: classes apply whatever the computer is set to", () => {
  assert.match(css, /@custom-variant dark \{\s*@slot;\s*\}/);
});
