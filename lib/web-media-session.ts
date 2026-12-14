import type { RecordingNotificationCopy } from "./recording-foreground-service";

/**
 * Web-only `navigator.mediaSession` publisher (recording-persistence plan,
 * Task 4). While a recording is active on web, the same bilingual copy the
 * Android foreground-service notification shows is mirrored into
 * `navigator.mediaSession` (title, "Proset Notes" artist, body as album) so
 * the browser treats the tab as an audible first-class tab — it surfaces in
 * the browser UI and is exempt from the most aggressive background timer
 * throttling.
 *
 * Every export is a structural no-op unless ALL of:
 *   - the platform is web (checked at CALL time, not import time, so tests
 *     can force either branch), — and the check short-circuits BEFORE any
 *     `navigator` access,
 *   - `navigator` exists, and
 *   - it exposes `mediaSession` (feature-detected).
 * All calls are wrapped in try/catch (browsers throw in insecure contexts);
 * failures never surface beyond a single console.warn line — the recording
 * itself is the foreground experience.
 *
 * The platform is resolved lazily via require (the same idiom as
 * `lib/recording-foreground-service.ts`) so this module stays importable
 * under `node --test`/tsx, where react-native's native bundle cannot load.
 */

type MediaSessionLike = {
  metadata: unknown;
  playbackState: string;
};

let platformOsOverride: string | null = null;
let cachedPlatformOs: string | undefined;

function resolvePlatformOs(): string {
  try {
    return require("react-native").Platform.OS;
  } catch {
    // No react-native bundle (node test environment) — treat as native,
    // i.e. every publish/clear below becomes a no-op.
    return "unsupported";
  }
}

function currentPlatformOs(): string {
  if (platformOsOverride !== null) return platformOsOverride;
  if (cachedPlatformOs === undefined) cachedPlatformOs = resolvePlatformOs();
  return cachedPlatformOs;
}

/** Test seam: force the platform-guard branch. Pass null to restore real behavior. */
export function setPlatformOsForTesting(os: string | null): void {
  platformOsOverride = os;
}

function getMediaSession(): MediaSessionLike | null {
  // Guard order matters: the platform short-circuit happens BEFORE any
  // navigator access, so native never touches navigator at all.
  if (currentPlatformOs() !== "web") return null;
  if (typeof navigator === "undefined") return null;
  if (!("mediaSession" in navigator)) return null;
  return (navigator as unknown as { mediaSession: MediaSessionLike }).mediaSession;
}

function buildMetadata(text: RecordingNotificationCopy): unknown {
  try {
    const metadataCtor = (globalThis as {
      MediaMetadata?: new (init: { title: string; artist: string; album: string }) => unknown;
    }).MediaMetadata;
    if (typeof metadataCtor === "function") {
      return new metadataCtor({ title: text.title, artist: "Proset Notes", album: text.body });
    }
  } catch {
    // Fall through to a plain object — an unconstructible MediaMetadata must
    // not break publishing.
  }
  return { title: text.title, artist: "Proset Notes", album: text.body };
}

function publish(text: RecordingNotificationCopy, playbackState: "playing" | "paused"): void {
  try {
    const session = getMediaSession();
    if (!session) return;
    session.metadata = buildMetadata(text);
    session.playbackState = playbackState;
  } catch (err) {
    // Browsers throw in insecure contexts or when the API is gated; a failed
    // metadata publish must never disturb the recording.
    console.warn("[web-media-session] publish failed:", err);
  }
}

/** Mirrors the "recording" copy while a session is active (playbackState "playing"). */
export function publishRecordingSession(text: RecordingNotificationCopy): void {
  publish(text, "playing");
}

/** Mirrors the "paused" copy (playbackState "paused"). */
export function publishPausedSession(text: RecordingNotificationCopy): void {
  publish(text, "paused");
}

/** Clears the session: metadata → null, playbackState → "none". */
export function clearRecordingSession(): void {
  try {
    const session = getMediaSession();
    if (!session) return;
    session.metadata = null;
    session.playbackState = "none";
  } catch (err) {
    console.warn("[web-media-session] clear failed:", err);
  }
}
