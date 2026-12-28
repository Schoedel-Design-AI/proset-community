import assert from "node:assert/strict";
import test from "node:test";
import { buildConversionSource } from "../../shared/conversion-source";

test("prompt context is labeled and never replaces the transcript", () => {
  const source = buildConversionSource({
    transcript: "I want to protect two mornings for focused work.",
    promptText: "What happened this week that you want to keep?",
  });
  assert.match(source, /^\[PROMPT THE USER ANSWERED\]\nWhat happened this week/);
  assert.match(source, /\[VOICE TRANSCRIPT\]\nI want to protect/);
  const promptIndex = source.indexOf("[PROMPT THE USER ANSWERED]");
  const transcriptIndex = source.indexOf("[VOICE TRANSCRIPT]");
  assert.ok(promptIndex >= 0 && transcriptIndex > promptIndex);
});

test("omitting prompt context leaves the existing source shape unchanged", () => {
  const source = buildConversionSource({
    transcript: "Transcript",
    customText: "Context",
  });
  assert.equal(
    source,
    "[VOICE TRANSCRIPT]\nTranscript\n\n[ADDITIONAL CONTEXT FROM USER]\nContext",
  );
});
