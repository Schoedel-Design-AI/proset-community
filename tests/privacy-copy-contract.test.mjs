import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Legal-copy truthfulness contracts (2026-12-03 readiness audit).
// i18n.tsx is un-overridden in the CE, so main-only contracts suffice.
const i18n = () => readFileSync("lib/i18n.tsx", "utf8");

test("ToS no longer claims ephemeral voice storage (audit B1-legal)", () => {
  // The voice recordings are persisted (Firestore + S3-compatible bucket), so
  // the "discarded immediately after processing" sentence is false. It must be
  // gone from BOTH languages: assert exact absence in the whole file.
  assert.equal(i18n().split("discarded immediately after processing").length - 1, 0);
});

test("policy names the actual current processors (audit B2/H1/H2/M2/M3)", () => {
  const src = i18n();
  for (const must of ["Ollama Cloud", "Mistral", "DigitalOcean Spaces", "OpenAlex"]) {
    assert.ok(src.includes(must), `missing processor mention: ${must}`);
  }
  // ES carries the retention caveat the EN text already had (audit M1).
  assert.match(src, /seg[u\u00fa]n sus propios calendarios documentados/);
  assert.ok(src.includes("December 2026"), "privacy.lastUpdated must reflect this policy review");
});
