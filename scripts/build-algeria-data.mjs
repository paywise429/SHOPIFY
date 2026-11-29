#!/usr/bin/env node
// Builds extensions/cod-form/assets/algeria.json from the open dataset
// https://github.com/othmanus/algeria-cities (json/algeria_cities.json).
// Usage: node scripts/build-algeria-data.mjs [path-to-algeria_cities.json]
// Without an argument the dataset is downloaded.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/othmanus/algeria-cities/master/json/algeria_cities.json";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(root, "extensions/cod-form/assets/algeria.json");

async function load() {
  const path = process.argv[2];
  if (path) return JSON.parse(await readFile(path, "utf8"));
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  return res.json();
}

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

function build(rows) {
  const byCode = new Map();
  for (const r of rows) {
    const c = clean(r.wilaya_code).padStart(2, "0");
    if (!byCode.has(c)) {
      byCode.set(c, {
        c,
        n: clean(r.wilaya_name),
        f: clean(r.wilaya_name_ascii),
        m: [],
      });
    }
    byCode.get(c).m.push([clean(r.commune_name), clean(r.commune_name_ascii)]);
  }
  const wilayas = [...byCode.values()].sort((a, b) => a.c.localeCompare(b.c));
  for (const w of wilayas) w.m.sort((a, b) => a[1].localeCompare(b[1], "fr"));
  return wilayas;
}

function validate(wilayas) {
  const errors = [];
  if (wilayas.length !== 58) errors.push(`Expected 58 wilayas, got ${wilayas.length}`);
  wilayas.forEach((w, i) => {
    const expected = String(i + 1).padStart(2, "0");
    if (w.c !== expected) errors.push(`Wilaya code gap: expected ${expected}, got ${w.c}`);
    if (!w.n || !w.f) errors.push(`Wilaya ${w.c} has an empty name`);
    if (w.m.length < 1) errors.push(`Wilaya ${w.c} has no communes`);
    const seenAr = new Set();
    const seenFr = new Set();
    for (const [ar, fr] of w.m) {
      if (!ar || !fr) errors.push(`Wilaya ${w.c}: empty commune name (${ar}|${fr})`);
      if (seenAr.has(ar)) errors.push(`Wilaya ${w.c}: duplicate commune "${ar}"`);
      if (seenFr.has(fr.toLowerCase())) errors.push(`Wilaya ${w.c}: duplicate commune "${fr}"`);
      seenAr.add(ar);
      seenFr.add(fr.toLowerCase());
    }
  });
  return errors;
}

const wilayas = build(await load());
const errors = validate(wilayas);
const communes = wilayas.reduce((n, w) => n + w.m.length, 0);
const counts = wilayas.map((w) => w.m.length);
console.log(
  `wilayas=${wilayas.length} communes=${communes} min/wilaya=${Math.min(...counts)} max/wilaya=${Math.max(...counts)}`,
);
if (errors.length) {
  console.error(`Validation failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(wilayas));
console.log(`OK -> ${OUT}`);
