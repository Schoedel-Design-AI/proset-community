import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const read = (path) => readFile(resolve(process.cwd(), path), "utf8");

test("RecordingsProvider bounds transcription auto-retries with backoff and foreground-only trigger", async () => {
  const src = await read("lib/recordings-context.tsx");
  assert.match(src, /MAX_AUTO_TRANSCRIPTION_RETRIES/);
  assert.match(src, /AUTO_RETRY_BASE_BACKOFF_MS/);
  assert.match(src, /prevState !== "active" && nextState === "active"/);
  assert.doesNotMatch(
    src,
    /retryFailed\(\);\s*\n\s*const sub = AppState\.addEventListener/,
    "retryFailed must not run unconditionally on every recordings state change",
  );
});

test("ActiveRecordingMiniBar is mounted on both web and native root layouts", async () => {
  const layout = await read("app/_layout.tsx");
  const matches = layout.match(/<ActiveRecordingMiniBar\s*\/>/g) || [];
  assert.equal(matches.length, 2, "ActiveRecordingMiniBar must be mounted in both web and native branches");
});

test("InterruptedRecordingBanner is mounted on Home so crash recovery is visible on relaunch", async () => {
  const home = await read("app/index.tsx");
  assert.match(home, /<InterruptedRecordingBanner\s*\/>/);
});

test("SlideToRecord supports TalkBack, keyboard, and single-tap activation (WCAG 2.1 SC 2.5.1)", async () => {
  const home = await read("app/index.tsx");
  assert.match(home, /accessibilityRole="button"/);
  assert.match(home, /accessibilityActions=\{\[\{\s*name:\s*"activate"/);
  assert.match(home, /onAccessibilityAction=/);
  assert.match(home, /isCleanTap/);
});

test("Android RecordingForegroundService uses START_NOT_STICKY, guards SecurityException, cleans up onTaskRemoved, and adds PendingIntent", async () => {
  const fgs = await read("android/app/src/main/java/ms/aifor/app/recording/RecordingForegroundService.kt");
  assert.match(fgs, /return START_NOT_STICKY/);
  assert.doesNotMatch(fgs, /return START_STICKY/);
  assert.match(fgs, /catch \(e: SecurityException\)/);
  assert.match(fgs, /PendingIntent\.getActivity/);
  assert.match(fgs, /setContentIntent/);
  assert.match(fgs, /override fun onTaskRemoved[\s\S]*?stopForeground\(STOP_FOREGROUND_REMOVE\)/);
  assert.doesNotMatch(fgs, /presence_video_busy/);
});

test("Android RecordingForegroundModule and JS wrapper guard update/stop against FGS start race", async () => {
  const mod = await read("android/app/src/main/java/ms/aifor/app/recording/RecordingForegroundModule.kt");
  const js = await read("lib/recording-foreground-service.ts");
  assert.match(mod, /if \(!RecordingForegroundService\.isRunning\) return/);
  assert.match(js, /if \(!native \|\| !isServiceStarted\) return;/);
  assert.match(js, /if \(token !== serviceSessionToken\) return;/);
});

test("Native Android recordings are stored in durable DocumentDir and prewarm does not pop permission dialogs before login", async () => {
  const audio = await read("lib/audio.ts");
  const ctx = await read("lib/active-recording-context.tsx");
  assert.match(audio, /\$\{Dirs\.DocumentDir\}\/recording-/);
  assert.doesNotMatch(audio, /\$\{Dirs\.CacheDir\}\/recording-/);
  assert.match(ctx, /const prewarm = async[\s\S]*?Audio\.getPermissionsAsync\(\)/);
});

test("RecordScreen wires NavigationDrawer feedback/type-to-convert and web fallback registers /settings/developer", async () => {
  const record = await read("app/record.tsx");
  const nav = await read("lib/navigation.tsx");
  assert.doesNotMatch(record, /onFeedback=\{\(\) => \{\}\}/);
  assert.match(record, /onFeedback=\{openFeedback\}/);
  assert.match(record, /handleTypeToConvert\(\)/);
  assert.match(nav, /<Route path="\/settings\/developer" element=\{<SettingsDeveloperScreen \/>\} \/>/);
});

test("Google Play IAP awaits offerings, ignores userCancelled, and avoids false auto-renewal claims for credit packs", async () => {
  const panel = await read("app/settings/_subscription-panel.tsx");
  const choose = await read("app/choose-plan.tsx");
  assert.match(panel, /const offs = await getOfferings\(\)/);
  assert.match(panel, /if \(err\?\.userCancelled\)/);
  assert.match(panel, /one-time purchases that never expire/i);
  assert.match(choose, /planPurchasesEnabled\s*\?/);
  assert.match(choose, /do not auto-renew/i);
});
