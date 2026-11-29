// The web icon set (lib/Feather.web.tsx) is a hand-curated inline-SVG subset
// aliased in place of the Feather font on web (vite.config.mts). An icon name
// used in app/components code but missing from that map renders NOTHING on web
// while looking fine on native — discovered 2026-11-26 when the avatar menu's
// "AI Credits & billing" row shipped with no icon (credit-card was absent).
// This test fails the build the next time code uses an unshimmed literal.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["app", "components"];
const EXTS = [".tsx", ".ts"];

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "node_modules") yield* walk(p);
    else if (EXTS.some(e => entry.name.endsWith(e))) yield p;
  }
}

const usedLiterals = new Map(); // name -> file
for (const root of ROOTS) {
  for (const file of walk(root)) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bFeather\s+name="([a-z0-9-]+)"/g)) {
      if (!usedLiterals.has(m[1])) usedLiterals.set(m[1], file);
    }
    // Dynamic ternary pairs: name={cond ? "a" : "b"} — both arms count.
    for (const m of src.matchAll(/Feather\s+name=\{[^{}]*?"([a-z0-9-]+)"\s*:\s*"([a-z0-9-]+)"[^{}]*\}/g)) {
      for (const arm of [m[1], m[2]]) {
        if (!usedLiterals.has(arm)) usedLiterals.set(arm, file);
      }
    }
  }
}

test("every literal Feather icon used in app code is shimmed on web", () => {
  const webMap = readFileSync("lib/Feather.web.tsx", "utf8");
  const shimmed = new Set([...webMap.matchAll(/"([a-z0-9-]+)":\s*`/g)].map(m => m[1]));
  const missing = [...usedLiterals.entries()].filter(([name]) => !shimmed.has(name));
  assert.deepEqual(
    missing,
    [],
    `icons used in code but missing from lib/Feather.web.tsx (they render invisible on web): ${missing.map(([n, f]) => `${n} (${f})`).join(", ")}`
  );
});

test("the AI Credits & billing menu icon is shimmed", () => {
  const webMap = readFileSync("lib/Feather.web.tsx", "utf8");
  assert.match(webMap, /"credit-card":\s*`<rect/, "credit-card must carry the card glyph");
  const dropdown = readFileSync("components/ProfileDropdown.tsx", "utf8");
  assert.match(dropdown, /Feather name="credit-card"/, "dropdown item must declare the icon");
});
