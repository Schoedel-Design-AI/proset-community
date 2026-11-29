import { type AIClientProvider, getAIModel, hasDedicatedAIProviderConfig, hasOpenAIConfig } from "./openai-client";
import { cmsService } from "./modules/ai-customization/cms-service";
import {
  getModelCreditMultiplier,
} from "../shared/model-credit-pricing";

export type ConversionModelClass = "simple" | "intermediate" | "advanced" | "academic" | "saint";

/** Legacy alias from the two-bucket era ("regular" | "advanced"). Routes now
 *  carry the full five-class name in `bucket`; consumers that never switched
 *  keep compiling against the old type name. */
export type ConversionModelBucket = ConversionModelClass;

export type UserSelectableConversionModelId =
  | "gemma4"
  | "mimo_v2_6_flash"
  | "beam"
  | "minimax_m3_1_flash"
  | "nemotron_3_super"
  | "mimo_v2_6_pro"
  | "deepseek_v4_pro"
  | "glm_5_3"
  | "muse_spark_open"
  | "hy4"
  | "kimi_k3_1_pro"
  | "kimi_k3";

/** Single payment source (Barry, 2026-11-26 late): the ONLY user-selectable
 *  conversion models are Ollama Cloud hosted open models. NO GPT open-weight
 *  model (Barry, 2026-11-26 evening). Catalog shape (Barry, 2026-11-26 night):
 *  the top 5 of Barry's per-class quality survey — top 3 unlocked for base
 *  (free + <$100 packs), all 5 via the "More models" $100/$200 unlock. Beam is
 *  wired at its surveyed spot (Simple #3) despite the earlier verification
 *  hold. deepseek_v4_1_flash falls outside every top-5 and is dormant like the
 *  GPT-OSS lanes (rate map + served alias retained for billing history).
 *  Clef is physically excluded (decision-model API only). Stored user
 *  preferences carrying retired ids resolve to null and reset to the class
 *  default (the same reset the closed-model trim used). */

export interface UserConversionModelPreferences {
  simpleModelId: UserSelectableConversionModelId | null;
  intermediateModelId: UserSelectableConversionModelId | null;
  advancedModelId: UserSelectableConversionModelId | null;
  academicModelId: UserSelectableConversionModelId | null;
  saintModelId: UserSelectableConversionModelId | null;
  /** Legacy single-bucket field — readable after migration, never written by v2 clients. */
  regularModelId?: UserSelectableConversionModelId | null;
}

/** Normalizes any stored/partial preference shape (legacy v1 or v2) into the
 *  five-class schema. Legacy `regularModelId` maps to `intermediate`;
 *  `advancedModelId` keeps its class across the rename. */
export function migrateModelPreferences(
  raw: Partial<UserConversionModelPreferences> | null | undefined,
): UserConversionModelPreferences {
  const empty = {
    simpleModelId: null,
    intermediateModelId: null,
    advancedModelId: null,
    academicModelId: null,
    saintModelId: null,
  };
  const intermediate = raw?.intermediateModelId ?? raw?.regularModelId ?? null;
  return { ...empty, ...raw, intermediateModelId: intermediate, regularModelId: raw?.regularModelId ?? null };
}

export interface UserSelectableConversionModelOption {
  id: UserSelectableConversionModelId;
  label: string;
  version: string;
  description: string;
  descriptionEs: string;
  provider: AIClientProvider;
  model: string;
  bucket: ConversionModelBucket;
  /** Picker stats (single-sourced in shared/model-credit-pricing.ts).
   *  User-facing units only: the N× rate, the context window. Ollama's raw
   *  per-token prices and burn measurements stay server-side (shared maps +
   *  tests/support/model-stats-reference.md) — never shipped to clients. */
  rate: number;
  contextWindow: number;
}

export interface ConversionModelRoute {
  provider: AIClientProvider;
  model: string;
  reason: string;
  bucket: ConversionModelBucket;
  selectedModelId: UserSelectableConversionModelId | null;
  customApiKey?: string;
  customBaseUrl?: string;
}

const DEFAULT_CONTEXT_WINDOWS: Partial<Record<UserSelectableConversionModelId, number>> = {
  gemma4: 128_000,
  beam: 1_000_000,
  mimo_v2_6_flash: 1_000_000,
  mimo_v2_6_pro: 1_000_000,
  minimax_m3_1_flash: 976_000,
  nemotron_3_super: 1_000_000,
  muse_spark_open: 1_000_000,
  hy4: 1_000_000,
  kimi_k3_1_pro: 1_000_000,
  deepseek_v4_pro: 1_000_000,
  glm_5_3: 1_000_000,
  kimi_k3: 1_000_000,
};

export function getConversionModelInputLimit(
  route: ConversionModelRoute,
  reservedTokens = 12_000,
): number {
  const providerOverride = Number(
    process.env[`AI_CONTEXT_WINDOW_${route.provider.toUpperCase()}`],
  );
  const configuredWindow = Number.isFinite(providerOverride) && providerOverride > 0
    ? providerOverride
    : route.selectedModelId
      ? DEFAULT_CONTEXT_WINDOWS[route.selectedModelId]
      : servedModelContextWindow(route.model);
  return Math.max(16_000, (configuredWindow || 64_000) - reservedTokens);
}

function servedModelContextWindow(model: string): number | undefined {
  const normalized = model.toLowerCase();
  if (normalized.startsWith("gpt-oss")) return 128_000;
  if (normalized.includes("gpt-6-sol")) return 256_000;
  if (normalized.includes("gpt-6-luna")) return 128_000;
  if (normalized.includes("gpt-5.4")) return 192_000;
  return undefined;
}

/** Ordered fallback chain: class routes (primary + backups) + legacy OpenAI. */
export interface ConversionModelRouteChain {
  routes: ConversionModelRoute[];
  bucket: ConversionModelBucket;
}

const SCAFFOLDED_CONVERSION_TYPES = new Set([
  "scaffolded_project_plan",
  "scaffolded_action_items",
]);

const DATA_CREATION_CONVERSION_TYPES = new Set([
  "calendar_event",
  "requirements",
  "spreadsheet",
]);

const ADVANCED_COMPLEXITY_CONVERSION_TYPES = new Set([
  "academic_research",
  "bibliography",
  "course_syllabus",
  "prompt",
]);

/** Lightweight conversion types that ride the cheapest lane. Deliberately
 *  narrower than the legacy nano list: `project_plan` rides the intermediate
 *  lane (Barry-confirmed five-class table, 2026-11-26). */
const SIMPLE_CONVERSION_TYPES = new Set([
  "bullet_points",
  "notes",
  "outline",
  "research_questions",
  "summary",
  "todo_list",
  "text_message",
]);

/** Core copy + lane metadata; the full option with billing stats is derived at
 *  build time (stats single-sourced in shared/model-credit-pricing.ts). */
interface UserSelectableConversionModelCore {
  id: UserSelectableConversionModelId;
  label: string;
  version: string;
  description: string;
  descriptionEs: string;
  provider: AIClientProvider;
  bucket: ConversionModelBucket;
}

const MODEL_DEFINITIONS: Record<UserSelectableConversionModelId, UserSelectableConversionModelCore> = {
  beam: {
    version: "latest",
    id: "beam",
    label: "Beam",
    // Machine version verified against ollama.com/pricing + a live probe (2026-11-26).
    description: "Reflection AI's open 501B MoE (23B active, Apache 2.0) — frontier reasoning at the cheapest rate (1×).",
    descriptionEs: "El MoE abierto de Reflection AI (501B, 23B activos, Apache 2.0) — razonamiento de frontera a la tarifa más barata (1×).",
    provider: "ollama",
    bucket: "simple",
  },
  mimo_v2_6_flash: {
    version: "latest",
    id: "mimo_v2_6_flash",
    label: "MiMo V2.6 Flash",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Xiaomi's efficiency-tuned MoE (309B, 15B active) with 1M context — leanest answers on the board (1×).",
    descriptionEs: "El MoE de eficiencia de Xiaomi (309B, 15B activos) con contexto de 1M — las respuestas más livianas de la lista (1×).",
    provider: "ollama",
    bucket: "simple",
  },
  minimax_m3_1_flash: {
    version: "latest",
    id: "minimax_m3_1_flash",
    label: "MiniMax M3.1 Flash",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Fast multimodal Flash model (428B, 976K context) tuned for agents and quick everyday results (1×).",
    descriptionEs: "Modelo Flash multimodal rápido (428B, contexto de 976K) afinado para agentes y resultados rápidos de todos los días (1×).",
    provider: "ollama",
    bucket: "simple",
  },
  nemotron_3_super: {
    version: "latest",
    id: "nemotron_3_super",
    label: "Nemotron 3 Super",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "NVIDIA's 120B reasoning model (12B active) with open weights, data, and recipe (1×).",
    descriptionEs: "El modelo de razonamiento de NVIDIA (120B, 12B activos) con pesos, datos y receta abiertos (1×).",
    provider: "ollama",
    bucket: "simple",
  },
  mimo_v2_6_pro: {
    version: "latest",
    id: "mimo_v2_6_pro",
    label: "MiMo V2.6 Pro",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Xiaomi's flagship MoE (1.02T, 42B active) — the best everyday prose in our live sampling (2×).",
    descriptionEs: "El MoE insignia de Xiaomi (1.02T, 42B activos) — la mejor prosa de todos los días en nuestra prueba en vivo (2×).",
    provider: "ollama",
    bucket: "intermediate",
  },
  hy4: {
    version: "latest",
    id: "hy4",
    label: "Hy4",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Tencent's 770B flagship (49B active) with 1M context and vision — deep-research muscle; its deeper thinking step costs more (4.5×).",
    descriptionEs: "El buque insignia de Tencent (770B, 49B activos) con contexto de 1M y visión — músculo de investigación profunda; su paso de razonamiento profundo cuesta más (4.5×).",
    provider: "ollama",
    bucket: "advanced",
  },
  muse_spark_open: {
    version: "latest",
    id: "muse_spark_open",
    label: "Muse Spark Open",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Native multimodal frontier MoE (816B, 42B active) with 1M context for long-horizon work (7×).",
    descriptionEs: "MoE frontera multimodal nativo (816B, 42B activos) con contexto de 1M para trabajo de largo aliento (7×).",
    provider: "ollama",
    bucket: "academic",
  },
  kimi_k3_1_pro: {
    version: "latest",
    id: "kimi_k3_1_pro",
    label: "Kimi K3.1 Pro",
    // Machine version verified against ollama.com/library (2026-11-26).
    description: "Moonshot's 3T-class multimodal flagship with 1M context — newest frontier open model (16×).",
    descriptionEs: "La insignia multimodal clase-3T de Moonshot con contexto de 1M — el modelo abierto frontera más nuevo (16×).",
    provider: "ollama",
    bucket: "academic",
  },
  deepseek_v4_pro: {
    version: "latest",
    id: "deepseek_v4_pro",
    label: "DeepSeek V4 Pro",
    description: "Deep-reasoning open model on Ollama Cloud — burns credits faster (7×, la tarifa base).",
    descriptionEs: "Modelo abierto para razonamiento profundo en Ollama Cloud — consume créditos más rápido (7×, la tarifa base).",
    provider: "ollama",
    bucket: "advanced",
  },
  gemma4: {
    version: "latest",
    id: "gemma4",
    label: "Gemma 4",
    // Machine version verified against ollama.com/pricing (2026-11-26).
    description: "Google's open Gemma 4 at the cheapest rate on Ollama Cloud — leads every class (1×, la tarifa base).",
    descriptionEs: "El Gemma 4 abierto de Google a la tarifa más barata en Ollama Cloud — encabeza todas las clases (1×, la tarifa base).",
    provider: "ollama",
    bucket: "simple",
  },
  glm_5_3: {
    version: "latest",
    id: "glm_5_3",
    label: "GLM-5.3",
    description: "Strong general-purpose open model on Ollama Cloud — burns credits faster (7.5×, la tarifa base).",
    descriptionEs: "Modelo abierto de uso general sólido en Ollama Cloud — consume créditos más rápido (7.5×, la tarifa base).",
    provider: "ollama",
    bucket: "intermediate",
  },
  kimi_k3: {
    version: "latest",
    id: "kimi_k3",
    label: "Kimi K3",
    description: "1M-context frontier open model on Ollama Cloud — highest rate; burns credits fastest (24×).",
    descriptionEs: "Modelo abierto frontera con contexto de 1M en Ollama Cloud — la tarifa más alta; consume créditos más rápido (24×).",
    provider: "ollama",
    bucket: "advanced",
  },
};

/** Cheap-first per-class candidate lists (Barry, 2026-11-26 late — Ollama
 *  Cloud becomes the conversion source; single payment source). The ONLY
 *  selectable lanes are the five Ollama Cloud hosted open models; the retired
 *  qwen/deepseek/fireworks/groq providers stay dormant in server/
 *  openai-client.ts (registry + tests kept, Anthropic-dormant style). Index 0
 *  is the class's DEFAULT PRIMARY; when the user picks, their pick becomes
 *  primary and the remaining four act as backups in cheap-first order.
 *  Rates: gemma4 1× (floor), deepseek_v4_1_flash 2×, deepseek_v4_pro 7×,
 *  glm_5_3 7.5×, kimi_k3 24× — Gemma 4 leads every class (Barry, 2026-11-26
 *  evening: no GPT open-weight model; Gemma 4 at every level). */
/** Per-class top-5 (Barry, 2026-11-26 night — from his ranked survey; Beam at
 *  its listed Simple #3). Index 0 is the class's DEFAULT PRIMARY (quality
 *  ranked, not cheapest-first — Barry's "top 3 for base, top 5 for pro" rule
 *  supersedes cheapest-leading for the non-Simple classes). Base (free + <$100
 *  packs) sees the top 3; the "More models" $100/$200 packs unlock all 5.
 *  Rates: gemma4/mimo_v2_6_flash/beam/minimax_m3_1_flash/nemotron_3_super 1×,
 *  mimo_v2_6_pro 2×, hy4 4.5×, muse_spark_open 7×, deepseek_v4_pro 7×,
 *  glm_5_3 7.5×, kimi_k3_1_pro 16×, kimi_k3 24×. deepseek_v4_1_flash is
 *  dormant (outside every top-5); gpt_oss and clef are excluded entirely. */
export const CLASS_MODEL_CATALOG: Record<ConversionModelClass, UserSelectableConversionModelId[]> = {
  simple: ["gemma4", "mimo_v2_6_flash", "beam", "minimax_m3_1_flash", "nemotron_3_super"],
  intermediate: ["mimo_v2_6_pro", "gemma4", "minimax_m3_1_flash", "mimo_v2_6_flash", "nemotron_3_super"],
  advanced: ["deepseek_v4_pro", "glm_5_3", "muse_spark_open", "hy4", "kimi_k3"],
  academic: ["kimi_k3", "kimi_k3_1_pro", "deepseek_v4_pro", "glm_5_3", "muse_spark_open"],
  saint: ["gemma4", "mimo_v2_6_pro", "deepseek_v4_pro", "glm_5_3", "kimi_k3"],
};

/**
 * "More models" — the option tier gate (Barry, 2026-11-26). Free and base
 * feature tiers (any pack below $100, or none) pick among the FIRST THREE
 * cheap-first entries per class; the Pro feature tier — which only a $100/$200
 * pack buys on the prepaid ladder (proLadderUnlockedAt, read by
 * getEffectiveFeatureTier) — unlocks all five, one-time and permanent. Metering
 * is deliberately untouched: a locked stored preference falls back to the class
 * default in the route chain exactly like an out-of-class legacy pick did.
 */
export const FREE_TIER_UNLOCKED_MODEL_COUNT = 3;

/** Only the Pro FEATURE tier sees the full catalog. Accepted as the string the
 *  feature ladder reports ("pro" | "base" | "free") so callers can hand the
 *  result of getEffectiveFeatureTier straight through. */
export function tierSeesFullModelCatalog(featureTier: string | null | undefined): boolean {
  return featureTier === "pro";
}

export type PartitionedClassCatalog = {
  unlocked: UserSelectableConversionModelId[];
  lockedByTier: UserSelectableConversionModelId[];
};

export function partitionClassCatalogForFeatureTier(
  klass: ConversionModelClass,
  featureTier: string | null | undefined,
): PartitionedClassCatalog {
  const catalog = CLASS_MODEL_CATALOG[klass];
  if (tierSeesFullModelCatalog(featureTier)) {
    return { unlocked: [...catalog], lockedByTier: [] };
  }
  return {
    unlocked: catalog.slice(0, FREE_TIER_UNLOCKED_MODEL_COUNT),
    lockedByTier: catalog.slice(FREE_TIER_UNLOCKED_MODEL_COUNT),
  };
}

export function isModelSelectableForFeatureTier(
  id: UserSelectableConversionModelId | string,
  klass: ConversionModelClass,
  featureTier: string | null | undefined,
): boolean {
  return partitionClassCatalogForFeatureTier(klass, featureTier).unlocked.includes(
    id as UserSelectableConversionModelId,
  );
}

/**
 * Stored preferences referencing a tier-locked model resolve gracefully to the
 * class default (null in that class's slot), reusing the legacy
 * classCatalog.includes guard pattern against the tier partition instead.
 * With no featureTier supplied the preferences pass through unchanged, so
 * existing two-argument callers keep their exact behavior.
 */
export function resolvePreferencesForFeatureTier(
  preferences: Partial<UserConversionModelPreferences> | null | undefined,
  featureTier: string | null | undefined,
): Partial<UserConversionModelPreferences> | null {
  if (featureTier === undefined || featureTier === null) return preferences ?? null;
  const migrated = migrateModelPreferences(preferences);
  if (tierSeesFullModelCatalog(featureTier)) return migrated;
  const filtered: UserConversionModelPreferences = { ...migrated };
  for (const klass of MODEL_CLASSES) {
    const key = `${klass}ModelId` as keyof UserConversionModelPreferences;
    const id = filtered[key];
    if (id && !isModelSelectableForFeatureTier(id, klass, featureTier)) {
      filtered[key] = null;
    }
  }
  return filtered;
}

const MODEL_CLASSES: ConversionModelClass[] = ["simple", "intermediate", "advanced", "academic", "saint"];

export function getConversionModelClass(type: string): ConversionModelClass {
  const normalizedType = type.trim();
  if (normalizedType.startsWith("saints_")) return "saint";
  if (ADVANCED_COMPLEXITY_CONVERSION_TYPES.has(normalizedType)) return "academic";
  if (DATA_CREATION_CONVERSION_TYPES.has(normalizedType)) return "advanced";
  if (SCAFFOLDED_CONVERSION_TYPES.has(normalizedType)) return "advanced";
  if (SIMPLE_CONVERSION_TYPES.has(normalizedType)) return "simple";
  return "intermediate"; // unknown types ride the middle lane
}

/** Legacy two-bucket view for callers that classify tier gating only. */
export function getConversionModelBucket(type: string): "regular" | "advanced" {
  const klass = getConversionModelClass(type);
  return klass === "simple" || klass === "intermediate" ? "regular" : "advanced";
}

function getPreferenceForClass(
  preferences: Partial<UserConversionModelPreferences> | null | undefined,
  klass: ConversionModelClass,
): UserSelectableConversionModelId | null {
  const migrated = migrateModelPreferences(preferences);
  switch (klass) {
    case "simple": return migrated.simpleModelId;
    case "intermediate": return migrated.intermediateModelId;
    case "advanced": return migrated.advancedModelId;
    case "academic": return migrated.academicModelId;
    case "saint": return migrated.saintModelId;
  }
}

/** Resolves a stored, configured, or client-supplied id to a current catalog id. */
export function resolveConversionModelId(value: unknown): UserSelectableConversionModelId | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed in MODEL_DEFINITIONS ? (trimmed as UserSelectableConversionModelId) : null;
}

function getConfiguredModelName(id: UserSelectableConversionModelId): string {
  switch (id) {
    // Served strings verified against ollama.com/pricing (2026-11). Each lane's
    // model can be overridden independently for Ollama Cloud renames.
    case "beam":
      return process.env.AI_OLLAMA_BEAM_MODEL?.trim() || "beam:latest";
    case "mimo_v2_6_flash":
      return process.env.AI_OLLAMA_MIMO_V2_6_FLASH_MODEL?.trim() || "mimo-v2.6-flash:latest";
    case "mimo_v2_6_pro":
      return process.env.AI_OLLAMA_MIMO_V2_6_PRO_MODEL?.trim() || "mimo-v2.6-pro:latest";
    case "minimax_m3_1_flash":
      return process.env.AI_OLLAMA_MINIMAX_M3_1_FLASH_MODEL?.trim() || "minimax-m3.1-flash:latest";
    case "nemotron_3_super":
      return process.env.AI_OLLAMA_NEMOTRON_3_SUPER_MODEL?.trim() || "nemotron-3-super:latest";
    case "muse_spark_open":
      return process.env.AI_OLLAMA_MUSE_SPARK_OPEN_MODEL?.trim() || "muse-spark-open:latest";
    case "hy4":
      return process.env.AI_OLLAMA_HY4_MODEL?.trim() || "hy4:latest";
    case "kimi_k3_1_pro":
      return process.env.AI_OLLAMA_KIMI_K3_1_PRO_MODEL?.trim() || "kimi-k3.1-pro:latest";
    case "gemma4":
      // Cloud tags per Ollama's own queue examples (Barry, 2026-11-26).
      return process.env.AI_OLLAMA_GEMMA4_MODEL?.trim() || "gemma4:latest";
    case "deepseek_v4_pro":
      return process.env.AI_OLLAMA_DEEPSEEK_V4_PRO_MODEL?.trim() || "deepseek-v4-pro:latest";
    case "glm_5_3":
      return process.env.AI_OLLAMA_GLM_5_3_MODEL?.trim() || "glm-5.3:latest";
    case "kimi_k3":
      return process.env.AI_OLLAMA_KIMI_K3_MODEL?.trim() || "kimi-k3:latest";
    default:
      return getAIModel(MODEL_DEFINITIONS[id as UserSelectableConversionModelId].provider);
  }
}

/** Billing stats for the picker, single-sourced from shared/model-credit-pricing.ts.
 *  Prices and burn samples are internal reference data — not shipped to clients. */
function deriveBillingStats(id: UserSelectableConversionModelId) {
  return {
    rate: getModelCreditMultiplier(id),
    contextWindow: DEFAULT_CONTEXT_WINDOWS[id] ?? 128_000,
  };
}

function getConfiguredModelOption(id: UserSelectableConversionModelId): UserSelectableConversionModelOption | null {
  const definition = MODEL_DEFINITIONS[id];
  if (!definition) return null;
  // OpenAI-lane entries (provider "default") would use the funded OpenAI key;
  // every current selectable lane rides its dedicated provider instead.
  const isConfigured = definition.provider === "default"
    ? hasOpenAIConfig("default")
    : hasDedicatedAIProviderConfig(definition.provider);
  if (!isConfigured) return null;

  return {
    ...definition,
    model: getConfiguredModelName(id),
    ...deriveBillingStats(id),
  };
}

/** Full per-class option lists, UNFILTERED by provider configuration — the UI
 *  lists all five per class (quality-ranked survey order), mirroring the route
 *  chain, which also runs unconfigured providers only as late backups. */
export function getConversionModelClassOptions(klass: ConversionModelClass): UserSelectableConversionModelOption[] {
  return CLASS_MODEL_CATALOG[klass].map((id) => ({
    ...MODEL_DEFINITIONS[id],
    model: getConfiguredModelName(id),
    ...deriveBillingStats(id),
  }));
}

/** Per-class option lists under the "More models" gate: `unlocked` for the
 *  account's feature tier, `lockedByTier` naming the gated entries (rendered
 *  disabled with an upsell, never silently hidden). */
export function getConversionModelClassOptionsForFeatureTier(
  klass: ConversionModelClass,
  featureTier: string | null | undefined,
): { unlocked: UserSelectableConversionModelOption[]; lockedByTier: UserSelectableConversionModelOption[] } {
  const build = (ids: UserSelectableConversionModelId[]) =>
    ids.map((id) => ({
      ...MODEL_DEFINITIONS[id],
      model: getConfiguredModelName(id),
      ...deriveBillingStats(id),
    }));
  const partition = partitionClassCatalogForFeatureTier(klass, featureTier);
  return { unlocked: build(partition.unlocked), lockedByTier: build(partition.lockedByTier) };
}

export function getConfiguredConversionModelCatalog() {
  const build = (klass: ConversionModelClass) =>
    CLASS_MODEL_CATALOG[klass]
      .map((id) => getConfiguredModelOption(id))
      .filter((option): option is UserSelectableConversionModelOption => !!option);

  const classes = {
    simple: build("simple"),
    intermediate: build("intermediate"),
    advanced: build("advanced"),
    academic: build("academic"),
    saint: build("saint"),
  };

  // Legacy two-bucket views — same shape as the pre-Ollama two-bucket era
  // (1× lanes + premium lanes, cheap-first) for pre-five-class consumers and
  // older clients.
  const regular = buildLegacyBucketOptions(["gemma4", "mimo_v2_6_flash"]);
  const bucketAdvanced = buildLegacyBucketOptions(["deepseek_v4_pro", "glm_5_3", "kimi_k3"]);

  return {
    classes,
    regular,
    advanced: bucketAdvanced,
    defaults: {
      simpleModelId: null,
      intermediateModelId: null,
      academicModelId: null,
      saintModelId: null,
      regularModelId: regular[0]?.id ?? null,
      advancedModelId: bucketAdvanced[0]?.id ?? null,
    } satisfies UserConversionModelPreferences,
  };
}

function buildLegacyBucketOptions(ids: UserSelectableConversionModelId[]): UserSelectableConversionModelOption[] {
  return ids
    .map((id) => getConfiguredModelOption(id))
    .filter((option): option is UserSelectableConversionModelOption => !!option);
}

/** CMS function keys per catalog id. The pre-Ollama rows were tied to the
 *  retired provider lanes (conversion_regular etc.) — the Ollama catalog ids
 *  have no legacy rows, so each rides its per-class key
 *  (conversion_simple/intermediate/advanced/academic/saint); missing keys keep
 *  the env-configured model. */
const LEGACY_CMS_FUNCTION_KEYS: Partial<Record<UserSelectableConversionModelId, string>> = {};

function getCmsFunctionForModel(id: UserSelectableConversionModelId, klass: ConversionModelClass) {
  const legacyKey = LEGACY_CMS_FUNCTION_KEYS[id];
  return legacyKey
    ? cmsService.getAiFunction(legacyKey)
    : cmsService.getAiFunction(`conversion_${klass}`);
}

/** Terminal Ollama-lane safety net: fires only after every class route failed.
 *  Serves Ollama Cloud lanes only — a terminal fallback never lands on a
 *  retired vendor lane or a closed hosted model (Barry single-payment-source
 *  decision, 2026-11-26). */
function resolveTerminalOpenLaneFallbackModel(type: string, klass: ConversionModelClass): ConversionModelRoute {
  const legacySimpleTypesNano = new Set([
    "bullet_points",
    "notes",
    "outline",
    "research_questions",
    "summary",
    "todo_list",
    "text_message",
    "project_plan",
  ]);

  if (type === "academic_research") {
    return {
      provider: "ollama",
      model: "glm-5.3:latest",
      reason: "terminal_open_research_fallback",
      bucket: klass,
      selectedModelId: null,
    };
  }

  if (legacySimpleTypesNano.has(type)) {
    return {
      provider: "ollama",
      model: "gemma4:latest",
      reason: "terminal_open_simple_fallback",
      bucket: klass,
      selectedModelId: null,
    };
  }

  return {
    provider: "ollama",
    model: "gemma4:latest",
    reason: "terminal_open_default_fallback",
    bucket: klass,
    selectedModelId: null,
  };
}

export function resolveConversionModelRoute(
  type: string,
  preferences?: Partial<UserConversionModelPreferences> | null,
): ConversionModelRoute {
  return resolveConversionModelRouteChain(type, preferences).routes[0];
}

/** Build the policy-ordered fallback chain: the per-class catalog (user pick
 *  primary + four cheap-first backups, or the class default order) followed by
 *  the legacy OpenAI terminal fallback. Routes are built from the class
 *  catalog regardless of per-provider configuration — an unconfigured provider
 *  fails its attempt fast and the loop moves to the next backup. */
export function resolveConversionModelRouteChain(
  type: string,
  preferences?: Partial<UserConversionModelPreferences> | null,
  featureTier?: string | null,
): ConversionModelRouteChain {
  const normalizedType = type.trim();
  const klass = getConversionModelClass(normalizedType);
  const classCatalog = CLASS_MODEL_CATALOG[klass];
  const selectedPreference = getPreferenceForClass(
    resolvePreferencesForFeatureTier(preferences, featureTier),
    klass,
  );
  // A stored pick is only honored when it is actually IN this class's catalog
  // (e.g. a pick moved to another class by a catalog reshuffle drops to the
  // class lead — and must not report "user_selected_model" while doing so).
  const pickServesInClass = selectedPreference && classCatalog.includes(selectedPreference);
  const order = pickServesInClass
    ? [selectedPreference!, ...classCatalog.filter((id) => id !== selectedPreference)]
    : classCatalog;

  const routes: ConversionModelRoute[] = order.map((id, index) => {
    const cmsFn = getCmsFunctionForModel(id, klass);
    return {
      provider: MODEL_DEFINITIONS[id].provider,
      model: cmsFn?.model || getConfiguredModelName(id),
      reason: index === 0
        ? (pickServesInClass ? "user_selected_model" : "configured_bucket_default")
        : "user_selected_backup",
      bucket: klass,
      selectedModelId: id,
      customApiKey: cmsFn?.api_key || undefined,
      customBaseUrl: cmsFn?.base_url || undefined,
    };
  });

  // CMS per-type override (e.g. slide_deck): only when the user has not picked
  // a model for the class (same precedence as the two-bucket era).
  const typeCmsOverride = normalizedType === "slide_deck" && !selectedPreference
    ? cmsService.getEffectiveAiConfig("conversion_slide_deck")
    : null;
  if (typeCmsOverride && typeCmsOverride.isActive && typeCmsOverride.apiKey) {
    const providerKey = (typeCmsOverride.provider === "openai" ? "default" : typeCmsOverride.provider) as AIClientProvider;
    return {
      routes: [{
        provider: providerKey,
        model: typeCmsOverride.model,
        reason: "cms_type_override",
        bucket: klass,
        selectedModelId: null,
        customApiKey: typeCmsOverride.apiKey,
        customBaseUrl: typeCmsOverride.baseUrl,
      }],
      bucket: klass,
    };
  }

  routes.push(resolveTerminalOpenLaneFallbackModel(normalizedType, klass));
  return { routes, bucket: klass };
}
