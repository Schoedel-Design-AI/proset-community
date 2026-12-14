import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

/**
 * Wiring contract for the 2026-12-02 audit gaps in the conversion route.
 *
 * Gap 1 — personal-library retrieval: the conversion context must include a
 * relevance-scored ledger of the user's own RAW transcripts, never previously
 * generated deliverables, and it must be budget-trimmed like every other
 * context section.
 *
 * Gap 2 — citation verification: each research deliverable must be checked
 * mechanically against what the run fetched, with unresolved citations
 * disclosed (fail-open), never silently rewritten.
 *
 * These are source-reading contract tests (see proset-test-isolation): the
 * route module itself imports Firebase and must not be imported in tests.
 */
const read = (path) => readFileSync(path, "utf8");

const ROUTES = "server/routes.ts";

test("gap 1 wiring: the conversion route builds and budget-trims a library ledger", () => {
  const source = read(ROUTES);
  assert.match(source, /import \{ formatLibraryLedger, selectRelatedRecordings \} from "\.\/personal-library-retrieval";/);
  assert.match(
    source,
    /!transcript\.startsWith\("\[SERVER-OWNED THOUGHT THREAD SOURCE\]"\)/,
    "retrieval must skip thought-thread-sourced conversions",
  );
  assert.match(
    source,
    /recordingsRes\.map\(\(r\) => \(\{\s*\n\s*id: r\.id,\s*\n\s*title: r\.title,\s*\n\s*transcript: r\.transcript \|\| "",/,
    "retrieval scores raw transcripts, not generated output",
  );
  assert.match(source, /sectionMap.*= \{[\s\S]*?library: libraryContext,\s*\n\s*\};/);
  assert.match(
    source,
    /const trimOrder = \["history", "library", "style", "learnings", "userProfile", "dateContext", "knowledgebase"\];/,
    "the ledger joins the token budget after the history section",
  );
  assert.match(
    source,
    /const assemblyOrder = \["knowledgebase", "dateContext", "userProfile", "learnings", "style", "history", "library"\];/,
  );
  assert.match(
    source,
    /if \(libraryContext\) \{\s*\n\s*userContent \+= libraryContext;\s*\n\s*fetchedLedgerTexts\.push\(libraryContext\);/,
    "the ledger is source material in the user message and part of the verified set",
  );
});

test("gap 2 wiring: research runs collect fetched ledgers and verify citations before shipping", () => {
  const source = read(ROUTES);
  assert.match(
    source,
    /const fetchedLedgerTexts: string\[\] = \[\];/,
    "the run's fetched ledgers are collected",
  );
  assert.match(source, /if \(isResearchType && knowledgebaseContext\) fetchedLedgerTexts\.push\(knowledgebaseContext\);/);
  assert.match(source, /if \(academicLedger\) fetchedLedgerTexts\.push\(academicLedger\);/);
  assert.match(source, /fetchedLedgerTexts\.push\(researchText\);/);
  assert.match(
    source,
    /import \{\s*\n\s*collectKnownSources,\s*\n\s*formatCitationCheckNote,\s*\n\s*verifyCitations,\s*\n\s*\} from "\.\/research-citation-verification";/,
  );
  assert.match(
    source,
    /if \(\(isResearchType \|\| webLedgerCollected\) && fetchedLedgerTexts\.length > 0 && fullResponse\.trim\(\)\) \{[\s\S]{0,600}?const knownSources = collectKnownSources\(\.\.\.fetchedLedgerTexts\);[\s\S]{0,700}?formatCitationCheckNote\(verification\)/,
    "the post-pass runs for research types and for opted-in web runs",
  );
  // The note is both appended to the stored artifact and streamed to the client.
  assert.match(source, /fullResponse \+= verificationNote;/);
  assert.match(source, /res\.write\(`data: \$\{JSON\.stringify\(\{ content: verificationNote \}\)\}\\n\\n`\);/);
});

test("the pure modules exist and export the wiring's affordances", () => {
  const library = read("server/personal-library-retrieval.ts");
  for (const name of ["selectRelatedRecordings", "formatLibraryLedger", "scoreTranscriptOverlap"]) {
    assert.match(library, new RegExp(`export (async )?(function ${name}|const ${name})`));
  }
  const verifier = read("server/research-citation-verification.ts");
  for (const name of ["collectKnownSources", "verifyCitations", "formatCitationCheckNote"]) {
    assert.match(verifier, new RegExp(`export (async )?(function ${name}|const ${name})`));
  }
});

test("CE overrides carry the same wiring (full-copy override parity)", () => {
  // routes.ts and app/recording/[id].tsx ship to the Community Edition as
  // full-copy overrides (scripts/export-community-edition.sh overlays them),
  // so the CE must receive every affordance above in its own copy — a green
  // export proves nothing about parity for overridden files.
  const ceServer = read("scripts/ce-export/overrides/server/routes.ts");
  assert.match(ceServer, /import \{ formatLibraryLedger, selectRelatedRecordings \} from "\.\/personal-library-retrieval";/);
  assert.match(ceServer, /import \{[\s\S]*collectKnownSources,[\s\S]*\} from "\.\/research-citation-verification";/);
  assert.match(ceServer, /const webChannelRequested = isResearchType \? webSourcesEnabled : explicitWebOptIn;/);
  assert.match(ceServer, /if \(webChannelRequested\) \{[\s\S]{0,5000}if \(isResearchType\) try \{/);
  assert.match(ceServer, /const fetchedLedgerTexts: string\[\] = \[\];/);
  assert.match(ceServer, /library: libraryContext,/);
  assert.match(ceServer, /\["history", "library", "style", "learnings", "userProfile", "dateContext", "knowledgebase"\]/);
  assert.match(ceServer, /if \(\(isResearchType \|\| webLedgerCollected\) && fetchedLedgerTexts\.length > 0 && fullResponse\.trim\(\)\) \{/);
  assert.match(ceServer, /let libraryContext = "";/);

  const ceClient = read("scripts/ce-export/overrides/app/recording/[id].tsx");
  assert.match(
    ceClient,
    /value=\{includeWebSources \?\? \(activeResearchFormType && RESEARCH_FORMS_TYPES\.has\(activeResearchFormType\) \? researchFormWebDefault\(activeResearchFormType\) : false\)\}/,
    "the CE picker toggle shows for all conversion types, not only research forms",
  );
});

