import assert from "node:assert/strict";
import test from "node:test";

import {
  filterRoutesByLanguageCoverage,
  VOXTRAL_COVERED_LANGUAGES,
} from "../../server/transcription-routing";
import {
  resolveTranscriptionLanguage,
  cachedTranscriptionLanguagePref,
  cacheTranscriptionLanguagePref,
} from "../../lib/transcription-language";
import type { TranscriptionRoute } from "../../server/transcription-routing";

function route(provider: "groq" | "mistral" | "openai", model: string): TranscriptionRoute {
  return {
    provider,
    model,
    timeoutMs: 30_000,
    hedgeAfterMs: 1_200,
    customApiKey: undefined,
    customBaseUrl: undefined,
  };
}

const FULL_CHAIN = [route("groq", "whisper-large-v3-turbo"), route("mistral", "voxtral-mini-2602"), route("openai", "gpt-4o-transcribe")];

test("arabic pins drop the Voxtral lane from the hedge race", () => {
  const filtered = filterRoutesByLanguageCoverage(FULL_CHAIN, "ar");
  assert.deepEqual(filtered.map((r) => r.provider), ["groq", "openai"]);
});

test("Voxtral-covered languages keep the full hedge chain", () => {
  for (const language of ["es", "en", "fr", "pt", "hi"]) {
    const filtered = filterRoutesByLanguageCoverage(FULL_CHAIN, language);
    assert.equal(filtered.length, 3, `${language} must keep all lanes`);
  }
});

test("language coverage is case-insensitive and tolerant of whitespace / unknown codes", () => {
  assert.deepEqual(
    filterRoutesByLanguageCoverage(FULL_CHAIN, " AR ").map((r) => r.provider),
    ["groq", "openai"],
  );
  // An uncovered-but-unknown code still filters Voxtral: coverage, not fame.
  assert.deepEqual(
    filterRoutesByLanguageCoverage(FULL_CHAIN, "zu").map((r) => r.provider),
    ["groq", "openai"],
  );
});

test("auto-detect (no explicit language) keeps the full chain untouched", () => {
  assert.equal(filterRoutesByLanguageCoverage(FULL_CHAIN, undefined), FULL_CHAIN);
});

test("a Voxtral-only chain is never stranded empty", () => {
  const voxtralOnly = [route("mistral", "voxtral-mini-2602")];
  assert.deepEqual(filterRoutesByLanguageCoverage(voxtralOnly, "ar"), voxtralOnly);
});

test("Voxtral coverage list itself does not advertise Arabic", () => {
  assert.equal(VOXTRAL_COVERED_LANGUAGES.has("ar"), false);
  assert.equal(VOXTRAL_COVERED_LANGUAGES.has("ur"), false);
});

test("an explicit pref beats the Spanish interface heuristic; auto preserves it", () => {
  assert.equal(resolveTranscriptionLanguage("ar", "es"), "ar");
  assert.equal(resolveTranscriptionLanguage("en", "es"), "en");
  assert.equal(resolveTranscriptionLanguage("auto", "es"), "es");
  assert.equal(resolveTranscriptionLanguage("auto", "en"), undefined);
  assert.equal(resolveTranscriptionLanguage("auto", undefined), undefined);
  assert.equal(resolveTranscriptionLanguage(null, "es"), "es");
});

test("the cached pref reader exposes the stored pick synchronously", () => {
  const before = cachedTranscriptionLanguagePref();
  try {
    cacheTranscriptionLanguagePref("ar");
    assert.equal(cachedTranscriptionLanguagePref(), "ar");
  } finally {
    cacheTranscriptionLanguagePref(before);
  }
});
