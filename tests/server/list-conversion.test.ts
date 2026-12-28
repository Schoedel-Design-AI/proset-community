import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

import { CONVERSION_TYPES, TIER_CONVERSION_TYPES } from "../../lib/utils";
import { TIER_CONVERSION_TYPES as SERVER_TIER_CONVERSION_TYPES } from "../../server/usage-service";
import {
  CONVERSION_KNOWLEDGEBASES,
  CONVERSION_PROMPTS,
  CONVERSION_SKILLS,
} from "../../server/modules/ai-customization/prompts";
// lib/default-prompts-es.ts and lib/default-skills-es.ts are scrubbed from the
// CE export, so they are imported dynamically inside the existsSync-gated test
// below rather than at module scope: a static (or literal-specifier) import
// would fail CE tsc against the absent files.

/**
 * The List conversion: extracts items as the source gives them (for example
 * Bloom's taxonomy levels) without turning them into to-dos or tasks.
 *
 * These guards pin the distinction from To-Do List: a plain list keeps order
 * and wording, carries no checkboxes, status, owners, or deadlines, and sits
 * in the free tier as a simple extraction like its sibling types.
 */

test("List is a core, free-tier simplicity type in the productivity category", () => {
  const entry = CONVERSION_TYPES.find((type) => type.value === "list");
  assert.ok(entry, "list conversion must exist in CONVERSION_TYPES");
  assert.equal(entry!.label, "List");
  assert.equal(entry!.category, "productivity");
  assert.equal(entry!.icon, "menu");
  assert.equal(entry!.module, undefined, "List is a core type, not a pack type");

  for (const tier of ["free", "base", "pro"] as const) {
    assert.ok(TIER_CONVERSION_TYPES[tier].includes("list"), `${tier} must include list`);
    assert.ok(SERVER_TIER_CONVERSION_TYPES[tier].includes("list"), `server ${tier} must include list`);
  }
});

test("List prompt asks for a titled plain list with an optional subtitle, never a to-do list", () => {
  const prompt = CONVERSION_PROMPTS.list;
  assert.equal(typeof prompt, "string");
  assert.match(prompt, /^Extract the items .* with a title\./);
  assert.match(prompt, /level-1 Markdown heading \(`# Title`\)/);
  assert.match(prompt, /ascertainable from the source/i);
  assert.match(prompt, /never invent a topic/i);
  assert.match(prompt, /optional subtitle/i);
  assert.match(prompt, /\*Subtitle\*/);
  assert.match(prompt, /Bloom's taxonomy/);
  assert.match(prompt, /not a to-do list/i);
  assert.match(prompt, /never add checkboxes/i);
  assert.match(prompt, /Return only the titled list/i);
  assert.doesNotMatch(prompt, /- \[ \]|- \[x\]/, "the prompt must not model checkbox syntax");
});

test("List skill output example is a plain GFM list with no task framing", () => {
  const skill = CONVERSION_SKILLS.list;
  assert.ok(skill);
  assert.ok(skill.voice.trim().length > 0);
  assert.ok(skill.rules.length >= 5);
  assert.ok(skill.qualityCriteria.length >= 4);
  assert.match(skill.outputExample, /^# \S.+$/m, "example opens with a level-1 title");
  assert.match(skill.outputExample, /^\*[^*]+\*$/m, "example demonstrates the optional italic subtitle");
  assert.ok(
    skill.outputExample.indexOf("# Bloom's Taxonomy") < skill.outputExample.indexOf("1. Remember"),
    "title precedes subtitle and items",
  );
  assert.match(skill.outputExample, /^1\. .+$/m);
  assert.match(skill.outputExample, /^2\. .+$/m);
  assert.doesNotMatch(skill.outputExample, /- \[ \]|- \[x\]/, "no checkboxes in the example");
  assert.ok(skill.rules.some((rule) => /level-1 Markdown title/i.test(rule)));
  assert.ok(skill.rules.some((rule) => /subtitle is optional/i.test(rule)));
  assert.doesNotMatch(
    skill.rules.join("\n"),
    /action verb \(Call/i,
    "the List skill must not reuse the to-do list's action-verb rule",
  );
});

test("List has knowledgebase defaults and Spanish display defaults", async () => {
  const resources = CONVERSION_KNOWLEDGEBASES.list;
  assert.ok(Array.isArray(resources) && resources.length >= 3);
  for (const resource of resources) {
    assert.match(resource.url, /^https:\/\//);
    assert.ok(resource.title.trim().length > 0);
    assert.ok(resource.description.trim().length > 0);
  }

  // The Spanish display defaults live in lib/default-prompts-es.ts and
  // lib/default-skills-es.ts, both scrubbed from the CE export (the CE ships no
  // Spanish default layer). Gate the Spanish half on their presence; the ES
  // specifiers stay in variables so CE tsc does not resolve them statically.
  if (!existsSync("lib/default-prompts-es.ts") || !existsSync("lib/default-skills-es.ts")) return;
  const promptsEsPath = "../../lib/default-prompts-es";
  const skillsEsPath = "../../lib/default-skills-es";
  const { DEFAULT_PROMPTS_ES } = (await import(promptsEsPath)) as { DEFAULT_PROMPTS_ES: Record<string, string> };
  const { DEFAULT_SKILLS_ES } = (await import(skillsEsPath)) as {
    DEFAULT_SKILLS_ES: Record<string, { rules: string[]; outputExample: string }>;
  };

  assert.ok(DEFAULT_PROMPTS_ES.list && DEFAULT_PROMPTS_ES.list.length > 60);
  assert.match(DEFAULT_PROMPTS_ES.list, /lista de pendientes/i);
  assert.match(DEFAULT_PROMPTS_ES.list, /con título/i);
  assert.match(DEFAULT_PROMPTS_ES.list, /subtítulo opcional/i);
  assert.ok(DEFAULT_SKILLS_ES.list && DEFAULT_SKILLS_ES.list.rules.length >= 5);
  assert.match(DEFAULT_SKILLS_ES.list.outputExample, /^# Taxonomía de Bloom/m);
});

test("CMS fallback and app labels carry the List type in both languages", () => {
  const fallback = JSON.parse(
    readFileSync("server/modules/ai-customization/cms-fallback.json", "utf8"),
  ) as {
    conversion_types: { type_key: string; label_en: string; label_es: string; complexity: string; required_tier: string }[];
    prompts: { type_key: string; system_prompt?: string }[];
    skills: { type_key: string; output_example?: string }[];
  };
  const ct = fallback.conversion_types.find((entry) => entry.type_key === "list");
  assert.ok(ct, "cms-fallback must include the List conversion type");
  assert.equal(ct!.label_en, "List");
  assert.equal(ct!.label_es, "Lista");
  assert.equal(ct!.complexity, "simple");
  assert.equal(ct!.required_tier, "free");
  const fbPrompt = fallback.prompts.find((entry) => entry.type_key === "list") as { system_prompt?: string } | undefined;
  assert.ok(fbPrompt && /level-1 Markdown heading/.test(fbPrompt.system_prompt ?? ""));
  const fbSkill = fallback.skills.find((entry) => entry.type_key === "list") as { output_example?: string } | undefined;
  assert.ok(fbSkill && /^# Bloom's Taxonomy/.test(fbSkill.output_example ?? ""));

  const i18n = readFileSync("lib/i18n.tsx", "utf8");
  assert.match(i18n, /"conversion\.list": "List"/);
  assert.match(i18n, /"conversion\.list": "Lista"/);
});

test("CE mirrors keep the List conversion in tiers and type catalog", () => {
  // The CE export tree does not ship its own scripts/ce-export directory; the
  // mirror files only exist in main. Keep the assertion here, pass in CE.
  if (!existsSync("scripts/ce-export/overrides/lib/utils.ts")) return;
  const ceUtils = readFileSync("scripts/ce-export/overrides/lib/utils.ts", "utf8");
  assert.match(ceUtils, /list: "simple"/);
  assert.match(ceUtils, /\{ value: "list", label: "List", icon: "menu", category: "productivity" \}/);
  for (const line of ceUtils.split("\n").filter((entry) => /^\s+(free|base|pro): \[/.test(entry))) {
    assert.match(line, /"list"/, "every CE tier list must include list");
  }
  const ceUsage = readFileSync("scripts/ce-export/overrides/server/usage-service.ts", "utf8");
  for (const line of ceUsage.split("\n").filter((entry) => /^\s+(free|base|pro): \[/.test(entry))) {
    assert.match(line, /"list"/, "every CE server tier list must include list");
  }
});
