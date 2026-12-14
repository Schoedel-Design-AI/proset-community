/**
 * Per-model burn rates: billed credits = provider tokens × this multiplier.
 * Rate = the model's blend (50/50 input/output, NO cache discount, OFF-PEAK
 * provider pricing) relative to the DeepSeek Flash anchor ($0.375/M billed
 * token), ratios < 10 rounded to the nearest 0.5 (floor ×1) and ≥ 10 rounded
 * UP to the next 0.5 (cost-conservative). Barry's rules (2026-11-25):
 * expensive models MUST burn faster; unknown models default to ×50
 * (fail-closed — a late-2026 frontier blend is $30-105/M and can go
 * NEGATIVE-margin at ×1 vs the $200 pack's $100/M credit value). Proset
 * catalog display ids map to provider model strings via the Mathesar CMS;
 * "gpt-*"/"claude-*" keys here are the SERVED provider model strings, and the
 * underscore keys are Proset catalog display ids (aliasing their served
 * strings).
 */
export type ModelCreditMultiplier = { id: string; multiplier: number };

/** Token prices per 1M tokens (input → output), $, verified against
 *  ollama.com/pricing + per-model library pages (2026-11-26). Keyed by catalog
 *  id (dormant ids included for long-tail billing). Single source for the
 *  picker's price columns.
 *  Reference table: tests/support/model-stats-reference.md */
export const MODEL_TOKEN_PRICES_1M: Record<string, { input: number; output: number }> = {
  gemma4: { input: 0.14, output: 0.4 },
  beam: { input: 0.125, output: 0.4 },
  mimo_v2_6_flash: { input: 0.14, output: 0.28 },
  mimo_v2_6_pro: { input: 0.435, output: 0.87 },
  minimax_m3_1_flash: { input: 0.15, output: 0.6 },
  nemotron_3_super: { input: 0.015, output: 0.6 },
  hy4: { input: 0.834, output: 2.501 },
  muse_spark_open: { input: 1.25, output: 4.25 },
  deepseek_v4_pro: { input: 1.32, output: 3.96 },
  glm_5_3: { input: 1.4, output: 4.4 },
  kimi_k3_1_pro: { input: 2.0, output: 10.0 },
  kimi_k3: { input: 3.0, output: 15.0 },
  deepseek_v4_1_flash: { input: 0.3, output: 1.2 }, // dormant
};

/** Measured billed-output tokens for a standard ~100-word conversion probe
 *  ("parish announcement email", one probe per model, 2026-11-26). A sample —
 *  burn varies by task — surfaced in the picker as "≈N tokens (sampled)".
 *  Reference table: tests/support/model-stats-reference.md */
export const MODEL_MEASURED_BURN_TOKENS: Partial<Record<string, number>> = {
  gemma4: 100,
  beam: 378,
  mimo_v2_6_flash: 110,
  mimo_v2_6_pro: 100,
  minimax_m3_1_flash: 200,
  nemotron_3_super: 390,
  hy4: 1744,
  muse_spark_open: 701,
  deepseek_v4_pro: 352,
  glm_5_3: 954,
  kimi_k3_1_pro: 634,
  kimi_k3: 458,
};

const MODEL_CREDIT_MULTIPLIERS: Record<string, number> = {
  // Proset catalog (regular lane — Flash-class or cheaper, all ×1)
  qwen_35_14b: 1.0,
  deepseek_flash: 1.0,
  deepseek_flash_fireworks: 1.0,
  groq_qwen_36_27b: 1.0,
  groq_gpt_oss_120b: 1.0,
  // Ollama Cloud lanes — the ONLY selectable conversion models (Barry,
  // 2026-11-26 late). Anchor $0.375/M blend; ×1 floor on the cheap pair.
  gpt_oss_20b: 1.0, // blend $0.1875/M → 0.5 → ×1 floor (dormant lane, kept for long-tail billing)
  gpt_oss_120b: 1.0, // exact anchor blend (dormant lane, kept)
  gemma4: 1.0, // blend (0.14+0.40)/2 = $0.27/M < anchor → ×1 floor
  beam: 1.0, // blend (0.125+0.40)/2 = $0.2625/M < anchor → ×1 floor
  mimo_v2_6_flash: 1.0, // blend (0.14+0.28)/2 = $0.21/M → ×1 floor
  minimax_m3_1_flash: 1.0, // blend (0.15+0.60)/2 = $0.375/M = exact anchor → ×1
  nemotron_3_super: 1.0, // blend (0.015+0.60)/2 = $0.3075/M → ×1 floor
  mimo_v2_6_pro: 2.0, // blend (0.435+0.87)/2 = $0.6525/M → 1.74 → 2.0
  hy4: 4.5, // blend (0.834+2.501)/2 = $1.6675/M → 4.44 → 4.5
  muse_spark_open: 7.0, // blend (1.25+4.25)/2 = $2.75/M → 7.33 → 7.0
  kimi_k3_1_pro: 16.0, // blend (2.00+10.00)/2 = $6.00/M → 16
  deepseek_v4_pro: 7.0, // blend $2.64/M → 7.04 → 7.0
  deepseek_v4_1_flash: 2.0, // dormant (outside every top-5, kept for billing history)
  glm_5_3: 7.5, // blend $2.90/M → 7.73 → 7.5
  kimi_k3: 24.0, // blend $9.00/M → 24.0
  // Ollama Cloud SERVED provider model strings (alias the catalog ids above,
  // covering both :cloud and :latest tags so terminal fallbacks and auxiliary
  // server calls never trigger UNKNOWN_MODEL_RATE = 50×).
  "gpt-oss:20b": 1.0, // dormant long-tail kept
  "gpt-oss:120b": 1.0, // dormant long-tail kept
  "gemma4:cloud": 1.0,
  "gemma4:latest": 1.0,
  "beam:cloud": 1.0,
  "beam:latest": 1.0,
  "mimo-v2.6-flash:cloud": 1.0,
  "mimo-v2.6-flash:latest": 1.0,
  "minimax-m3.1-flash:cloud": 1.0,
  "minimax-m3.1-flash:latest": 1.0,
  "nemotron-3-super:cloud": 1.0,
  "nemotron-3-super:latest": 1.0,
  "mimo-v2.6-pro:cloud": 2.0,
  "mimo-v2.6-pro:latest": 2.0,
  "hy4:cloud": 4.5,
  "hy4:latest": 4.5,
  "muse-spark-open:cloud": 7.0,
  "muse-spark-open:latest": 7.0,
  "kimi-k3.1-pro:cloud": 16.0,
  "kimi-k3.1-pro:latest": 16.0,
  "deepseek-v4-pro:cloud": 7.0,
  "deepseek-v4-pro:latest": 7.0,
  "deepseek-v4.1-flash:cloud": 2.0,
  "deepseek-v4.1-flash:latest": 2.0,
  "glm-5.3:cloud": 7.5,
  "glm-5.3:latest": 7.5,
  "kimi-k3:cloud": 24.0,
  "kimi-k3:latest": 24.0,
  "deepseek-v4-pro": 7.0,
  "deepseek-v4.1-flash": 2.0,
  "glm-5.3": 7.5,
  "kimi-k3": 24.0,
  // Proset catalog (advanced lane — DeepSeek V4-Pro blend $1.32/M = 3.52×)
  deepseek_advanced: 3.5,
  // Selectable catalog ids (Phase 1b) — underscore aliases of the served
  // provider model strings below.
  gpt_6_luna: 1.0,
  gpt_6_sol: 16.0,
  claude_sonnet_5_5: 16.0,
  claude_opus_5_5: 32.0,
  // Fallback-served OpenAI models — legacy chains RE-POINTED to the GPT-6
  // series (Barry rule 2026-11-26: all GPT models in the 6 series); the
  // gpt-5.4 keys below remain only as long-tail insurance if any chain still
  // serves a 5.x string.
  "gpt-6-luna": 1.0,
  "gpt-6-sol": 16.0,
  "gpt-5.4-nano": 1.0,
  "gpt-5.4-mini": 7.0,
  "gpt-5.4": 23.5,
  // Claude frontier lineups (served provider model strings).
  "claude-sonnet-5-5": 16.0,
  "claude-opus-5-5": 32.0,
  "claude-fable-5-2": 64.0,
  "claude-haiku-5-5": 1.0, // Flash-class anchor tier — CMS may route here
  // Reserved/fail-closed map entries — rate-mapped but not yet selectable.
  "gpt-5.6-luna": 2.0,
  "gpt-5.6-terra": 19.0,
  "gpt-5.6-sol": 47.0,
  "gpt-6-astra": 80.0,
};

export const UNKNOWN_MODEL_RATE = 50.0;

export function getModelCreditMultiplier(modelId: unknown): number {
  if (typeof modelId !== "string") return UNKNOWN_MODEL_RATE;
  const value = MODEL_CREDIT_MULTIPLIERS[modelId.trim()];
  return typeof value === "number" && value >= 1 ? value : UNKNOWN_MODEL_RATE;
}

export function listModelCreditMultipliers(): ModelCreditMultiplier[] {
  return Object.entries(MODEL_CREDIT_MULTIPLIERS)
    .map(([id, multiplier]) => ({ id, multiplier }))
    .filter(({ multiplier }) => multiplier >= 1);
}

/**
 * Estimated credits per TYPICAL conversion, per class (Barry, 2026-11-26).
 * The picker shows this estimate next to the raw rate note so the burn is
 * concrete, but always estimate-labeled ("≈", "typical") — never an exact
 * promise. The token sizes reuse the server's own fallback sizing assumption
 * (~4 characters per token) for a typical artifact per class: a summary
 * (~1,600 chars), an email (~2,800), a plan or dataset (~4,800), a research
 * draft (~4,800), a homily (~2,800).
 */
export const TYPICAL_CONVERSION_TOKENS: Record<string, number> = {
  simple: 400,
  intermediate: 700,
  advanced: 1200,
  academic: 1200,
  saint: 700,
};

const DEFAULT_TYPICAL_CONVERSION_TOKENS = TYPICAL_CONVERSION_TOKENS.intermediate;

/** Credits a typical class artifact would burn on the given model:
 *  typical output tokens × the model's credit multiplier. Unknown classes fall
 *  back to the middle ladder size; unknown models ride the fail-closed rate —
 *  the same behavior the actual billing produces. */
export function getTypicalConversionCredits(
  conversionClass: string | null | undefined,
  modelId: unknown,
): number {
  const tokens =
    (conversionClass && TYPICAL_CONVERSION_TOKENS[conversionClass]) || DEFAULT_TYPICAL_CONVERSION_TOKENS;
  return Math.round(tokens * getModelCreditMultiplier(modelId));
}
