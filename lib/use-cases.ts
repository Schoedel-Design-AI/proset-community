import {
  CONVERSION_COMPLEXITY_MAP,
  CONVERSION_TYPES,
  getRequiredTierForConversionType,
  TIER_DISPLAY_NAMES,
  type SubscriptionTier,
} from "@/lib/utils";
import {
  isConversionTypeOffered,
  UNSHIPPED_PACK_MODULES,
  type ConversionAccess,
} from "@/lib/conversion-availability";
import { getTypicalConversionCredits } from "@/shared/model-credit-pricing";
import { SELF_SERVICE_MODULE_CATALOG, type SelfServiceModuleState } from "@/shared/self-service-modules";

export type UseCaseInputMode = "new_take" | "existing_source" | "either";
export type UseCaseDelivery = "copy" | "share" | "export" | "calendar" | "pptx" | "thread";
export type UseCaseTag =
  | "planning"
  | "wellness"
  | "decisions"
  | "relationships"
  | "learning"
  | "faith"
  | "work"
  | "memory"
  | "admin"
  | "journal";

export type UseCaseExample = {
  /** Source used to generate the example, in the user's language. */
  sourceKey: string;
  /** Real output excerpt generated through this card's conversion type. */
  outputKey: string;
  /** ISO timestamp of the generation run. */
  testedAt: string;
  /** Model used for the example, for re-testing when routing changes. */
  model: string;
};

export type UseCaseCard = {
  id: string;
  typeKey: string;
  inputMode: UseCaseInputMode;
  delivery: UseCaseDelivery;
  seconds: number;
  tags: UseCaseTag[];
  titleKey: string;
  questionKey: string;
  whyKey: string;
  example: UseCaseExample;
  freeFallbackType?: string;
  revisit?: { days: number; mode: "read" | "retake" };
};

export type UseCaseAccessState =
  | { state: "available"; effectiveTypeKey: string; moduleName?: string; requiredTier?: SubscriptionTier }
  | { state: "enable_module"; effectiveTypeKey: string; moduleName: string; moduleLabel: string; fallbackTypeKey?: string }
  | { state: "locked"; effectiveTypeKey: string; requiredTier: SubscriptionTier; fallbackTypeKey?: string }
  | { state: "checking"; effectiveTypeKey: string; reason: "usage" | "modules" }
  | { state: "hidden" };

const MODULE_BY_TYPE = new Map(
  CONVERSION_TYPES.filter((type) => type.module).map((type) => [type.value, type.module!]),
);

const MODULE_LABEL = new Map(
  Object.entries(SELF_SERVICE_MODULE_CATALOG).map(([key, value]) => [key, value.displayName]),
);

export function getUseCaseCard(id: string | null | undefined): UseCaseCard | undefined {
  if (!id) return undefined;
  return USE_CASE_CARDS.find((card) => card.id === id);
}

export function getConversionTypeLabel(typeKey: string): string {
  return CONVERSION_TYPES.find((type) => type.value === typeKey)?.label ?? typeKey;
}

export function localizedConversionTypeLabel(
  typeKey: string,
  translate: (key: any) => string,
): string {
  const key = `conversion.${typeKey}`;
  const translated = translate(key);
  return translated === key ? getConversionTypeLabel(typeKey) : translated;
}

export function getUseCaseTypeLabel(card: UseCaseCard): string {
  return getConversionTypeLabel(card.typeKey);
}

/**
 * Resolve what this account can do with a card right now.
 *
 * Core rule: never auto-preselect a locked destination. A paid card may be
 * shown as a deliberate preview, but its CTA must be a purchase/enable action
 * or a real free fallback.
 */
export function resolveUseCaseAccess(
  card: UseCaseCard,
  access: ConversionAccess,
): UseCaseAccessState {
  const moduleName = MODULE_BY_TYPE.get(card.typeKey);
  if (moduleName && UNSHIPPED_PACK_MODULES.has(moduleName)) return { state: "hidden" };
  if (isConversionTypeOffered(card.typeKey, access)) {
    return {
      state: "available",
      effectiveTypeKey: card.typeKey,
      moduleName,
      requiredTier: getRequiredTierForConversionType(card.typeKey) ?? undefined,
    };
  }

  const fallbackTypeKey =
    card.freeFallbackType && isConversionTypeOffered(card.freeFallbackType, access)
      ? card.freeFallbackType
      : undefined;

  if (moduleName) {
    const moduleState = access.moduleStates?.find(
      (state) => state.moduleName === moduleName,
    ) as SelfServiceModuleState | undefined;
    const moduleLabel = MODULE_LABEL.get(moduleName) ?? moduleName;
    if (moduleState?.eligible || moduleState?.userCanToggle) {
      return {
        state: "enable_module",
        effectiveTypeKey: card.typeKey,
        moduleName,
        moduleLabel,
        fallbackTypeKey,
      };
    }
    return {
      state: "locked",
      effectiveTypeKey: card.typeKey,
      requiredTier: moduleState?.requiredTier ?? "base",
      fallbackTypeKey,
    };
  }

  return {
    state: "locked",
    effectiveTypeKey: card.typeKey,
    requiredTier: getRequiredTierForConversionType(card.typeKey) ?? "base",
    fallbackTypeKey,
  };
}

/** Internal pricing estimate; not shown on use-case surfaces. */
export function estimateUseCaseConversionCredits(
  typeKey: string,
  modelId: unknown,
): number {
  return getTypicalConversionCredits(CONVERSION_COMPLEXITY_MAP[typeKey] ?? "simple", modelId);
}

export function getRequiredTierLabel(tier: SubscriptionTier): string {
  return TIER_DISPLAY_NAMES[tier] ?? tier;
}

export const USE_CASE_CARDS: UseCaseCard[] = [
  {
    id: "plan_tomorrow",
    typeKey: "todo_list",
    inputMode: "new_take",
    delivery: "copy",
    seconds: 30,
    tags: ["planning", "journal"],
    titleKey: "useCases.card.plan_tomorrow.title",
    questionKey: "useCases.card.plan_tomorrow.question",
    whyKey: "useCases.card.plan_tomorrow.why",
    example: {
      sourceKey: "useCases.card.plan_tomorrow.exampleSource",
      outputKey: "useCases.card.plan_tomorrow.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
  },
  {
    id: "get_unstuck",
    typeKey: "adhd_plan",
    inputMode: "new_take",
    delivery: "copy",
    seconds: 45,
    tags: ["planning", "wellness"],
    titleKey: "useCases.card.get_unstuck.title",
    questionKey: "useCases.card.get_unstuck.question",
    whyKey: "useCases.card.get_unstuck.why",
    example: {
      sourceKey: "useCases.card.get_unstuck.exampleSource",
      outputKey: "useCases.card.get_unstuck.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
  },
  {
    id: "think_decision",
    typeKey: "notes",
    inputMode: "new_take",
    delivery: "export",
    seconds: 90,
    tags: ["decisions", "journal"],
    titleKey: "useCases.card.think_decision.title",
    questionKey: "useCases.card.think_decision.question",
    whyKey: "useCases.card.think_decision.why",
    example: {
      sourceKey: "useCases.card.think_decision.exampleSource",
      outputKey: "useCases.card.think_decision.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    revisit: { days: 30, mode: "retake" },
  },
  {
    id: "difficult_message",
    typeKey: "text_message",
    inputMode: "new_take",
    delivery: "share",
    seconds: 45,
    tags: ["relationships"],
    titleKey: "useCases.card.difficult_message.title",
    questionKey: "useCases.card.difficult_message.question",
    whyKey: "useCases.card.difficult_message.why",
    example: {
      sourceKey: "useCases.card.difficult_message.exampleSource",
      outputKey: "useCases.card.difficult_message.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
  },
  {
    id: "appointment_prep",
    typeKey: "todo_list",
    inputMode: "new_take",
    delivery: "copy",
    seconds: 45,
    tags: ["wellness", "planning"],
    titleKey: "useCases.card.appointment_prep.title",
    questionKey: "useCases.card.appointment_prep.question",
    whyKey: "useCases.card.appointment_prep.why",
    example: {
      sourceKey: "useCases.card.appointment_prep.exampleSource",
      outputKey: "useCases.card.appointment_prep.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
  },
  {
    id: "family_story",
    typeKey: "notes",
    inputMode: "new_take",
    delivery: "export",
    seconds: 180,
    tags: ["memory", "relationships"],
    titleKey: "useCases.card.family_story.title",
    questionKey: "useCases.card.family_story.question",
    whyKey: "useCases.card.family_story.why",
    example: {
      sourceKey: "useCases.card.family_story.exampleSource",
      outputKey: "useCases.card.family_story.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    revisit: { days: 365, mode: "read" },
  },
  {
    id: "weekly_review",
    typeKey: "summary",
    inputMode: "new_take",
    delivery: "export",
    seconds: 120,
    tags: ["journal", "planning"],
    titleKey: "useCases.card.weekly_review.title",
    questionKey: "useCases.card.weekly_review.question",
    whyKey: "useCases.card.weekly_review.why",
    example: {
      sourceKey: "useCases.card.weekly_review.exampleSource",
      outputKey: "useCases.card.weekly_review.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    revisit: { days: 7, mode: "retake" },
  },
  {
    id: "meeting_debrief",
    typeKey: "action_items",
    inputMode: "either",
    delivery: "copy",
    seconds: 90,
    tags: ["work", "planning"],
    titleKey: "useCases.card.meeting_debrief.title",
    questionKey: "useCases.card.meeting_debrief.question",
    whyKey: "useCases.card.meeting_debrief.why",
    example: {
      sourceKey: "useCases.card.meeting_debrief.exampleSource",
      outputKey: "useCases.card.meeting_debrief.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    freeFallbackType: "todo_list",
  },
  {
    id: "project_plan",
    typeKey: "project_plan",
    inputMode: "either",
    delivery: "export",
    seconds: 120,
    tags: ["work", "planning"],
    titleKey: "useCases.card.project_plan.title",
    questionKey: "useCases.card.project_plan.question",
    whyKey: "useCases.card.project_plan.why",
    example: {
      sourceKey: "useCases.card.project_plan.exampleSource",
      outputKey: "useCases.card.project_plan.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    freeFallbackType: "scaffolded_project_plan",
  },
  {
    id: "study_lesson",
    typeKey: "study_guide",
    inputMode: "existing_source",
    delivery: "export",
    seconds: 120,
    tags: ["learning"],
    titleKey: "useCases.card.study_lesson.title",
    questionKey: "useCases.card.study_lesson.question",
    whyKey: "useCases.card.study_lesson.why",
    example: {
      sourceKey: "useCases.card.study_lesson.exampleSource",
      outputKey: "useCases.card.study_lesson.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    freeFallbackType: "notes",
  },
  {
    id: "anki_cards",
    typeKey: "flashcards",
    inputMode: "existing_source",
    delivery: "export",
    seconds: 120,
    tags: ["learning"],
    titleKey: "useCases.card.anki_cards.title",
    questionKey: "useCases.card.anki_cards.question",
    whyKey: "useCases.card.anki_cards.why",
    example: {
      sourceKey: "useCases.card.anki_cards.exampleSource",
      outputKey: "useCases.card.anki_cards.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    freeFallbackType: "outline",
  },
  {
    id: "idea_to_post",
    typeKey: "linkedin_post",
    inputMode: "either",
    delivery: "share",
    seconds: 90,
    tags: ["work", "relationships"],
    titleKey: "useCases.card.idea_to_post.title",
    questionKey: "useCases.card.idea_to_post.question",
    whyKey: "useCases.card.idea_to_post.why",
    example: {
      sourceKey: "useCases.card.idea_to_post.exampleSource",
      outputKey: "useCases.card.idea_to_post.exampleOutput",
      testedAt: "2026-12-24",
      model: "gemma4:cloud",
    },
    freeFallbackType: "outline",
  },
];

/** Cards that can start from a blank record button (or typed entry). */
export function newTakeUseCases(): UseCaseCard[] {
  return USE_CASE_CARDS.filter((card) => card.inputMode === "new_take" || card.inputMode === "either");
}

/** Cards that make sense for an existing recording, text, or file. */
export function existingSourceUseCases(): UseCaseCard[] {
  return USE_CASE_CARDS.filter((card) => card.inputMode === "existing_source" || card.inputMode === "either");
}
