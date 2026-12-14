import assert from "node:assert/strict";
import test from "node:test";

import {
  decideInterruption,
  parseSnapshot,
  serializeSnapshot,
  SNAPSHOT_MAX_AGE_MS,
  type ActiveRecordingSnapshot,
} from "../../lib/active-recording-recovery";

const baseSnapshot: ActiveRecordingSnapshot = {
  v: 1,
  startedAt: 1_700_000_000_000,
  phase: "recording",
  userId: "user-1",
};

// Current (schema v2) shape: startedAtMs anchor + pause ledger. Written by
// ActiveRecordingProvider's writeRecoverySnapshot since the wall-clock change.
const v2Snapshot: ActiveRecordingSnapshot = {
  v: 2,
  startedAt: 1_700_000_000_000,
  startedAtMs: 1_700_000_000_000,
  phase: "recording",
  userId: "user-1",
  pauseSegments: [
    { startedMs: 1_700_000_005_000, endedMs: 1_700_000_010_000 },
    { startedMs: 1_700_000_012_000, endedMs: null },
  ],
};

test("serialize → parse round-trips the v2 snapshot with wall-clock fields", () => {
  const raw = serializeSnapshot(v2Snapshot);
  assert.deepEqual(parseSnapshot(raw), v2Snapshot);
});

test("serialize → parse round-trips the legacy v1 shape", () => {
  const raw = serializeSnapshot(baseSnapshot);
  assert.deepEqual(parseSnapshot(raw), baseSnapshot);
});

// Regression guard for the v1 → v2 bump: a snapshot written by the previous
// app version (no startedAtMs, no pauseSegments keys at all) must still parse.
test("parseSnapshot accepts a legacy v:1 wire payload missing the v2 fields", () => {
  const legacyRaw = JSON.stringify({
    v: 1,
    startedAt: 1_700_000_000_000,
    phase: "paused",
    userId: "user-1",
  });
  assert.deepEqual(parseSnapshot(legacyRaw), {
    v: 1,
    startedAt: 1_700_000_000_000,
    phase: "paused",
    userId: "user-1",
  });
});

test("parseSnapshot ignores unknown future fields on a v2 snapshot", () => {
  const raw = JSON.stringify({ ...v2Snapshot, futureField: true });
  assert.deepEqual(parseSnapshot(raw), v2Snapshot);
});

test("parseSnapshot accepts a v:2 snapshot with a pause ledger and defaultable fields", () => {
  const withOnePause = parseSnapshot(
    JSON.stringify({
      v: 2,
      startedAt: 1_700_000_000_000,
      startedAtMs: 1_700_000_000_000,
      phase: "recording",
      userId: null,
      pauseSegments: [{ startedMs: 1_700_000_005_000, endedMs: null }],
    }),
  );
  assert.deepEqual(withOnePause, {
    v: 2,
    startedAt: 1_700_000_000_000,
    startedAtMs: 1_700_000_000_000,
    phase: "recording",
    userId: null,
    pauseSegments: [{ startedMs: 1_700_000_005_000, endedMs: null }],
  } as ActiveRecordingSnapshot);
});

test("parseSnapshot returns null for empty, malformed, or unknown shapes", () => {
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot(""), null);
  assert.equal(parseSnapshot("not-json"), null);
  assert.equal(parseSnapshot("[]"), null);
  assert.equal(parseSnapshot(JSON.stringify({ ...baseSnapshot, v: 3 })), null);
  assert.equal(parseSnapshot(JSON.stringify({ ...baseSnapshot, phase: "idle" })), null);
  assert.equal(parseSnapshot(JSON.stringify({ ...baseSnapshot, startedAt: "x" })), null);
});

// A corrupt v2 payload is a shape mismatch, not something to tolerate.
test("parseSnapshot rejects a v:2 snapshot with malformed wall-clock fields", () => {
  assert.equal(
    parseSnapshot(JSON.stringify({ ...v2Snapshot, startedAtMs: "x" })),
    null,
  );
  assert.equal(
    parseSnapshot(JSON.stringify({ ...v2Snapshot, pauseSegments: "nope" })),
    null,
  );
  assert.equal(
    parseSnapshot(
      JSON.stringify({
        ...v2Snapshot,
        pauseSegments: [{ startedMs: 1_700_000_005_000, endedMs: "x" }],
      }),
    ),
    null,
  );
  assert.equal(
    parseSnapshot(
      JSON.stringify({
        ...v2Snapshot,
        pauseSegments: [{ endedMs: 1_700_000_010_000 }],
      }),
    ),
    null,
  );
});

test("decideInterruption: no snapshot → no-op", () => {
  assert.deepEqual(
    decideInterruption(null, "user-1", baseSnapshot.startedAt + 1000),
    { interrupted: false, shouldClear: false },
  );
});

test("decideInterruption: snapshot from another user is cleared without surfacing", () => {
  assert.deepEqual(
    decideInterruption(baseSnapshot, "user-2", baseSnapshot.startedAt + 1000),
    { interrupted: false, shouldClear: true },
  );
});

test("decideInterruption: stale snapshot is cleared without surfacing", () => {
  assert.deepEqual(
    decideInterruption(
      baseSnapshot,
      "user-1",
      baseSnapshot.startedAt + SNAPSHOT_MAX_AGE_MS + 1,
    ),
    { interrupted: false, shouldClear: true },
  );
});

test("decideInterruption: snapshot with future startedAt is treated as stale", () => {
  assert.deepEqual(
    decideInterruption(baseSnapshot, "user-1", baseSnapshot.startedAt - 1000),
    { interrupted: false, shouldClear: true },
  );
});

test("decideInterruption: recent same-user snapshot surfaces and clears once", () => {
  assert.deepEqual(
    decideInterruption(baseSnapshot, "user-1", baseSnapshot.startedAt + 60_000),
    { interrupted: true, shouldClear: true },
  );
});

test("decideInterruption: anonymous user matches null-owned snapshot", () => {
  const anon: ActiveRecordingSnapshot = { ...baseSnapshot, userId: null };
  assert.deepEqual(
    decideInterruption(anon, null, anon.startedAt + 1000),
    { interrupted: true, shouldClear: true },
  );
});
