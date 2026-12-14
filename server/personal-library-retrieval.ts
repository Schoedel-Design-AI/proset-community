/**
 * Personal-library retrieval for conversions (Gap 1, 2026-12-02).
 *
 * Pure decision logic: given the transcript being converted and the user's
 * recordings (already fetched by the conversion route for non-simple types),
 * select the few RELATED recordings whose own dictated words overlap the
 * current topic and format them as a source ledger the writer can consult.
 *
 * Ground rules encoded here:
 * - Retrieval runs over RAW TRANSCRIPTS (the user's own dictated words), never
 *   over previously GENERATED deliverables; regeneration stays un-influenced
 *   by earlier AI output.
 * - The recording currently being converted is excluded (its transcript is a
 *   substring of — or a near-duplicate of — the current transcript).
 * - Weak matches are dropped; a low-relevance ledger pollutes the prompt.
 */

export interface RelatedRecordingInput {
  id: string;
  title: string;
  transcript: string;
  createdAt?: Date | string | null;
}

export interface RelatedRecordingSelection {
  recording: RelatedRecordingInput;
  score: number;
  excerpt: string;
  matchedTerms: string[];
}

/** Content-bearing terms; everything else is dropped before scoring. */
const STOPWORDS = new Set(
  ("a an and are as at be but by can for from had has have he her his how i if in into " +
    "is it its just like me my no not of on or our she so than that the their them then " +
    "there these they this to too us was we were what when where which who why will with " +
    "would you your yeah okay ok um uh like really very gonna want wanted need needs " +
    "going know said say says think also because").split(" "),
);

const MIN_TERM_LENGTH = 3;

export function tokenizeForOverlap(text: string): string[] {
  const raw = (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñüàèìòùç\s'-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter((t) => t.length >= MIN_TERM_LENGTH && !STOPWORDS.has(t));
  return Array.from(new Set(raw));
}

/** Overlap score = weighted Jaccard-ish overlap of distinctive terms. */
export function scoreTranscriptOverlap(currentTranscript: string, candidate: RelatedRecordingInput): { score: number; matchedTerms: string[] } {
  const current = new Set(tokenizeForOverlap(currentTranscript));
  if (current.size === 0) return { score: 0, matchedTerms: [] };
  const candidateTerms = new Set(tokenizeForOverlap(candidate.transcript || ""));
  const titleTerms = new Set(tokenizeForOverlap(candidate.title || ""));

  const matched: string[] = [];
  for (const term of current) {
    if (candidateTerms.has(term) || titleTerms.has(term)) matched.push(term);
  }
  // Long transcripts shouldn't drown short matches: score against the
  // candidate's own term count (precision), not just the intersection size.
  const denominator = Math.max(candidateTerms.size, 1);
  const score = matched.length / denominator;
  return { score, matchedTerms: matched };
}

/** True when the candidate is (almost certainly) the same content as current. */
function isNearDuplicate(currentTranscript: string, candidate: RelatedRecordingInput): boolean {
  const c = (currentTranscript || "").trim().toLowerCase();
  const t = (candidate.transcript || "").trim().toLowerCase();
  if (!c || !t) return false;
  if (t === c) return true;
  // One fully contains the other (re-convert of a stored recording).
  return (t.includes(c) && t.length > 0 && c.length / t.length > 0.8) ||
    (c.includes(t) && c.length / t.length < 1.25 && t.length > 200);
}

function buildExcerpt(candidate: RelatedRecordingInput, matchedTerms: string[], maxChars: number): string {
  const transcript = (candidate.transcript || "").replace(/\s+/g, " ").trim();
  if (transcript.length <= maxChars) return transcript;
  // Anchor the excerpt on the densest matched-term window so the snippet shows
  // WHY the recording was selected rather than its generic opening line.
  const terms = new Set(matchedTerms);
  const words = transcript.split(" ");
  const windowSize = 40;
  let bestStart = 0;
  let bestCount = -1;
  for (let i = 0; i < Math.max(words.length - windowSize, 1); i += 1) {
    let count = 0;
    for (let j = i; j < Math.min(i + windowSize, words.length); j += 1) {
      if (terms.has(words[j].toLowerCase().replace(/[^a-z0-9áéíóúñüàèìòùç'-]/g, ""))) count += 1;
    }
    if (count > bestCount) {
      bestCount = count;
      bestStart = i;
    }
  }
  const slice = words.slice(bestStart, bestStart + windowSize).join(" ");
  const startNote = bestStart > 0 ? "…" : "";
  const endNote = bestStart + windowSize < words.length ? "…" : "";
  return `${startNote}${slice}${endNote}`.slice(0, maxChars);
}

export const LIBRARY_RETRIEVAL_DEFAULTS = {
  limit: 3,
  minScore: 0.08,
  excerptChars: 400,
};

export function selectRelatedRecordings(
  currentTranscript: string,
  recordings: RelatedRecordingInput[],
  options: { limit?: number; minScore?: number; excerptChars?: number } = {},
): RelatedRecordingSelection[] {
  const { limit, minScore, excerptChars } = { ...LIBRARY_RETRIEVAL_DEFAULTS, ...options };
  const scored: RelatedRecordingSelection[] = [];
  for (const rec of recordings || []) {
    if (!rec || isNearDuplicate(currentTranscript, rec)) continue;
    const { score, matchedTerms } = scoreTranscriptOverlap(currentTranscript, rec);
    if (score < minScore || matchedTerms.length < 3) continue;
    scored.push({
      recording: rec,
      score,
      matchedTerms,
      excerpt: buildExcerpt(rec, matchedTerms, excerptChars),
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

const dateLabel = (value?: Date | string | null): string => {
  if (!value) return "unknown date";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "unknown date";
  return d.toISOString().slice(0, 10);
};

export function formatLibraryLedger(selections: RelatedRecordingSelection[], typeLabel: string): string {
  if (selections.length === 0) return "";
  const lines = selections.map((s, i) => {
    const title = (s.recording.title || "Untitled recording").replace(/\s+/g, " ").trim();
    return `- [P${i + 1}] "${title}" (${dateLabel(s.recording.createdAt)}) — "${s.excerpt}"`;
  });
  return (
    `\n\nYOUR OWN RELATED NOTES (raw transcripts of the user's earlier recordings, ` +
    `most relevant to this one; these are first-party source material the user dictated, ` +
    `not external literature — treat them as facts about what the user said, and cite ` +
    `them by their [P#] label if the ${typeLabel} benefits from referencing prior notes; ` +
    `do NOT present them as academic sources):\n${lines.join("\n")}`
  );
}
