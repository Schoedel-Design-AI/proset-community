import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Contract for the transcription language picker (2026-12-04): Auto / English /
// Español / العربية — Urdu deliberately NOT an option (Barry: "I would rather
// Arabic than Urdu"). The stored pref overrides the interface heuristic in
// every transcription path, including failed-record retries.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("the picker offers exactly auto/en/es/ar — no Urdu, nothing else", () => {
  const lib = read("lib/transcription-language.tsx");
  const optionBlock = lib.match(/TRANSCRIPTION_LANGUAGES[\s\S]*?^\];/m);
  assert.ok(optionBlock, "TRANSCRIPTION_LANGUAGES must be defined");
  const keys = [
    ...optionBlock[0].matchAll(/key: "(auto|en|es|ar)"/g),
  ].map((m) => m[1]);
  assert.deepEqual(keys, ["auto", "en", "es", "ar"]);
  assert.doesNotMatch(lib, /"ur"/, "Urdu must not ship as a picker option");
  assert.doesNotMatch(lib, /Urdu/);
  // Arabic ships with its native label.
  assert.match(optionBlock[0], /العربية/);
});

test("the storage key and pref validation are stable", () => {
  const lib = read("lib/transcription-language.tsx");
  assert.match(lib, /TRANSCRIPTION_LANGUAGE_STORAGE_KEY = "transcription_language"/);
  assert.match(lib, /value === "auto" \|\| value === "en" \|\| value === "es" \|\| value === "ar"/);
});

test("transcription requests resolve the language through the stored pref", () => {
  const ctx = read("lib/recordings-context.tsx");
  assert.match(ctx, /cachedTranscriptionLanguagePref\(\)/);
  assert.match(ctx, /resolveTranscriptionLanguage\(/);
  // All three request shapes (web FormData ×2 + native JSON body) use the
  // effective value, never the raw interface-language param.
  assert.equal((ctx.match(/fd\.append\("language", effectiveLanguage\)/g) || []).length, 2);
  assert.match(ctx, /body = JSON\.stringify\(\{ language: effectiveLanguage \|\| undefined \}\)/);
});

test("the provider is mounted above RecordingsProvider so it is always loaded", () => {
  const layout = read("app/_layout.tsx");
  assert.match(layout, /TranscriptionLanguageProvider/);
  const providerIdx = layout.indexOf("<TranscriptionLanguageProvider>");
  const recordingsIdx = layout.indexOf("<RecordingsProvider>");
  assert.ok(providerIdx !== -1 && recordingsIdx !== -1 && providerIdx < recordingsIdx);
});

test("the settings screen surfaces the picker bilingually", () => {
  const prefs = read("app/settings/preferences.tsx");
  assert.match(prefs, /Idioma de transcripción/);
  assert.match(prefs, /Transcription language/);
  assert.match(prefs, /La transcripción en el dispositivo sigue siendo solo en inglés/);
  assert.match(prefs, /On-device transcription remains English-only/);
});
