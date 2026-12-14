/**
 * Tests for server/personal-library-retrieval.ts (Gap 1) and
 * server/research-citation-verification.ts (Gap 2). Pure modules — no
 * Firebase/storage imports, so these run isolated by construction.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLibraryLedger,
  selectRelatedRecordings,
  tokenizeForOverlap,
} from "../../server/personal-library-retrieval";
import {
  collectKnownSources,
  formatCitationCheckNote,
  verifyCitations,
} from "../../server/research-citation-verification";

// ---------- Gap 1: personal-library retrieval ----------

const CURRENT = "our plan for the fall confirmation retreat schedule and the small group leader training topics";

test("selectRelatedRecordings ranks related transcripts above unrelated", () => {
  const related = {
    id: "r1",
    title: "Retreat planning call",
    transcript: "we discussed the fall confirmation retreat schedule and which leader training topics to cover first",
    createdAt: "2026-11-01",
  };
  const related2 = {
    id: "r2",
    title: "Retreat follow-up",
    transcript: "confirmation retreat schedule needs the diocese approval before we brief small group leaders",
    createdAt: "2026-11-15",
  };
  const unrelated = {
    id: "r3",
    title: "Recipe idea",
    transcript: "slow roast brisket with smoked paprika and lime marinade for the family dinner",
    createdAt: "2026-10-01",
  };
  const picks = selectRelatedRecordings(CURRENT, [unrelated, related2, related]);
  assert.equal(picks.length, 2);
  // Precision-first scoring: r1 shares neary all of its vocabulary with the
  // current transcript, so it outranks the partially-overlapping r2.
  assert.equal(picks[0].recording.id, "r1");
  assert.equal(picks[1].recording.id, "r2");
});

test("selectRelatedRecordings excludes the recording being converted (near-duplicates)", () => {
  const same = {
    id: "self",
    title: "Today's memo",
    transcript: CURRENT,
    createdAt: "2026-12-02",
  };
  const superSet = {
    id: "prefix",
    title: "Longer session",
    transcript: `${CURRENT} plus more conversation about retreat logistics`,
    createdAt: "2026-12-01",
  };
  const picks = selectRelatedRecordings(CURRENT, [same, superSet]);
  assert.ok(!picks.some((p) => p.recording.id === "self"));
});

test("selectRelatedRecordings drops weak matches entirely", () => {
  const nearEmpty = { id: "a", title: "A", transcript: "hello", createdAt: null };
  const unrelated = { id: "b", title: "B", transcript: "quantum chromodynamics lattice gauge theory lecture", createdAt: null };
  assert.deepEqual(selectRelatedRecordings(CURRENT, [nearEmpty, unrelated]), []);
});

test("formatLibraryLedger emits P-labeled entries with excerpts and dates", () => {
  const leads = selectRelatedRecordings(CURRENT, [
    { id: "r1", title: "Retreat planning", transcript: "fall confirmation retreat schedule and leader training topics discussed at length", createdAt: "2026-11-01" },
  ]);
  const ledger = formatLibraryLedger(leads, "study plan");
  assert.match(ledger, /YOUR OWN RELATED NOTES/);
  assert.match(ledger, /\[P1\]/);
  assert.match(ledger, /"Retreat planning"/);
  assert.match(ledger, /2026-11-01/);
  assert.match(ledger, /not external literature/);
});

test("formatLibraryLedger returns empty string with no selections", () => {
  assert.equal(formatLibraryLedger([], "whatever"), "");
});

test("tokenizeForOverlap drops stopwords and short tokens", () => {
  const tokens = tokenizeForOverlap("I think that we can also, um, confirm the retreat schedule soon!!!");
  assert.ok(!tokens.includes("that"));
  assert.ok(!tokens.includes("um"));
  assert.ok(tokens.includes("retreat"));
  assert.ok(tokens.includes("confirm"));
});

// ---------- Gap 2: citation verification ----------

const ACADEMIC_LEDGER = [
  "[S1] Smith & Lee (2024). Peer-reviewed study. https://doi.org/10.1186/s40064-024-00001-1",
  "[S2] Garcia (2023). Another study. https://doi.org/10.5281/zenodo.00002",
].join("\n");
const WEB_EVIDENCE = "Found primary coverage. [W1] Ministry report — https://example.org/ministry-report — supports claim.";
const KB = "Reference list: SMART Goals Framework: https://www.example.com/smart-goals";

test("collectKnownSources gathers labels, DOIs and urls from ledgers", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER, WEB_EVIDENCE, KB);
  assert.ok(known.labels.has("S1"));
  assert.ok(known.labels.has("S2"));
  assert.ok(known.labels.has("W1"));
  assert.ok(known.dois.has("10.1186/s40064-024-00001-1"));
  assert.ok(known.dois.has("10.5281/zenodo.00002"));
  assert.ok(known.urls.has("https://example.org/ministry-report"));
});

test("verifyCitations resolves known labels and DOIs, flags unknown ones", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER, WEB_EVIDENCE);
  const output = "Growth matters [S1], and reporting [W1] confirms it, but the control arm used [S9]. Further work: doi.org/10.1186/s40064-024-00001-1 was solid, while doi.org/10.9999/fake-doi was not.";
  const result = verifyCitations(output, known);
  assert.deepEqual(result.verified.filter((v) => v.label), [{ label: "S1" }, { label: "W1" }]);
  assert.deepEqual(result.unresolved.filter((v) => v.label), [{ label: "S9" }]);
  assert.deepEqual(result.verified.filter((v) => v.doi).map((v) => v.doi).includes("10.1186/s40064-024-00001-1"), true);
  assert.deepEqual(result.unresolved.filter((v) => v.doi).map((v) => v.doi), ["10.9999/fake-doi"]);
  assert.equal(result.hasVerifiableMarkers, true);
});

test("verifyCitations ignores non-citation brackets (task checkboxes, headings)", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER);
  const output = "## H1 Header\n- [ ] A task with a checkbox\n- [x] A done task";
  const result = verifyCitations(output, known);
  assert.equal(result.hasVerifiableMarkers, false);
  assert.equal(result.verified.length, 0);
  assert.equal(result.unresolved.length, 0);
});

test("verifyCitations is case-insensitive for DOIs", () => {
  const known = collectKnownSources("[S1] Study. https://doi.org/10.1186/S40064-024-00001-1");
  const result = verifyCitations("cites 10.1186/s40064-024-00001-1 here", known);
  assert.equal(result.verified.length, 1);
  assert.equal(result.unresolved.length, 0);
});

test("formatCitationCheckNote: clean run states full resolution", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER, WEB_EVIDENCE);
  const note = formatCitationCheckNote(verifyCitations("Body text citing [S1] and [W1].".replace("[W1]", "10.1186/s40064-024-00001-1"), known));
  // [W1] absent from output; only [S1] + one DOI used.
  assert.match(note!, /Source verification/);
  assert.match(note!, /resolved against the sources fetched/);
  assert.doesNotMatch(note!, /Not found/);
});

test("formatCitationCheckNote: unresolved tokens are disclosed with caution language", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER);
  const note = formatCitationCheckNote(verifyCitations("cites [S1] and [S7]", known));
  assert.match(note!, /Not found in the fetched material/);
  assert.match(note!, /\[S7\]/);
  assert.match(note!, /treat these references with caution/);
});

test("verifyCitations checks [P#] personal-note labels like the external ledgers", () => {
  const known = collectKnownSources(
    formatLibraryLedger(
      selectRelatedRecordings(CURRENT, [
        { id: "r1", title: "Retreat planning", transcript: "fall confirmation retreat schedule and leader training topics discussed at length", createdAt: "2026-11-01" },
      ]),
      "study plan",
    ),
  );
  const result = verifyCitations("Reusing the plan from [P1] and [P4].", known);
  assert.deepEqual(result.verified, [{ label: "P1" }]);
  assert.deepEqual(result.unresolved, [{ label: "P4" }]);
});

test("formatCitationCheckNote returns null when output is prose-only (no verifiable markers)", () => {
  const known = collectKnownSources(ACADEMIC_LEDGER);
  assert.equal(formatCitationCheckNote(verifyCitations("A plain paragraph with no labels or DOIs at all.", known)), null);
});
