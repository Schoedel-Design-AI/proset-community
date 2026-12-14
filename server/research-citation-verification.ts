/**
 * Citation verification post-pass (Gap 2, 2026-12-02).
 *
 * Pure decision logic: after the writer produces a research deliverable,
 * extract every machine-checkable citation token it used — ledger labels
 * ([S1]-style academic labels and [W#]-style web labels) and DOIs — and
 * check each against the sources this run actually fetched (the academic
 * and web ledgers, plus knowledgebase URLs the prompt permits for research
 * types). Unresolved tokens are DISCLOSED, never rewritten: this follows the
 * same fail-open, prove-it pattern as the degraded-search disclosure.
 *
 * Runs only when the output carries verifiable markers; a deliverable that
 * cites with prose alone (author/year, no label or DOI) yields no result,
 * because a mechanical check without machine-checkable tokens would be noise.
 */

/** A DOI "10.xxxx/suffix" up to whitespace, comma, closing bracket, or quote. */
const DOI_REGEX = /10\.\d{4,9}\/[^\s\]"',)]+/g;
/** Ledger-style citation labels: 1-3 uppercase letters + digits, in brackets. */
const CITATION_LABEL_REGEX = /\[([A-Z]{1,3}[0-9]{1,3})\]/g;
/** A DOI locator link exactly as the ledger prints it. */
const DOI_URL_REGEX = /https?:\/\/(?:dx\.)?doi\.org\/(\S+?)(?=[\s)"',]|$)/g;

export interface KnownSources {
  /** Ledger labels seen in the supplied source material, e.g. "S1", "W2". */
  labels: Set<string>;
  /** Raw DOIs (normalized, no doi.org prefix) seen in the supplied material. */
  dois: Set<string>;
  /** Canonical URLs seen in the supplied material (web sourceUrls etc.). */
  urls: Set<string>;
}

export function collectKnownSources(...ledgerTexts: (string | undefined | null)[]): KnownSources {
  const labels = new Set<string>();
  const dois = new Set<string>();
  const urls = new Set<string>();
  for (const text of ledgerTexts) {
    if (!text) continue;
    for (const m of text.matchAll(CITATION_LABEL_REGEX)) labels.add(m[1]);
    for (const m of text.matchAll(DOI_REGEX)) {
      const doi = m[0].replace(/[.,;]+$/, "").toLowerCase();
      dois.add(doi);
    }
    for (const m of text.matchAll(DOI_URL_REGEX)) dois.add(m[1].toLowerCase());
    for (const m of text.matchAll(/https?:\/\/[^\s)"']+/g)) urls.add(m[0]);
  }
  return { labels, dois, urls };
}

export interface CitationVerificationResult {
  /** Tokens (labels or DOIs) that resolved against the fetched material. */
  verified: { label?: string; doi?: string }[];
  /** Tokens used by the deliverable but absent from the fetched material. */
  unresolved: { label?: string; doi?: string }[];
  hasVerifiableMarkers: boolean;
}

export function verifyCitations(outputText: string, known: KnownSources): CitationVerificationResult {
  const verified: { label?: string; doi?: string }[] = [];
  const unresolved: { label?: string; doi?: string }[] = [];

  const seenLabels = new Set<string>();
  for (const m of (outputText || "").matchAll(CITATION_LABEL_REGEX)) {
    const label = m[1];
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    // Only ledger-style prefixes count as citation labels. Anything else
    // ([H1] heading anchors, [ ] task checkboxes) is not checked. S = academic
    // ledger, W = web evidence, P = personal-library notes (raw transcripts —
    // first-party material, verified exactly like the external ledgers).
    if (!/^(S|W|P)[0-9]/.test(label)) continue;
    const entry = { label };
    if (known.labels.has(label)) verified.push(entry);
    else unresolved.push(entry);
  }

  const seenDois = new Set<string>();
  for (const m of (outputText || "").matchAll(DOI_REGEX)) {
    const doi = m[0].replace(/[.,;]+$/, "").toLowerCase();
    if (seenDois.has(doi)) continue;
    seenDois.add(doi);
    const entry = { doi };
    if (known.dois.has(doi)) verified.push(entry);
    else unresolved.push(entry);
  }

  return { verified, unresolved, hasVerifiableMarkers: verified.length + unresolved.length > 0 };
}

export function formatCitationCheckNote(result: CitationVerificationResult): string | null {
  if (!result.hasVerifiableMarkers) return null;
  const total = result.verified.length + result.unresolved.length;
  if (result.unresolved.length === 0) {
    const parts: string[] = [];
    const verifiedLabels = result.verified.filter((v) => v.label);
    const verifiedDois = result.verified.filter((v) => v.doi);
    if (verifiedLabels.length) parts.push(`${verifiedLabels.length} ledger label${verifiedLabels.length === 1 ? "" : "s"}`);
    if (verifiedDois.length) parts.push(`${verifiedDois.length} DOI reference${verifiedDois.length === 1 ? "" : "s"}`);
    return `\n\n---\n**Source verification:** ${parts.join(" and ")} checked; all resolved against the sources fetched for this run.`;
  }
  const labelList = result.unresolved.filter((u) => u.label).map((u) => `[${u.label}]`);
  const doiList = result.unresolved.filter((u) => u.doi).map((u) => `\`${u.doi}\``);
  const shown: string[] = [];
  if (labelList.length) shown.push(`citation labels ${labelList.join(", ")}`);
  if (doiList.length) shown.push(`DOIs ${doiList.join(", ")}`);
  return (
    `\n\n---\n**Source verification:** ${result.verified.length} of ${total} cited tokens resolved against the sources fetched for this run. ` +
    `Not found in the fetched material: ${shown.join("; ")} — treat these references with caution; they were not confirmed against this run's source ledgers.`
  );
}
