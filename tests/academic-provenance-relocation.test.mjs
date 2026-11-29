import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Provenance relocation contract (2026-11-25).
 *
 * The academic writer prompt used to instruct the model to render the search
 * pipeline as a "Search approach" manuscript section — so a submission-ready
 * paper carried its own ledger bookkeeping inside the body. The rule now
 * relocates provenance and limitations AFTER the References as a plainly
 * labeled "Note to the requester" when the request carries production
 * instructions, and keeps "Search approach" only for unformatted drafts.
 *
 * Pins the CODE constant first (the seed authors DB rows from it), then the
 * bundled fallback (what the app serves when the DB is unreachable). A
 * re-seed or re-sync that reintroduces the old clause trips this test.
 */

const PROMPTS = "server/modules/ai-customization/prompts.ts";
const FALLBACK = "server/modules/ai-customization/cms-fallback.json";

const read = (path) => readFile(path, "utf8");

test("VERIFIED_ACADEMIC_SOURCE_RULE relocates provenance out of the manuscript body", async () => {
  const src = await read(PROMPTS);
  const rule = src.slice(src.indexOf("const VERIFIED_ACADEMIC_SOURCE_RULE"), src.indexOf("**RELEVANCE EVALUATION"));

  // The relocation is present.
  assert.match(rule, /NEVER enter the formatted manuscript body/, "provenance-relocation rule missing");
  assert.match(rule, /Note to the requester: search provenance/, "post-references provenance note label missing");
  assert.match(rule, /manuscript-production instructions \(professional formatting, production notes, submission-ready specifications\)/, "production-instruction trigger missing");
  // Real Methods/Results remain possible when the user supplies verified originals.
  assert.match(rule, /write real Methods and Results sections from them/, "verified-originals path missing");
  // The old clause that leaked pipeline metadata into the body is gone.
  assert.doesNotMatch(rule, /use "Search approach" and "Evidence synthesis" unless/, "old Search-approach clause still present");
  // Honesty core survives the rewrite.
  assert.match(rule, /Do not create a Methods or Results section that implies research was performed:/);
  assert.match(rule, /state what evidence is missing, in that same provenance location/);
});

test("the bundled fallback carries the relocated rule for every academic type that uses it", async () => {
  const bundle = JSON.parse(await read(FALLBACK));
  const prompts = bundle.prompts || [];
  assert.ok(prompts.length > 0, "bundle has no prompts");
  // academic_research is the row Barry's structured review was served from.
  const academic = prompts.find((p) => (p.type_key || p.typeKey) === "academic_research" || p.conversion_type === "academic_research");
  assert.ok(academic, "academic_research prompt row missing from bundle");
  const sp = academic.system_prompt || "";
  assert.match(sp, /Note to the requester: search provenance/, "bundle row still has pipeline provenance in-body");
  assert.doesNotMatch(sp, /use "Search approach" and "Evidence synthesis" unless/, "bundle row still carries the old clause");
});

test("no other server copy of the old clause remains to drift back in", async () => {
  // The rule lives in exactly one place and nine types interpolate it; any
  // duplicated old text elsewhere would resurrect the behavior on reseed.
  const src = await read(PROMPTS);
  assert.equal((src.match(/use "Search approach" and "Evidence synthesis" unless/g) || []).length, 0);
});
