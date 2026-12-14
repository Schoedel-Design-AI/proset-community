/**
 * Auto-record on app open (opt-in, default OFF — 2026-12-02).
 *
 * Pure decision logic for the "auto-record on open" preference so it can be
 * unit-tested without any React Native import. The hook-free shape also lets
 * the active-recording provider, which owns storage and permissions, stay the
 * only place that touches AsyncStorage / expo-av.
 *
 * Ground rules:
 * - DEFAULT IS OFF. The preference only ever enables behavior the user
 *   explicitly turned on.
 * - Mic permission must ALREADY be granted. Auto-record never triggers a
 *   permission prompt; no granted permission, no auto-start this session.
 * - A session only starts from "idle": never over an active recording, a
 *   paused one, or one still preparing.
 */

export const AUTO_RECORD_ON_OPEN_STORAGE_KEY = "@barry_auto_record_on_open";

/** AsyncStorage stores strings — only the exact string "true" enables it. */
export function parseAutoRecordSetting(value: unknown): boolean {
  return value === "true";
}

export type MicPermissionState = "granted" | "undetermined" | "denied";

export interface AutoRecordDecision {
  /** The stored preference, already parsed. */
  settingEnabled: boolean;
  /** Auth finished loading (isAuthLoading === false). */
  authResolved: boolean;
  /** A user is signed in. */
  signedIn: boolean;
  /** Live mic permission, refreshed (not a cached value). */
  micPermission: MicPermissionState;
  /** Active-recording session state: "idle" | "preparing" | "recording" | "paused". */
  recordingState: string;
}

export function shouldAttemptAutoRecord(decision: AutoRecordDecision): boolean {
  if (!decision.settingEnabled) return false;
  if (!decision.authResolved) return false;
  if (!decision.signedIn) return false;
  if (decision.micPermission !== "granted") return false;
  return decision.recordingState === "idle";
}
