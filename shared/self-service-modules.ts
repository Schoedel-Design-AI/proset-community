export type SelfServiceModuleTier = "free" | "base" | "pro";
export type SelfServiceModuleAccessModel = "tier" | "monthly_addon";

export const SELF_SERVICE_MODULE_CATALOG = {
  academic: {
    displayName: "Academic Pack",
    accessModel: "tier",
    // Any paying account, not just the biggest packs (Barry, 2026-11-26: "make the
    // packs available for anyone who pays"). The ladder gate is `base`, which every
    // account with bought AI Credits reaches — so the Academic Pack's 14 conversion
    // types come with the $5 pack as well as the $200 one. The Pro packs still
    // differ, but in LIMITS (longer takes, bigger files, more storage), not in which
    // conversions exist.
    requiredTier: "base",
    conversionTypes: [
      "academic_research",
      "statistics",
      "argumentative_essay",
      "nonfiction_draft",
      "course_syllabus",
      "lesson_plan",
      "essay_explainer",
      "bibliography",
      "research_questions",
      "quiz",
      "study_guide",
      "rubric",
      "flashcards",
      "discussion_questions",
    ],
  },
  saint: {
    displayName: "Saint Pack",
    accessModel: "tier",
    requiredTier: "pro",
    conversionTypes: [
      "christian_prayer",
      "saints_devotional_prayer",
      "bulletin_insert",
      "catechesis_lesson",
      "pastoral_plan",
      "ocia_planning",
    ],
  },
} as const;

export type SelfServiceModuleName = keyof typeof SELF_SERVICE_MODULE_CATALOG;

export type SelfServiceModuleState = {
  moduleName: SelfServiceModuleName;
  accessModel: SelfServiceModuleAccessModel;
  requiredTier: SelfServiceModuleTier;
  eligible: boolean;
  enabled: boolean;
  effectiveEnabled: boolean;
  userCanToggle: boolean;
  displayName?: string;
  conversionTypes?: string[];
  configurationTypes?: string[];
  features?: string[];
  monthlyAmount?: number;
  includedGenerations?: number;
  adminIncluded?: boolean;
};

export function isSelfServiceModuleName(value: string): value is SelfServiceModuleName {
  return Object.prototype.hasOwnProperty.call(SELF_SERVICE_MODULE_CATALOG, value);
}

export function getSelfServiceModuleCatalogEntry(moduleName: string) {
  return isSelfServiceModuleName(moduleName)
    ? SELF_SERVICE_MODULE_CATALOG[moduleName]
    : null;
}
