import assert from "node:assert/strict";
import test from "node:test";
import { enforceSpendingCap } from "../../server/spending-cap";
import { readFileSync, existsSync } from "node:fs";

test("no cap / zero / negative cap → allowed", () => {
  assert.deepEqual(enforceSpendingCap(null, 5, 3), { allowed: true });
  assert.deepEqual(enforceSpendingCap(undefined, 5, 3), { allowed: true });
  assert.deepEqual(enforceSpendingCap(0, 50, 10), { allowed: true });
  assert.deepEqual(enforceSpendingCap(-5, 50, 10), { allowed: true });
});

test("within cap → allowed", () => {
  assert.deepEqual(enforceSpendingCap(100, 40, 60), { allowed: true });
  // exact boundary: monthSpent + charge == cap is still allowed
  assert.deepEqual(enforceSpendingCap(100, 40, 60), { allowed: true });
});

test("crossing the cap → cap_reached with cap + monthSpent", () => {
  const d = enforceSpendingCap(100, 41, 60);
  assert.equal(d.allowed, false);
  if (!d.allowed) {
    assert.equal(d.reason, "cap_reached");
    assert.equal(d.cap, 100);
    assert.equal(d.monthSpent, 41);
  }
});

test("spend already over cap → rejected even for tiny charges", () => {
  const d = enforceSpendingCap(10, 500, 1);
  assert.equal(d.allowed, false);
});

test("usage-service wires the cap into both charge gates", () => {
  const src = readFileSync("server/usage-service.ts", "utf8");
  assert.match(src, /enforceSpendingCap\(/);
  for (const fn of ["checkConversionLimit", "checkTranscriptionLimit"]) {
    const i = src.indexOf(`export async function ${fn}`);
    const region = src.slice(i, i + 1400);
    assert.match(region, /enforceSpendingCap\(/, `${fn} must consult the cap`);
    assert.match(region, /capReached: true/, `${fn} must mark capReached`);
    assert.match(region, /cap: capDecision/, `${fn} must surface the cap`);
  }
});

if (existsSync("scripts/ce-export/overrides/server/usage-service.ts")) {
test("CE parity: the usage-service override carries the same cap contract", () => {
  // server/usage-service.ts is a FULL-COPY CE override; its shape must match
  // main or the CE export's tsc gate fails (observed 2026-12-03).
  const ce = require("node:fs").readFileSync(
    "scripts/ce-export/overrides/server/usage-service.ts", "utf8");
  assert.match(ce, /import \{ enforceSpendingCap \} from "\.\/spending-cap";/);
  assert.ok(ce.includes("capReached"), "CE interface keeps capReached parity");
  assert.doesNotMatch(ce, /spendingCapReached/, "the dead mismatched field is gone");
  const i = ce.indexOf("checkTranscriptionLimit(");
  assert.match(ce.slice(i, i + 1600), /enforceSpendingCap\(/);
});
}
