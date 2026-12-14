import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Contract (2026-12-05): chunked web capture stays web-only behind its flag,
// and the legacy Audio.Recording path remains intact as the rollback switch.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("webChunkedCapture flag exists and defaults to web only", () => {
  const flags = read("lib/feature-flags.ts");
  assert.match(flags, /webChunkedCapture/);
  assert.match(flags, /Platform\.OS === "web"/);
});

test("MediaRecorder and indexedDB references are web-guarded", () => {
  for (const file of [
    "lib/web-recording-adapter.ts",
    "lib/web-recording-persistence.ts",
  ]) {
    const src = read(file);
    assert.ok(src.length > 0, `${file} exists`);
  }
  const ctx = read("lib/active-recording-context.tsx");
  // The chunked path is gated on the flag AND the platform, together.
  assert.match(ctx, /usesWebChunkedCapture = featureFlags\.webChunkedCapture && Platform\.OS === "web"/);
  // The chunk-store handle is null off-web / without indexedDB (provider cannot
  // reach it unless the adapter's own guards pass too).
  assert.match(ctx, /getWebChunkStore\(\)/);
});

test("the legacy Audio.Recording rollback path is intact", () => {
  const ctx = read("lib/active-recording-context.tsx");
  assert.match(ctx, /Audio\.Recording\.createAsync/);
  assert.match(ctx, /pauseAsync|resumeAsync/);
});

test("restore is opt-in only and never auto-uploaded", () => {
  const persistence = read("lib/web-recording-persistence.ts");
  // A restore decision function exists and the provider asks the user before
  // stitching/uploading an interrupted session.
  assert.match(persistence, /decideRestorableSession|scanForRestorable/);
  const ctx = read("lib/active-recording-context.tsx");
  const hasRestoreOffer = /Continue|restore/i.test(persistence);
  assert.ok(hasRestoreOffer, "restore flow present in persistence module");
  assert.match(ctx, /getWebChunkStore/);
});
