// Source contract for the interrupted-recording banner (recording-persistence
// plan, Task 3). react-test-renderer isn't available in this repo, so the
// precedent from tests/app/transcription-language-contract.test.ts applies:
// assert against source and the t() dictionary, with the recovery module's
// one-shot decision behavior covered by tests/lib/active-recording-recovery.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

const banner = read("components/InterruptedRecordingBanner.tsx");
const record = read("app/record.tsx");
const i18n = read("lib/i18n.tsx");
const provider = read("lib/active-recording-context.tsx");

const EN_BODY =
  "A recording was interrupted when Proset Notes closed. That take could not be restored.";
const ES_BODY =
  "Una grabación se interrumpió al cerrar Proset Notes. Esa toma no se pudo recuperar.";
const EN_CONTINUE = "Continue interrupted recording?";
const ES_CONTINUE = "¿Continuar la grabación interrumpida?";
const BODY_KEY = "record.interruptedBannerBody";
const CONTINUE_KEY = "record.interruptedBannerContinueTitle";
const CONFIRM_KEY = "record.interruptedBannerContinueConfirm";
const DISCARD_KEY = "record.interruptedBannerContinueDiscard";

test("(a) the banner component exists and renders the exact bilingual body copy", () => {
  // The component resolves the copy through the t() dictionary under
  // record.interruptedBannerBody, and the dictionary ships the exact
  // verbatim strings for both languages.
  assert.match(banner, new RegExp(`t\\("${BODY_KEY}"\\)`));
  assert.ok(
    i18n.includes(`"${BODY_KEY}": "${EN_BODY}"`),
    "EN dictionary must carry the plan's exact body copy",
  );
  assert.ok(
    i18n.includes(`"${BODY_KEY}": "${ES_BODY}"`),
    "ES (MX-ES) dictionary must carry the plan's exact body copy",
  );
  // Dismiss affordance exists (X button wired to the provider's dismissal).
  assert.match(banner, /dismissLostTakeNotice/);
  assert.match(banner, /testID="interrupted-recording-banner"/);
});

test("(b) the banner is mounted inside app/record.tsx, between header and card", () => {
  assert.match(record, /import InterruptedRecordingBanner from "@\/components\/InterruptedRecordingBanner";/);
  assert.match(record, /<InterruptedRecordingBanner\s*\/>/);
  const headerIdx = record.indexOf(`testID="record-page-header"`);
  const bannerIdx = record.indexOf("<InterruptedRecordingBanner");
  const cardIdx = record.indexOf(`testID="record-card"`);
  assert.ok(headerIdx !== -1 && bannerIdx !== -1 && cardIdx !== -1);
  assert.ok(
    headerIdx < bannerIdx && bannerIdx < cardIdx,
    "banner must render between the record-page header and the record card",
  );
});

test("(c) the Task 6 continue-variant consumes the reserved keys with both action labels", () => {
  const en = i18n.includes(`"${CONTINUE_KEY}": "${EN_CONTINUE}"`);
  const es = i18n.includes(`"${CONTINUE_KEY}": "${ES_CONTINUE}"`);
  assert.ok(en, "EN continue-prompt copy must be in lib/i18n.tsx (en)");
  assert.ok(es, "ES (MX-ES) continue-prompt copy must be in lib/i18n.tsx (es)");
  // Task 6 landed: the banner consumes the reserved title key verbatim.
  assert.match(banner, new RegExp(`t\\("${CONTINUE_KEY}"\\)`));
  // The action labels ship in both languages and are not copied English.
  assert.equal((i18n.match(new RegExp(`"${CONFIRM_KEY}": "([^"]+)"`, "g")) || []).length, 2, `${CONFIRM_KEY} is defined once per dictionary`);
  assert.equal((i18n.match(new RegExp(`"${DISCARD_KEY}": "([^"]+)"`, "g")) || []).length, 2, `${DISCARD_KEY} is defined once per dictionary`);
  for (const key of [CONFIRM_KEY, DISCARD_KEY]) {
    const values = i18n.split(`"${key}": "`).slice(1).map((entry) => entry.slice(0, entry.indexOf('",')));
    assert.equal(values.length, 2, `${key} must be defined once per dictionary (English and Spanish)`);
    assert.notEqual(values[0], values[1], `${key} must be translated, not copied from English`);
  }
  assert.match(banner, new RegExp(`t\\("${CONFIRM_KEY}"\\)`));
  assert.match(banner, new RegExp(`t\\("${DISCARD_KEY}"\\)`));
});

test("(d5) the continue variant is wired to the provider's restore API", () => {
  // The provider exposes the restore offer and the two user choices (locked
  // integrity rules: never auto-uploaded, user choice only, cleared on both).
  assert.match(provider, /restorableSession: RestorableRecordingSummary \| null;/);
  assert.match(provider, /continueRestoredRecording: \(\) => Promise<void>;/);
  assert.match(provider, /discardRestoredRecording: \(\) => Promise<void>;/);
  assert.match(provider, /const continueRestoredRecording = useCallback/);
  assert.match(provider, /const discardRestoredRecording = useCallback/);
  // The banner branch consumes exactly those three signals.
  assert.match(banner, /restorableSession/);
  assert.match(banner, /continueRestoredRecording/);
  assert.match(banner, /discardRestoredRecording/);
  assert.match(banner, /interrupted-recording-restore-banner/);
  assert.match(banner, /testID="interrupted-recording-restore-continue"/);
  assert.match(banner, /testID="interrupted-recording-restore-discard"/);
});

test("(d) one-shot semantics: provider re-arms only from recovery's one-shot decision", () => {
  // The banner consumes the transient state from the provider.
  assert.match(provider, /lostTakeNotice: boolean;/);
  assert.match(provider, /dismissLostTakeNotice: \(\) => void;/);
  // Raised exactly once in the provider, gated on the recovery decision.
  assert.equal(
    (provider.match(/setLostTakeNotice\(true\)/g) || []).length,
    1,
    "there must be exactly one place that raises the lost-take notice",
  );
  const raised = provider.match(
    /if \(decision\.interrupted[\s\S]*?setLostTakeNotice\(true\);/,
  );
  assert.ok(
    raised,
    "the notice must be raised only inside the decision.interrupted branch",
  );
  // The recovery module's one-shot clear stays in place, so the same
  // detection can never fire twice for one interrupted session.
  assert.match(provider, /if \(decision\.shouldClear\) \{/);
  assert.match(provider, /await clearRecoverySnapshot\(\);/);
  // Dismissal (X button) clears the transient state.
  assert.match(provider, /setLostTakeNotice\(false\)/);
});
