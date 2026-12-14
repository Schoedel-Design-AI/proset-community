/**
 * Web capture adapter (recording-persistence plan, Task 5).
 *
 * On web, `Audio.Recording`'s web shim buffers the whole take in memory and
 * only materializes a blob at stop — a closed tab loses everything. This
 * adapter drives `MediaRecorder` directly with a 30 s timeslice, so every
 * `ondataavailable` event is a self-contained chunk that can be persisted
 * the moment it arrives (Task 6 wires the chunk store in as a `WebChunkSink`).
 * The first chunk carries the container header and the final chunk the tail,
 * so a stitched blob is playable from any surviving prefix boundary.
 *
 * The interface mirrors exactly what `ActiveRecordingProvider` needs:
 * start/stop/pause/resume + `readMeteringDb()` + `discard`, plus a static
 * `isSupported()` runtime check the provider consults before routing.
 *
 * Pause uses `recorder.pause()`; if a browser throws (support variance is
 * expected on Safari/older mobile), the adapter falls back to ending the
 * current segment cleanly and opening a NEW sessionId on resume — the ordered
 * list of segment sessionIds is stitched in order at final stop and carried
 * in the session record as `pauseGapSessionIds` (Task 6 restore reads it).
 *
 * Mirroring `lib/web-media-session.ts`: react-native cannot be imported at
 * module top-level under `node --test`/tsx, so the platform is resolved
 * lazily via require and tests force the web branch with the seam below.
 * Every `MediaRecorder`/`getUserMedia` access site is web-guarded (Task 7
 * grep gate) — capture never leaks onto the native paths.
 */

import { generateId } from "./utils";

/** One persisted capture chunk (one `ondataavailable` event). */
export interface WebChunkRecord {
  sessionId: string;
  index: number;
  blob: Blob;
  mimeType: string;
  wallMs: number;
}

/** One capture segment (one or more chunks, one `MediaRecorder` lifetime). */
export interface WebChunkSessionRecord {
  sessionId: string;
  startedAtMs: number;
  language: string;
  userId: string | null;
  mimeType: string;
  state: "open" | "stitched" | "uploaded" | "discarded";
  /** Pause-fallback continuation segment ids, in stitch order (root only). */
  pauseGapSessionIds?: string[];
  updatedAtMs: number;
}

/**
 * Persistence seam (Task 6). All methods are fire-and-forget from the
 * adapter's perspective — persistence must never block or break capture.
 * In Task 5 the provider passes no sink and the adapter stays memory-only.
 */
export interface WebChunkSink {
  appendSession(record: WebChunkSessionRecord): void;
  appendChunk(chunk: WebChunkRecord): void;
  updateSession(sessionId: string, patch: Partial<WebChunkSessionRecord>): void;
  /** Marks a session row "discarded" and deletes its chunk rows. */
  discardSession(sessionId: string): void;
}

export interface WebChunkStopResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  /** All segment sessionIds of this chain, in stitch order. */
  sessionIds: string[];
}

export interface WebChunkRecording {
  readonly rootSessionId: string;
  pause(): void;
  resume(): void;
  stop(): Promise<WebChunkStopResult | null>;
  discard(): void;
  /**
   * Web metering (dB, ~-60 silence … 0 loud) read from the AnalyserNode on
   * the capture stream — the same GainNode→AnalyserNode approach the legacy
   * web shim uses for `getStatusAsync().metering`. Null when no analyser
   * (unsupported environment or no audio yet).
   */
  readMeteringDb(): number | null;
}

export interface WebChunkRecordingOptions {
  /** Exact input device id (falls back to the system default). */
  deviceId?: string | null;
  /** i18n language captured into the session record (Task 6 restore). */
  language?: string;
  /** Signed-in user id captured into the session record (Task 6 restore). */
  userId?: string | null;
  /** Optional persistence sink; absent → memory-only (Task 5). */
  chunkSink?: WebChunkSink;
  /** Timeslice in ms (default 30_000; test seam). */
  timesliceMs?: number;
}

const DEFAULT_TIMESLICE_MS = 30_000;

const PREFERRED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/mp4"] as const;

// ---- Platform seam (same idiom as lib/web-media-session.ts) ---------------

let platformOsOverride: string | null = null;
let cachedPlatformOs: string | undefined;

function resolvePlatformOs(): string {
  try {
    return require("react-native").Platform.OS;
  } catch {
    // No react-native bundle (node test environment) — treat as non-web so
    // every capture path fails closed.
    return "unsupported";
  }
}

function currentPlatformOs(): string {
  if (platformOsOverride !== null) return platformOsOverride;
  if (cachedPlatformOs === undefined) cachedPlatformOs = resolvePlatformOs();
  return cachedPlatformOs;
}

/** Test seam: force the platform-guard branch. Pass null to restore real behavior. */
export function setWebRecorderPlatformForTesting(os: string | null): void {
  platformOsOverride = os;
}


// ---- Runtime support checks -----------------------------------------------

function getMediaRecorderCtor(): (typeof MediaRecorder) | null {
  try {
    const ctor = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    if (typeof ctor === "function") return ctor;
  } catch {
    // fall through
  }
  return null;
}

/**
 * True only when web + a real `getUserMedia` + a constructible
 * `MediaRecorder` are all present. Static — the provider consults it in
 * start() before routing; a mid-session browser degradation is handled by
 * the per-method guards below instead.
 */
export function isWebChunkedCaptureSupported(): boolean {
  if (currentPlatformOs() !== "web") return false;
  if (typeof navigator === "undefined") return false;
  const mediaDevices = (navigator as { mediaDevices?: { getUserMedia?: unknown } }).mediaDevices;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") return false;
  return getMediaRecorderCtor() !== null;
}

/** The full guard every MediaRecorder/getUserMedia call site runs first. */
function assertCaptureEnvironment(): void {
  if (!isWebChunkedCaptureSupported()) {
    throw new Error("[web-recording-adapter] MediaRecorder capture is not available on this platform");
  }
}

/** MIME negotiation: preferred webm/opus, then Safari mp4, then default. */
function negotiateMimeType(): string {
  if (currentPlatformOs() !== "web") return "";
  try {
    const ctor = getMediaRecorderCtor();
    if (!ctor || typeof ctor.isTypeSupported !== "function") return "";
    for (const mimeType of PREFERRED_MIME_TYPES) {
      if (ctor.isTypeSupported(mimeType)) return mimeType;
    }
    return "";
  } catch {
    return "";
  }
}

type DataAvailableHandler = (event: { data: Blob }) => void;

class WebChunkRecordingImpl implements WebChunkRecording {
  private readonly options: WebChunkRecordingOptions;
  private readonly mimeType: string;
  private readonly timesliceMs: number;
  private readonly sink: WebChunkSink | null;
  private rootSessionIdValue = "";

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private recorderOnStop: (() => void) | null = null;
  private segmentIds: string[] = [];
  private splitPending = false; // pause fell back → next resume opens a new segment
  private chunks: WebChunkRecord[] = [];
  private chunkIndex = 0;
  private analyser: { fftSize: number; getByteTimeDomainData: (array: Uint8Array) => void } | null = null;
  private audioContext: { close: () => Promise<void> } | null = null;
  private stopped = false;
  private discarded = false;

  constructor(options: WebChunkRecordingOptions) {
    this.options = options;
    this.mimeType = negotiateMimeType();
    this.sink = options.chunkSink ?? null;
    const requested = options.timesliceMs ?? DEFAULT_TIMESLICE_MS;
    this.timesliceMs = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_TIMESLICE_MS;
  }

  get rootSessionId(): string {
    return this.rootSessionIdValue;
  }

  async start(): Promise<void> {
    assertCaptureEnvironment();
    if (this.recorder) return; // idempotent: a started controller never re-starts
    // Fresh getUserMedia stream; the selected device gets an exact constraint
    // with the same system-default fallback the legacy web shim uses.
    let audioConstraints: { audio: true | { deviceId: { exact: string } } } = { audio: true };
    if (this.options.deviceId && this.options.deviceId !== "default") {
      audioConstraints = { audio: { deviceId: { exact: this.options.deviceId } } };
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
    } catch {
      // Selected device not available — fall back to the system default.
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    this.stream = stream;
    this.attachAnalyser(stream);

    this.rootSessionIdValue = generateId();
    this.beginSegment(this.rootSessionIdValue);
  }

  /** Attach the metering analyser to the SAME capture stream (no re-route). */
  private attachAnalyser(stream: MediaStream): void {
    try {
      if (typeof window === "undefined") return;
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (typeof Ctor !== "function") return;
      const audioContext = new Ctor();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      this.audioContext = audioContext;
      this.analyser = analyser as unknown as { fftSize: number; getByteTimeDomainData: (array: Uint8Array) => void };
    } catch (err) {
      // Metering is cosmetic — a failed attach just means a dead level meter.
      console.warn("[web-recording-adapter] analyser attach failed:", err);
    }
  }

  readMeteringDb(): number | null {
    const analyser = this.analyser;
    if (!analyser) return null;
    try {
      const dataArray = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(dataArray);
      let squareSum = 0;
      for (let i = 0; i < dataArray.length; i += 1) {
        const sample = (dataArray[i] - 128) / 128;
        squareSum += sample * sample;
      }
      const rms = Math.sqrt(squareSum / dataArray.length);
      return rms > 0 ? 20 * Math.log10(rms) : -60;
    } catch {
      return null;
    }
  }

  /** Open a new capture segment (first, or after a pause fallback split). */
  private beginSegment(sessionId: string): void {
    const Ctor = getMediaRecorderCtor();
    if (!Ctor) {
      assertCaptureEnvironment(); // raises with the standard unavailable error
    }
    const recorder = new Ctor!(
      this.stream as unknown as MediaStream,
      this.mimeType ? { mimeType: this.mimeType } : undefined,
    );
    recorder.ondataavailable = (event: unknown) => {
      this.onChunkAvailable(event as { data: Blob });
    };
    recorder.onstop = () => {
      const notified = this.recorderOnStop;
      if (notified) {
        this.recorderOnStop = null;
        notified();
      }
    };
    this.recorder = recorder;
    this.segmentIds.push(sessionId);

    const nowMs = Date.now();
    const record: WebChunkSessionRecord = {
      sessionId,
      startedAtMs: nowMs,
      language: this.options.language ?? "",
      userId: this.options.userId ?? null,
      mimeType: this.mimeType,
      state: "open",
      updatedAtMs: nowMs,
    };
    this.sink?.appendSession(record);
    if (this.segmentIds.length > 1) {
      this.syncChainMetadata();
    }

    recorder.start(this.timesliceMs);
    // Header flush: the first chunk carries the webm/mp4 header, so force one
    // immediately after start (best-effort) instead of losing up to a whole
    // timeslice of silence before the header chunk hits persistence.
    try {
      (recorder as unknown as { requestData?: () => void }).requestData?.();
    } catch {
      // Not every implementation supports requestData mid-recording; the
      // timeslice will flush the header+first chunk on schedule anyway.
    }
  }

  private onChunkAvailable(event: { data: Blob }): void {
    const data = event?.data;
    if (!data || data.size <= 0) return;
    const activeSessionId = this.segmentIds[this.segmentIds.length - 1];
    const chunk: WebChunkRecord = {
      sessionId: activeSessionId,
      index: this.chunkIndex,
      blob: data,
      mimeType: this.mimeType,
      wallMs: Date.now(),
    };
    this.chunkIndex += 1;
    this.chunks.push(chunk);
    // Every available chunk is flushed to the sink the moment it arrives —
    // the header-chunk and final-chunk events are just the first/last of the
    // same uniform path. Persistence must never block capture.
    try {
      this.sink?.appendChunk(chunk);
    } catch (err) {
      console.warn("[web-recording-adapter] chunk sink write failed:", err);
    }
  }

  private syncChainMetadata(): void {
    if (!this.sink || this.segmentIds.length < 2) return;
    try {
      this.sink.updateSession(this.rootSessionIdValue, {
        pauseGapSessionIds: [...this.segmentIds.slice(1)],
        updatedAtMs: Date.now(),
      });
    } catch (err) {
      console.warn("[web-recording-adapter] chain metadata update failed:", err);
    }
  }

  pause(): void {
    assertCaptureEnvironment();
    if (this.discarded || this.stopped) return;
    const recorder = this.recorder;
    if (!recorder) return;
    try {
      recorder.pause();
    } catch (err) {
      // Pause-fallback (plan Risk 2): end this segment cleanly and let the
      // next resume() open a NEW sessionId — the wall-clock pause ledger in
      // the provider still freezes the displayed timer meanwhile.
      console.warn(
        "[web-recording-adapter] recorder.pause() unsupported — falling back to a session split:",
        err,
      );
      this.recorder = null;
      this.endSegmentQuietly(recorder);
      this.splitPending = true;
    }
  }

  resume(): void {
    assertCaptureEnvironment();
    if (this.discarded || this.stopped) return;
    const recorder = this.recorder;
    if (recorder) {
      try {
        if (recorder.state === "paused") recorder.resume();
        return;
      } catch (err) {
        console.warn("[web-recording-adapter] recorder.resume() failed — falling back:", err);
        this.recorder = null;
        this.endSegmentQuietly(recorder);
        this.splitPending = true;
      }
    }
    if (this.splitPending) {
      // New segment: a fresh sessionId, fresh recorder on the same (kept
      // alive) mic stream — no second getUserMedia, metering stays attached.
      const sessionId = generateId();
      this.beginSegment(sessionId);
      this.splitPending = false;
    }
  }

  /** Stop the current segment for the pause fallback; final chunk still fires. */
  private endSegmentQuietly(recorder: MediaRecorder): void {
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch (err) {
      console.warn("[web-recording-adapter] segment stop failed:", err);
    }
  }

  async stop(): Promise<WebChunkStopResult | null> {
    assertCaptureEnvironment();
    if (this.discarded) return null;
    if (this.stopped) return null;
    this.stopped = true;

    const recorder = this.recorder;
    this.recorder = null;
    this.recorderOnStop = null;

    if (recorder) {
      // Final chunk: stop() triggers one final ondataavailable (the tail)
      // followed by the stop event. Wait for the recorder's stop so the
      // stitched blob is guaranteed to include the final chunk.
      await new Promise<void>((resolve) => {
        let settled = false;
        const once = () => {
          if (settled) return;
          settled = true;
          windowClearTimeout(handle);
          resolve();
        };
        // A defensive timeout keeps stop() from hanging forever if a browser
        // fails to fire the stop event; the chunks captured so far still win.
        const handle = windowSetTimeout(once, 1_000);
        this.recorderOnStop = once;
        try {
          if (recorder.state !== "inactive") recorder.stop();
          else once();
        } catch (err) {
          console.warn("[web-recording-adapter] recorder.stop() failed:", err);
          once();
        }
      });
    }

    const blob = this.buildBlob();
    return {
      blob,
      mimeType: this.mimeType,
      durationMs: this.chunks.length > 1 ? this.chunks[this.chunks.length - 1].wallMs - this.chunks[0].wallMs : 0,
      sessionIds: [...this.segmentIds],
    };
  }

  private buildBlob(): Blob {
    const mime = this.mimeType;
    const compatible = mime ? this.chunks.filter((chunk) => chunk.mimeType === mime) : this.chunks;
    if (compatible.length !== this.chunks.length) {
      // Never concatenate across container formats (plan Risk 4).
      console.warn(
        "[web-recording-adapter] dropping chunks with mismatched mimeType:",
        compatible.length,
        "of",
        this.chunks.length,
      );
    }
    return compatible.length > 0
      ? new Blob(compatible.map((chunk) => chunk.blob), mime ? { type: mime } : undefined)
      : new Blob([]);
  }

  discard(): void {
    if (this.discarded) return;
    this.discarded = true;
    this.stopped = true;
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder) {
      try {
        if (recorder.state !== "inactive") {
          recorder.onstop = null;
          recorder.stop();
        }
      } catch {
        // The recorder may already be released.
      }
    }
    try {
      this.stream?.getTracks().forEach((track) => track.stop());
    } catch {
      // ignore
    }
    try {
      if (this.audioContext) {
        this.audioContext.close().catch(() => {});
      }
    } catch {
      // ignore
    }
    this.chunks = [];
    this.analyser = null;
    this.audioContext = null;
    if (this.sink) {
      for (const sessionId of this.segmentIds) {
        try {
          this.sink.discardSession(sessionId);
        } catch (err) {
          console.warn("[web-recording-adapter] discard sink write failed:", err);
        }
      }
    }
    this.segmentIds = [];
  }
}

// Minimal window-timer shims so the stop wait works both in the browser and
// under node --test (where `window` may not exist).
function windowSetTimeout(fn: () => void, ms: number): unknown {
  try {
    if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
      return window.setTimeout(fn, ms);
    }
  } catch {
    // fall through
  }
  return setTimeout(fn, ms);
}

function windowClearTimeout(handle: unknown): void {
  if (handle === null || handle === undefined) return;
  try {
    if (typeof window !== "undefined" && typeof window.clearTimeout === "function") {
      window.clearTimeout(handle as unknown as number);
      return;
    }
  } catch {
    // fall through
  }
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

export type DataAvailableListener = DataAvailableHandler;

/**
 * Start a chunked web recording session. Throws when the platform cannot
 * support MediaRecorder capture or the mic stream cannot be obtained — the
 * provider treats a failure like a failed legacy start.
 */
export async function createWebChunkRecording(
  options: WebChunkRecordingOptions = {},
): Promise<WebChunkRecording> {
  const session = new WebChunkRecordingImpl(options);
  await session.start();
  return session;
}
