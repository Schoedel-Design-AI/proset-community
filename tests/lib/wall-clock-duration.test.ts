// tests/lib/wall-clock-duration.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { computeElapsedSeconds } from "../../lib/wall-clock-duration";

test("elapsed = now − startedAt while running", () => {
  assert.equal(computeElapsedSeconds({ startedAtMs: 10_000, nowMs: 25_000 }), 15);
});

test("paused segments are subtracted", () => {
  // 60 s wall clock, 20 s of it paused → 40 s recorded.
  const pauses = [{ startedMs: 20_000, endedMs: 40_000 }];
  assert.equal(
    computeElapsedSeconds({ startedAtMs: 10_000, nowMs: 70_000, pauseSegments: pauses }),
    40,
  );
});

test("a pause still open subtracts time up to now", () => {
  // opened at recording start and never closed: the whole window is paused.
  const pauses = [{ startedMs: 10_000, endedMs: null }];
  assert.equal(
    computeElapsedSeconds({ startedAtMs: 10_000, nowMs: 30_000, pauseSegments: pauses }),
    0,
  );
});

test("negative or infinite inputs fail closed to 0 (never show a wrong negative timer)", () => {
  assert.equal(computeElapsedSeconds({ startedAtMs: 50_000, nowMs: 40_000 }), 0);
  assert.equal(computeElapsedSeconds({ startedAtMs: Number.NaN, nowMs: 40_000 }), 0);
});
