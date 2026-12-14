// CE variant of tests/server/pricing-leak-guards.test.ts.
//
// Differences from main, and why:
//   - DROPPED: "prepaid pack buyers receive cloudSync.syncAllowed=true". The CE
//     sells nothing: server/stripe-service.ts is a billing stub with no prepaid
//     pack notion, so there is no prepaid buyer to entitle.
//   - DROPPED inside the shadow-LLM test: the research_academic_extraction /
//     research_web_synthesis assertions. Those routes are not present in the CE's
//     routes.ts override (the whole research surface post-dates the override).
//     Everything else — reflection on the 1x lane with metering, clarify gating,
//     ollama include_usage, thought-thread metering, and the recording
//     duration-probe guard — is REAL CE coverage and must keep passing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getModelCreditMultiplier } from "../../shared/model-credit-pricing";
import { FREE_STARTER_TOKEN_GRANT, TIER_TOKEN_ALLOWANCES } from "../../shared/plan-limits";

test("free tier uses 10,000 one-time starter grant + 2,500 monthly drip", () => {
  assert.equal(FREE_STARTER_TOKEN_GRANT, 10_000);
  assert.equal(TIER_TOKEN_ALLOWANCES.free, 2_500);
});

test("all :latest Ollama model strings resolve to real multipliers instead of 50x unknown", () => {
  assert.equal(getModelCreditMultiplier("gemma4:latest"), 1.0);
  assert.equal(getModelCreditMultiplier("beam:latest"), 1.0);
  assert.equal(getModelCreditMultiplier("mimo-v2.6-pro:latest"), 2.0);
  assert.equal(getModelCreditMultiplier("hy4:latest"), 4.5);
  assert.equal(getModelCreditMultiplier("deepseek-v4-pro:latest"), 7.0);
  assert.equal(getModelCreditMultiplier("glm-5.3:latest"), 7.5);
  assert.equal(getModelCreditMultiplier("kimi-k3.1-pro:latest"), 16.0);
  assert.equal(getModelCreditMultiplier("kimi-k3:latest"), 24.0);
});

test("all shadow LLM paths and duration-spoof guards are wired in server code", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  const prep = readFileSync("server/modules/thought-threads/preparation.ts", "utf8");
  const recRouter = readFileSync("server/modules/recordings/router.ts", "utf8");

  // 1. runReflection runs on 1x gemma4 and deducts credits.
  const reflIdx = routes.indexOf("async function runReflection(");
  const reflBlock = routes.slice(reflIdx, reflIdx + 5500);
  assert.match(reflBlock, /gemma4:latest/);
  assert.match(reflBlock, /deductConversionTokens/);

  // 2. /api/convert/clarify gates with checkConversionLimit, runs on 1x gemma4, and deducts credits.
  const clarifyIdx = routes.indexOf('app.post("/api/convert/clarify"');
  const clarifyBlock = routes.slice(clarifyIdx, clarifyIdx + 12000);
  assert.match(clarifyBlock, /gemma4:latest/);
  assert.match(clarifyBlock, /checkConversionLimit\(/);
  assert.match(clarifyBlock, /deductConversionTokens\(/);

  // 4. Ollama Cloud streaming requests include_usage.
  assert.match(routes, /route\.provider === "ollama"[\s\S]{0,120}include_usage: true/);

  // 5. Thought Thread preparation checks limits and deducts tokens for both calls.
  assert.match(prep, /checkConversionLimit\(/);
  assert.equal((prep.match(/deductConversionTokens\(/g) || []).length, 2);

  // 6. Stored recording transcription probes actual duration before charging.
  const storedIdx = recRouter.indexOf('router.post("/recordings/:id/transcribe"');
  const storedBlock = recRouter.slice(storedIdx, storedIdx + 12000);
  assert.match(storedBlock, /probeMediaDuration\(sourcePath\)/);
  assert.match(storedBlock, /estimateAudioDurationSeconds\(downloadedBuffer\)/);
  assert.match(storedBlock, /deductTranscriptionTokens\(userId, billableDurationSeconds\)/);
});
