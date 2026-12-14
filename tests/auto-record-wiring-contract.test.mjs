import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

/**
 * Wiring contract for the auto-record-on-open preference (2026-12-02).
 *
 * The preference lives in Preferences (a Switch, default OFF) and the
 * active-recording provider consumes it once per app open. The decision logic
 * itself is unit-tested in tests/lib/auto-record-on-open.test.ts; these are
 * source-reading contracts on the RN wiring (which must not be imported in
 * node tests).
 *
 * Every file asserted here ships to the Community Edition un-overridden
 * (no CE override exists for lib/audio.ts, lib/active-recording-context.tsx,
 * app/settings/preferences.tsx, or lib/i18n.tsx), so main-only contracts are
 * sufficient.
 */
const read = (path) => readFileSync(path, "utf8");

test("the provider consumes the preference through the pure decision", () => {
  const ctx = read("lib/active-recording-context.tsx");
  assert.match(ctx, /import \{[\s\S]*AUTO_RECORD_ON_OPEN_STORAGE_KEY,[\s\S]*shouldAttemptAutoRecord,[\s\S]*\} from "@\/lib\/auto-record-on-open";/);
  // Once-per-open latch, reset on sign-out so a later sign-in can still fire once.
  assert.match(ctx, /const autoRecordAttemptedRef = useRef\(false\);/);
  assert.match(ctx, /autoRecordAttemptedRef\.current = false;\s*\n\s*return;/);
  // Decision inputs: stored setting, live permission, current session state.
  assert.match(ctx, /await AsyncStorage\.getItem\(AUTO_RECORD_ON_OPEN_STORAGE_KEY\)/);
  assert.match(ctx, /const perm = await Audio\.getPermissionsAsync\(\);/);
  assert.match(ctx, /recordingState: stateRef\.current,/);
  // The start call goes through the same forward-declared ref pattern as stop.
  assert.match(ctx, /const startRef = useRef<\(\) => Promise<void>>\(async \(\) => \{\}\);/);
  assert.match(ctx, /useEffect\(\(\) => \{ startRef\.current = start; \}, \[start\]\);/);
  assert.match(ctx, /void startRef\.current\(\);/);
  // Effect keyed on auth so it fires once auth resolves.
  assert.match(ctx, /\}, \[isAuthLoading, user\?\.id\]\);/);
});

test("lib/audio gains a non-prompting permission probe", () => {
  const audio = read("lib/audio.ts");
  assert.match(audio, /export async function getPermissionsAsync\(\)/);
  assert.match(
    audio,
    /Non-prompting permission probe/,
    "the doc comment must state that this path never raises a dialog",
  );
  // Android: check (not request) — PermissionsAndroid.check is the non-dialog API.
  assert.match(audio, /PermissionsAndroid\.check\(PermissionsAndroid\.PERMISSIONS\.RECORD_AUDIO\)/);
});

test("Preferences exposes the toggle with an explicit default-off contract", () => {
  const prefs = read("app/settings/preferences.tsx");
  assert.match(prefs, /import \{ AUTO_RECORD_ON_OPEN_STORAGE_KEY, parseAutoRecordSetting \} from "@\/lib\/auto-record-on-open";/);
  assert.match(prefs, /function AutoRecordOnOpenSetting\(\)/);
  assert.match(prefs, /<AutoRecordOnOpenSetting \/>/);
  assert.match(prefs, /AsyncStorage\.setItem\(AUTO_RECORD_ON_OPEN_STORAGE_KEY, val \? "true" : "false"\)/);
  assert.match(prefs, /const \[enabled, setEnabled\] = useState\(false\);/);
  assert.match(prefs, /testID="auto-record-on-open"/);
});

test("both languages carry the setting copy", () => {
  const i18n = read("lib/i18n.tsx");
  assert.match(i18n, /"settings\.autoRecordOnOpen": "Auto-record on open"/);
  assert.match(i18n, /"settings\.autoRecordOnOpenHint": /);
  assert.match(i18n, /"settings\.autoRecordOnOpen": "Grabar autom[aá]ticamente al abrir"/);
  assert.match(i18n, /"settings\.autoRecordOnOpenHint"/);
});
