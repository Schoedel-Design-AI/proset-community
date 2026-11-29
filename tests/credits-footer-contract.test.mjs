import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Credits footer contract (2026-11-26).
 *
 * Under pay-as-you-go the balance is the account state a person manages, so it has
 * to be visible while they work — not buried two taps deep in Settings. The pattern
 * is Hosty's stats bar: a thin strip at the bottom of the working view, one line of
 * secondary text. What this test protects:
 *
 *   1. It is mounted globally (web and native), so no screen has to remember it.
 *   2. It is silent rather than wrong: no request when signed out, no render
 *      without a numeric balance, and no invented number on failure.
 *   3. It appears only where a strip may sit, and never where the recording pill or
 *      a login form owns the bottom of the screen.
 *   4. Its minutes conversion cannot drift from the real transcription rate.
 */

const read = (path) => readFile(path, "utf8");

const LAYOUT = "app/_layout.tsx";
const FOOTER = "components/CreditsFooter.tsx";
const PLAN_LIMITS = "shared/plan-limits.ts";

test("the footer is mounted once for both platforms", async () => {
  const layout = await read(LAYOUT);
  assert.match(layout, /import CreditsFooter from "@\/components\/CreditsFooter";/);
  const mounts = layout.split("<CreditsFooter />").length - 1;
  assert.equal(mounts, 2, "web and native trees must both mount the footer, found " + mounts);
});

test("it is silent rather than wrong", async () => {
  const footer = await read(FOOTER);
  // No request until there is a signed-in user.
  assert.match(footer, /enabled: !!user,/, "the query must not run for a signed-out visitor");
  // No render without a real number — a failed fetch must show nothing at all.
  assert.match(
    footer,
    /const balance = typeof data\?\.tokenBalance === "number" \? data\.tokenBalance : null;/,
    "balance must be taken only from a numeric server value",
  );
  assert.match(footer, /if \(!user \|\| balance === null\) return false;/, "no balance means no strip");
  // Analytics may never carry the balance or a personal property.
  assert.doesNotMatch(footer, /plausible|trackPlausibleEvent/, "the footer must not report usage to analytics");
});

test("it does not fight the recorder or the login screens for the bottom strip", async () => {
  const footer = await read(FOOTER);
  assert.match(footer, /const HOST_SEGMENTS = new Set\(\["index", undefined, "recordings", "files", "thought-threads", "thought-thread"\]\);/);
  assert.match(footer, /if \(recordingState === "recording" \|\| recordingState === "paused"\) return false;/);
  assert.doesNotMatch(
    footer,
    /HOST_SEGMENTS = new Set\(\[[^\]]*"(record|recording|login|settings)"/,
    "the recorder, the player, login and Settings must not host the strip",
  );
});

test("a low balance is actionable and lands on the pack ladder", async () => {
  const footer = await read(FOOTER);
  assert.match(footer, /const LOW_BALANCE_CREDITS = 6000;/, "the low-balance threshold is ~10 minutes of audio");
  assert.match(footer, /router\.push\("\/settings\/account\?tab=subscription" as any\)/);
  assert.match(footer, /pointerEvents=\{low \? "auto" : "none"\}/, "the strip must only swallow taps when it offers an action");
});

test("the footer's minutes conversion matches the real transcription rate", async () => {
  const footer = await read(FOOTER);
  const limits = await read(PLAN_LIMITS);

  const rate = Number(limits.match(/export const TRANSCRIPTION_TOKENS_PER_SECOND = (\d+);/)[1]);
  const perMinute = Number(footer.match(/const CREDITS_PER_MINUTE = (\d+);/)[1]);
  assert.equal(
    perMinute,
    rate * 60,
    "the footer's credits-per-minute must be the transcription rate times 60, or the balance promise becomes a lie",
  );
  assert.match(footer, /Math\.floor\(credits \/ CREDITS_PER_MINUTE\)/, "minutes must round down, never up");
});
