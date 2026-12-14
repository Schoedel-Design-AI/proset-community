// Source contract for ActiveRecordingProvider (recording-persistence plan,
// Task 2): the exposed `duration` must come from the wall clock
// (lib/wall-clock-duration.ts), not from an incrementing counter, and the
// recovery snapshot must carry the wall-clock anchor + pause ledger (v2).
// The provider is a React context hook — rendering it needs a real app tree,
// so the wiring itself is asserted against the source (same pattern as
// tests/app/transcription-language-contract.test.ts), with the behavior of
// the extracted pure core verified against the real implementation.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { computeElapsedSeconds } from "../../lib/wall-clock-duration";
import { parseSnapshot, serializeSnapshot } from "../../lib/active-recording-recovery";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const provider = read("lib/active-recording-context.tsx");
const count = (source: string, re: RegExp) => (source.match(re) || []).length;

test("(a) the provider imports computeElapsedSeconds and calls it from the tick", () => {
  assert.match(provider, /from "@\/lib\/wall-clock-duration"/);
  // The single recompute site is computeAndStoreDuration(), which the tick
  // closures call — one extraction, two call sites (start + resume).
  const recompute = provider.match(
    /const computeAndStoreDuration = useCallback\(\(\) => \{[\s\S]*?\}, \[\]\);/,
  );
  assert.ok(recompute, "computeAndStoreDuration() must be defined");
  assert.match(recompute[0], /computeElapsedSeconds\(\{/);
  assert.match(recompute[0], /startedAtMsRef\.current/);
  assert.match(recompute[0], /pauseSegmentsRef\.current/);
  assert.match(recompute[0], /durationRef\.current = next/);
  assert.match(recompute[0], /setDuration\(next\)/);
  // The interval cadence stays 1000ms per tick (Android FGS notification).
  assert.ok(count(provider, /}, 1000\);/g) >= 2, "1000ms tick in start + resume");
});

test("(a') the per-second counter is gone — no setDuration(prev + 1) anywhere", () => {
  assert.doesNotMatch(provider, /const next = prev \+ 1/);
  assert.doesNotMatch(provider, /setDuration\(\(prev\)/);
});

test("(b) pause opens a segment, resume closes it, teardown clears both refs", () => {
  // Anchors + refs exist.
  assert.match(provider, /const startedAtMsRef = useRef<number \| null>\(null\);/);
  assert.match(provider, /const pauseSegmentsRef = useRef<PauseSegment\[\]>\(\[\]\);/);
  // start() sets the anchor in one place, right after the state flips to "recording".
  assert.match(provider, /startedAtMsRef\.current = startedAnchorMs/);
  assert.match(provider, /setStartedAt\(startedAnchorMs\)/);
  // pause() pushes exactly one open segment: { startedMs: Date.now(), endedMs: null }.
  assert.match(
    provider,
    /pauseSegmentsRef\.current = \[\s*\.\.\.pauseSegmentsRef\.current,\s*\{ startedMs: Date\.now\(\), endedMs: null \},\s*\]/,
  );
  // resume() closes the open segment with Date.now() in one place.
  assert.match(provider, /openPause\.endedMs = Date\.now\(\)/);
  // resume() recomputes immediately so the display jumps to truth.
  assert.match(provider, /computeAndStoreDuration\(\);\s*\n\s*void recordingForegroundService\.update/);
  // discard()/stop() clear both refs at every idle reset.
  assert.ok(count(provider, /startedAtMsRef\.current = null;/g) >= 5);
  assert.ok(count(provider, /pauseSegmentsRef\.current = \[\];/g) >= 5);
});

test("(c) the recovery snapshot is written as v2 with startedAtMs + pauseSegments", () => {
  const writeBlock = provider.match(
    /const writeRecoverySnapshot = useCallback\([\s\S]*?\}, \[\s*\]\);/,
  );
  assert.ok(writeBlock, "writeRecoverySnapshot must be defined");
  assert.match(writeBlock[0], /v: 2,/);
  assert.match(writeBlock[0], /startedAtMs: startedAtMsRef\.current \?\? startedAt,/);
  assert.match(writeBlock[0], /pauseSegments: pauseSegmentsRef\.current\.map\(\(segment\) => \(\{ \.\.\.segment \}\)\)/);
});

test("(c') recovery parses the wire format it now writes, and still accepts legacy v1", () => {
  const v2Raw = serializeSnapshot({
    v: 2,
    startedAt: 1_700_000_000_000,
    startedAtMs: 1_700_000_000_000,
    phase: "paused",
    userId: null,
    pauseSegments: [{ startedMs: 1_700_000_005_000, endedMs: null }],
  });
  const parsedV2 = parseSnapshot(v2Raw);
  assert.equal(parsedV2?.v, 2);
  assert.equal(parsedV2?.startedAtMs, 1_700_000_000_000);
  assert.deepEqual(parsedV2?.pauseSegments, [{ startedMs: 1_700_000_005_000, endedMs: null }]);

  const legacyRaw = JSON.stringify({
    v: 1,
    startedAt: 1_700_000_000_000,
    phase: "recording",
    userId: "user-1",
  });
  const parsedLegacy = parseSnapshot(legacyRaw);
  assert.equal(parsedLegacy?.v, 1);
  assert.equal(parsedLegacy?.startedAt, 1_700_000_000_000);
});

test("wall-clock recompute recovers time lost to a throttled window", () => {
  // A counter incremented once per tick shows 5s when the ticker missed 60s
  // in the background; the wall clock jumps to truth on the next tick.
  const startedAtMs = 0;
  assert.equal(computeElapsedSeconds({ startedAtMs, nowMs: 5_000 }), 5);
  assert.equal(computeElapsedSeconds({ startedAtMs, nowMs: 65_000 }), 65);
  // Paused time is subtracted, so an open pause still freezes the clock at 5s.
  const pauses = [{ startedMs: 5_000, endedMs: null }];
  assert.equal(computeElapsedSeconds({ startedAtMs, nowMs: 65_000, pauseSegments: pauses }), 5);
});
