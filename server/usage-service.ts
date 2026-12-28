import { storage } from "./storage";
import {
  TIER_ALLOWED_FILE_TYPES,
  TIER_LIMITS,
  TIER_TOKEN_ALLOWANCES,
  TRANSCRIPTION_TOKENS_PER_SECOND,
} from "@shared/plan-limits";
import type { User } from "@shared/schema";
import { getModelCreditMultiplier } from "@shared/model-credit-pricing";
import {
  SELF_SERVICE_MODULE_CATALOG,
  getSelfServiceModuleCatalogEntry,
  type SelfServiceModuleState,
} from "@shared/self-service-modules";

const MODULE_CONVERSION_TYPES: Record<string, string[]> = Object.fromEntries(
  Object.entries(SELF_SERVICE_MODULE_CATALOG).map(([moduleName, module]) => [
    moduleName,
    [...module.conversionTypes],
  ]),
);

const ALL_MODULE_TYPES = Object.values(MODULE_CONVERSION_TYPES).flat();

/**
 * Packs that must not reach anyone yet: absent from every module state and
 * absent from the conversion-type allowlist. The hosted build gives the super
 * admin a preview; the CE has no super-admin surface at all, so here the gate
 * has no exception — nobody sees or reaches an unshipped pack.
 */
const UNSHIPPED_MODULES = new Set<string>(["saint"]);

export function isModuleShipped(moduleName: string): boolean {
  return !UNSHIPPED_MODULES.has(moduleName);
}

export type SubscriptionTier = "free" | "base" | "pro";
export type DisplayTier = SubscriptionTier;

export type ConversionTypeAccessResult = {
  allowed: boolean;
  tier: SubscriptionTier;
  requiredTier: SubscriptionTier | null;
  requiredModule?: string | null;
  moduleEligible?: boolean;
  moduleEnabled?: boolean;
};

const HARD_ABSOLUTE_LIMITS = {
  // CE: safety rails against runaway usage, not plan limits — no real
  // self-hosted usage profile reaches these. maxRecordingSeconds tracks the
  // longest LIVE-take promise in the shared ladder (Pro, 30 min) and
  // maxMediaImportSeconds the longest import promise (Pro, 60 min), so these
  // rails never clamp a tier below what the documentation advertises.
  maxRecordingSeconds: 3600,
  maxMediaImportSeconds: 3600,
  maxFileUploadMB: 500,
  // Ceiling for an uploaded audio/video file handed to the pipeline. The
  // imported original is discarded after its audio is extracted, so this
  // guards bandwidth rather than storage.
  maxMediaUploadMB: 2048,
  maxStorageMb: 102400,
};


export const TIER_CONVERSION_TYPES: Record<SubscriptionTier, string[]> = {
  free: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "general_request", "github_issue"],
  base: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "action_items", "research_questions", "prompt", "blog_post", "linkedin_post", "podcast_script", "project_plan", "calendar_event", "requirements", "bibliography", "spreadsheet", "video_script", "office_memo", "white_paper", "slide_deck", "general_request", "github_issue"],
  pro: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "action_items", "research_questions", "prompt", "blog_post", "linkedin_post", "podcast_script", "project_plan", "calendar_event", "requirements", "bibliography", "spreadsheet", "video_script", "office_memo", "white_paper", "slide_deck", "general_request", "github_issue"],
};

export const FREE_CONVERSION_TYPES = TIER_CONVERSION_TYPES.free;

function getMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

export async function getUserTierFast(userId: string): Promise<SubscriptionTier> {
  // CE: self-hosted open core — every user gets the full (pro) experience.
  // No hosted plan tiers, no billing hooks, no RevenueCat/Stripe lookups.
  return "pro";
}

export async function getUserTier(userId: string): Promise<SubscriptionTier> {
  return "pro"; // CE: no hosted plan tiers (see getUserTierFast).
}

/**
 * The hosted build gates features on a prepaid ladder that sits above the real
 * subscription tier; the CE has no bought plans, so the two values are the same
 * here. Both functions exist anyway: shared call sites and the shared client
 * contract (`featureTier` in the usage summary) must have one shape in both
 * builds, and a CE operator granting credits should not fork that contract.
 */
export function effectiveFeatureTierFromBuckets(
  tier: SubscriptionTier,
  purchasedBalance: number | null | undefined,
): SubscriptionTier {
  if (tier !== "free") return tier;
  return (purchasedBalance ?? 0) > 0 ? "base" : "free";
}

export async function getEffectiveFeatureTier(userId: string): Promise<SubscriptionTier> {
  return getUserTier(userId);
}

export function getTierLimits(tier: SubscriptionTier) {
  return TIER_LIMITS[tier];
}

export function transcriptionTokenCost(durationSeconds: number): number {
  const seconds = Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0;
  return Math.round(seconds * TRANSCRIPTION_TOKENS_PER_SECOND);
}

/**
 * LLM usage object as reported by OpenAI-compatible providers. Groq/OpenAI use
 * prompt_tokens + completion_tokens; DeepSeek and some others use
 * input_tokens + output_tokens; a few only expose total_tokens.
 */
export interface LlmUsage {
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  total_tokens?: number | null;
}

/**
 * Compute the token cost of a conversion. Prefers the actual model usage when
 * the provider exposes it; otherwise FALLS BACK to a rough ~4 chars/token
 * estimate (flagged in code) so the balance still moves when a provider does
 * not report usage.
 */
export function computeConversionTokenCost(opts: {
  usage?: LlmUsage | null;
  inputText?: string;
  outputText?: string;
  modelId?: string | null;
}): number {
  const usage = opts.usage;
  let core: number;
  if (usage) {
    if (Number.isFinite(usage.prompt_tokens) && Number.isFinite(usage.completion_tokens)) {
      core = Math.max(1, Math.round((usage.prompt_tokens as number) + (usage.completion_tokens as number)));
    } else if (Number.isFinite(usage.input_tokens) && Number.isFinite(usage.output_tokens)) {
      core = Math.max(1, Math.round((usage.input_tokens as number) + (usage.output_tokens as number)));
    } else if (Number.isFinite(usage.total_tokens)) {
      core = Math.max(1, Math.round(usage.total_tokens as number));
    } else {
      const inputChars = opts.inputText?.length ?? 0;
      const outputChars = opts.outputText?.length ?? 0;
      core = Math.max(1, Math.round((inputChars + outputChars) / 4));
    }
  } else {
    // Fallback estimate — no usage object was available from the provider.
    const inputChars = opts.inputText?.length ?? 0;
    const outputChars = opts.outputText?.length ?? 0;
    core = Math.max(1, Math.round((inputChars + outputChars) / 4));
  }
  // No model id → multiplier ×1; an unknown id fails closed at the shared
  // UNKNOWN_MODEL_RATE. Mirrors the hosted build so credit costs agree.
  const providedId = typeof opts.modelId === "string" ? opts.modelId.trim() : "";
  const multiplier = providedId ? getModelCreditMultiplier(providedId) : 1.0;
  return Math.max(1, Math.ceil(core * multiplier));
}

export interface UserTokenBalance {
  balance: number;
  monthlyAllowance: number;
  tier: SubscriptionTier;
  displayTier: DisplayTier;
  credited: boolean;
}

/**
 * Read the running token balance, applying the lazy monthly allowance credit.
 * When the user's tokenAllowanceMonth differs from the current month, the tier
 * allowance is added first (netting any carried-over negative balance from a
 * conversion grace or a prior month) and the month stamp is persisted.
 */
export async function getUserTokenBalance(userId: string): Promise<UserTokenBalance> {
  const tier = await getUserTierFast(userId);
  const user = await storage.users.get(userId);
  const monthKey = getMonthKey();
  const allowanceMonth = user?.tokenAllowanceMonth ?? null;
  const credited = allowanceMonth !== monthKey;
  let balance = user?.tokenBalance ?? 0;
  if (credited) {
    balance += TIER_TOKEN_ALLOWANCES[tier];
    await storage.users.update(userId, {
      tokenBalance: Math.round(balance),
      tokenAllowanceMonth: monthKey,
    });
  }
  return {
    balance: Math.round(balance),
    monthlyAllowance: TIER_TOKEN_ALLOWANCES[tier],
    tier,
    displayTier: tier,
    credited,
  };
}

/**
 * Apply a signed delta to the user's token balance (lazy monthly credit first).
 * Returns the new running balance, which may be negative after a grace
 * conversion.
 */
async function mutateTokenBalance(userId: string, delta: number): Promise<number> {
  const tier = await getUserTierFast(userId);
  const user = await storage.users.get(userId);
  const monthKey = getMonthKey();
  const allowanceMonth = user?.tokenAllowanceMonth ?? null;
  let balance = user?.tokenBalance ?? 0;
  if (allowanceMonth !== monthKey) {
    balance += TIER_TOKEN_ALLOWANCES[tier];
  }
  balance += delta;
  await storage.users.update(userId, {
    tokenBalance: Math.round(balance),
    tokenAllowanceMonth: monthKey,
  });
  return Math.round(balance);
}

export interface TranscriptionLimitResult {
  allowed: boolean;
  capReached?: boolean;
  cap?: number;
  cost: number;
  balance: number;
  monthlyAllowance: number;
  tier: SubscriptionTier;
  displayTier?: DisplayTier;
  proAccessEnabled?: boolean;
}

/**
 * HARD transcription gate. The cost is known up front (audio duration ×
 * TRANSCRIPTION_TOKENS_PER_SECOND), so transcription is blocked before it
 * starts when the running balance cannot cover the cost.
 */
import { enforceSpendingCap } from "./spending-cap";

export async function checkTranscriptionLimit(
  userId: string,
  durationSeconds: number,
): Promise<TranscriptionLimitResult> {
  const cost = transcriptionTokenCost(durationSeconds);
  const tb = await getUserTokenBalance(userId);
  // Spend-cap parity with main (audit G1). CE ships no billing UI, but a
  // self-hosted operator can set `spendingCap` directly on their account
  // document; unset/≤0 means no cap.
  // CE single ledger: balance covers the monthly grant, so spent = grant - balance.
  const monthSpent = Math.max(0, tb.monthlyAllowance - tb.balance);
  const capDecision = enforceSpendingCap(
    (await storage.users.get(userId))?.spendingCap ?? null,
    monthSpent,
    cost,
  );
  if (!capDecision.allowed) {
    return {
      allowed: false,
      capReached: true,
      cap: capDecision.cap,
      cost,
      balance: tb.balance,
      monthlyAllowance: tb.monthlyAllowance,
      tier: tb.tier,
      displayTier: tb.displayTier,
      proAccessEnabled: tb.tier === "pro",
    };
  }
  return {
    allowed: tb.balance >= cost,
    cost,
    balance: tb.balance,
    monthlyAllowance: tb.monthlyAllowance,
    tier: tb.tier,
    displayTier: tb.displayTier,
    proAccessEnabled: tb.tier === "pro",
  };
}

/**
 * Deduct a completed transcription's token cost (duration × tokens/second).
 * The transcription must already be hard-gated by checkTranscriptionLimit
 * before it starts — this never blocks, it just moves the balance.
 */
export async function deductTranscriptionTokens(
  userId: string,
  durationSeconds: number,
): Promise<number> {
  return mutateTokenBalance(userId, -transcriptionTokenCost(durationSeconds));
}

export interface ConversionLimitResult {
  allowed: boolean;
  balance: number;
  monthlyAllowance: number;
  tier: SubscriptionTier;
  displayTier?: DisplayTier;
  proAccessEnabled?: boolean;
  friendsAdvancedConversion?: boolean;
  capReached?: boolean;
  cap?: number;
  unitCostCents?: number;
  costSoFarCents?: number;
}

/**
 * Estimate the minimum AI Credits required to run a conversion based on the
 * input character length (~4 chars/token) and the resolved model's credit
 * multiplier. Used by the pre-flight gate so an account with 1 credit left
 * cannot launch a 50,000-token 24x model conversion and clamp to zero.
 *
 * Ported verbatim from main: the CE meters conversions from the same single
 * ledger, so the anti-abuse floor has to mean the same thing here.
 */
export function estimateMinimumConversionCredits(opts: {
  inputChars: number;
  modelId?: string | null;
}): number {
  const chars = Number.isFinite(opts.inputChars) ? Math.max(0, opts.inputChars) : 0;
  if (chars <= 0) return 1;
  const estInputTokens = Math.max(1, Math.ceil(chars / 4));
  const providedId = typeof opts.modelId === "string" ? opts.modelId.trim() : "";
  const multiplier = providedId ? getModelCreditMultiplier(providedId) : 1.0;
  return Math.max(1, Math.ceil(estInputTokens * multiplier));
}

/**
 * Conversion credit gate. When `minRequiredCredits` is provided, the balance
 * must cover at least that pre-flight floor (prevents 1-credit abuse on large
 * inputs or expensive models); otherwise a single credit suffices.
 *
 * Historical note: this gate used to be purely soft — `balance > 0` regardless
 * of size, with the overage absorbed by one grace conversion. The floor makes
 * the CE and hosted gates agree, which is what the shipped client and the
 * shipped token-usage test both assume. There is no super-admin bypass here:
 * the CE has no such role.
 */
export async function checkConversionLimit(
  userId: string,
  conversionType?: string,
  minRequiredCredits?: number,
): Promise<ConversionLimitResult> {
  const required =
    typeof minRequiredCredits === "number" && Number.isFinite(minRequiredCredits) && minRequiredCredits > 0
      ? Math.ceil(minRequiredCredits)
      : 1;
  const tb = await getUserTokenBalance(userId);
  // Spend-cap parity with main: stops the NEXT conversion at the cap.
  // CE single ledger: balance covers the monthly grant, so spent = grant - balance.
  const monthSpent = Math.max(0, tb.monthlyAllowance - tb.balance);
  const capDecision = enforceSpendingCap(
    (await storage.users.get(userId))?.spendingCap ?? null,
    monthSpent,
    typeof minRequiredCredits === "number" && Number.isFinite(minRequiredCredits) && minRequiredCredits > 0
      ? required
      : 0,
  );
  if (!capDecision.allowed) {
    return {
      allowed: false,
      capReached: true,
      cap: capDecision.cap,
      balance: tb.balance,
      monthlyAllowance: tb.monthlyAllowance,
      tier: tb.tier,
      displayTier: tb.displayTier,
      proAccessEnabled: tb.tier === "pro",
    };
  }
  return {
    allowed: tb.balance >= required,
    balance: tb.balance,
    monthlyAllowance: tb.monthlyAllowance,
    tier: tb.tier,
    displayTier: tb.displayTier,
    proAccessEnabled: tb.tier === "pro",
  };
}

/**
 * Deduct the actual token cost of a completed conversion. The balance may go
 * negative (the single grace conversion).
 */
export async function deductConversionTokens(
  userId: string,
  tokenCount: number,
): Promise<number> {
  const rounded = Math.max(0, Math.round(tokenCount));
  if (rounded <= 0) {
    return (await getUserTokenBalance(userId)).balance;
  }
  return mutateTokenBalance(userId, -rounded);
}

export async function getMaxRecordingSeconds(userId: string): Promise<number> {
  const tier = await getUserTier(userId);
  return Math.min(TIER_LIMITS[tier].maxRecordingSeconds, HARD_ABSOLUTE_LIMITS.maxRecordingSeconds);
}

export async function getStorageLimit(userId: string): Promise<number> {
  // CE: self-hosted — only the hard safety rail applies (100 GB default).
  return HARD_ABSOLUTE_LIMITS.maxStorageMb * 1024 * 1024;
}

export interface UserUsageSummary {
  /** The tier the LIMITS and conversion catalogue are gated on. CE has no bought
   *  plan tier, so it always equals `tier`; the field exists so the shared client
   *  reads one contract in both builds. */
  featureTier?: SubscriptionTier;
  tier: SubscriptionTier;
  displayTier: DisplayTier;
  tokenBalance: number;
  monthlyTokenBalance: number;
  purchasedTokenBalance: number;
  monthlyTokenAllowance: number;
  tokensUsedThisMonth: number;
  maxRecordingSeconds: number;
  storageMb: number;
  maxFileImportMB: number;
  maxMediaUploadMB: number;
  allowedFileTypes: string[];
  isSuperAdmin: boolean;
  proAccessEnabled: boolean;
  spendingCap: number | null;
}

export async function getUserUsageSummary(userId: string): Promise<UserUsageSummary> {
  const tier = await getUserTier(userId);
  const tokenBalance = await mutateTokenBalance(userId, 0);
  const monthlyTokenAllowance = TIER_TOKEN_ALLOWANCES[tier];

  // Approximate "used this month": allowance minus remaining balance.
  const tokensUsedThisMonth = Math.max(0, monthlyTokenAllowance - tokenBalance);

  return {
    tier,
    // CE has no bought plan tier, so the feature ladder IS the tier. Surfaced
    // because the shared client gates conversion chips on this field.
    featureTier: tier,
    displayTier: tier,
    tokenBalance: tokenBalance === Number.MAX_SAFE_INTEGER ? 0 : tokenBalance,
    // CE is self-hosted: one undifferentiated balance, nothing is purchased.
    monthlyTokenBalance: tokenBalance,
    purchasedTokenBalance: 0,
    monthlyTokenAllowance,
    tokensUsedThisMonth,
    maxRecordingSeconds: HARD_ABSOLUTE_LIMITS.maxRecordingSeconds,
    storageMb: HARD_ABSOLUTE_LIMITS.maxStorageMb,
    maxFileImportMB: HARD_ABSOLUTE_LIMITS.maxFileUploadMB,
    maxMediaUploadMB: HARD_ABSOLUTE_LIMITS.maxMediaUploadMB,
    allowedFileTypes: await getAllowedFileTypes(userId),
    // CE has no super-admin tier; it is deliberately absent from the CE tree.
    isSuperAdmin: false,
    proAccessEnabled: tier === "pro",
    spendingCap: null,
  };
}

/**
 * Ledger-safe admin credit grant/revoke (parity with main, audit G3).
 * Positive credits land in the persisting purchased bucket; negative debits
 * clamp at zero. The CE has no billing UI, so only self-hosted operators
 * (direct DB writes or a future tool) would ever produce these mutations.
 */
export async function creditLedgerTokens(
  userId: string,
  credits: number,
): Promise<{ purchased: number; total: number }> {
  if (!Number.isInteger(credits) || credits === 0) {
    throw new Error("credits must be a non-zero integer");
  }
  // CE has no super-admin concept (self-hosted: every account is the owner's).
  const tier = await getUserTierFast(userId);
  const buckets = await storage.tokenBalances.mutate(userId, {
    monthKey: getMonthKey(),
    monthlyAllowance: TIER_TOKEN_ALLOWANCES[tier],
    ...(credits > 0 ? { credit: credits } : { debit: Math.abs(credits) }),
  });
  if (!buckets) throw new Error("Token balance user was not found.");
  return { purchased: buckets.purchased, total: buckets.total };
}

export async function getMaxFileImportSize(userId: string): Promise<number> {
  // CE: self-hosted — only the hard safety rail applies (500 MB).
  return HARD_ABSOLUTE_LIMITS.maxFileUploadMB * 1024 * 1024;
}

/**
 * Byte ceiling for an uploaded audio/video file. CE applies its own safety
 * rail rather than a plan value, so self-hosted installs can import large
 * lecture recordings without a paid tier.
 */
export async function getMaxMediaUploadSize(userId: string): Promise<number> {
  return HARD_ABSOLUTE_LIMITS.maxMediaUploadMB * 1024 * 1024;
}

/**
 * Duration ceiling for an imported audio/video file. CE applies its own safety
 * rail rather than a plan value, and its import ladder is deliberately longer
 * than its recording ladder — an upload is a background job, not a live take.
 */
export async function getMaxMediaImportSeconds(userId: string): Promise<number> {
  return HARD_ABSOLUTE_LIMITS.maxMediaImportSeconds;
}

export async function getUserModules(userId: string): Promise<string[]> {
  try {
    const rows = await storage.userModules.getByUser(userId);
    return rows.map(r => r.moduleName);
  } catch {
    return [];
  }
}

export async function getUserModuleConversionTypes(userId: string): Promise<string[]> {
  // Default-ON semantic (2026-09-17): a `tier` module is enabled for any
  // eligible subscriber unless they wrote a row with `disabled: true`. Mirror
  // of server/usage-service.ts.
  const tier = await getUserTier(userId);
  let rows: Array<{ moduleName: string; disabled?: boolean }> = [];
  try {
    rows = (await storage.userModules.getByUser(userId)).map((r) => ({
      moduleName: r.moduleName,
      disabled: r.disabled === true,
    }));
  } catch {}
  const disabledSet = new Set(rows.filter((r) => r.disabled).map((r) => r.moduleName));
  const types: string[] = [];
  for (const mod of Object.keys(MODULE_CONVERSION_TYPES)) {
    if (!isModuleShipped(mod)) continue;
    if (!isTierEligibleForModule(tier, mod)) continue;
    if (disabledSet.has(mod)) continue;
    types.push(...MODULE_CONVERSION_TYPES[mod]);
  }
  return types;
}

function getRequiredModuleForConversionType(type: string): string | null {
  for (const [moduleName, conversionTypes] of Object.entries(MODULE_CONVERSION_TYPES)) {
    if (conversionTypes.includes(type)) {
      return moduleName;
    }
  }
  return null;
}

function isTierEligibleForModule(tier: SubscriptionTier, moduleName: string): boolean {
  const requiredTier = getSelfServiceModuleCatalogEntry(moduleName)?.requiredTier;
  if (!requiredTier) return false;
  const tierRank: Record<SubscriptionTier, number> = { free: 0, base: 1, pro: 2 };
  return tierRank[tier] >= tierRank[requiredTier];
}

export async function getSelfServiceModuleState(userId: string, moduleName: string): Promise<SelfServiceModuleState | null> {
  const catalogEntry = getSelfServiceModuleCatalogEntry(moduleName);
  if (!catalogEntry) return null;
  // An unshipped pack answers with no state at all: no switch, no toggle, no
  // API path that reaches it.
  if (!isModuleShipped(moduleName)) return null;
  const requiredTier = catalogEntry.requiredTier;

  const tier = await getUserTier(userId);
  let rows: Array<{ moduleName: string; disabled?: boolean }> = [];
  try {
    rows = (await storage.userModules.getByUser(userId)).map((r) => ({
      moduleName: r.moduleName,
      disabled: r.disabled === true,
    }));
  } catch {}
  const rowForModule = rows.find((r) => r.moduleName === moduleName);
  const isExplicitlyDisabled = rowForModule?.disabled === true;

  // Default-ON semantic (2026-09-17): eligible subscribers get `tier` modules
  // enabled by default; a row with `disabled: true` is the ONLY way to turn
  // one off. See server/usage-service.ts for the full rationale.
  const isTierEligible = isTierEligibleForModule(tier, moduleName);
  const effectiveEnabled = isTierEligible && !isExplicitlyDisabled;

  return {
    moduleName: moduleName as SelfServiceModuleState["moduleName"],
    accessModel: catalogEntry.accessModel,
    requiredTier,
    eligible: isTierEligible,
    enabled: effectiveEnabled,
    effectiveEnabled,
    userCanToggle: isTierEligible,
  };
}

export async function getSelfServiceModulesForUser(userId: string): Promise<SelfServiceModuleState[]> {
  const states = await Promise.all(
    Object.keys(SELF_SERVICE_MODULE_CATALOG).map((moduleName) => getSelfServiceModuleState(userId, moduleName)),
  );
  return states.filter((state): state is SelfServiceModuleState => !!state);
}

export async function isConversionTypeAllowed(userId: string, type: string): Promise<ConversionTypeAccessResult> {
  // Unshipped packs are refused before every other rule, and the CE has no
  // super-admin preview, so there is no role that reaches them.
  const unshippedModule = getRequiredModuleForConversionType(type);
  if (unshippedModule && !isModuleShipped(unshippedModule)) {
    return {
      allowed: false,
      tier: await getUserTier(userId),
      requiredTier: getSelfServiceModuleCatalogEntry(unshippedModule)?.requiredTier || "pro",
      requiredModule: unshippedModule,
      moduleEligible: false,
      moduleEnabled: false,
    };
  }

  if (ALL_MODULE_TYPES.includes(type)) {
    const tier = await getUserTier(userId);
    const requiredModule = getRequiredModuleForConversionType(type);
    const moduleTypes = await getUserModuleConversionTypes(userId);
    if (moduleTypes.includes(type)) {
      return { allowed: true, tier, requiredTier: null, requiredModule, moduleEligible: true, moduleEnabled: true };
    }
    return {
      allowed: false,
      tier,
      requiredTier: getSelfServiceModuleCatalogEntry(requiredModule || "")?.requiredTier || "pro",
      requiredModule,
      moduleEligible: requiredModule ? isTierEligibleForModule(tier, requiredModule) : false,
      moduleEnabled: false,
    };
  }

  const tier = await getUserTier(userId);
  const allowedTypes = TIER_CONVERSION_TYPES[tier];
  if (allowedTypes.includes(type)) {
    return { allowed: true, tier, requiredTier: null, requiredModule: null, moduleEligible: true, moduleEnabled: true };
  }
  const tiers: SubscriptionTier[] = ["free", "base", "pro"];
  let requiredTier: SubscriptionTier = "base";
  for (const t of tiers) {
    if (TIER_CONVERSION_TYPES[t].includes(type)) {
      requiredTier = t;
      break;
    }
  }
  return { allowed: false, tier, requiredTier, requiredModule: null, moduleEligible: false, moduleEnabled: false };
}

export async function getAllowedFileTypes(userId: string): Promise<string[]> {
  const tier = await getUserTier(userId);
  return TIER_ALLOWED_FILE_TYPES[tier];
}

export function getRequiredTierForFileType(ext: string): SubscriptionTier | null {
  const tiers: SubscriptionTier[] = ["free", "base", "pro"];
  for (const t of tiers) {
    if (TIER_ALLOWED_FILE_TYPES[t].includes(ext)) {
      return t;
    }
  }
  return null;
}

export function getRequiredTierForConversionType(type: string): SubscriptionTier | null {
  const tiers: SubscriptionTier[] = ["free", "base", "pro"];
  for (const t of tiers) {
    if (TIER_CONVERSION_TYPES[t].includes(type)) {
      return t;
    }
  }
  return null;
}

export {
  TIER_LIMITS,
  HARD_ABSOLUTE_LIMITS,
  MODULE_CONVERSION_TYPES,
  ALL_MODULE_TYPES,
};
