import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// NOTE for implementers: never hand-type the absolute home path into commands
// (the account home is barry-schoedel, with a "d"; agents habitually shift that
// letter). Prefer relative paths or $HOME.

// The free tier has storageMb 0, so every in-app recording upload is rejected
// ("storage_not_included") with uploadRetryable=false. The transcribe affordance
// must still appear for that case (retryTranscription()'s native path already
// posts the LOCAL blob to /api/transcribe — memory-only, no bucket needed).
const read = (p) => readFileSync(p, "utf8");

test("storage_not_included still offers transcription and posts the local blob", () => {
  const src = read("app/recording/[id].tsx");
  assert.match(
    src,
    /uploadFailedIntranscribable[\s\S]{0,200}uploadErrorCode === "storage_not_included"/,
    "compute an uploadFailedIntranscribable flag from uploadErrorCode",
  );
  assert.match(
    src,
    /isElectivePending[\s\S]{0,600}uploadFailedIntranscribable/,
    "isElectivePending must survive an intranscribably-failed upload",
  );
  // The retry affordance card must not be hidden behind a non-retryable upload
  // failure when transcription is still possible.
  assert.match(
    src,
    /uploadFailedIntranscribable\s*\n\s*\|\|\s*!\(recording\.uploadStatus === "failed"/,
    "the blanket upload-failed visibility exclusion must be narrowed",
  );
});

test("web path can also transcribe a locally-held failed-upload recording", () => {
  const src = read("app/recording/[id].tsx");
  assert.match(
    src,
    /const audioSrc = recording\.audioUri\.startsWith\("blob:"\)/,
    "web branch must append the local blob: URI, not a failing bucket fetch",
  );
});
