/**
 * research-sources.ts — Academic source pipeline for the research_forms types.
 *
 * Two channels feed the source-verification ledger:
 *   1. Academic channel (always on): OpenAlex + Semantic Scholar + ERIC +
 *      Crossref + PubMed + Springer + Consensus + CORE — peer-reviewed journal
 *      literature only, merged by DOI, deduped, filtered to complete
 *      citations. ERIC, Crossref, and PubMed are keyless; OpenAlex works
 *      keyless (reduced budget) and Semantic Scholar keyless at 1 req/s.
 *      Keyed-dormant: Springer (free Basic key, SPRINGER_API_KEY), Consensus
 *      (consensus.app key, CONSENSUS_API_KEY) and CORE (stays dormant for
 *      Proset — licensing, see coreSearch). Each logs its absence instead of
 *      failing.
 *   2. Web channel (user toggle, handled in routes.ts via Groq browser_search):
 *      primary sources / public opinion. Web results that look like academic
 *      literature (DOI present or publisher-domain) are REJECTED by
 *      isAcademicLookalike() and must never reach the ledger as academic sources.
 *
 * Hard rules enforced here:
 *   - No Wikipedia / encyclopedias (any channel).
 *   - Complete citation or drop: every ledger source must have title + >=1
 *     author + year + DOI-or-URL + venue/publisher. Partial citations are
 *     rejected (user ruling: "if it isn't possible to do a complete citation
 *     that source cannot be used").
 *
 * Costs: OpenAlex free tier ($1/day ≈ 1,000 searches with a free key; keyless
 * works at 1/10 budget). Semantic Scholar: $0, 1 req/sec with key. ERIC: $0,
 * no key, no citation counts. Crossref: $0, polite pool with mailto. PubMed
 * E-utilities: $0, 3 req/s guideline without an NCBI key. CORE: $0 with a
 * free key.
 */

/**
 * The research_forms type group (user-approved 2026-08-13).
 * Every member runs the two-channel source pipeline.
 */
export const RESEARCH_FORMS_TYPES: ReadonlySet<string> = new Set([
  "academic_research",
  "bibliography",
  "nonfiction_draft",
  "quick_research",
  "argumentative_essay",
  "research_questions",
]);

/**
 * Web-channel toggle default per type (user ruling):
 * OFF for pure-literature types, ON for types that need primary/public sources.
 */
export function researchFormWebDefault(type: string): boolean {
  return type !== "academic_research" && type !== "bibliography";
}

export interface ResearchSource {
  /** Stable ledger label, e.g. S1, S2 — assigned after merge. */
  label?: string;
  title: string;
  authors: string[];
  year: number | null;
  doi: string | null;
  url: string | null;
  venue: string | null;
  publisher: string | null;
  citationCount: number;
  /** True when this record carries enough metadata for a complete citation. */
  citable: boolean;
  /** Which API produced the record. */
  /**
   * Which API produced the record.
   * Keyless: eric, crossref, pubmed, openalex (openalex works keyless at
   * reduced budget). Keyed: semanticscholar, core (CORE pending a free
   * core.ac.uk key — provider skips silently + logs when unset).
   */
  provider: "openalex" | "semanticscholar" | "eric" | "crossref" | "pubmed" | "springer" | "consensus" | "core";
  abstract?: string | null;
  /** Open-access full-text URL (OpenAlex open_access / S2 openAccessPdf). Null = OA status unknown/absent. */
  oaUrl?: string | null;
}

const OPENALEX_BASE = "https://api.openalex.org";
const S2_BASE = "https://api.semanticscholar.org/graph/v1";

function getS2ApiKey(): string | undefined {
  return process.env.SEMANTIC_SCHOLAR_API_KEY?.trim() || undefined;
}

function getOpenAlexApiKey(): string | undefined {
  const key = process.env.OPENALEX_API_KEY?.trim();
  if (key) return key;
  try {
    return require('fs').readFileSync(require('os').homedir() + '/.openalex/key', 'utf8').trim();
  } catch {
    return undefined;
  }
}

/** Domains that are NEVER allowed as sources (user ruling). */
const BLOCKED_DOMAINS = new Set([
  "wikipedia.org",
  "en.wikipedia.org",
  "britannica.com",
  "encyclopedia.com",
  "encyclopaedia.com",
  "worldhistory.org",
  "newadvent.org",
]);

/** Publisher / academic domains that mark a web result as academic literature. */
const PUBLISHER_DOMAIN_FRAGMENTS = [
  "nature.com",
  "sciencedirect.com",
  "springer.com",
  "springeropen.com",
  "wiley.com",
  "tandfonline.com",
  "sagepub.com",
  "acs.org",
  "ieee.org",
  "acm.org",
  "aps.org",
  "science.org",
  "cell.com",
  "plos.org",
  "mdpi.com",
  "frontiersin.org",
  "oxfordjournals.org",
  "cambridge.org",
  "degruyter.com",
  "taylorfrancis.com",
  "rsc.org",
  "bmj.com",
  "thelancet.com",
  "nejm.org",
  "jamanetwork.com",
  "researchgate.net",
  "arxiv.org",
  "pubmed.ncbi.nlm.nih.gov",
  "europepmc.org",
  "semanticscholar.org",
  "openalex.org",
  "crossref.org",
  "doi.org",
  "biorxiv.org",
  "medrxiv.org",
  "ssrn.com",
  "jstor.org",
  "ebsco.com",
  "proquest.com",
  "scopus.com",
  "scholar.google.com",
  "eric.ed.gov",
];

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** Wikipedia / encyclopedia check for any URL. */
export function isBlockedSource(url: string): boolean {
  const host = hostnameOf(url);
  return BLOCKED_DOMAINS.has(host) || BLOCKED_DOMAINS.has(host.replace(/^[a-z]{2}\./, ""));
}

/** True when a web result is actually academic literature (DOI or publisher domain). */
export function isAcademicLookalike(url: string): boolean {
  if (/doi\.org\/10\./i.test(url)) return true;
  if (/\/10\.\d{4,9}\//i.test(url)) return true;
  const host = hostnameOf(url);
  return PUBLISHER_DOMAIN_FRAGMENTS.some((frag) => host.includes(frag));
}

/** Reconstruct OpenAlex abstract (word -> positions inverted index). */
function reconstructAbstract(inverted: Record<string, number[]> | null): string | null {
  if (!inverted) return null;
  const entries: { pos: number; word: string }[] = [];
  for (const [word, positions] of Object.entries(inverted)) {
    for (const pos of positions) entries.push({ pos, word });
  }
  entries.sort((a, b) => a.pos - b.pos);
  return entries.map((e) => e.word).join(" ");
}

/** Stopwords that carry no topical signal — never used for relevance checks. */
const STOPWORDS = new Set([
  "the", "a", "an", "of", "in", "on", "for", "to", "and", "or", "is", "are",
  "was", "were", "be", "been", "with", "from", "by", "at", "as", "it", "its",
  "this", "that", "these", "those", "their", "they", "we", "you", "i", "me",
  "my", "our", "your", "he", "she", "him", "her", "not", "no", "but", "how",
  "what", "why", "when", "which", "who", "whom", "role", "roles", "study",
  "studies", "research", "review", "analysis", "effect", "effects", "impact",
  "use", "using", "used", "among", "into", "during", "between", "about",
  "after", "before", "more", "most", "such", "than", "then", "there", "here",
  "also", "can", "could", "may", "might", "should", "would", "will", "does",
  "do", "has", "have", "had", "other", "others", "new", "old", "first",
]);

/**
 * Topic-neutral words that appear in almost ANY abstract (methodology,
 * outcomes, framing) and therefore carry no topical signal on their own.
 * "faith + step" or "program + based" is not evidence of relevance — a paper
 * on TV violence can match all four. These are EXCLUDED from the relevance
 * gate count so a source must match on rare, topic-carrying words
 * (spirituality, addiction, recovery, substance, abuse, …).
 */
const GENERIC_TERMS = new Set([
  "step", "steps", "based", "base", "twelve", "program", "programs",
  "programme", "programmes", "outcome", "outcomes", "mechanism", "mechanisms",
  "adult", "adults", "people", "person", "child", "children", "women", "men",
  "patient", "patients", "health", "care", "support", "supportive", "group",
  "groups", "experience", "experiences", "process", "processes", "approach",
  "approaches", "method", "methods", "model", "models", "practice", "practices",
  "finding", "findings", "result", "results", "purpose", "objective",
  "objectives", "background", "conclusion", "discussion", "introduction",
  "paper", "article", "author", "authors", "year", "years", "life", "time",
  "times", "way", "ways", "work", "works", "day", "days", "world", "context",
  "contexts", "related", "associated", "current", "possible", "potential",
  "important", "significant", "various", "different", "specific", "general",
  "national", "local", "public", "social", "personal", "individual",
  "individuals", "services", "service", "community", "communities",
]);

/**
 * Significant (non-stopword) terms from a query, stemmed lightly (plural → singular).
 * Used to verify a returned source actually matches the requested topic.
 */
export function significantTerms(query: string): Set<string> {
  const terms = new Set<string>();
  for (const raw of query.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw || raw.length < 3) continue;
    if (STOPWORDS.has(raw)) continue;
    terms.add(stem(raw));
  }
  return terms;
}

/**
 * First N significant (non-stopword) terms of a query, in original form —
 * used as the fielded-search keyword string for OpenAlex's
 * title_and_abstract.search filter. EBSCO-style: search core keywords in
 * TI+AB, not full sentences (fielded search ANDs every word, so long queries
 * destroy recall).
 */
export function topSignificantTerms(query: string, n: number): string {
  const terms: string[] = [];
  for (const raw of query.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw || raw.length < 3) continue;
    if (STOPWORDS.has(raw)) continue;
    terms.push(raw);
    if (terms.length >= n) break;
  }
  return terms.join(" ");
}

/**
 * Light English stemmer: strips common inflections so recovery/recovering/
 * recovered and spirituality/spiritual unify. Applied to BOTH query terms and
 * source title/abstract tokens before comparison.
 */
export function stem(word: string): string {
  let t = word;
  if (t.endsWith("ing") && t.length > 5) t = t.slice(0, -3);
  else if (t.endsWith("ity") && t.length > 5) t = t.slice(0, -3); // spirituality → spiritual
  else if (t.endsWith("ed") && t.length > 4) t = t.slice(0, -2);
  else if (t.endsWith("ies") && t.length > 4) t = t.slice(0, -3) + "y";
  else if (t.endsWith("es") && t.length > 4 && !t.endsWith("ss")) t = t.slice(0, -2);
  else if (t.endsWith("s") && !t.endsWith("ss") && t.length > 3) t = t.slice(0, -1);
  if (t.endsWith("y") && t.length > 4) t = t.slice(0, -1);
  return t;
}

/** Stemmed forms of the topic-neutral terms (for gate comparison). */
const GENERIC_STEMMED = new Set<string>([...GENERIC_TERMS].map(stem));

/**
 * Relevance gate (user ruling: "it wasn't even relevant info"): a source is
 * topically relevant only if its title or abstract shares at least TWO
 * SIGNAL terms with the query. "Signal" excludes topic-neutral words that
 * appear in any abstract (step, program, based, outcome, …) — a paper on TV
 * violence can legitimately mention "twelve", "step", "program" and "based",
 * so those must not count toward relevance. Rare topic-carrying words
 * (spirituality, addiction, recovery, substance, abuse, …) are what prove a
 * source is actually about the requested topic. If the query itself has
 * fewer than two signal terms, fall back to counting all significant terms.
 */
export function isTopicallyRelevant(source: Pick<ResearchSource, "title" | "abstract">, query: string): boolean {
  const queryTerms = significantTerms(query);
  if (queryTerms.size === 0) return true; // nothing meaningful to match — allow
  const querySignal = new Set([...queryTerms].filter((t) => !GENERIC_STEMMED.has(t)));
  const mustMatch = querySignal.size >= 2 ? querySignal : queryTerms;
  const haystackTerms = significantTerms(`${source.title || ""} ${source.abstract || ""}`);
  let shared = 0;
  for (const term of mustMatch) {
    if (haystackTerms.has(term)) shared++;
    if (shared >= 2) return true;
  }
  return false;
}

/** Completeness gate — a source is citable only with full citation metadata. */
export function isCitable(s: Omit<ResearchSource, "citable">): boolean {
  const hasTitle = !!(s.title && s.title.trim().length > 1);
  const hasAuthor = Array.isArray(s.authors) && s.authors.some((a) => a && a.trim().length > 1);
  const hasYear = typeof s.year === "number" && s.year > 1900 && s.year <= new Date().getFullYear() + 1;
  const hasLocator = !!s.doi || !!s.url;
  const hasVenue = !!(s.venue && s.venue.trim().length > 1) || !!(s.publisher && s.publisher.trim().length > 1);
  return hasTitle && hasAuthor && hasYear && hasLocator && hasVenue;
}

async function openAlexSearch(query: string, perPage = 15): Promise<ResearchSource[]> {
  // EBSCO-style fielded search: title + abstract only. OpenAlex's `search`
  // param matches FULL TEXT (references, citations, acknowledgements), which
  // drags in off-topic works that merely cite the topic. The
  // title_and_abstract.search FILTER is the fielded equivalent (TI+AB) and
  // must be composed inside `filter` — passing it as a top-level param is
  // invalid.
  //
  // Fielded search ANDs every word, so long extracted queries (6-12 words)
  // collapse recall (e.g. 6 hits vs 234 with the core terms). Trim to the
  // first ~4 significant terms — the same way EBSCO searches TI+AB with
  // core keywords, not full sentences. isTopicallyRelevant() below still
  // gates on the FULL query, and the model evaluates each source, so
  // precision is preserved.
  const cleanQuery = query
    .replace(/[,|:()"'\u0060]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const searchTerms = topSignificantTerms(cleanQuery, 4) || cleanQuery;
  const params = new URLSearchParams({
    filter: `title_and_abstract.search:${searchTerms},type:article|review,primary_location.source.type:journal,has_doi:true,is_retracted:false`,
    per_page: String(perPage),
    // Academic channel = PEER-REVIEWED JOURNAL literature ONLY (user ruling):
    //   - type article|review (no posters, zines, editorials, datasets)
    //   - primary_location.source.type:journal (established journals only)
    //   - has_doi:true (verifiable DOI required)
    //   - is_retracted:false (no retracted works)
    select: "id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,open_access",
  });
  const key = getOpenAlexApiKey();
  if (key) params.set("api_key", key);
  const res = await fetch(`${OPENALEX_BASE}/works?${params.toString()}`, {
    headers: { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("openalex_rate_limited");
    throw new Error(`openalex_http_${res.status}`);
  }
  const data = (await res.json()) as {
    results?: {
      id?: string;
      doi?: string | null;
      title?: string | null;
      publication_year?: number | null;
      cited_by_count?: number;
      authorships?: { author?: { display_name?: string } }[];
      primary_location?: { pdf_url?: string | null; source?: { display_name?: string | null; host_organization_name?: string | null } | null } | null;
      open_access?: { is_oa?: boolean; oa_url?: string | null } | null;
      abstract_inverted_index?: Record<string, number[]> | null;
    }[];
  };
  const out: ResearchSource[] = [];
  for (const w of data.results || []) {
    const source = w.primary_location?.source;
    const src: Omit<ResearchSource, "citable"> = {
      title: w.title || "",
      authors: (w.authorships || []).map((a) => a.author?.display_name || "").filter(Boolean),
      year: w.publication_year ?? null,
      doi: w.doi || null,
      url: w.doi || null,
      venue: source?.display_name || null,
      publisher: source?.host_organization_name || null,
      oaUrl: w.open_access?.oa_url || w.primary_location?.pdf_url || null,
      citationCount: w.cited_by_count ?? 0,
      provider: "openalex",
      abstract: w.abstract_inverted_index ? reconstructAbstract(w.abstract_inverted_index) : null,
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Springer Nature (v1.2, 2026-11-25). Free Basic tier after registration at
// dev.springernature.com — 500 hits/day per API, 100 hits/min throttling,
// single key, NO academic-domain requirement and no CORE-style product licence
// conversation (Basic tier terms cover developer API use). The Premium TDM
// tier (full subscription full text) is NOT wired: keep the boundary unless
// Springer grants it.
//
// Endpoint choice, verified live 2026-11-25: the Meta API's relevance ranking
// floods book chapters (75 records probed across 3 pages for tutoring queries
// — ALL publicationType Book, advance-dated 2027 chapters on top), so Meta is
// the FALLBACK search surface. The Open Access API is the primary: its subset
// is journals only and every record carries full text, which also sets oaUrl.
// The Basic key must be subscribed to each API in the portal (401 otherwise);
// subscription is per-API with the same key.
// ---------------------------------------------------------------------------

const SPRINGER_OA_BASE = "https://api.springernature.com/openaccess/json";
const SPRINGER_META_BASE = "https://api.springernature.com/meta/v2/json";

export interface SpringerDoc {
  title?: string;
  doi?: string | null;
  publicationName?: string | null;
  publicationDate?: string | null;
  onlineDate?: string | null;
  contentType?: string | null;
  genre?: string | null;
  /** Meta API: "Journal" for journal articles, "Book" for chapters/protocols (verified live 2026-11-25). */
  publicationType?: string | null;
  /** "true"/"false" string flag for open access. */
  openaccess?: string | boolean | null;
  creators?: { name?: string }[] | null;
  abstract?: string | null;
  publisher?: string | null;
  url?: string | null;
}

export function springerDocsToSources(docs: SpringerDoc[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const d of docs || []) {
    // Peer-review approximation: journal articles only — Meta documents are
    // flooded with book chapters ("Chapter ..." contentTypes) by relevance,
    // and publicationType is the field the API itself uses for books vs
    // journals (facet vocabulary: Journal | Book).
    if (d.publicationType !== "Journal") continue;
    if (d.genre === "ConferencePaper") continue;
    const oaFull = d.openaccess === true || String(d.openaccess) === "true";
    const authors = (d.creators || []).map((c) => c.name || "").filter(Boolean);
    const year = Number((d.publicationDate || d.onlineDate || "").slice(0, 4)) || null;
    const src: Omit<ResearchSource, "citable"> = {
      title: d.title || "",
      authors,
      year,
      doi: d.doi || null,
      url: d.doi || null,
      venue: d.publicationName || null,
      publisher: d.publisher || "Springer Nature",
      citationCount: 0, // Meta API exposes no citation counts
      provider: "springer",
      abstract: d.abstract || null,
      oaUrl: oaFull ? d.url || null : null, // OA article page = readable full-text location
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

export async function springerSearch(query: string, limit = 15): Promise<ResearchSource[]> {
  const key = process.env.SPRINGER_API_KEY?.trim();
  if (!key) {
    // Named, not silent: Basic tier is free (500 hits/day per API, 100/min)
    // with no academic-domain gate — activation is one key registration away.
    // The Premium TDM (subscription-full-text) tier stays unwired regardless.
    console.info(
      "research-sources: Springer provider inactive — SPRINGER_API_KEY unset; free Basic key at dev.springernature.com (Basic tier 500 hits/day, no TDM)",
    );
    return [];
  }
  const auth = (base: string, extra: URLSearchParams) => {
    const params = new URLSearchParams({ q: query, s: "1", api_key: key });
    params.set("p", extra.get("p") || "25");
    return `${base}?${params.toString()}`;
  };
  const headers = { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" };
  const parse = async (url: string): Promise<SpringerDoc[]> => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      if (res.status === 429) throw new Error("springer_rate_limited");
      if (res.status === 401) throw new Error("springer_api_not_subscribed");
      throw new Error(`springer_http_${res.status}`);
    }
    const data = (await res.json()) as { records?: SpringerDoc[] };
    return data.records || [];
  };
  try {
    // Primary: Open Access API — journals only, full text available (oaUrl).
    return springerDocsToSources(await parse(auth(SPRINGER_OA_BASE, new URLSearchParams({ p: String(limit * 4) }))), query);
  } catch (err) {
    if (String((err as Error).message).includes("not_subscribed")) {
      // Named, not silent: the Basic key is subscribed to another SN API
      // (verified 2026-11-25 — Meta-only key 401s OA). One dashboard click
      // ("Open Access API" -> subscribe) activates the primary surface with
      // the same key and NO code change; Meta still serves as a fallback.
      console.info("research-sources: Springer Open Access API not yet subscribed (portal dashboard) — falling back to the Meta API");
    } else {
      throw err;
    }
  }
  // Fallback: Meta API — relevance ranking floods book chapters (verified
  // live 2026-11-25), so fetch up to the Basic p ceiling of 25 (p>25
  // hard-403s) and let the journal gates + relevance cut the results back.
  // Expect few journal articles from this surface until OA is subscribed.
  return springerDocsToSources(
    await parse(auth(SPRINGER_META_BASE, new URLSearchParams({ p: "25" }))),
    query,
  );
}

// ---------------------------------------------------------------------------
// S2 serialization (2026-11-30). Semantic Scholar allows 1 request/second
// keyless AND with a key, but every query fires its provider batch in
// PARALLEL — three concurrent queries mean 3 simultaneous S2 requests, at
// least two of which 429 and vanish silently into allSettled (the exact
// silent-failure path behind the 2026-11-30 six-record ledger). Serialize
// S2 across queries with ~1.1s spacing; only the S2 leg stalls, so the
// added wall-clock per conversion is roughly (pending S2 calls − 1) × 1.1s —
// about 2s for the usual 3-query run.
// ---------------------------------------------------------------------------

let s2Tail: Promise<void> = Promise.resolve();
function s2Throttle<T>(fn: () => Promise<T>): Promise<T> {
  const run = s2Tail.then(fn, fn);
  const space = () => new Promise<void>((resolve) => setTimeout(resolve, 1100));
  s2Tail = run.then(space, space);
  return run;
}

async function semanticScholarSearch(query: string, limit = 15): Promise<ResearchSource[]> {
  const key = getS2ApiKey();
  const params = new URLSearchParams({
    query,
    limit: String(limit),
    fields: "title,authors,year,externalIds,venue,publicationVenue,citationCount,abstract,openAccessPdf,url,publicationTypes,journal",
  });
  const res = await s2Throttle(() =>
    fetch(`${S2_BASE}/paper/search?${params.toString()}`, {
      headers: {
        ...(key ? { "x-api-key": key } : {}),
        "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)",
      },
      signal: AbortSignal.timeout(15000),
    }),
  );
  if (!res.ok) {
    if (res.status === 429) throw new Error("s2_rate_limited");
    throw new Error(`s2_http_${res.status}`);
  }
  const data = (await res.json()) as {
    data?: {
      title?: string | null;
      year?: number | null;
      venue?: string | null;
      citationCount?: number;
      abstract?: string | null;
      externalIds?: { DOI?: string | null } | null;
      url?: string | null;
      publicationVenue?: { name?: string | null } | null;
      publicationTypes?: string[] | null;
      journal?: { name?: string | null } | null;
      openAccessPdf?: { url?: string | null } | null;
      authors?: { name?: string }[];
    }[];
  };
  const out: ResearchSource[] = [];
  for (const p of data.data || []) {
    // Peer-reviewed journal rule (user ruling): keep only papers whose
    // publication type is a journal article / review / meta-analysis, or
    // that carry a real journal name (S2 sometimes omits publicationTypes).
    const types = p.publicationTypes || [];
    const hasJournal = !!(p.journal?.name || p.publicationVenue?.name || p.venue);
    const isPeerReviewed = types.some((t) =>
      ["JournalArticle", "Review", "MetaAnalysis", "ClinicalTrial", "CaseReport", "BookChapter"].includes(t),
    );
    if (!isPeerReviewed && !(types.length === 0 && hasJournal)) continue;
    const src: Omit<ResearchSource, "citable"> = {
      title: p.title || "",
      authors: (p.authors || []).map((a) => a.name || "").filter(Boolean),
      year: p.year ?? null,
      doi: p.externalIds?.DOI || null,
      url: p.url || null,
      venue: p.publicationVenue?.name || p.venue || p.journal?.name || null,
      publisher: null,
      citationCount: p.citationCount || 0,
      provider: "semanticscholar",
      abstract: p.abstract || null,
      oaUrl: p.openAccessPdf?.url || null,
    };
    // Relevance gate (same as OpenAlex): drop results whose title/abstract
    // share no significant term with the query.
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Additional academic providers (v1.1 batch (a), 2026-11-24). Same rules as
// the original two: peer-reviewed journal venues only, isTopicallyRelevant
// gate, complete-citation-or-drop (isCitable), per-provider failure isolation
// upstream in searchAcademicSources. ERIC / Crossref / PubMed are keyless.
//
// CORE was dropped 2026-11-25: the individual free licence covers only
// personal-capacity use, and CORE's terms require contacting them for a
// licence when the data feeds a product "that might be monetised" — which is
// Proset. The code below stays but is KEYED-DORMANT (returns [] + logs); do
// not activate production CORE without that licence conversation. The
// open-access full-text signal CORE would have provided comes from OpenAlex
// (Unpaywall-enriched open_access locations) and Semantic Scholar
// (openAccessPdf) instead — oaUrl on every record.
// ---------------------------------------------------------------------------

const CORE_BASE = "https://api.core.ac.uk/v3";

export interface EricDoc {
  id?: string;
  title?: string;
  author?: string[] | null;
  publicationdateyear?: string | null;
  source?: string | null;
  description?: string | null;
  doi?: string | null;
}

/** ERIC (US Dept. of Education) docs -> ResearchSource. EJ ids only: EJ = journal article; ED = documents, which fail the peer-reviewed-venue rule. */
export function ericDocsToSources(docs: EricDoc[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const d of docs || []) {
    const id = String(d.id || "");
    if (!id.startsWith("EJ")) continue;
    const authors = (d.author || [])
      .map((a) => String(a).replace(/,\s*Editor$/i, ""))
      .filter(Boolean);
    const year = Number(d.publicationdateyear) || null;
    const doi = d.doi ? String(d.doi).replace(/^https?:\/\/doi\.org\//i, "") : null;
    const src: Omit<ResearchSource, "citable"> = {
      title: d.title || "",
      authors,
      year,
      doi,
      url: doi ? `https://doi.org/${doi}` : `https://eric.ed.gov/?id=${id}`,
      venue: d.source || null,
      publisher: null,
      citationCount: 0, // ERIC exposes no citation counts
      provider: "eric",
      abstract: d.description || null,
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

export async function ericSearch(query: string, rows = 15): Promise<ResearchSource[]> {
  const params = new URLSearchParams({
    search: query,
    format: "json",
    rows: String(rows),
    fields: "title,author,publicationdateyear,source,id,description,peerreviewed,doi",
  });
  const res = await fetch(`https://api.ies.ed.gov/eric/?${params.toString()}`, {
    headers: { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("eric_rate_limited");
    throw new Error(`eric_http_${res.status}`);
  }
  const data = (await res.json()) as { response?: { docs?: EricDoc[] } };
  return ericDocsToSources(data.response?.docs || [], query);
}

export interface CrossrefItem {
  DOI?: string;
  title?: string[] | null;
  author?: { given?: string; family?: string; name?: string }[] | null;
  issued?: { "date-parts"?: number[][] | null } | null;
  "container-title"?: string[] | null;
  publisher?: string | null;
  abstract?: string | null;
  "is-referenced-by-count"?: number;
}

/** Strip JATS XML from Crossref abstracts so the relevance gate sees words, not tags. */
export function stripJats(abstract: string | null | undefined): string | null {
  if (!abstract) return null;
  return abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || null;
}

/** Crossref works -> ResearchSource. Filtered upstream to type:journal-article, which satisfies the peer-reviewed-venue rule structurally. */
export function crossrefItemsToSources(items: CrossrefItem[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const it of items || []) {
    const authors = (it.author || [])
      .map((a) => [a.given, a.family].filter(Boolean).join(" ") || a.name || "")
      .filter(Boolean);
    const year = Number(it.issued?.["date-parts"]?.[0]?.[0]) || null;
    const src: Omit<ResearchSource, "citable"> = {
      title: (it.title || [])[0] || "",
      authors,
      year,
      doi: it.DOI || null,
      url: it.DOI ? `https://doi.org/${it.DOI}` : null,
      venue: (it["container-title"] || [])[0] || null,
      publisher: it.publisher || null,
      citationCount: it["is-referenced-by-count"] || 0,
      provider: "crossref",
      abstract: stripJats(it.abstract),
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

export async function crossrefSearch(query: string, rows = 15): Promise<ResearchSource[]> {
  const params = new URLSearchParams({
    query,
    rows: String(rows),
    filter: "type:journal-article",
    select: "DOI,title,author,issued,container-title,publisher,abstract,is-referenced-by-count",
    mailto: "contact@schoedel.design", // Crossref polite pool
  });
  const res = await fetch(`https://api.crossref.org/works?${params.toString()}`, {
    headers: { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("crossref_rate_limited");
    throw new Error(`crossref_http_${res.status}`);
  }
  const data = (await res.json()) as { message?: { items?: CrossrefItem[] } };
  return crossrefItemsToSources(data.message?.items || [], query);
}

export interface PubMedSummaryDoc {
  title?: string;
  fulljournalname?: string;
  pubdate?: string;
  authors?: { name?: string }[] | null;
  articleids?: { idtype?: string; value?: string }[] | null;
}

/** PubMed esummary docs -> ResearchSource. PMID-anchored; year parsed from pubdate ("2026 Jan 15" | "2026"). */
export function pubMedDocsToSources(docs: Record<string, PubMedSummaryDoc>, uids: string[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const uid of uids || []) {
    const d = (docs || {})[uid] as PubMedSummaryDoc | undefined;
    if (!d) continue;
    const year = Number(String(d.pubdate || "").slice(0, 4)) || null;
    const doi = (d.articleids || []).find((a) => a.idtype === "doi")?.value || null;
    const src: Omit<ResearchSource, "citable"> = {
      title: d.title || "",
      authors: (d.authors || []).map((a) => a.name || "").filter(Boolean),
      year,
      doi,
      url: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${uid}/`,
      venue: d.fulljournalname || null,
      publisher: null,
      citationCount: 0, // esummary carries no citation counts
      provider: "pubmed",
      // Abstract omitted in v1 (needs a third efetch call); the relevance gate
      // still works off titles. Revisit when CORE full-text lands.
      abstract: null,
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

let pubmedLastCallAt = 0;
let pubmedChain: Promise<void> = Promise.resolve();
/** NCBI guideline: <=3 req/s without a key. Multi-query runs burst CONCURRENTLY, so throttle through a serialized chain, >=350ms apart. */
function pubmedThrottle(): Promise<void> {
  pubmedChain = pubmedChain.then(async () => {
    const wait = 350 - (Date.now() - pubmedLastCallAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    pubmedLastCallAt = Date.now();
  });
  return pubmedChain;
}

export async function pubMedSearch(query: string, retmax = 15): Promise<ResearchSource[]> {
  const esearch = new URLSearchParams({
    db: "pubmed",
    term: `${query} AND journal article[pt]`, // publication type filter = peer-reviewed-venue rule
    retmax: String(retmax),
    retmode: "json",
    sort: "relevance",
  });
  const res1 = await pubmedThrottle().then(() =>
    fetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${esearch.toString()}`, {
      headers: { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" },
      signal: AbortSignal.timeout(15000),
    }),
  );
  if (!res1.ok) {
    if (res1.status === 429) throw new Error("pubmed_rate_limited");
    throw new Error(`pubmed_http_${res1.status}`);
  }
  const search = (await res1.json()) as { esearchresult?: { idlist?: string[] } };
  const uids = search.esearchresult?.idlist || [];
  if (uids.length === 0) return [];
  const esummary = new URLSearchParams({ db: "pubmed", id: uids.join(","), retmode: "json" });
  const res2 = await pubmedThrottle().then(() =>
    fetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?${esummary.toString()}`, {
      headers: { "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)" },
      signal: AbortSignal.timeout(15000),
    }),
  );
  if (!res2.ok) {
    if (res2.status === 429) throw new Error("pubmed_rate_limited");
    throw new Error(`pubmed_http_${res2.status}`);
  }
  const data = (await res2.json()) as { result?: { uids?: string[] } & Record<string, PubMedSummaryDoc> };
  return pubMedDocsToSources(data.result || {}, data.result?.uids || uids, query);
}

export interface CoreWorkItem {
  title?: string;
  authors?: (string | { name?: string })[] | null;
  yearPublished?: number | string | null;
  doi?: string | null;
  publisher?: string | null;
  journals?: { title?: string }[] | null;
  abstract?: string | null;
}

/** CORE v3 works -> ResearchSource. Peer-reviewed-venue approximation: keep only items that carry BOTH a DOI and a journal name (CORE also indexes theses/reports, which this drops). */
export function coreItemsToSources(items: CoreWorkItem[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const it of items || []) {
    if (!it.doi || !(it.journals || []).length) continue;
    const authors = (it.authors || [])
      .map((a) => (typeof a === "string" ? a : a?.name || ""))
      .filter(Boolean);
    const year = Number(it.yearPublished) || null;
    const src: Omit<ResearchSource, "citable"> = {
      title: it.title || "",
      authors,
      year,
      doi: it.doi || null,
      url: `https://doi.org/${it.doi}`,
      venue: (it.journals || [])[0]?.title || null,
      publisher: it.publisher || null,
      citationCount: 0, // CORE v3 exposes no citation counts
      provider: "core",
      abstract: it.abstract || null,
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

export async function coreSearch(query: string, limit = 15): Promise<ResearchSource[]> {
  const key = process.env.CORE_API_KEY?.trim();
  if (!key) {
    // Named, not silent, and licensing-honest: the personal-use tier is for
    // individual capacity only; a product must contact CORE for a licence
    // (core.ac.uk/terms §3). Never activate for Proset without that.
    console.info(
      "research-sources: CORE provider inactive — individual licence is personal-use only; a monetisable product needs a CORE licence conversation (core.ac.uk/terms)",
    );
    return [];
  }
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const res = await fetch(`${CORE_BASE}/search/works?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${key}`,
      "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("core_rate_limited");
    throw new Error(`core_http_${res.status}`);
  }
  const data = (await res.json()) as { results?: CoreWorkItem[] };
  return coreItemsToSources(data.results || [], query);
}

// ---------------------------------------------------------------------------
// Consensus (consensus.app) — keyed academic search API (CONSENSUS_API_KEY).
// Verified live 2026-12-25: GET https://api.consensus.app/v1/search with the
// key in the `x-api-key` header returns { results: [...] } and honours
// page_size (Pro plans cap at 300, Free at 20; API echoes applied size). Each
// record carries title, authors, publish_year, doi, url, journal_name,
// publisher_name, abstract, citation_count, is_preprint.
// Peer-review gate: drop preprints and records without a journal name — the
// same journal-venue rule the other providers enforce. oaUrl stays null: the
// record's `full_text_available` flag carries no readable full-text URL.
// ---------------------------------------------------------------------------

const CONSENSUS_BASE = "https://api.consensus.app/v1";

// Consensus allows 1 request/second per account on every self-serve plan and
// answers 429 with `retry-after` when calls overlap. Multi-query runs launch
// their provider batches in PARALLEL, so serialize the Consensus leg (same
// pattern as s2Throttle) — only this provider stalls, ~1.1s per extra query.
let consensusTail: Promise<void> = Promise.resolve();
function consensusThrottle<T>(fn: () => Promise<T>): Promise<T> {
  const run = consensusTail.then(fn, fn);
  const space = () => new Promise<void>((resolve) => setTimeout(resolve, 1100));
  consensusTail = run.then(space, space);
  return run;
}

export interface ConsensusWorkItem {
  title?: string | null;
  authors?: string[] | null;
  publish_year?: number | string | null;
  doi?: string | null;
  url?: string | null;
  journal_name?: string | null;
  publisher_name?: string | null;
  abstract?: string | null;
  citation_count?: number | null;
  is_preprint?: boolean | null;
}

/** Consensus results -> ResearchSource. Drops preprints and non-journal records (peer-review gate), then runs the shared relevance + complete-citation gates. */
export function consensusItemsToSources(items: ConsensusWorkItem[], query: string): ResearchSource[] {
  const out: ResearchSource[] = [];
  for (const it of items || []) {
    if (it.is_preprint === true || !it.journal_name) continue;
    const authors = (it.authors || []).map((a) => (typeof a === "string" ? a : "")).filter(Boolean);
    const year = Number(it.publish_year) || null;
    const src: Omit<ResearchSource, "citable"> = {
      title: it.title || "",
      authors,
      year,
      doi: it.doi || null,
      url: it.url || (it.doi ? `https://doi.org/${it.doi}` : null),
      venue: it.journal_name || null,
      publisher: it.publisher_name || null,
      citationCount: Number(it.citation_count) || 0,
      provider: "consensus",
      abstract: it.abstract || null,
      oaUrl: null,
    };
    if (!isTopicallyRelevant(src, query)) continue;
    out.push({ ...src, citable: isCitable(src) });
  }
  return out;
}

export async function consensusSearch(query: string, limit = 15): Promise<ResearchSource[]> {
  const key = process.env.CONSENSUS_API_KEY?.trim();
  if (!key) {
    console.info(
      "research-sources: Consensus provider inactive — CONSENSUS_API_KEY unset; a key is issued from the Consensus API dashboard (consensus.app)",
    );
    return [];
  }
  // Pro plans allow page_size up to 300; the API caps a larger value to the
  // key owner's plan and echoes the applied size in the response.
  const params = new URLSearchParams({ query, page_size: String(Math.min(Math.max(limit, 1), 300)) });
  const res = await consensusThrottle(() =>
    fetch(`${CONSENSUS_BASE}/search?${params.toString()}`, {
      headers: {
        // Consensus authenticates with x-api-key, NOT Authorization: Bearer
        // (Bearer is the MCP server's scheme at mcp.consensus.app/mcp).
        "x-api-key": key,
        "User-Agent": "Proset-research/1.0 (mailto:contact@schoedel.design)",
      },
      signal: AbortSignal.timeout(15000),
    }),
  );
  if (!res.ok) {
    if (res.status === 429) throw new Error("consensus_rate_limited");
    throw new Error(`consensus_http_${res.status}`);
  }
  const data = (await res.json()) as { results?: ConsensusWorkItem[] };
  return consensusItemsToSources(data.results || [], query);
}

function normalizeDoi(doi: string | null): string | null {
  if (!doi) return null;
  return doi.replace(/^https?:\/\/doi\.org\//i, "").trim().toLowerCase();
}

/** Merge any number of provider result groups: dedupe by DOI, keep the richer record. */
export function mergeByDoi(...groups: ResearchSource[][]): ResearchSource[] {
  const byDoi = new Map<string, ResearchSource>();
  const noDoi: ResearchSource[] = [];

  const mergeInto = (src: ResearchSource) => {
    const doi = normalizeDoi(src.doi);
    if (!doi) {
      noDoi.push(src);
      return;
    }
    const existing = byDoi.get(doi);
    if (!existing) {
      byDoi.set(doi, src);
      return;
    }
    // Keep the record with more complete metadata (OA link counts — an earlier
    // provider's open_access location must not vanish at merge).
    const score = (r: ResearchSource) =>
      (r.abstract ? 1 : 0) + (r.venue ? 1 : 0) + (r.oaUrl ? 1 : 0) + Math.min(r.citationCount, 1000) / 1000;
    if (score(src) > score(existing)) byDoi.set(doi, src);
  };

  for (const s of groups.flat()) mergeInto(s);
  const merged = [...Array.from(byDoi.values()), ...noDoi];
  // Rank: citable first, then by citation count desc.
  return merged.sort((a, b) => {
    if (a.citable !== b.citable) return a.citable ? -1 : 1;
    return b.citationCount - a.citationCount;
  });
}

/** Normalize DOIs to bare form (https://doi.org/10.x → 10.x) for ledger display. */
export function formatDoi(doi: string | null): string | null {
  return normalizeDoi(doi);
}

/**
 * Named per-provider telemetry + retry gate (2026-11-30).
 *
 * The 2026-11-30 literature review run handed the writer SIX records — its
 * healthy pool is 5 providers × 15 × 3 queries — because provider failures
 * were swallowed: allSettled turned a 429/timeout into an empty group with
 * zero log lines, so Cloud Run showed nothing between the two inactivity
 * notices. Two rules now govern this pipeline:
 *
 *   1. NAMED, NOT SILENT: every provider call logs its contribution (a single
 *      summary line per query) and every rejection logs as console.error.
 *      Absence of provider-failure lines in Cloud Run is now real evidence.
 *   2. THIN-LEDGER RETRY: if the first pass returns fewer than
 *      MIN_LEDGER_SOURCES citable records or any provider fails, the whole
 *      pass runs ONCE more after a short cool-off (rate limits are per-second)
 *      and both passes merge. The result carries an AcademicChannelReport so
 *      the caller can disclose the degraded search in the ledger block — the
 *      writer prompt's integrity rule then surfaces it in the provenance note
 *      instead of passing a starved ledger off as the full literature.
 */

/** Below this citable count the channel is treated as degenerate and retried. */
export const MIN_LEDGER_SOURCES = 12;

export interface AcademicChannelReport {
  sources: ResearchSource[];
  /** True when a retry pass ran or the final ledger still sits below MIN_LEDGER_SOURCES. */
  degraded: boolean;
  /** Per-provider counts of raw records returned across all passes (0 = contributed nothing). */
  providerCounts: Record<string, number>;
  /** Named provider failures ("semanticscholar: s2_rate_limited"), across all passes. */
  failures: string[];
  /** 0 or 1 — the thin-ledger/failure gate runs at most one extra pass. */
  retryPasses: number;
}

export interface AcademicSearchOptions {
  /** Number of results per API (default 15 each). */
  perProvider?: number;
  /** Max results after merge/dedupe (default 60 — was 20; the 20-cap was the myopia bound in the 2026-11-24 structured review). */
  maxResults?: number;
  /** Inclusive publication-year window requested by the user (e.g. "2025-2026"). */
  yearFrom?: number;
  yearTo?: number;
  /** Rank by recency (year desc) within each provider instead of citation count — new work has near-zero citations. */
  recencyFirst?: boolean;
}

/**
 * Detect a publication-year window in a transcript: an explicit range
 * ("2025-2026", "2024 to 2026", "between 2023 and 2025", en/em dashes all
 * accepted) wins; otherwise >=2 distinct years in 2020-2035 imply a window.
 * Single isolated year mentions are ambiguous ("a 2023 study") and return null.
 */
export function extractYearWindow(
  transcript: string,
): { yearFrom: number; yearTo: number } | null {
  const nowMax = new Date().getFullYear() + 1;
  const range = transcript.match(/\b(20[0-2][0-9])\s*(?:-|–|—|to|through)\s*(20[0-2][0-9])\b/i);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { yearFrom: Math.min(a, b), yearTo: Math.min(Math.max(a, b), nowMax) };
  }
  const years = [...transcript.matchAll(/\b(20[0-2][0-9])\b/g)]
    .map((m) => Number(m[1]))
    .filter((y) => y >= 2020 && y <= nowMax);
  if (years.length >= 2) {
    return { yearFrom: Math.min(...years), yearTo: Math.max(...years) };
  }
  return null;
}

/**
 * Cap that is honest about heterogeneous providers: ERIC/PubMed/CORE report
 * no citation counts, so a straight citation-ranked top-N slice buries them
 * (verified live 2026-11-24: ERIC had 11 citable records, 0 survived the cap).
 * Interleave providers round-robin — rotation order follows each provider's
 * best-ranked record, ranking is preserved WITHIN each provider, and unused
 * slots fall to lower-ranked providers. recencyFirst re-sorts each provider's
 * queue year-desc before interleaving.
 */
export function capProviderDiverse(
  merged: ResearchSource[],
  cap = 20,
  opts: { recencyFirst?: boolean } = {},
): ResearchSource[] {
  const ranked = merged.filter((s) => s.citable);
  const queues = new Map<string, ResearchSource[]>();
  for (const s of ranked) {
    const q = queues.get(s.provider) || [];
    q.push(s);
    queues.set(s.provider, q);
  }
  if (opts.recencyFirst) {
    for (const [provider, q] of queues) {
      queues.set(
        provider,
        [...q].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || b.citationCount - a.citationCount),
      );
    }
  }
  const out: ResearchSource[] = [];
  const taken = new Set<string>();
  for (const s of ranked) {
    if (out.length >= cap) break;
    if (!taken.has(s.provider)) {
      taken.add(s.provider);
      for (const q of queues.values()) {
        const next = q.shift();
        if (next && out.length < cap) out.push(next);
      }
    }
  }
  // Drain any leftovers if cap > providers count allowed fewer passes.
  for (const q of queues.values()) {
    if (out.length >= cap) break;
    let next = q.shift();
    while (next && out.length < cap) {
      out.push(next);
      next = q.shift();
    }
  }
  return out;
}

/**
 * Run the academic channel for one query: all eight providers in parallel
 * (Promise.allSettled — one failing provider NEVER removes its data from the
 * merge), each contribution and failure NAMED in the logs (2026-11-30: the
 * silent-allSettled gap hid exactly which providers starved a run), merged
 * by DOI, filtered to citable records, capped provider-diverse (default 20).
 */
export async function searchAcademicSources(
  query: string,
  options: AcademicSearchOptions = {},
): Promise<ResearchSource[]> {
  return (await runSingleQuery(query, options)).results;
}

const ACADEMIC_PROVIDERS = [
  { name: "openalex", search: (q: string, n: number) => openAlexSearch(q, n) },
  { name: "semanticscholar", search: (q: string, n: number) => semanticScholarSearch(q, n) },
  { name: "eric", search: (q: string, n: number) => ericSearch(q, n) },
  { name: "crossref", search: (q: string, n: number) => crossrefSearch(q, n) },
  { name: "pubmed", search: (q: string, n: number) => pubMedSearch(q, n) },
  { name: "springer", search: (q: string, n: number) => springerSearch(q, n) },
  { name: "consensus", search: (q: string, n: number) => consensusSearch(q, n) },
  { name: "core", search: (q: string, n: number) => coreSearch(q, n) },
] as const;

/** Result of one provider batch: capped records + named telemetry. */
interface ProviderBatchOutcome {
  results: ResearchSource[];
  counts: Record<string, number>;
  failures: string[];
}

async function runSingleQuery(
  query: string,
  options: AcademicSearchOptions,
): Promise<ProviderBatchOutcome> {
  const perProvider = options.perProvider ?? 15;
  const settled = await Promise.allSettled(
    ACADEMIC_PROVIDERS.map((p) => p.search(query, perProvider)),
  );
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const groups: ResearchSource[][] = [];
  const contributions: string[] = [];
  settled.forEach((r, i) => {
    const name = ACADEMIC_PROVIDERS[i].name;
    if (r.status === "fulfilled") {
      counts[name] = r.value.length;
      contributions.push(`${name}=${r.value.length}`);
      groups.push(r.value);
    } else {
      const reason = String((r.reason as Error | undefined)?.message ?? r.reason ?? "unknown").slice(0, 120);
      counts[name] = 0;
      failures.push(`${name}: ${reason}`);
      console.error(
        `research-sources: ${name} FAILED on "${query.slice(0, 80)}" — ${reason}`,
      );
      groups.push([]);
    }
  });
  console.info(
    `research-sources: query "${query.slice(0, 80)}" — ${contributions.join(" ") || "no enabled provider returned data"}`,
  );
  const merged = mergeByDoi(...groups);
  return {
    results: capProviderDiverse(merged, 20, { recencyFirst: options.recencyFirst }),
    counts,
    failures,
  };
}

/**
 * Run the academic channel for MULTIPLE queries (e.g. derived from a real
 * transcript by query extraction), with named per-provider telemetry, the
 * thin-ledger retry gate, and a report. Each query hits all eight providers;
 * results are merged by DOI and deduped, then capped at maxResults (default
 * 60). When a year window is requested: records outside the window are
 * dropped FIRST, but if that filter yields fewer than 5 records the
 * unfiltered set is kept (recency-ranked) instead — an over-narrow window
 * must not empty the ledger, and out-of-window records carry their years so
 * the model can disclose the gap honestly.
 */
export async function searchAcademicSourcesMultiReported(
  queries: string[],
  options: AcademicSearchOptions = {},
): Promise<AcademicChannelReport> {
  const unique = [...Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)))];
  if (unique.length === 0) {
    return { sources: [], degraded: false, providerCounts: {}, failures: [], retryPasses: 0 };
  }

  const runPass = () =>
    Promise.all(
      unique.map((q) => runSingleQuery(q, { perProvider: options.perProvider ?? 15, recencyFirst: options.recencyFirst })),
    );

  /** Aggregate every provider batch of every pass into one report shape. */
  const aggregate = (allOutcomes: ProviderBatchOutcome[][]) => {
    const counts: Record<string, number> = {};
    const failures: string[] = [];
    const recordGroups: ResearchSource[][] = [];
    for (const outcomes of allOutcomes) {
      for (const outcome of outcomes) {
        for (const [name, n] of Object.entries(outcome.counts)) {
          // Best pass per provider: a retry that fixes a rate-limited provider
          // must not leave its earlier zero mask real contributions.
          counts[name] = Math.max(counts[name] ?? 0, n);
        }
        for (const f of outcome.failures) if (!failures.includes(f)) failures.push(f);
        recordGroups.push(outcome.results);
      }
    }
    return { counts, failures, recordGroups };
  };

  let passes = [await runPass()];
  let retryPasses = 0;
  let agg = aggregate(passes);
  let merged = mergeByDoi(...agg.recordGroups);
  let citablePool = merged.filter((s) => s.citable).length;

  if (citablePool < MIN_LEDGER_SOURCES || agg.failures.length > 0) {
    // Thin ledger or a provider stumbled (rate limits are per-second) — cool
    // off briefly and run ONE more full pass, merging both. Two passes cost
    // a few seconds worst case and only fire when the first pass starved.
    await new Promise<void>((resolve) => setTimeout(resolve, 1200));
    retryPasses = 1;
    passes = [...passes, await runPass()];
    agg = aggregate(passes);
    merged = mergeByDoi(...agg.recordGroups);
    citablePool = merged.filter((s) => s.citable).length;
  }

  const cap = options.maxResults ?? 60;
  const hasWindow = typeof options.yearFrom === "number" && typeof options.yearTo === "number";
  let sources: ResearchSource[];
  if (hasWindow) {
    const inWindow = merged.filter(
      (s) => s.year != null && s.year >= (options.yearFrom as number) && s.year <= (options.yearTo as number),
    );
    if (inWindow.length >= 5) {
      sources = capProviderDiverse(inWindow, cap, { recencyFirst: true });
    } else {
      // Over-narrow window: keep the unfiltered set rather than empty the
      // ledger; out-of-window records carry their years for honest disclosure.
      sources = capProviderDiverse(merged, cap, { recencyFirst: true });
    }
  } else {
    sources = capProviderDiverse(merged, cap, { recencyFirst: options.recencyFirst === true });
  }

  const degraded = agg.failures.length > 0 || citablePool < MIN_LEDGER_SOURCES;
  console.info(
    `research-sources: ledger ${sources.length} sources (citable pool ${citablePool}` +
      `${hasWindow ? `, window ${options.yearFrom}–${options.yearTo}` : ""}, providers ` +
      `${Object.entries(agg.counts).map(([name, n]) => `${name}=${n}`).join(" ") || "none"}` +
      `${retryPasses ? `; ${retryPasses} retry pass` : ""})${degraded ? " — DEGRADED" : ""}`,
  );

  return { sources, degraded, providerCounts: agg.counts, failures: agg.failures, retryPasses };
}

/**
 * Back-compat wrapper: the research_forms routes and CE export consumed the
 * bare source array before the 2026-11-30 telemetry work; both now use the
 * Reported variant for disclosure, but the bare shape stays valid.
 */
export async function searchAcademicSourcesMulti(
  queries: string[],
  options: AcademicSearchOptions = {},
): Promise<ResearchSource[]> {
  return (await searchAcademicSourcesMultiReported(queries, options)).sources;
}

/** Format the merged ledger for prompt injection. */
export function formatLedger(sources: ResearchSource[], prefix = "S"): string {
  if (sources.length === 0) return "";
  const lines = sources.map((s, i) => {
    const label = `${prefix}${i + 1}`;
    const doi = normalizeDoi(s.doi);
    const locator = doi ? `https://doi.org/${doi}` : s.url;
    const venue = s.venue || s.publisher || "Unknown venue";
    const authors = s.authors.join(", ");
    // OA marker: the ledger's substitute for the CORE fulltext signal — when
    // an open-access full-text location exists, the model (and user) knows
    // the paper is readable without a paywall before it is cited.
    const oa = s.oaUrl ? " (open access full text)" : "";
    return `[${label}] ${s.title} — ${authors} (${s.year ?? "n.d."}). ${venue}. ${locator}${oa}`;
  });
  return lines.join("\n");
}
