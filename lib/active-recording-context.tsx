import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Audio } from "@/lib/audio";
import { useRecordings, type Recording } from "@/lib/recordings-context";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/i18n";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { featureFlags } from "@/lib/feature-flags";
import { normalizeMeteringDb } from "@/lib/audio-metering";
import {
  AUTO_RECORD_ON_OPEN_STORAGE_KEY,
  parseAutoRecordSetting,
  shouldAttemptAutoRecord,
  type MicPermissionState,
} from "@/lib/auto-record-on-open";
import { useAudioInputSettings } from "@/lib/audio-input-settings";
import { getUploadedAudioUri } from "@/lib/recording-api";
import { getApiUrl, getAuthHeaders } from "@/lib/query-client";
import { generateId, formatDuration } from "@/lib/utils";
import { recordingForegroundService, type RecordingNotificationCopy } from "@/lib/recording-foreground-service";
import { clearRecordingSession, publishPausedSession, publishRecordingSession } from "@/lib/web-media-session";
import {
  createWebChunkRecording,
  isWebChunkedCaptureSupported,
  type WebChunkRecording,
} from "@/lib/web-recording-adapter";
import {
  openWebRecordingChunkStore,
  requestWebStoragePersistence,
  type RestorableScanOutcome,
  type WebRecordingChunkStore,
} from "@/lib/web-recording-persistence";
import { enqueueBackgroundUpload } from "@/lib/upload-worker";
// Whisper local transcription disconnected — cloud-only pipeline
import { recordCompleted } from "@/lib/engagement";
import { TIER_LIMITS } from "@shared/plan-limits";
import {
  ACTIVE_RECORDING_SNAPSHOT_KEY,
  decideInterruption,
  parseSnapshot,
  serializeSnapshot,
  type ActiveRecordingSnapshot,
} from "@/lib/active-recording-recovery";
import { computeElapsedSeconds, type PauseSegment } from "@/lib/wall-clock-duration";

export type ActiveRecordingState =
  | "idle"
  | "preparing"
  | "recording"
  | "paused"
  | "processing"
  | "discarded"
  | "completed";

/**
 * An interrupted web recording (Task 6) whose capture chunks survived in
 * IndexedDB and that the signed-in user may restore through the
 * continue-variant banner. The user choice (continue/discard) decides its
 * fate — it is never auto-uploaded.
 */
export interface RestorableRecordingSummary {
  rootSessionId: string;
  chainSessionIds: string[];
  startedAtMs: number;
  language: string;
  mimeType: string;
}

export interface ActiveRecordingValue {
  state: ActiveRecordingState;
  duration: number;
  meteringLevel: number;
  startedAt: number | null;
  maxRecordingSeconds: number;
  webErrorMessage: string | null;
  /** Increments each time a recording is successfully finalized + saved.
   *  Value is the recording ID so the record screen can navigate to it. */
  completionVersion: string | null;
  /** The ID of the most recently completed recording, for navigation from the mini bar. */
  completedRecordingId: string | null;
  start: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  /** Stop and finalize: persists the recording and triggers transcription. */
  stop: () => Promise<{ success: boolean }>;
  /** Discard the active recording without saving. Safe to call from any state. */
  discard: () => Promise<void>;
  clearWebError: () => void;
  /**
   * Called by the Record screen when it unmounts. Honors the
   * `persistentRecording` feature flag: when OFF, the active recording is
   * torn down (legacy behavior). When ON, this is a no-op so the recording
   * keeps running across navigation.
   */
  notifyScreenUnmounted: () => void;
  /**
   * One-shot signal: this app start detected an interrupted previous
   * recording session (`decideInterruption` in lib/active-recording-recovery).
   * The snapshot is already cleared at detection, so the signal never
   * re-arms until a NEW interrupted session is found. Consumed by the
   * interrupted-recording banner.
   */
  lostTakeNotice: boolean;
  /** Clears the transient interrupted-session banner state. */
  dismissLostTakeNotice: () => void;
  /**
   * Task 6: an interrupted web recording whose chunks survived in IndexedDB
   * (banner continue-variant). Null = nothing to offer. Never offered while
   * a take is active (deferred until idle), never auto-uploaded.
   */
  restorableSession: RestorableRecordingSummary | null;
  /** User chose Continue: stitch chunks → existing upload flow → uploaded. */
  continueRestoredRecording: () => Promise<void>;
  /** User chose Discard: chunk + session rows are deleted. */
  discardRestoredRecording: () => Promise<void>;
}

const ActiveRecordingContext = createContext<ActiveRecordingValue | null>(null);

const DEFAULT_MAX_RECORDING_SECONDS = TIER_LIMITS.free.maxRecordingSeconds;

/** Blob URL that never throws (chunked-capture fallback only; "" on failure). */
function createBlobUrlQuietly(blob: Blob): string {
  try {
    return URL.createObjectURL(blob);
  } catch {
    return "";
  }
}

export function ActiveRecordingProvider({ children }: { children: ReactNode }) {
  const { addRecording, updateRecording, isCloudSyncEnabled } = useRecordings();
  const { user, isLoading: isAuthLoading } = useAuth();
  const { language, t } = useLanguage();
  const reduceMotion = useReducedMotion();

  const [state, setState] = useState<ActiveRecordingState>("idle");
  const [duration, setDuration] = useState(0);
  const [meteringLevel, setMeteringLevel] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [maxRecordingSeconds, setMaxRecordingSeconds] = useState(DEFAULT_MAX_RECORDING_SECONDS);
  const [webErrorMessage, setWebErrorMessage] = useState<string | null>(null);
  const [completionVersion, setCompletionVersion] = useState<string | null>(null);
  const [completedRecordingId, setCompletedRecordingId] = useState<string | null>(null);
  // Recovery banner (Task 3): raised once per detected interrupted session.
  const [lostTakeNotice, setLostTakeNotice] = useState(false);

  // Refs for things consumed inside async closures so methods can stay stable.
  const recordingRef = useRef<Audio.Recording | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meterRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micReadyRef = useRef(false);
  const durationRef = useRef(0);
  const stateRef = useRef<ActiveRecordingState>("idle");
  const maxRecordingSecondsRef = useRef(maxRecordingSeconds);
  const reduceMotionRef = useRef(reduceMotion);
  const languageRef = useRef(language);
  const tRef = useRef(t);
  const isCloudSyncEnabledRef = useRef(isCloudSyncEnabled);

  // Audio input device: the user's last selection from the nav drawer, persisted
  // to AsyncStorage. Read on mount and kept in a ref so start() always uses it.
  const audioSettings = useAudioInputSettings();
  const audioDeviceIdRef = useRef<string | null>(audioSettings.selectedDeviceId);
  useEffect(() => { audioDeviceIdRef.current = audioSettings.selectedDeviceId; }, [audioSettings.selectedDeviceId]);

  useEffect(() => { durationRef.current = duration; }, [duration]);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { maxRecordingSecondsRef.current = maxRecordingSeconds; }, [maxRecordingSeconds]);
  useEffect(() => { reduceMotionRef.current = reduceMotion; }, [reduceMotion]);
  useEffect(() => { languageRef.current = language; }, [language]);
  useEffect(() => { tRef.current = t; }, [t]);
  useEffect(() => { isCloudSyncEnabledRef.current = isCloudSyncEnabled; }, [isCloudSyncEnabled]);

  // ---- Crash/kill recovery snapshot --------------------------------------
  //
  // expo-av's in-memory `Audio.Recording` cannot be reattached after the
  // process is killed, so we cannot truly resume an interrupted session.
  // What we can do is detect that the previous session was interrupted and
  // make sure we don't silently leak stale state. The snapshot is written on
  // start/resume and cleared on stop/discard. On mount, an orphan is
  // surfaced (today: warn + clear) before the user starts a new session.
  // See `lib/active-recording-recovery.ts` for the pure decision logic.
  const userIdRef = useRef<string | null>(user?.id ?? null);
  useEffect(() => {
    if (!isAuthLoading) {
      userIdRef.current = user?.id ?? null;
    }
  }, [isAuthLoading, user?.id]);
  const startedAtRef = useRef<number | null>(null);
  useEffect(() => { startedAtRef.current = startedAt; }, [startedAt]);
  // Wall-clock duration anchor + pause windows. The tick no longer trusts an
  // incrementing counter: it recomputes elapsed = now − startedAt − paused
  // time from these refs (lib/wall-clock-duration.ts), so a throttled or
  // missed interval while the app is backgrounded self-corrects on the next
  // foreground tick instead of drifting behind real time.
  const startedAtMsRef = useRef<number | null>(null);
  const pauseSegmentsRef = useRef<PauseSegment[]>([]);
  // Web MediaSession (Task 4): counter so the elapsed body in
  // navigator.mediaSession is refreshed once per ~30 s of ticks, not per
  // second — the playbackState itself is sticky, only the elapsed copy
  // changes over time.
  const webSessionTickCounterRef = useRef(0);

  // Web chunked capture (Task 5): when `webChunkedCapture` is on (default ON
  // on web) AND the browser actually supports MediaRecorder capture, the
  // start/pause/resume/stop/discard path routes through the MediaRecorder
  // adapter instead of the legacy `Audio.Recording` web shim. The flag is the
  // rollback switch: OFF → every branch below falls through to the legacy
  // code path byte-identically.
  const usesWebChunkedCapture = featureFlags.webChunkedCapture && Platform.OS === "web";
  const webChunkSessionRef = useRef<WebChunkRecording | null>(null);
  // Chunk store (Task 6): opened lazily exactly once per provider lifetime.
  const webChunkStorePromiseRef = useRef<Promise<WebRecordingChunkStore | null> | null>(null);
  const getWebChunkStore = useCallback((): Promise<WebRecordingChunkStore | null> | null => {
    if (!usesWebChunkedCapture) return null;
    webChunkStorePromiseRef.current ??= openWebRecordingChunkStore();
    return webChunkStorePromiseRef.current;
  }, [usesWebChunkedCapture]);
  // Restore offer (Task 6): raised by the init scan, consumed by the banner's
  // continue-variant. User choice only — never auto-uploaded.
  const [restorableSession, setRestorableSession] = useState<RestorableRecordingSummary | null>(null);
  const restorableSessionRef = useRef<RestorableRecordingSummary | null>(null);
  const restoreDeferredRef = useRef<RestorableRecordingSummary | null>(null);
  const restoreScanWhenIdleRef = useRef(false);

  const writeRecoverySnapshot = useCallback(
    async (phase: "recording" | "paused") => {
      // Use the session's original start time, not the snapshot write time,
      // so the snapshot age check stays reliable for long recordings (and
      // doesn't reset on every pause/resume).
      const startedAt = startedAtRef.current ?? Date.now();
      const snapshot: ActiveRecordingSnapshot = {
        v: 2,
        startedAt,
        startedAtMs: startedAtMsRef.current ?? startedAt,
        phase,
        userId: userIdRef.current,
        // Copy so later ref mutation can't rewrite an already-persisted snapshot.
        pauseSegments: pauseSegmentsRef.current.map((segment) => ({ ...segment })),
      };
      try {
        await AsyncStorage.setItem(
          ACTIVE_RECORDING_SNAPSHOT_KEY,
          serializeSnapshot(snapshot),
        );
      } catch {
        // best-effort: a missing snapshot only loses one-shot interruption
        // detection, never user audio.
      }
    },
    [],
  );

  const clearRecoverySnapshot = useCallback(async () => {
    try {
      await AsyncStorage.removeItem(ACTIVE_RECORDING_SNAPSHOT_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Recompute the authoritative elapsed time from the wall clock and store it.
  // The wall clock is the source of truth — never an incrementing counter — so
  // time lost to throttled/interrupted background intervals is recovered on
  // the next foreground tick instead of permanently undercounting. Returns the
  // recomputed seconds so the tick can feed the FGS notification unchanged.
  const computeAndStoreDuration = useCallback(() => {
    const nowMs = Date.now();
    const next = computeElapsedSeconds({
      startedAtMs: startedAtMsRef.current ?? nowMs,
      nowMs,
      pauseSegments: pauseSegmentsRef.current,
    });
    durationRef.current = next;
    setDuration(next);
    return next;
  }, []);

  // On first mount, detect an interrupted previous session.
  useEffect(() => {
    if (isAuthLoading) return;
    let cancelled = false;
    const checkRecovery = async () => {
      try {
        const raw = await AsyncStorage.getItem(ACTIVE_RECORDING_SNAPSHOT_KEY);
        if (cancelled) return;
        const snapshot = parseSnapshot(raw);
        const decision = decideInterruption(
          snapshot,
          userIdRef.current,
          Date.now(),
        );
        if (decision.interrupted && snapshot) {
          // Surface so the user (or future UI) knows the previous recording
          // was lost. We can't recover the audio itself — expo-av's
          // in-memory recorder doesn't survive process death.
          console.warn(
            "[active-recording] previous session was interrupted at",
            new Date(snapshot.startedAt).toISOString(),
          );
          // One-shot banner signal (Task 3): the snapshot is cleared below,
          // so this never re-arms until a new interrupted session is detected.
          // Chunked capture (Task 6): on web the restore scan is the
          // authoritative signal for interrupted sessions — the recoverable
          // continue-variant banner wins and this apology banner stays down.
          if (!usesWebChunkedCapture) {
            setLostTakeNotice(true);
          }
        }
        if (decision.shouldClear) {
          await clearRecoverySnapshot();
        }
      } catch {
        // ignore — recovery is best-effort
      }
    };
    void checkRecovery();
    return () => {
      cancelled = true;
    };
  }, [clearRecoverySnapshot, isAuthLoading, user?.id, usesWebChunkedCapture]);
  // -----------------------------------------------------------------------

  // Pre-warm: probe mic permissions without popping an OS dialog on cold launch
  // (e.g., before login). If already granted, configure audio mode right away;
  // otherwise start() prompts just-in-time when the user initiates recording.
  useEffect(() => {
    let isMounted = true;
    const prewarm = async () => {
      try {
        const permission = await Audio.getPermissionsAsync();
        if (!permission.granted || !isMounted) return;
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
        });
        if (isMounted) {
          micReadyRef.current = true;
        }
      } catch {
        // permission errors are surfaced when start() is invoked
      }
    };
    void prewarm();
    return () => {
      isMounted = false;
    };
  }, []);

  // Fetch the user-tier recording cap.
  useEffect(() => {
    if (isAuthLoading) return;
    if (!user?.id) {
      setMaxRecordingSeconds(DEFAULT_MAX_RECORDING_SECONDS);
      return;
    }
    let isMounted = true;
    const fetchMaxRecording = async () => {
      try {
        const res = await fetch(new URL("/api/usage", getApiUrl()).toString(), {
          credentials: "include",
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.maxRecordingSeconds && isMounted) {
            setMaxRecordingSeconds(data.maxRecordingSeconds);
          }
        }
      } catch {
        // ignore — keep the default cap
      }
    };
    void fetchMaxRecording();
    return () => {
      isMounted = false;
    };
  }, [isAuthLoading, user?.id]);

  const startMetering = useCallback(() => {
    // Unified metering on both web and mobile: poll the Recording's getStatusAsync.
    // On web, this reads from the Recording's internal GainNode → AnalyserNode pipeline,
    // so sensitivity changes are reflected in the visualizer.
    meterRef.current = setInterval(async () => {
      // Chunked-capture path (Task 5): meter through the adapter's
      // AnalyserNode on the SAME capture stream, then the legacy status poll.
      const webChunkSession = webChunkSessionRef.current;
      if (webChunkSession) {
        const adapterDb = webChunkSession.readMeteringDb();
        if (meterRef.current && adapterDb !== null) {
          setMeteringLevel(normalizeMeteringDb(adapterDb));
        }
        return;
      }
      if (!recordingRef.current) return;
      try {
        const status = await recordingRef.current.getStatusAsync();
        if (meterRef.current && status.isRecording && status.metering !== undefined) {
          setMeteringLevel(normalizeMeteringDb(status.metering));
        }
      } catch {
        // ignore — transient status read failures
      }
    }, reduceMotionRef.current ? 200 : 80);
  }, []);

  const stopMetering = useCallback(() => {
    if (meterRef.current) {
      clearInterval(meterRef.current);
      meterRef.current = null;
    }
    setMeteringLevel(0);
  }, []);

  // Build the Android foreground-service notification copy for the current
  // state + elapsed time. Centralized so start/update/pause/resume all use
  // identical wording and tabular formatting.
  const buildNotificationCopy = useCallback(
    (forState: "recording" | "paused", seconds: number): RecordingNotificationCopy => {
      const translate = tRef.current;
      const time = formatDuration(seconds);
      return {
        title: translate("activeRecording.notification.title"),
        body:
          forState === "paused"
            ? translate("activeRecording.notification.bodyPaused", { time })
            : translate("activeRecording.notification.bodyRecording", { time }),
        channelName: translate("activeRecording.notification.channelName"),
      };
    },
    [],
  );

  const clearRecordingTimers = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (completedDismissTimerRef.current) {
      clearTimeout(completedDismissTimerRef.current);
      completedDismissTimerRef.current = null;
    }
  }, []);

  const discard = useCallback(async () => {
    clearRecordingTimers();
    stopMetering();
    void recordingForegroundService.stop().catch(() => {});
    clearRecordingSession();
    void clearRecoverySnapshot().catch(() => {});
    const wasActive = stateRef.current === "recording" || stateRef.current === "paused" || stateRef.current === "preparing";
    if (wasActive) {
      setState("discarded");
    }
    // Chunked-capture path (Task 5): release the MediaRecorder, drop the mic
    // stream, and clear the in-memory chunks.
    const webChunkSession = webChunkSessionRef.current;
    if (webChunkSession) {
      webChunkSessionRef.current = null;
      webChunkSession.discard();
    }
    const activeRecording = recordingRef.current;
    recordingRef.current = null;
    if (activeRecording) {
      try {
        const status = await activeRecording.getStatusAsync();
        if (status.isRecording || status.isDoneRecording === false) {
          await activeRecording.stopAndUnloadAsync();
        }
      } catch {
        // ignore — recorder may already be released
      }
    }
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
    } catch {
      // ignore
    }
    setDuration(0);
    setStartedAt(null);
    startedAtMsRef.current = null;
    pauseSegmentsRef.current = [];
    setState("idle");
  }, [clearRecordingTimers, clearRecoverySnapshot, stopMetering]);

  // forward-declare ref so timeout/autoStop can call latest stop closure
  const stopRef = useRef<() => Promise<{ success: boolean }>>(async () => ({ success: false }));
  // Same forward-declaration idea for start: the auto-record-on-open effect
  // (registered before `start` exists in source order) calls the latest
  // closure through this ref.
  const startRef = useRef<() => Promise<void>>(async () => {});

  const stop = useCallback(async (): Promise<{ success: boolean }> => {
    if (!recordingRef.current && !webChunkSessionRef.current) return { success: false };

    setState("processing");
    stopMetering();
    clearRecordingTimers();
    void recordingForegroundService.stop().catch(() => {});
    clearRecordingSession();
    void clearRecoverySnapshot().catch(() => {});

    try {
      // Chunked-capture path (Task 5): the adapter owns the audio — a stop
      // returns the stitched blob directly (final chunk already flushed).
      // Task 6 marks the persisted session uploaded/deletes its chunk rows.
      const chunkedSession = webChunkSessionRef.current;
      webChunkSessionRef.current = null;
      let capturedChunkBlob: Blob | undefined;
      let chunkSessionIds: string[] = [];
      if (chunkedSession) {
        const chunkResult = await chunkedSession.stop();
        capturedChunkBlob = chunkResult?.blob ?? undefined;
        chunkSessionIds = chunkResult?.sessionIds ?? [];
      } else if (recordingRef.current) {
        await recordingRef.current.stopAndUnloadAsync();
        await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
      }

      const uri = !chunkedSession && recordingRef.current ? recordingRef.current.getURI() : null;
      recordingRef.current = null;

      if (!uri && !capturedChunkBlob) {
        setState("idle");
        setDuration(0);
        setStartedAt(null);
        startedAtMsRef.current = null;
        pauseSegmentsRef.current = [];
        return { success: false };
      }

      const finalDuration = durationRef.current;
      const recordingId = generateId();
      const now = new Date().toISOString();
      const lang = languageRef.current;
      const title = `${new Date().toLocaleString(lang === "es" ? "es-MX" : "en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}`;

      // Chunked capture (Task 5): mirror the legacy web failure shape — if
      // the upload below cannot serve a bucket URI, the row keeps a local
      // blob: URL instead (the live recorder shim produced the same shape).
      // The no-audio gate above guarantees uri or capturedChunkBlob is set.
      let savedUri: string = uri ?? (capturedChunkBlob ? createBlobUrlQuietly(capturedChunkBlob) : "");
      let capturedBlob: Blob | undefined;
      let uploadedBucketFileId: string | null = null;
      let nativeUpload: { uploadUrl: string; authToken: string; uri: string } | null = null;

      if (Platform.OS === "web") {
        try {
          if (capturedBlob === undefined && uri) {
            const blobRes = await globalThis.fetch(uri);
            capturedBlob = await blobRes.blob();
          }
          const uploadBlob = capturedBlob ?? capturedChunkBlob;
          if (uploadBlob) {
            const uploadForm = new FormData();
            uploadForm.append("audio", uploadBlob, "recording.webm");
            const baseUrl = getApiUrl();
            const uploadUrl = new URL("/api/upload-audio", baseUrl);
            const uploadRes = await globalThis.fetch(uploadUrl.toString(), {
              method: "POST",
              body: uploadForm,
              credentials: "include",
              headers: getAuthHeaders(),
            });
            if (uploadRes.ok) {
              const uploadData = await uploadRes.json();
              savedUri = getUploadedAudioUri(uploadData) || savedUri;
              uploadedBucketFileId = typeof uploadData?.bucketFile?.id === "string"
                ? uploadData.bucketFile.id
                : null;
            }
          }
        } catch (uploadErr) {
          console.error("Audio upload failed, using blob URI:", uploadErr);
        }
        // Task 6: if the upload never got a bucket URI, the persisted session
        // must not restore later as an "open" take (it was saved locally
        // through the normal path above) — park the chunks as "stitched"
        // (kept for a future retry flow; the restore banner stays suppressed).
        if (chunkSessionIds.length > 0 && uploadedBucketFileId === null) {
          try {
            const chunkStore = await getWebChunkStore();
            if (chunkStore) {
              await chunkStore.markSessionsStitched(chunkSessionIds);
              chunkSessionIds = [];
            }
          } catch (stitchedErr) {
            console.warn("[active-recording] failed to mark captured session stitched:", stitchedErr);
          }
        }
      } else {
        // Validate the local file now, but enqueue only after the server recording exists.
        // (Native runs only in the legacy path, where `uri` is always set — the
        // guard below simply narrows the type without changing behavior.)
        if (uri) {
          try {
            const { FileSystem } = require("react-native-file-access");
            const fileExists = await FileSystem.exists(uri.replace(/^file:\/\//, ""));
            if (fileExists) {
              const baseUrl = getApiUrl();
              const uploadUrl = new URL("/api/upload-audio", baseUrl).toString();
              const headers = getAuthHeaders();
              const authToken = headers["Authorization"]?.replace("Bearer ", "") || "";
              nativeUpload = { uploadUrl, authToken, uri };
            }
          } catch (uploadErr) {
            console.error("Failed to schedule background upload:", uploadErr);
          }
        }
      }

      // Cloud-only transcription: no local preview. Audio uploads and transcribes via Groq.
      const localTranscript = "";

      // Never discard a recording — save locally and retry upload later
      const needsUpload = !uploadedBucketFileId && (Platform.OS === "web" ? savedUri.startsWith("blob:") : true);
      setWebErrorMessage(null);

      const newRecording: Recording = {
        id: recordingId,
        title,
        duration: finalDuration,
        audioUri: savedUri,
        transcript: localTranscript,
        conversions: [],
        createdAt: now,
        // Transcription is user-initiated now: a freshly saved recording is never
        // queued for transcription, so nothing is ever in flight at this point.
        isTranscribing: false,
        needsUpload,
        uploadStatus: needsUpload ? "pending" : "uploaded",
        uploadErrorCode: null,
        uploadRetryable: null,
        transcriptionStatus: "idle",
        transcriptionErrorCode: null,
        transcriptionError: null,
        transcriptionRetryable: null,
      };

      try {
        await addRecording(newRecording);

        if (nativeUpload) {
          enqueueBackgroundUpload(
            nativeUpload.uri,
            nativeUpload.uploadUrl,
            nativeUpload.authToken,
            recordingId,
            lang,
          );
        }

        // Task 6: the stitched blob went through the existing upload flow —
        // mark the persisted session uploaded and delete its chunk rows.
        if (chunkSessionIds.length > 0) {
          const chunkStore = await getWebChunkStore();
          if (chunkStore) {
            try {
              await chunkStore.markSessionsUploaded(chunkSessionIds);
            } catch (markErr) {
              console.warn("[active-recording] failed to mark captured session uploaded:", markErr);
              try {
                await chunkStore.markSessionsStitched(chunkSessionIds);
              } catch (stitchedErr) {
                console.warn("[active-recording] failed to mark captured session stitched:", stitchedErr);
              }
            }
          }
        }

        // Track streak for engagement rewards
        recordCompleted().catch(() => {});
      } catch (saveErr) {
        // Task 6: the save failed, so the persisted session must not be
        // offered as a restore (the audio already went to the bucket) — keep
        // the chunks under a "stitched" state for a future retry flow instead.
        try {
          if (chunkSessionIds.length > 0) {
            const chunkStore = await getWebChunkStore();
            if (chunkStore) await chunkStore.markSessionsStitched(chunkSessionIds);
          }
        } catch (stitchedErr) {
          console.warn("[active-recording] failed to mark captured session stitched:", stitchedErr);
        }
        if (uploadedBucketFileId) {
          try {
            const deleteUrl = new URL(`/api/bucket/files/${encodeURIComponent(uploadedBucketFileId)}`, getApiUrl());
            await globalThis.fetch(deleteUrl.toString(), {
              method: "DELETE",
              credentials: "include",
              headers: getAuthHeaders(),
            });
          } catch (cleanupErr) {
            console.warn("Uploaded audio cleanup failed after recording save rejection:", cleanupErr);
          }
        }
        throw saveErr;
      }

      // No automatic transcription. The recording is saved and uploaded; the
      // transcribe screen owns the explicit Transcribe action.
      void updateRecording(recordingId, { isTranscribing: false, transcriptionStatus: "idle" }).catch((err) => {
        console.error("[active-recording] updateRecording failed:", err);
      });

      setDuration(0);
      setStartedAt(null);
      startedAtMsRef.current = null;
      pauseSegmentsRef.current = [];
      setCompletedRecordingId(recordingId);
      setState("completed");
      setCompletionVersion(recordingId);
      // Auto-dismiss completed state after 10 seconds
      if (completedDismissTimerRef.current) {
        clearTimeout(completedDismissTimerRef.current);
      }
      completedDismissTimerRef.current = setTimeout(() => {
        if (stateRef.current === "completed") {
          setState("idle");
          setCompletedRecordingId(null);
        }
      }, 10000);
      return { success: true };
    } catch (err) {
      console.error("Failed to stop recording:", err);
      // Never strand the user on a zombie record screen: reset the full UI
      // state and surface WHY the save failed on the record screen's error
      // banner. Recording-limit hits are the common case (free tier = 3) —
      // the recording cannot be saved, and the user must delete or upgrade.
      setState("idle");
      setDuration(0);
      setStartedAt(null);
      startedAtMsRef.current = null;
      pauseSegmentsRef.current = [];
      const rawMessage = err instanceof Error ? err.message : String(err);
      setWebErrorMessage(
        /recording limit|limit reached|maximum number of recordings/i.test(rawMessage)
          ? tRef.current("home.recordingLimitToast")
          : tRef.current("record.saveFailed"),
      );
      return { success: false };
    }
  }, [addRecording, clearRecordingTimers, clearRecoverySnapshot, stopMetering, updateRecording, getWebChunkStore]);

  useEffect(() => { stopRef.current = stop; }, [stop]);

  // ---- Task 6: restore scan + banner continue-variant wiring --------------
  //
  // On init (and on user switches) the persisted chunk store is scanned for
  // an "open" interrupted session. The locked integrity rules:
  //  - never auto-uploaded — the banner offer IS the only user choice point;
  //  - never offered while a take is active (prepare/recording/paused) — the
  //    scan defers until the provider is idle again;
  //  - stale (>24h) or foreign-user sessions are silently cleaned;
  //  - fail-open stores (indexeDB unavailable / write failures) are
  //    suppressed entirely (an in-memory session cannot survive a tab close).

  useEffect(() => {
    restorableSessionRef.current = restorableSession;
  }, [restorableSession]);

  const runRestoreScan = useCallback(async () => {
    if (!usesWebChunkedCapture) return;
    if (stateRef.current !== "idle") {
      restoreScanWhenIdleRef.current = true;
      return;
    }
    const store = await getWebChunkStore();
    if (!store || !store.isPersisted()) return; // fail-open → banner suppressed
    let outcome: RestorableScanOutcome | null = null;
    try {
      outcome = await store.scanForRestorable(userIdRef.current, Date.now());
    } catch (err) {
      console.warn("[active-recording] restore scan failed:", err);
      return;
    }
    if (!outcome) return;
    if (stateRef.current === "idle") {
      setRestorableSession(outcome);
    } else {
      // A recording started between guard and scan result — show it on idle.
      restoreDeferredRef.current = outcome;
    }
  }, [getWebChunkStore, usesWebChunkedCapture]);

  useEffect(() => {
    if (isAuthLoading) return;
    void runRestoreScan();
  }, [isAuthLoading, user?.id, runRestoreScan]);

  useEffect(() => {
    if (state !== "idle") return;
    const deferred = restoreDeferredRef.current;
    restoreDeferredRef.current = null;
    if (restoreScanWhenIdleRef.current) {
      restoreScanWhenIdleRef.current = false;
      void runRestoreScan();
      return;
    }
    if (deferred) {
      setRestorableSession(deferred);
    }
  }, [state, runRestoreScan]);

  const continueRestoredRecording = useCallback(async () => {
    const notice = restorableSessionRef.current;
    if (!notice) return;
    // Integrity rule: restores happen from idle only.
    if (stateRef.current !== "idle") return;
    const store = usesWebChunkedCapture ? await getWebChunkStore() : null;
    if (!store) {
      setRestorableSession(null);
      return;
    }
    // Clear the offer immediately: while the upload is in flight the banner
    // must not re-appear, and a failed upload leaves the session open (rows
    // intact) so the NEXT init can offer the retry instead.
    setRestorableSession(null);
    restoreDeferredRef.current = null;
    setState("processing");
    try {
      const chain = [notice.rootSessionId, ...notice.chainSessionIds];
      const stitched = await store.stitchSessions(chain);
      if (!stitched || stitched.blob.size === 0) {
        throw new Error("no recoverable chunk data for the interrupted session");
      }

      // Same upload entry point as a live take: POST /api/upload-audio with
      // FormData "audio" (the exact shape stop() uses on web).
      const uploadForm = new FormData();
      const uploadName = stitched.mimeType === "audio/mp4" ? "recording.mp4" : "recording.webm";
      uploadForm.append("audio", stitched.blob, uploadName);
      const uploadUrl = new URL("/api/upload-audio", getApiUrl());
      const uploadRes = await globalThis.fetch(uploadUrl.toString(), {
        method: "POST",
        body: uploadForm,
        credentials: "include",
        headers: getAuthHeaders(),
      });
      const uploadData = uploadRes.ok ? await uploadRes.json() : null;
      const uploadedUri = uploadData ? getUploadedAudioUri(uploadData) : null;
      if (!uploadedUri) {
        throw new Error("restored recording upload failed");
      }

      const durationSeconds = Math.max(0, Math.floor(stitched.durationMs / 1000));
      const now = new Date().toISOString();
      const lang = notice.language || languageRef.current;
      const title = `${new Date().toLocaleString(lang === "es" ? "es-MX" : "en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}`;

      const savedRecording: Recording = {
        id: generateId(),
        title,
        duration: durationSeconds,
        audioUri: uploadedUri,
        transcript: "",
        conversions: [],
        createdAt: now,
        // A restored take behaves exactly like a live take post-stop:
        // saved + uploaded, transcription stays user-initiated.
        isTranscribing: false,
        needsUpload: false,
        uploadStatus: "uploaded",
        uploadErrorCode: null,
        uploadRetryable: null,
        transcriptionStatus: "idle",
        transcriptionErrorCode: null,
        transcriptionError: null,
        transcriptionRetryable: null,
      };

      try {
        await addRecording(savedRecording);
        recordCompleted().catch(() => {});
      } catch (saveErr) {
        // Mirror stop(): best-effort cleanup of the uploaded audio, then rethrow.
        const bucketFileId = uploadData?.bucketFile?.id;
        if (typeof bucketFileId === "string") {
          try {
            const deleteUrl = new URL(`/api/bucket/files/${encodeURIComponent(bucketFileId)}`, getApiUrl());
            await globalThis.fetch(deleteUrl.toString(), {
              method: "DELETE",
              credentials: "include",
              headers: getAuthHeaders(),
            });
          } catch (cleanupErr) {
            console.warn("Uploaded audio cleanup failed after restored-save rejection:", cleanupErr);
          }
        }
        throw saveErr;
      }

      void updateRecording(savedRecording.id, {
        isTranscribing: false,
        transcriptionStatus: "idle",
      }).catch((err) => {
        console.error("[active-recording] updateRecording failed:", err);
      });

      // Only after save success: mark uploaded + delete the chunk rows.
      try {
        await store.markSessionsUploaded(chain);
      } catch (markErr) {
        console.warn("[active-recording] failed to mark restored session uploaded:", markErr);
      }

      setDuration(0);
      setCompletedRecordingId(savedRecording.id);
      setCompletionVersion(savedRecording.id);
      setState("completed");
      if (completedDismissTimerRef.current) {
        clearTimeout(completedDismissTimerRef.current);
      }
      completedDismissTimerRef.current = setTimeout(() => {
        if (stateRef.current === "completed") {
          setState("idle");
          setCompletedRecordingId(null);
        }
      }, 10000);
    } catch (err) {
      console.error("[active-recording] failed to continue restored recording:", err);
      setState("idle");
      setWebErrorMessage(tRef.current("record.saveFailed"));
      // Integrity rule: upload failure never deletes the session — the open
      // rows are re-offered by the next init's scan.
    }
  }, [addRecording, getWebChunkStore, updateRecording, usesWebChunkedCapture]);

  const discardRestoredRecording = useCallback(async () => {
    const notice = restorableSessionRef.current;
    setRestorableSession(null);
    restoreDeferredRef.current = null;
    restoreScanWhenIdleRef.current = false;
    if (!notice || !usesWebChunkedCapture) return;
    const store = await getWebChunkStore();
    if (!store) return;
    try {
      // Discard → rows deleted (locked rule).
      await store.discardSessionsById([notice.rootSessionId, ...notice.chainSessionIds]);
    } catch (err) {
      console.warn("[active-recording] failed to discard restored session:", err);
    }
  }, [getWebChunkStore, usesWebChunkedCapture]);

  const start = useCallback(async () => {
    try {
      setWebErrorMessage(null);
      if (!micReadyRef.current) {
        setState("preparing");
        const permission = await Audio.requestPermissionsAsync();
        if (!permission.granted) {
          setState("idle");
          return;
        }
        micReadyRef.current = true;
      }

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true,
      });

      setState("recording");
      setDuration(0);
      // Wall-clock anchor + clean pause ledger, set precisely here: after
      // setAudioModeAsync has resolved and the state is "recording".
      const startedAnchorMs = Date.now();
      startedAtMsRef.current = startedAnchorMs;
      pauseSegmentsRef.current = [];
      setStartedAt(startedAnchorMs);

      const recordingOptions = {
        ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
        isMeteringEnabled: true,
      };
      if (usesWebChunkedCapture && isWebChunkedCaptureSupported()) {
        // Web chunked capture (Task 5): the MediaRecorder-backed adapter owns
        // start/pause/resume/stop/discard for this session. Failure falls
        // into the same catch as a failed legacy start (state resets to idle).
        // Rollback (`webChunkedCapture: false`) routes below to the legacy
        // `Audio.Recording` path byte-identically.
        const chunkStore = await getWebChunkStore(); // null off-web / without indexedDB
        webChunkSessionRef.current = await createWebChunkRecording({
          deviceId: audioDeviceIdRef.current,
          language: languageRef.current,
          userId: userIdRef.current,
          chunkSink: chunkStore ?? undefined,
        });
        // Task 6: ask the browser to keep the chunk storage durable under
        // quota pressure — once per recording start, best-effort, silent.
        requestWebStoragePersistence();
      } else {
        const { recording } = await Audio.Recording.createAsync(recordingOptions, audioDeviceIdRef.current);
        recordingRef.current = recording;
      }
      startMetering();

      // Android-only foreground service. The shim is a no-op on web/iOS.
      void recordingForegroundService.start(buildNotificationCopy("recording", 0)).catch(() => {});
      // Web MediaSession (Task 4): same bilingual copy the Android
      // notification shows, mirrored into navigator.mediaSession.
      publishRecordingSession(buildNotificationCopy("recording", 0));
      void writeRecoverySnapshot("recording").catch(() => {});

      webSessionTickCounterRef.current = 0;
      timerRef.current = setInterval(() => {
        // Not prev + 1: recompute from the wall clock every tick so a
        // throttled background interval self-corrects on the next foreground
        // tick (the displayed value jumps to truth instead of drifting).
        const next = computeAndStoreDuration();
        // Keep the ongoing notification's elapsed time in sync. No-op on
        // platforms without the native module.
        void recordingForegroundService.update(
          buildNotificationCopy(
            stateRef.current === "paused" ? "paused" : "recording",
            next,
          ),
        ).catch(() => {});
        // Web MediaSession (Task 4): publishing every second would be
        // wasteful — refresh the elapsed body on every 30th tick instead.
        // (The tick only runs while recording; pause()/resume() publish
        // their own copy at the transition.)
        webSessionTickCounterRef.current += 1;
        if (webSessionTickCounterRef.current % 30 === 0) {
          publishRecordingSession(buildNotificationCopy("recording", next));
        }
      }, 1000);

      autoStopRef.current = setTimeout(() => {
        void stopRef.current().catch(() => {});
      }, maxRecordingSecondsRef.current * 1000);
    } catch (err) {
      console.error("Failed to start recording:", err);
      const failedChunkSession = webChunkSessionRef.current;
      if (failedChunkSession) {
        webChunkSessionRef.current = null;
        failedChunkSession.discard();
      }
      void recordingForegroundService.stop().catch(() => {});
      clearRecordingSession();
      void clearRecoverySnapshot().catch(() => {});
      setState("idle");
      setStartedAt(null);
      startedAtMsRef.current = null;
      pauseSegmentsRef.current = [];
    }
  }, [startMetering, buildNotificationCopy, clearRecoverySnapshot, computeAndStoreDuration, writeRecoverySnapshot, usesWebChunkedCapture, getWebChunkStore]);

  useEffect(() => { startRef.current = start; }, [start]);

  // Auto-record on open (opt-in, default OFF; lib/auto-record-on-open.ts).
  // Once per app open: when the user enabled the preference, is signed in,
  // already holds mic permission (this path never prompts), and no session is
  // active, recording begins automatically. Runs after the pre-warm effect's
  // permission request so the decision sees the settled grant state, and
  // resets its once-per-open latch on sign-out so a later sign-in during the
  // same session can still trigger exactly once.
  const autoRecordAttemptedRef = useRef(false);
  useEffect(() => {
    const attempt = async () => {
      if (isAuthLoading) return;
      if (!userIdRef.current) {
        autoRecordAttemptedRef.current = false;
        return;
      }
      if (autoRecordAttemptedRef.current) return;
      autoRecordAttemptedRef.current = true;
      try {
        const stored = await AsyncStorage.getItem(AUTO_RECORD_ON_OPEN_STORAGE_KEY);
        const settingEnabled = parseAutoRecordSetting(stored);
        const perm = await Audio.getPermissionsAsync();
        const micPermission: MicPermissionState = perm.granted ? "granted" : "denied";
        const proceed = shouldAttemptAutoRecord({
          settingEnabled,
          authResolved: true,
          signedIn: true,
          micPermission,
          recordingState: stateRef.current,
        });
        if (!proceed) return;
        void startRef.current();
      } catch (err) {
        console.warn("[auto-record] attempt failed:", err);
        autoRecordAttemptedRef.current = false;
      }
    };
    void attempt();
  }, [isAuthLoading, user?.id]);

  const pause = useCallback(async () => {
    // Chunked capture (Task 5): either an adapter session or the legacy
    // recorder must be active, and the UI state must be recording.
    const webChunkSession = webChunkSessionRef.current;
    if (!webChunkSession && !recordingRef.current) return;
    if (stateRef.current !== "recording") return;
    try {
      if (webChunkSession) {
        webChunkSession.pause();
      } else if (recordingRef.current) {
        await recordingRef.current.pauseAsync();
      }
      // Open a pause window in the wall-clock ledger; resume() closes it.
      pauseSegmentsRef.current = [
        ...pauseSegmentsRef.current,
        { startedMs: Date.now(), endedMs: null },
      ];
      setState("paused");
      stopMetering();
      clearRecordingTimers();
      void recordingForegroundService.update(
        buildNotificationCopy("paused", durationRef.current),
      ).catch(() => {});
      publishPausedSession(buildNotificationCopy("paused", durationRef.current));
      void writeRecoverySnapshot("paused").catch(() => {});
    } catch (err) {
      console.error("Failed to pause recording:", err);
    }
  }, [clearRecordingTimers, stopMetering, buildNotificationCopy, writeRecoverySnapshot]);

  const resume = useCallback(async () => {
    const webChunkSession = webChunkSessionRef.current;
    if (!webChunkSession && !recordingRef.current) return;
    if (stateRef.current !== "paused") return;
    try {
      if (webChunkSession) {
        webChunkSession.resume();
      } else if (recordingRef.current) {
        await recordingRef.current.resumeAsync();
      }
      // Close the open pause window the matching pause() call opened. There
      // is exactly one open segment because pause() only runs from the
      // "recording" state, so a second pause cannot happen before a resume.
      const openPause = pauseSegmentsRef.current.find((segment) => segment.endedMs === null);
      if (openPause) openPause.endedMs = Date.now();
      setState("recording");
      startMetering();
      // Recompute immediately on resume: the wall clock is authoritative, so
      // the timer jumps straight to the true elapsed time (pause windows
      // subtracted) instead of continuing from the pre-pause display value.
      computeAndStoreDuration();
      void recordingForegroundService.update(
        buildNotificationCopy("recording", durationRef.current),
      ).catch(() => {});
      publishRecordingSession(buildNotificationCopy("recording", durationRef.current));
      void writeRecoverySnapshot("recording").catch(() => {});
      timerRef.current = setInterval(() => {
        // Not prev + 1: recompute from the wall clock every tick so a
        // throttled background interval self-corrects on the next foreground
        // tick (the displayed value jumps to truth instead of drifting).
        const next = computeAndStoreDuration();
        void recordingForegroundService.update(
          buildNotificationCopy(
            stateRef.current === "paused" ? "paused" : "recording",
            next,
          ),
        ).catch(() => {});
      }, 1000);
      const remainingMs = Math.max(0, maxRecordingSecondsRef.current - durationRef.current) * 1000;
      autoStopRef.current = setTimeout(() => {
        void stopRef.current().catch(() => {});
      }, remainingMs);
    } catch (err) {
      console.error("Failed to resume recording:", err);
    }
  }, [startMetering, buildNotificationCopy, writeRecoverySnapshot, computeAndStoreDuration]);

  const clearWebError = useCallback(() => setWebErrorMessage(null), []);

  // Sign-out / user switch: discard any active recording so it cannot bleed
  // across accounts. We key on user?.id; null -> signed-out is included.
  const lastUserIdRef = useRef<string | null | undefined>(user?.id);
  useEffect(() => {
    if (isAuthLoading) return;
    const nextUserId = user?.id ?? null;
    if (lastUserIdRef.current === undefined) {
      lastUserIdRef.current = nextUserId;
      return;
    }
    if (lastUserIdRef.current !== nextUserId) {
      const wasActive = stateRef.current !== "idle";
      lastUserIdRef.current = nextUserId;
      if (wasActive) {
        void discard();
      }
    }
  }, [isAuthLoading, user?.id, discard]);

  // Provider-level teardown (e.g. full app unmount). Always release.
  useEffect(() => {
    return () => {
      clearRecordingTimers();
      stopMetering();
      void recordingForegroundService.stop().catch(() => {});
      clearRecordingSession();
      // Chunked capture (Task 5): release the adapter session the same way a
      // user discard would.
      const webChunkSession = webChunkSessionRef.current;
      if (webChunkSession) {
        webChunkSessionRef.current = null;
        webChunkSession.discard();
      }
      const activeRecording = recordingRef.current;
      recordingRef.current = null;
      if (activeRecording) {
        activeRecording.stopAndUnloadAsync().catch(() => {});
      }
    };
  }, [clearRecordingTimers, stopMetering]);

  const notifyScreenUnmounted = useCallback(() => {
    // Feature-flag gate. When `persistentRecording` is OFF we mirror the legacy
    // semantics of app/record.tsx — discard on screen unmount — so mobile
    // behavior stays byte-identical to today. When ON (web today), we keep
    // the session alive so the user can navigate freely and reattach later.
    if (featureFlags.persistentRecording) return;
    if (stateRef.current === "idle") return;
    void discard();
  }, [discard]);

  const dismissLostTakeNotice = useCallback(() => setLostTakeNotice(false), []);

  const value = useMemo<ActiveRecordingValue>(() => ({
    state,
    duration,
    meteringLevel,
    startedAt,
    maxRecordingSeconds,
    webErrorMessage,
    completionVersion,
    completedRecordingId,
    start,
    pause,
    resume,
    stop,
    discard,
    clearWebError,
    notifyScreenUnmounted,
    lostTakeNotice,
    dismissLostTakeNotice,
    restorableSession,
    continueRestoredRecording,
    discardRestoredRecording,
  }), [
    state,
    duration,
    meteringLevel,
    startedAt,
    maxRecordingSeconds,
    webErrorMessage,
    completionVersion,
      completedRecordingId,
    start,
    pause,
    resume,
    stop,
    discard,
    clearWebError,
    notifyScreenUnmounted,
    lostTakeNotice,
    dismissLostTakeNotice,
    restorableSession,
    continueRestoredRecording,
    discardRestoredRecording,
  ]);

  return (
    <ActiveRecordingContext.Provider value={value}>
      {children}
    </ActiveRecordingContext.Provider>
  );
}

export function useActiveRecording(): ActiveRecordingValue {
  const ctx = useContext(ActiveRecordingContext);
  if (!ctx) {
    throw new Error("useActiveRecording must be used within an ActiveRecordingProvider");
  }
  return ctx;
}
