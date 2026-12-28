export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatDate(dateStr: string, lang: "en" | "es" = "en"): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (lang === "es") {
    if (diffMins < 1) return "Ahora mismo";
    if (diffMins < 60) return `hace ${diffMins}m`;
    if (diffHours < 24) return `hace ${diffHours}h`;
    if (diffDays < 7) return `hace ${diffDays}d`;
    return date.toLocaleDateString("es-MX", { month: "short", day: "numeric" });
  }

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function generateId(): string {
  return Date.now().toString() + Math.random().toString(36).substr(2, 9);
}

export type ConversionCategory = "writing" | "productivity" | "research" | "academic";
export type ConversionSubCategory = "research" | "instructor" | "learner";

export const CONVERSION_CATEGORIES: { key: ConversionCategory; labelKey: string }[] = [
  { key: "writing", labelKey: "category.writing" },
  { key: "productivity", labelKey: "category.productivity" },
  { key: "research", labelKey: "category.research" },
  { key: "academic", labelKey: "category.academic" },
];

export const MODULE_NAMES = {
  academic: "academic",
} as const;

export type ModuleName = typeof MODULE_NAMES[keyof typeof MODULE_NAMES];

export const MODULE_CONVERSION_TYPES: Record<ModuleName, string[]> = {
  academic: ["academic_research", "statistics", "argumentative_essay", "nonfiction_draft", "course_syllabus", "lesson_plan", "essay_explainer", "quiz", "study_guide", "rubric", "flashcards", "discussion_questions"],
};

export type ConversionComplexity = "simple" | "intermediate" | "advanced";

export const CONVERSION_COMPLEXITY_GROUPS: { key: ConversionComplexity; labelKey: string; icon: string }[] = [
  { key: "simple", labelKey: "complexity.simple", icon: "zap" },
  { key: "intermediate", labelKey: "complexity.intermediate", icon: "layers" },
  { key: "advanced", labelKey: "complexity.advanced", icon: "cpu" },
];

export const PACK_GROUPS: { moduleName: ModuleName; labelKey: string; icon: string; accent: string }[] = [
  { moduleName: "academic", labelKey: "category.academic", icon: "book-open", accent: "#34D399" },
];

export const CONVERSION_COMPLEXITY_MAP: Record<string, ConversionComplexity> = {
  // Simple — quick, single-step transforms
  bullet_points: "simple",
  notes: "simple",
  outline: "simple",
  research_questions: "simple",
  summary: "simple",
  todo_list: "simple",
  list: "simple",
  text_message: "simple",
  freelancer_time_log: "simple",
  quick_research: "simple",
  general_request: "simple",
  github_issue: "simple",
  // Intermediate — moderate complexity
  action_items: "intermediate",
  blog_post: "intermediate",
  calendar_event: "intermediate",
  email: "intermediate",
  linkedin_post: "intermediate",
  podcast_script: "intermediate",
  project_plan: "intermediate",
  adhd_plan: "intermediate",
  scaffolded_project_plan: "intermediate",
  scaffolded_action_items: "intermediate",
  requirements: "intermediate",
  video_script: "intermediate",
  office_memo: "intermediate",
  // Advanced — complex, specialised outputs
  prompt: "advanced",
  bibliography: "advanced",
  spreadsheet: "advanced",
  white_paper: "advanced",
  slide_deck: "advanced",
  // Academic Pack
  academic_research: "advanced",
  statistics: "intermediate",
  argumentative_essay: "intermediate",
  nonfiction_draft: "intermediate",
  course_syllabus: "advanced",
  lesson_plan: "intermediate",
  essay_explainer: "intermediate",
  reference_list: "simple",
  quiz: "intermediate",
  study_guide: "intermediate",
  rubric: "intermediate",
  flashcards: "simple",
  discussion_questions: "simple",
};

export type SubscriptionTier = "free" | "base" | "pro";
export type DisplayTier = SubscriptionTier;

export const TIER_CONVERSION_TYPES: Record<SubscriptionTier, string[]> = {
  free: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "general_request", "github_issue"],
  base: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "action_items", "research_questions", "prompt", "blog_post", "linkedin_post", "podcast_script", "project_plan", "calendar_event", "requirements", "bibliography", "spreadsheet", "video_script", "office_memo", "white_paper", "slide_deck", "general_request", "github_issue"],
  pro: ["summary", "bullet_points", "notes", "email", "todo_list", "list", "outline", "quick_research", "text_message", "adhd_plan", "scaffolded_project_plan", "scaffolded_action_items", "freelancer_time_log", "action_items", "research_questions", "prompt", "blog_post", "linkedin_post", "podcast_script", "project_plan", "calendar_event", "requirements", "bibliography", "spreadsheet", "video_script", "office_memo", "white_paper", "slide_deck", "general_request", "github_issue"],
};

export const FREE_CONVERSION_TYPES = TIER_CONVERSION_TYPES.free;

/**
 * research_forms type group (mirrors server/research-sources.ts).
 * These types run the two-channel source pipeline: academic (OpenAlex/S2,
 * always on) + web (user toggle). See the research_forms design spec.
 */
export const RESEARCH_FORMS_TYPES: ReadonlySet<string> = new Set([
  "academic_research",
  "bibliography",
  "nonfiction_draft",
  "quick_research",
  "argumentative_essay",
  "research_questions",
]);

/** Web-channel toggle default per type: OFF for pure-literature types. */
export function researchFormWebDefault(type: string): boolean {
  return type !== "academic_research" && type !== "bibliography";
}

export const TIER_DISPLAY_NAMES: Record<SubscriptionTier, string> = {
  free: "Free",
  base: "Base",
  pro: "Pro",
};

export const DISPLAY_TIER_NAMES: Record<DisplayTier, string> = {
  ...TIER_DISPLAY_NAMES,
};
export function normalizeSubscriptionTier(value?: string | null): SubscriptionTier {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "pro") return "pro";
  if (normalized === "free") return "free";
  if (normalized === "plus" || normalized === "cloud_plus" || normalized === "base") return "base";
  return normalized ? "base" : "free";
}

export function isPaidTier(tier: SubscriptionTier): boolean {
  return tier === "base" || tier === "pro";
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

export function isConversionTypeAvailable(type: string, userTier: SubscriptionTier): boolean {
  return TIER_CONVERSION_TYPES[userTier]?.includes(type) ?? false;
}

export const CONVERSION_TYPES: { value: string; label: string; icon: string; category: ConversionCategory; module?: ModuleName; subCategory?: ConversionSubCategory }[] = [
  // Writing
  { value: "email", label: "Email", icon: "mail", category: "writing" },
  { value: "blog_post", label: "Blog Post", icon: "edit-3", category: "writing" },
  { value: "linkedin_post", label: "LinkedIn Post", icon: "linkedin", category: "writing" },
  { value: "notes", label: "Notes", icon: "book", category: "writing" },
  { value: "summary", label: "Summary", icon: "file-text", category: "writing" },
  { value: "bullet_points", label: "Bullet Points", icon: "list", category: "writing" },
  { value: "outline", label: "Outline", icon: "align-left", category: "writing" },
  { value: "podcast_script", label: "Podcast Script", icon: "mic", category: "writing" },
  { value: "video_script", label: "Video Script", icon: "video", category: "writing" },
  { value: "text_message", label: "Text Message", icon: "message-circle", category: "writing" },
  { value: "general_request", label: "General Request", icon: "message-square", category: "writing" },
  { value: "office_memo", label: "Office Memo", icon: "file", category: "writing" },
  // Productivity
  { value: "todo_list", label: "To-Do List", icon: "check-square", category: "productivity" },
  { value: "list", label: "List", icon: "menu", category: "productivity" },
  { value: "action_items", label: "Action Items", icon: "check-circle", category: "productivity" },
  { value: "calendar_event", label: "Calendar Event", icon: "calendar", category: "productivity" },
  { value: "adhd_plan", label: "Plan (Scaffolded)", icon: "target", category: "productivity" },
  { value: "scaffolded_project_plan", label: "Project Plan (Scaffolded)", icon: "map", category: "productivity" },
  { value: "scaffolded_action_items", label: "Action Items (Scaffolded)", icon: "check-circle", category: "productivity" },
  { value: "project_plan", label: "Project Plan", icon: "map", category: "productivity" },
  { value: "requirements", label: "Requirements", icon: "clipboard", category: "productivity" },
  { value: "spreadsheet", label: "Spreadsheet", icon: "grid", category: "productivity" },
  { value: "github_issue", label: "GitHub Issue", icon: "github", category: "productivity" },
  { value: "freelancer_time_log", label: "Work Time Log", icon: "clock", category: "productivity" },
  // Research
  { value: "quick_research", label: "Quick Research", icon: "search", category: "research" },
  { value: "reference_list", label: "Reference List", icon: "link", category: "research" },
  { value: "prompt", label: "AI Prompt", icon: "zap", category: "research" },
  { value: "white_paper", label: "White Paper", icon: "award", category: "research" },
  { value: "slide_deck", label: "Slide Deck", icon: "monitor", category: "productivity" },
  // Academic Pack
  { value: "academic_research", label: "Academic Research (Asst.)", icon: "book-open", category: "academic", module: "academic", subCategory: "research" },
  { value: "statistics", label: "Statistics", icon: "bar-chart-2", category: "academic", module: "academic", subCategory: "research" },
  { value: "argumentative_essay", label: "Argumentative Essay", icon: "edit", category: "academic", module: "academic", subCategory: "research" },
  { value: "nonfiction_draft", label: "Non-Fiction Draft", icon: "file-text", category: "academic", module: "academic", subCategory: "research" },
  { value: "course_syllabus", label: "Course Syllabus", icon: "clipboard", category: "academic", module: "academic", subCategory: "instructor" },
  { value: "lesson_plan", label: "Lesson Plan", icon: "layout", category: "academic", module: "academic", subCategory: "instructor" },
  { value: "essay_explainer", label: "Essay Explainer", icon: "help-circle", category: "academic", module: "academic", subCategory: "learner" },
  { value: "bibliography", label: "Bibliography", icon: "bookmark", category: "academic", module: "academic", subCategory: "research" },
  { value: "research_questions", label: "Research Question Design", icon: "help-circle", category: "academic", module: "academic", subCategory: "research" },
  { value: "quiz", label: "Quiz", icon: "help-circle", category: "academic", module: "academic", subCategory: "instructor" },
  { value: "study_guide", label: "Study Guide", icon: "book", category: "academic", module: "academic", subCategory: "learner" },
  { value: "rubric", label: "Grading Rubric", icon: "grid", category: "academic", module: "academic", subCategory: "instructor" },
  { value: "flashcards", label: "Flashcards (CSV)", icon: "layers", category: "academic", module: "academic", subCategory: "learner" },
  { value: "discussion_questions", label: "Discussion Questions", icon: "message-circle", category: "academic", module: "academic", subCategory: "instructor" },
  // Saint Pack
];

export const CITATION_STYLES = [
  { value: "apa7", label: "APA 7th Edition", description: "Social sciences, education, psychology" },
  { value: "mla9", label: "MLA 9th Edition", description: "Humanities, English, literature" },
  { value: "chicago17", label: "Chicago / Turabian 17th Ed.", description: "History, some humanities" },
  { value: "ieee", label: "IEEE", description: "Engineering, computer science, technical" },
  { value: "asa", label: "ASA", description: "Sociology" },
  { value: "apsa", label: "APSA", description: "Political science, international relations" },
  { value: "ama", label: "AMA", description: "Medicine, nursing, biological sciences" },
  { value: "bluebook", label: "Bluebook", description: "Legal citation (US)" },
  { value: "acs", label: "ACS", description: "Chemistry" },
];

export const EXPORT_FORMATS = [
  { value: "txt", label: "Plain Text (.txt)", mimeType: "text/plain", ext: "txt" },
  { value: "md", label: "Markdown (.md)", mimeType: "text/markdown", ext: "md" },
  { value: "pdf", label: "PDF (.pdf)", mimeType: "application/pdf", ext: "pdf" },
  { value: "docx", label: "Word (.docx)", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" },
  { value: "csv", label: "CSV (.csv)", mimeType: "text/csv", ext: "csv" },
  { value: "xlsx", label: "Excel Workbook (.xlsx)", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" },
];

export const AUDIO_EXPORT_FORMATS = [
  { value: "mp3", label: "MP3 (.mp3)", mimeType: "audio/mpeg", ext: "mp3" },
  { value: "wav", label: "WAV (.wav)", mimeType: "audio/wav", ext: "wav" },
  { value: "m4a", label: "M4A (.m4a)", mimeType: "audio/mp4", ext: "m4a" },
  { value: "flac", label: "FLAC (.flac)", mimeType: "audio/flac", ext: "flac" },
  { value: "ogg", label: "OGG (.ogg)", mimeType: "audio/ogg", ext: "ogg" },
] as const;

export type AudioExportFormat = (typeof AUDIO_EXPORT_FORMATS)[number]["value"];
