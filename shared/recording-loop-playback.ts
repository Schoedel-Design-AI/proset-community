/**
 * Storage helpers for the per-recording loop-playback toggle.
 *
 * Kept dependency-free so unit tests and the recordings context can import the
 * key/format rules without pulling in React Native modules. Preferences are
 * account-scoped and stay on this device; they are not synced to the server.
 */

export const LOOP_PLAYBACK_KEY_PREFIX = "@voicenote_loop_playback_";

/** Build the AsyncStorage key for one recording, scoped to one account. */
export function loopPlaybackStorageKey(recordingId: string, userId?: string | null): string {
  return `${LOOP_PLAYBACK_KEY_PREFIX}${userId || "local"}:${recordingId}`;
}

/** Stored value -> boolean. Only the serialized "1" enables looping. */
export function parseLoopPlaybackPreference(stored: string | null | undefined): boolean {
  return stored === "1";
}

/** Boolean -> stored value. */
export function serializeLoopPlaybackPreference(enabled: boolean): "1" | "0" {
  return enabled ? "1" : "0";
}
