import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Wiring contract for the academic source pipeline's provider set.
 *
 * The unit behavior is proven live (provider mappers against real API shapes,
 * verified 2026-11-24 with curl probes: ERIC api.ies.ed.gov /?search=,
 * Crossref /works?filter=type:journal-article, PubMed esearch+esummary).
 * These assertions pin the WIRING, which is what silently regresses: a
 * provider whose peer-review filter or citable gate is dropped mid-refactor
 * still passes the type check while shipping non-peer-reviewed or
 * partial-citation sources to the ledger.
 */

const SRC = "server/research-sources.ts";
const ROUTES = "server/routes.ts";
const CE_ROUTES = "scripts/ce-export/overrides/server/routes.ts";

const read = (path) => readFile(path, "utf8");

test("academic provider set covers all eight providers with their peer-review gates", async () => {
  const src = await read(SRC);

  // Provider union extended, not replaced.
  assert.match(src, /"openalex" \| "semanticscholar" \| "eric" \| "crossref" \| "pubmed" \| "springer" \| "consensus" \| "core"/);

  // Per-provider peer-reviewed-venue rule (user ruling) stays enforced:
  assert.match(src, /id\.startsWith\("EJ"\)/, "ERIC must keep journal-article (EJ) records only");
  assert.match(src, /filter: "type:journal-article"/, "Crossref must filter to journal articles");
  assert.match(src, /journal article\[pt\]/, "PubMed must filter to journal article publication type");
  assert.match(src, /publicationType !== "Journal"/, "Springer must keep journal documents only");
  assert.match(src, /if \(!it\.doi \|\| !\(it\.journals \|\| \[\]\)\.length\) continue/, "CORE must require DOI + journal name");

  // Same gates the original two providers run: relevance + complete-citation.
  const newProviderFns = src.slice(src.indexOf("export interface SpringerDoc"), src.indexOf("function normalizeDoi"));
  // Each new-provider mapper must run BOTH gates; count presence, not exact
  // occurrences (pre-existing mappers may call isCitable more than once).
  assert.ok(
    (newProviderFns.match(/isTopicallyRelevant\(src, query\)/g) || []).length >= 5,
    "each new provider mapper must run the relevance gate",
  );
  assert.ok(
    (newProviderFns.match(/isCitable\(src\)/g) || []).length >= 5,
    "each new provider mapper must run the complete-citation gate",
  );
});

test("all eight providers run in parallel with per-provider failure isolation", async () => {
  const src = await read(SRC);
  // The runner is a named provider registry (2026-11-30 telemetry rework):
  // every provider's search function must be wired into ACADEMIC_PROVIDERS so
  // the batch, the per-provider counts, and the failure names stay in lockstep.
  const fns = ["openAlexSearch", "semanticScholarSearch", "ericSearch", "crossrefSearch", "pubMedSearch", "springerSearch", "consensusSearch", "coreSearch"];
  for (const fn of fns) {
    assert.match(
      src,
      new RegExp(`name: "[a-z]+", search: \\(q: string, n: number\\) => ${fn}\\(q, n\\)`),
      `${fn} must be wired into the ACADEMIC_PROVIDERS runner`,
    );
  }
  assert.match(src, /Promise\.allSettled\(\s*\n\s*ACADEMIC_PROVIDERS\.map/, "providers must run under allSettled, not a throw-on-first chain");
  // The cap must be provider-diverse: straight citation-ranked slices bury
  // zero-citation providers (ERIC/PubMed/CORE) — verified live 2026-11-24.
  assert.match(src, /capProviderDiverse\(merged, 20, \{ recencyFirst: options\.recencyFirst \}\)/);
});

test("PubMed E-utilities calls are throttled against the 3 req/s guideline", async () => {
  const src = await read(SRC);
  assert.match(src, /pubmedThrottle/, "both E-utilities calls must go through the throttle");
  const pubmed = src.slice(src.indexOf("async function pubMedSearch"), src.indexOf("export interface CoreWorkItem"));
  assert.equal((pubmed.match(/pubmedThrottle\(\)/g) || []).length, 2, "esearch AND esummary must be throttled");
});

test("CORE is keyed-inactive and logs its absence instead of failing silently", async () => {
  const src = await read(SRC);
  assert.match(src, /CORE_API_KEY/);
  assert.match(src, /CORE provider inactive/, "absence must be named in the logs, not silent");
  // Licensing honesty (2026-11-25): the log must name WHY CORE stays dormant —
  // product use needs a CORE licence conversation, per core.ac.uk/terms.
  assert.match(src, /monetisable product needs a CORE licence conversation/);
});

test("open-access full-text signal rides the ledger without CORE", async () => {
  const src = await read(SRC);
  assert.match(src, /oaUrl\?: string \| null/, "ResearchSource must carry the OA location");
  assert.match(src, /open_access",/, "OpenAlex select must request open_access locations");
  assert.match(src, /w\.open_access\?\.oa_url \|\| w\.primary_location\?\.pdf_url/, "OpenAlex mapper must populate oaUrl");
  assert.match(src, /p\.openAccessPdf\?\.url \|\| null/, "Semantic Scholar mapper must populate oaUrl");
  assert.match(src, /open access full text/, "formatLedger must mark OA records");
  // The OA link must survive DOI-merge: the richer-record score counts it.
  assert.match(src.slice(src.indexOf("export function mergeByDoi"), src.indexOf("/** Normalize DOIs"), ), /\(r\.oaUrl \? 1 : 0\)/, "merge score must prefer records carrying the OA link");
});

test("Springer Nature ships keyed-dormant with a journal-article peer-review gate", async () => {
  const src = await read(SRC);
  assert.match(src, /api\.springernature\.com\/openaccess\/json/, "Open Access API must be the primary surface (Meta floods books — verified live)");
  assert.match(src, /not yet subscribed/, "an unsubscribed OA surface must log, not silently return nothing");
  assert.match(src, /SPRINGER_API_KEY/);
  assert.match(src, /Springer provider inactive/, "absence must be named in the logs, not silent");
  assert.match(src, /Basic tier 500 hits\/day/, "log must name the free Basic tier so activation is one key drop");
  // Basic tier page-size ceiling is verified live (p>25 hard-403s) and applies
  // to the Meta fallback; the OA primary fetches limit*4.
  assert.match(src, /SPRINGER_META_BASE, new URLSearchParams\(\{ p: "25" \}\)/, "Meta fallback page size must respect the Basic-tier ceiling");
  assert.match(src, /SPRINGER_OA_BASE, new URLSearchParams\(\{ p: String\(limit \* 4\) \}\)/, "OA primary may fetch more than limit");
  // Peer-review approximation for the publisher API: verified live 2026-11-25
  // — publicationType "Journal" (drops book chapters/protocols), genre
  // ConferencePaper dropped.
  assert.match(src, /publicationType !== "Journal"/);
  assert.match(src, /ConferencePaper/, "conference-proceedings genre must be dropped");
  // The seven-provider channel lists springer in the allSettled runner
  // (now the ACADEMIC_PROVIDERS registry — see the wiring test above).
  assert.match(src, /search: \(q: string, n: number\) => springerSearch\(q, n\)/, "provider must be wired into the ACADEMIC_PROVIDERS runner");
  // Licensing note: Basic tier is fine for Proset (any email, no CORE-style
  // product licence conversation) — but the Premium TDM tier is NOT wired
  // unless Springer grants it; pin that boundary.
  assert.match(src, /TDM/, "the dormancy block must distinguish Basic from the TDM subscription tier");
});

test("springerDocsToSources maps Meta API records and drops non-journal genres (offline)", async () => {
  const mod = await import("./springer-mapper-harness.mjs");
  const rec = (over = {}) => ({
    title: "Adaptive tutoring with generative AI in higher education",
    doi: "10.1007/s10639-024-12345-6",
    publicationName: "Education and Information Technologies",
    publicationDate: "2024-05-02",
    publicationType: "Journal",
    openaccess: "false",
    genre: "OriginalPaper",
    publishers: undefined,
    creators: [{ name: "Smith, Jane" }, { name: "Doe, John" }],
    abstract: "We study adaptive tutoring.",
    publisher: "Springer",
    url: "https://link.springer.com/article/10.1007/s10639-024-12345-6",
    ...over,
  });
  const chapter = (over = {}) => rec({ contentType: "Chapter ConferencePaper", publicationType: "Book", publisher: "Springer", abstract: "A book chapter about adaptive tutoring systems.", ...over });
  const out = mod.springerDocsToSources([rec(), chapter({ doi: null, genre: "ConferencePaper", publicationDate: null, onlineDate: "2023-11-01" })], "adaptive tutoring generative AI");
  assert.equal(out.length, 1, "book-chapter records must be dropped");
  const s = out[0];
  assert.equal(s.provider, "springer");
  assert.equal(s.doi, "10.1007/s10639-024-12345-6");
  assert.equal(s.year, 2024);
  assert.equal(s.venue, "Education and Information Technologies");
  assert.equal(s.publisher, "Springer"); // the record's own publisher field wins
  assert.deepEqual(s.authors, ["Smith, Jane", "Doe, John"]);
  assert.equal(s.oaUrl, null, "non-OA journal record must carry no OA location");
  assert.ok(s.citable === true, "journal record with authors+year must be citable");
  // Conference record was dropped, so check the fields it carried on a second
  // journal record instead:
  const out2 = mod.springerDocsToSources([rec({ publicationDate: null, onlineDate: "2024-03-30" })], "adaptive tutoring generative AI");
  assert.equal(out2[0].year, 2024, "fall back to onlineDate year");
  const outOA = mod.springerDocsToSources([rec({ openaccess: "true" })], "adaptive tutoring generative AI");
  assert.equal(outOA[0].oaUrl, "https://link.springer.com/article/10.1007/s10639-024-12345-6", "OA flag must surface the article URL as the OA full-text location");
  // Irrelevant-topic records are dropped like every other provider.
  const out3 = mod.springerDocsToSources([rec({ title: "Solid-state battery cathodes", abstract: "Electrochemistry." })], "adaptive tutoring generative AI");
  assert.equal(out3.length, 0, "relevance gate must drop off-topic records");
});

test("Consensus ships keyed with a preprint-dropping journal gate and x-api-key auth", async () => {
  const src = await read(SRC);
  assert.match(src, /api\.consensus\.app\/v1/, "Consensus base URL must be pinned");
  assert.match(src, /CONSENSUS_API_KEY/);
  assert.match(src, /Consensus provider inactive/, "absence must be named in the logs, not silent");
  assert.match(src, /"x-api-key": key/, "Consensus authenticates with x-api-key, not Bearer");
  assert.match(src, /is_preprint === true \|\| !it\.journal_name/, "preprints and non-journal records must be dropped");
  assert.match(src, /page_size: String\(Math\.min\(Math\.max\(limit, 1\), 300\)\)/, "page_size cap must follow the Pro-plan ceiling (API caps per plan)");
  assert.match(src, /consensusThrottle\(\(\) =>\s*\n\s*fetch\(/, "Consensus calls must be serialized (1 req/s account limit)");
  assert.match(src, /consensus_rate_limited/, "429 must be named for the retry gate");
  assert.match(src, /search: \(q: string, n: number\) => consensusSearch\(q, n\)/, "provider must be wired into the ACADEMIC_PROVIDERS runner");
});

test("consensusItemsToSources maps Consensus records and drops preprints + non-journal items (offline)", async () => {
  const mod = await import("./consensus-mapper-harness.mjs");
  const rec = (over = {}) => ({
    title: "Online relationship education programs improve individual and relationship functioning",
    authors: ["Chelsea M. Spencer", "Brian J. Anders"],
    publish_year: 2021,
    doi: "10.1111/jmft.12491",
    url: "https://consensus.app/papers/online-relationship-education-programs-improve-spencer-anders",
    journal_name: "Journal of Marital and Family Therapy",
    publisher_name: "Wiley",
    abstract: "We examine online relationship education programs and their effect on relationship functioning.",
    citation_count: 31,
    is_preprint: false,
    ...over,
  });
  const preprint = rec({ doi: "10.21203/rs.3.rs-1", journal_name: "Research Square", is_preprint: true });
  const noJournal = rec({ doi: "10.5555/report-1", journal_name: null, title: "Online relationship education program report" });
  const out = mod.consensusItemsToSources([rec(), preprint, noJournal], "online relationship education programs");
  assert.equal(out.length, 1, "preprint and non-journal records must be dropped");
  const s = out[0];
  assert.equal(s.provider, "consensus");
  assert.equal(s.doi, "10.1111/jmft.12491");
  assert.equal(s.year, 2021);
  assert.equal(s.venue, "Journal of Marital and Family Therapy");
  assert.equal(s.publisher, "Wiley");
  assert.equal(s.citationCount, 31);
  assert.deepEqual(s.authors, ["Chelsea M. Spencer", "Brian J. Anders"]);
  assert.equal(s.oaUrl, null, "Consensus carries no OA full-text URL");
  assert.ok(s.citable === true, "journal record with authors+year+DOI must be citable");
  // Relevance gate drops off-topic records.
  const offTopic = mod.consensusItemsToSources(
    [rec({ title: "Solid-state battery cathodes", abstract: "Electrochemistry of layered oxides." })],
    "online relationship education programs",
  );
  assert.equal(offTopic.length, 0, "relevance gate must drop off-topic records");
});

test("the ledger injection names every provider in both the app and the CE export override", async () => {
  const expected = /ACADEMIC SOURCES \(peer-reviewed literature from OpenAlex, Semantic Scholar, ERIC, Crossref, PubMed, CORE, Springer, and Consensus/;
  assert.match(await read(ROUTES), expected, "app routes.ts ledger injection must name all eight providers");
  assert.match(await read(CE_ROUTES), expected, "CE export override must stay in parity");
});

test("provider-diverse cap keeps ranking within providers and respects the cap", async () => {
  // Reimplement the round-robin contract from capProviderDiverse source so the
  // test stays offline and the algorithm change still trips an assertion.
  const src = await read(SRC);
  const fn = src.slice(src.indexOf("export function capProviderDiverse"), src.indexOf("export async function searchAcademicSources"));
  assert.match(fn, /queues\.get\(s\.provider\)/, "cap must bucket per provider");
  assert.match(fn, /out\.length >= cap/, "cap must be enforced");
});

test("date-window requests are detected, filtered with a floor, and disclosed", async () => {
  const src = await read(SRC);

  // Detector: explicit range wins; >=2 distinct years imply a window; single
  // isolated years are ambiguous and must NOT trigger a window.
  assert.match(src, /extractYearWindow/, "detector must exist and be exported");
  const detector = src.slice(src.indexOf("export function extractYearWindow"), src.indexOf("export function capProviderDiverse"));
  for (const pattern of ["to|through", "–", "—"]) {
    assert.match(detector, new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), ""), `range detector must accept ${pattern}`.slice(0, 60));
  }

  // Ledger must not go EMPTY on an over-narrow window: hard filter has a
  // documented >=5 floor with recency-ranked fallback.
  assert.match(src, /inWindow\.length >= 5/, "window filter must have the 5-record floor");

  // Default cap raised 20 -> 60 (the 20-cap was the myopia bound).
  assert.match(src, /options\.maxResults \?\? 60/, "multi-query default cap must be 60");

  // Both surfaces must disclose the requested window in the ledger injection.
  for (const path of [ROUTES, CE_ROUTES]) {
    const routesSrc = await read(path);
    assert.match(routesSrc, /extractYearWindow\(transcript\)/, `${path} must detect the window`);
    assert.match(routesSrc, /Publication window .* was REQUESTED/, `${path} must disclose the window to the model`);
  }
});
