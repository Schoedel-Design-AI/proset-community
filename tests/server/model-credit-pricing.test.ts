import assert from "node:assert/strict";
import test from "node:test";

import {
  getModelCreditMultiplier,
  getTypicalConversionCredits,
  listModelCreditMultipliers,
  MODEL_MEASURED_BURN_TOKENS,
  MODEL_TOKEN_PRICES_1M,
  TYPICAL_CONVERSION_TOKENS,
} from "../../shared/model-credit-pricing";
import { CLASS_MODEL_CATALOG, getConversionModelClassOptions } from "../../server/conversion-model-routing";

test("every selectable model carries verified token prices and a measured burn sample", () => {
  const ids: string[] = Object.values(CLASS_MODEL_CATALOG).flat() as string[];
  assert.ok(ids.includes("hy4") && ids.includes("gemma4"));
  for (const id of ids) {
    const p = MODEL_TOKEN_PRICES_1M[id];
    assert.ok(p, `${id} must have token prices`);
    assert.ok(typeof p.input === "number" && typeof p.output === "number" && p.input > 0 && p.output >= p.input);
    assert.ok(MODEL_MEASURED_BURN_TOKENS[id], `${id} must have a measured burn sample`);
  }
  assert.deepEqual(MODEL_TOKEN_PRICES_1M.hy4, { input: 0.834, output: 2.501 });
  assert.equal(MODEL_MEASURED_BURN_TOKENS.hy4, 1744);
  assert.deepEqual(MODEL_TOKEN_PRICES_1M.gemma4, { input: 0.14, output: 0.4 });
  assert.equal(MODEL_MEASURED_BURN_TOKENS.gemma4, 100);
});

test("the per-class payload carries Proset units only (rate + context; no Ollama prices or burn)", () => {
  const options = getConversionModelClassOptions("saint");
  const gemma = options.find((o) => o.id === "gemma4")!;
  assert.equal(gemma.rate, 1.0);
  assert.equal(gemma.contextWindow, 128_000);
  const kimi = options.find((o) => o.id === "kimi_k3")!;
  assert.equal(kimi.rate, 24.0);
  assert.equal(kimi.contextWindow, 1_000_000);
  // Ollama's raw prices and burn samples stay server-side:
  for (const o of options) {
    assert.equal((o as unknown as Record<string, unknown>).priceInPer1M, undefined);
    assert.equal((o as unknown as Record<string, unknown>).priceOutPer1M, undefined);
    assert.equal((o as unknown as Record<string, unknown>).measuredBurnTokens, undefined);
  }
  // The internal reference maps still carry the verified figures:
  assert.deepEqual(MODEL_TOKEN_PRICES_1M.hy4, { input: 0.834, output: 2.501 });
  assert.equal(MODEL_MEASURED_BURN_TOKENS.hy4, 1744);
});

test("regular catalog models price at 1.0", () => {
  // Ollama Cloud lanes — the only selectable conversion models (2026-11-26).
  assert.equal(getModelCreditMultiplier("gpt_oss_20b"), 1.0); // 0.1875/0.375 = 0.5 → ×1 floor
  assert.equal(getModelCreditMultiplier("gpt_oss_120b"), 1.0); // exact anchor blend (0.375/0.375)
  // Dormant provider-lane ids keep their historical rates (long-tail billing).
  assert.equal(getModelCreditMultiplier("deepseek_flash_fireworks"), 1.0);
  assert.equal(getModelCreditMultiplier("deepseek_flash"), 1.0);
  assert.equal(getModelCreditMultiplier("groq_qwen_36_27b"), 1.0);
  assert.equal(getModelCreditMultiplier("qwen_35_14b"), 1.0);
  assert.equal(getModelCreditMultiplier("groq_gpt_oss_120b"), 1.0); // anchor-class; floor
});

test("expensive models burn proportionally faster (Barry rule: rates per model)", () => {
  // Ollama Cloud premium lanes (blend ÷ $0.375 anchor; <10 → nearest 0.5).
  assert.equal(getModelCreditMultiplier("deepseek_v4_pro"), 7.0); // 2.64/0.375 = 7.04 → 7.0
  assert.equal(getModelCreditMultiplier("deepseek_v4_1_flash"), 2.0); // blend (0.30+1.20)/2 = 0.75/0.375 = 2.0
  assert.equal(getModelCreditMultiplier("deepseek-v4.1-flash"), 2.0); // served-string alias
  assert.equal(getModelCreditMultiplier("glm_5_3"), 7.5); // 2.90/0.375 = 7.73 → 7.5
  assert.equal(getModelCreditMultiplier("kimi_k3"), 24.0); // 9.00/0.375 = 24.0
  assert.equal(getModelCreditMultiplier("deepseek_advanced"), 3.5); // dormant lane, kept
  assert.equal(getModelCreditMultiplier("gpt-6-sol"), 16.0); // GPT-6 series premium
  assert.equal(getModelCreditMultiplier("gpt_6_sol"), 16.0); // catalog id alias
  assert.equal(getModelCreditMultiplier("claude-opus-5-5"), 32.0); // future selectable
  assert.equal(getModelCreditMultiplier("claude-fable-5-2"), 64.0);
});

test("ollama served strings rate the same as their catalog ids", () => {
  assert.equal(getModelCreditMultiplier("gpt-oss:20b"), 1.0);
  assert.equal(getModelCreditMultiplier("gpt-oss:120b"), 1.0);
  assert.equal(getModelCreditMultiplier("deepseek-v4-pro"), 7.0);
  assert.equal(getModelCreditMultiplier("glm-5.3"), 7.5);
  assert.equal(getModelCreditMultiplier("kimi-k3"), 24.0);
});

test("unknown models fail closed at the frontier-class rate", () => {
  assert.equal(getModelCreditMultiplier(null), 50.0);
  assert.equal(getModelCreditMultiplier("brand-new-model-just-shipped"), 50.0);
});

test("the typical-conversion estimate scales the class's typical artifact by the model rate", () => {
  // Barry (2026-11-26): the picker shows an ESTIMATED credits-per-typical-
  // conversion next to the rate note. Anchored to the server's own fallback
  // size assumption (~4 chars per token) for a typical artifact per class; the
  // tokens × multiplier shape matches computeConversionTokenCost billing.
  assert.deepEqual(TYPICAL_CONVERSION_TOKENS, {
    simple: 400,
    intermediate: 700,
    advanced: 1200,
    academic: 1200,
    saint: 700,
  });
  assert.equal(getTypicalConversionCredits("simple", "gemma4"), 400);
  assert.equal(getTypicalConversionCredits("intermediate", "gemma4"), 700);
  assert.equal(getTypicalConversionCredits("intermediate", "kimi_k3"), 16800); // 700 × 24
  assert.equal(getTypicalConversionCredits("advanced", "deepseek_v4_pro"), 8400); // 1200 × 7
  assert.equal(getTypicalConversionCredits("academic", "glm_5_3"), 9000); // 1200 × 7.5
  assert.equal(getTypicalConversionCredits("saint", "gpt_oss_120b"), 700);
});

test("the estimate degrades sanely, never promises exactness", () => {
  // Unknown class falls to the middle-of-ladder typical size, never throws.
  assert.equal(getTypicalConversionCredits("not-a-class", "gpt_oss_20b"), 700);
  // Unknown model rides the fail-closed frontier rate (consistent billing).
  assert.equal(getTypicalConversionCredits("intermediate", "brand-new-model"), 35000);
});

test("retired provider-lane ids never served via this map fail closed", () => {
  assert.equal(getModelCreditMultiplier("deepseek_v4_flash"), 50.0); // retired — not a current id
  assert.equal(getModelCreditMultiplier("qwen_35_14b_late"), 50.0); // typo-shaped id
});

test("every multiplier is a finite number >= 1", () => {
  for (const { id, multiplier } of listModelCreditMultipliers()) {
    assert.ok(Number.isFinite(multiplier) && multiplier >= 1, `${id} has bad multiplier`);
  }
});
