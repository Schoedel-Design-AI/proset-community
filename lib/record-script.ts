/**
 * Pure rules for the Record screen's script panel. No React Native import,
 * so these run under `node --test` (same reason as lib/auto-record-on-open.ts).
 *
 * The script is one text saved on this device. It never leaves the device:
 * the panel is UI only, and nothing here talks to the server.
 */

export const RECORD_SCRIPT_STORAGE_KEY = "@proset_notes_record_script";

/** Upper bound on saved characters. A script is text to read aloud; this
 * stops an accidental paste of a whole book from filling device storage. */
export const MAX_RECORD_SCRIPT_LENGTH = 50_000;

/** Clean a stored or edited value: non-text becomes "", ends are trimmed,
 * and over-limit text is cut. Line breaks inside are untouched. */
export function normalizeStoredScript(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > MAX_RECORD_SCRIPT_LENGTH
    ? trimmed.slice(0, MAX_RECORD_SCRIPT_LENGTH)
    : trimmed;
}

/** True once the take can no longer continue, so the panel should close. */
export function shouldCloseScriptPanel(recordingState: string): boolean {
  return (
    recordingState === "processing" ||
    recordingState === "discarded" ||
    recordingState === "completed"
  );
}
