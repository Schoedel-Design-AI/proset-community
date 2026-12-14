import { Platform } from "react-native";

/**
 * Repository-wide feature flags.
 *
 * Keep this module dependency-free (besides react-native's Platform) so it can
 * be safely imported from anywhere — providers, screens, tests — without
 * pulling in side effects.
 *
 * Flags should be plain booleans whose value is resolved once at module load
 * (or per call for those that need to react to env). Avoid coupling flags to
 * runtime state.
 */
export const featureFlags = {
  /**
   * When enabled, the `ActiveRecordingProvider` keeps the active recording
   * session alive across navigation between routes (i.e. the recording
   * survives when the user leaves `/record`). When disabled, the provider
   * mirrors the legacy `app/record.tsx` semantics and the active recording
   * is discarded as soon as the Record screen unmounts.
   *
   * Rollout (per the background-recording plan):
   *   web      -> ON   (step 1)
   *   android  -> ON   (step 3 — backed by a foreground service;
   *                     see `lib/recording-foreground-service.ts` and
   *                     `plugins/withRecordingForegroundService.js`)
   *   ios      -> ON   (step 4, this change — backed by the `audio`
   *                     `UIBackgroundModes` entry in `app.json` and
   *                     `staysActiveInBackground: true` on the audio
   *                     session while a recording is active; iOS has no
   *                     foreground-service equivalent.)
   */
  persistentRecording:
    Platform.OS === "web" || Platform.OS === "android" || Platform.OS === "ios",

  /**
   * Web chunked capture (recording-persistence plan, Task 5). When ON, the
   * web recording start/pause/resume/stop/discard path routes through the
   * MediaRecorder-backed adapter (`lib/web-recording-adapter.ts`) with a
   * 30 s timeslice, so capture chunks can be persisted as they arrive
   * (Task 6: `lib/web-recording-persistence.ts`) and a closed tab loses at
   * most one chunk instead of the whole take.
   *
   * Default ON on web, OFF everywhere else — native capture keeps the
   * byte-identical `Audio.Recording` path (Task 7 gate).
   *
   * ROLLBACK: set the flag to `false` and the provider falls through to the
   * legacy `Audio.Recording.createAsync` web path untouched — no chunk
   * store, no restore banner. The kill switch needs no other edit.
   */
  webChunkedCapture: Platform.OS === "web",

  /**
   * Conversion destinations — the outbound destination tab in
   * Settings → Integrations (CalDAV / Nextcloud collections, generic webhook
   * endpoints).
   *
   * OFF: no create or edit affordance is offered. `POST /api/calendar/export`
   * is the only route that reads a stored destination, and it has no client
   * caller — `handleExportToCalendarProvider` in `app/recording/[id].tsx` is
   * never rendered — so a saved destination could never receive an event.
   * Accounts that already stored a destination keep a management view of those
   * rows (list, enable/disable, delete) so their stored credentials stay
   * revocable.
   *
   * ON: the tab renders, offering only the destination services whose server
   * path is complete (`ready: true` in `CALENDAR_PROVIDER_INFO`).
   *
   * Turn it on once a conversion can actually route to a stored destination:
   * see `docs/architecture/google-workspace-integration-plan.md` §14 (P4) and
   * `TODO-unready-features.md` §3.
   */
  conversionDestinations: false,

  /**
   * Script reading panel on the Record screen (`app/record.tsx`,
   * `components/RecordScriptSheet.tsx`). UI only and device-local: no
   * server call, no upload. Safe to turn off at any time. Turning it off
   * removes the top-bar button and the panel; the saved script stays in
   * device storage and reappears when the flag is turned back on.
   */
  recordScript: true,
} as const;

export type FeatureFlagName = keyof typeof featureFlags;
