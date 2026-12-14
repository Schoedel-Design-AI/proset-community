// Web capture adapter tests (recording-persistence plan, Task 5).
//
// DOM APIs (MediaRecorder / getUserMedia / AudioContext) cannot be exercised
// under node --test, so a fake MediaRecorder + fake navigator.globalThis are
// installed with save/restore, the same precedent as
// tests/lib/web-media-session.test.ts (which fakes navigator for Task 4).
// The provider wiring itself is asserted against the source (the same
// source-contract precedent as tests/lib/wall-clock-provider.test.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  createWebChunkRecording,
  isWebChunkedCaptureSupported,
  setWebRecorderPlatformForTesting,
  type WebChunkRecord,
  type WebChunkSessionRecord,
  type WebChunkSink,
  type WebChunkStopResult,
} from "../../lib/web-recording-adapter";

// ---------------------------------------------------------------- fake env

type DataAvailableEvent = { data: Blob };

class FakeMediaRecorder {
  static isTypeSupported = (mimeType: string): boolean => fakeEnv.supportedMimes.includes(mimeType);
  static all: FakeMediaRecorder[] = [];

  state: "inactive" | "recording" | "paused" = "inactive";
  ondataavailable: ((event: DataAvailableEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  mimeType: string;
  timeslice: number | undefined;
  requestDataCalls = 0;
  pauseThrows: boolean;
  instanceId: number;

  constructor(stream: unknown, options?: { mimeType?: string }) {
    assert.equal(stream, fakeEnv.stream, "the recorder must run on the (single) captured mic stream");
    this.mimeType = options?.mimeType ?? "";
    this.pauseThrows = fakeEnv.pauseThrows;
    this.instanceId = FakeMediaRecorder.all.length;
    FakeMediaRecorder.all.push(this);
  }

  start(timeslice?: number) {
    this.timeslice = timeslice;
    this.state = "recording";
  }

  requestData() {
    this.requestDataCalls += 1;
    this.pushChunk(`header-${this.instanceId}`);
  }

  emitTimesliceChunk(text: string) {
    this.pushChunk(text);
  }

  private pushChunk(text: string) {
    const data = text.startsWith("header")
      ? new Blob([text], { type: this.mimeType || "audio/webm" })
      : new Blob([text]);
    this.ondataavailable?.({ data });
  }

  pause() {
    if (this.pauseThrows) throw new Error("pause not implemented here");
    if (this.state !== "recording") throw new Error("cannot pause a non-recording recorder");
    this.state = "paused";
  }

  resume() {
    if (this.state !== "paused") throw new Error("cannot resume a non-paused recorder");
    this.state = "recording";
  }

  stop() {
    if (this.state !== "inactive") {
      this.state = "inactive";
      // Real order: final dataavailable (the tail) fires before the stop event.
      this.ondataavailable?.({ data: new Blob([`tail-${this.instanceId}`]) });
      this.onstop?.();
    } else {
      this.onstop?.();
    }
  }
}

class FakeAudioTrack {
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class FakeStream {
  active = true;
  tracks: FakeAudioTrack[] = [new FakeAudioTrack()];
  getTracks(): FakeAudioTrack[] {
    return this.tracks;
  }
}

interface FakeEnv {
  stream: FakeStream;
  getUserMediaCalls: string[];
  supportedMimes: string[];
  pauseThrows: boolean;
  getUserMediaOnceRejects: boolean;
}

let fakeEnv: FakeEnv = createFakeEnv();

function createFakeEnv(overrides: Partial<FakeEnv> = {}): FakeEnv {
  return {
    stream: new FakeStream(),
    getUserMediaCalls: [],
    supportedMimes: ["audio/webm;codecs=opus"],
    pauseThrows: false,
    getUserMediaOnceRejects: false,
    ...overrides,
  };
}

function reinstallEnv(next: FakeEnv) {
  fakeEnv = next;
}

interface FakeGlobals {
  restore(): void;
}

function installFakeWebGlobals({
  includeWindow = false,
  getUserMediaOnceRejects = false,
  pauseThrows = false,
}: {
  includeWindow?: boolean;
  getUserMediaOnceRejects?: boolean;
  pauseThrows?: boolean;
} = {}) {
  reinstallEnv(
    createFakeEnv({
      getUserMediaOnceRejects,
      pauseThrows,
    }),
  );
  const fakeNavigator = {
    mediaDevices: {
      getUserMedia: async (constraints: unknown) => {
        fakeEnv.getUserMediaCalls.push(JSON.stringify(constraints));
        if (fakeEnv.getUserMediaOnceRejects) {
          fakeEnv.getUserMediaOnceRejects = false;
          throw new Error("overconstrained");
        }
        return fakeEnv.stream;
      },
    },
  };
  const fakeWindow = includeWindow
    ? {
        AudioContext: class FakeAudioContext {
          createMediaStreamSource() {
            return { connect() {} };
          }
          createAnalyser() {
            return {
              fftSize: 256,
              smoothingTimeConstant: 0.7,
              getByteTimeDomainData(array: Uint8Array) {
                array.fill(128); // silence
              },
            };
          }
          async close() {}
        },
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      }
    : undefined;

  const descriptors: Array<[string, PropertyDescriptor | undefined]> = [
    [
      "navigator",
      Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    ],
    ["window", Object.getOwnPropertyDescriptor(globalThis, "window")],
    [
      "MediaRecorder",
      Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder"),
    ],
  ];

  Object.defineProperty(globalThis, "navigator", { configurable: true, value: fakeNavigator });
  if (fakeWindow !== undefined) {
    Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
  }
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeMediaRecorder });

  return {
    restore() {
      for (const [key, descriptor] of descriptors) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    },
  };
}

function blobText(blob: Blob): Promise<string> {
  return blob.text();
}

// -------------------------------------------------------------------- tests

test("isSupported: web + globals true; native / missing APIs false without touching them", async () => {
  setWebRecorderPlatformForTesting("web");
  const fake = installFakeWebGlobals();
  try {
    assert.equal(isWebChunkedCaptureSupported(), true);
  } finally {
    fake.restore();
  }

  // Native never needs the globals at all: the platform guard runs first.
  setWebRecorderPlatformForTesting("android");
  assert.equal(isWebChunkedCaptureSupported(), false);
  setWebRecorderPlatformForTesting(null);

  // Web without a MediaRecorder global → false.
  setWebRecorderPlatformForTesting("web");
  const { restore } = installFakeWebGlobals();
  Reflect.deleteProperty(globalThis, "MediaRecorder");
  try {
    assert.equal(isWebChunkedCaptureSupported(), false);
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("mimeType negotiation prefers webm/opus, falls back to mp4, then default", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals();
  try {
    // Tier 1: webm/opus → recorder carries the negotiated mime.
    const a = await createWebChunkRecording();
    a.discard();
    assert.equal(FakeMediaRecorder.all[0].mimeType, "audio/webm;codecs=opus");
    assert.ok(FakeMediaRecorder.all[0].timeslice === 30_000, "start(30_000) timeslice");

    // Tier 2: only Safari mp4.
    reinstallEnv(createFakeEnv({ supportedMimes: ["audio/mp4"] }));
    const b = await createWebChunkRecording();
    b.discard();
    assert.equal(FakeMediaRecorder.all[1].mimeType, "audio/mp4");

    // Tier 3: neither supported (old browser) → browser default ("").
    reinstallEnv(createFakeEnv({ supportedMimes: [] }));
    const c = await createWebChunkRecording();
    c.discard();
    assert.equal(FakeMediaRecorder.all[2].mimeType, "");
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("deviceId selection: exact constraint first, system-default fallback after", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals({ getUserMediaOnceRejects: true });
  try {
    const session = await createWebChunkRecording({ deviceId: "dev-9" });
    session.discard();
    assert.deepEqual(fakeEnv.getUserMediaCalls, [
      JSON.stringify({ audio: { deviceId: { exact: "dev-9" } } }),
      JSON.stringify({ audio: true }),
    ]);
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("capture flow: start(30_000) + immediate header flush, then tail on stop, stitched in order", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals();
  try {
    const session = await createWebChunkRecording({ timesliceMs: 30_000 });
    const recorder = FakeMediaRecorder.all[0];

    // FIRST chunk flushed immediately after start (requestData header flush).
    assert.equal(recorder.requestDataCalls, 1);

    // The provider's metering poll reads through the adapter (no analyser in
    // this env → null, never a throw).
    assert.equal(session.readMeteringDb(), null);

    recorder.emitTimesliceChunk("mid-1");
    recorder.emitTimesliceChunk("mid-2");

    let result: WebChunkStopResult | null = null;
    result = await session.stop();
    assert.ok(result, "stop returns the stitched result");
    assert.equal(result.blob instanceof Blob, true);
    assert.equal(result.mimeType, "audio/webm;codecs=opus");
    assert.equal(result.sessionIds.length, 1);
    const text = await blobText(result.blob);
    assert.equal(text, `header-0mid-1mid-2tail-0`, "stitch = [first, ...rest, final] in index order");
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("pause/resume normal path: recorder pauses and resumes in place (one session)", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals();
  try {
    const session = await createWebChunkRecording();
    const recorder = FakeMediaRecorder.all[0];
    session.pause();
    assert.equal(recorder.state, "paused");
    session.resume();
    assert.equal(recorder.state, "recording");
    recorder.emitTimesliceChunk("more");
    const result = (await session.stop()) as WebChunkStopResult;
    assert.equal((await blobText(result.blob)).includes("more"), true);
    assert.equal(result.sessionIds.length, 1, "no session split on the normal path");
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("pause fallback: thrown pause ends the segment; resume opens a NEW session; stop stitches the chain", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals({ pauseThrows: true });
  try {
    const session = await createWebChunkRecording({ timesliceMs: 30_000 });
    const first = FakeMediaRecorder.all[0];
    first.emitTimesliceChunk("pre-pause");
    session.pause(); // throws → segment ended quietly
    assert.equal(first.state, "inactive", "the fallback ends the current recorder");
    session.resume();
    const second = FakeMediaRecorder.all[1];
    assert.ok(second, "resume must open a new recorder segment");
    assert.notEqual(second, first);
    assert.equal(second.instanceId, 1);
    assert.equal(second.state, "recording");
    assert.equal(second.timeslice, 30_000, "new segment keeps the timeslice");
    second.emitTimesliceChunk("post-resume");

    const result = (await session.stop()) as WebChunkStopResult;
    assert.equal(result.sessionIds.length, 2, "both segments are stitched at the final stop");
    assert.equal(session.rootSessionId, result.sessionIds[0]);
    const text = await blobText(result.blob);
    assert.equal(
      text,
      // segment 1: header + pre-pause + tail; segment 2: its own header +
      // post-resume + tail — the fallback's own documented shape.
      "header-0pre-pausetail-0header-1post-resumetail-1",
    );
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("discard releases the recorder + tracks and stops the controller", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals();
  try {
    const session = await createWebChunkRecording();
    const recorder = FakeMediaRecorder.all[0];
    session.discard();
    assert.equal(recorder.state, "inactive");
    assert.equal(fakeEnv.stream.tracks[0].stopped, true, "mic tracks are released");
    assert.equal(await session.stop(), null, "a discarded session never returns a blob");
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("chunks are handed to the sink verbatim (header, timeslices, tail), sessions registered", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals();
  try {
    const chunks: WebChunkRecord[] = [];
    const sessions: WebChunkSessionRecord[] = [];
    const discarded: string[] = [];
    const sink: WebChunkSink = {
      appendSession(record) {
        sessions.push(record);
      },
      appendChunk(chunk) {
        chunks.push(chunk);
      },
      updateSession() {},
      discardSession(sessionId) {
        discarded.push(sessionId);
      },
    };
    const session = await createWebChunkRecording({
      language: "es",
      userId: "user-7",
      chunkSink: sink,
      timesliceMs: 30_000,
    });
    const recorder = FakeMediaRecorder.all[0];
    recorder.emitTimesliceChunk("mid");
    await session.stop();

    assert.equal(chunks.length, 3, "requestData header + timeslice + tail");
    assert.deepEqual(
      chunks.map((chunk) => chunk.index),
      [0, 1, 2],
      "chunk index is monotonic",
    );
    assert.ok(chunks.every((chunk) => chunk.sessionId === resultSessionId()));
    assert.equal(chunks[0].mimeType, "audio/webm;codecs=opus");
    assert.ok(chunks.every((chunk) => typeof chunk.wallMs === "number" && chunk.wallMs > 0));
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].state, "open");
    assert.equal(sessions[0].language, "es");
    assert.equal(sessions[0].userId, "user-7");
    assert.equal(sessions[0].mimeType, "audio/webm;codecs=opus");
    assert.equal(discarded.length, 0);

    function resultSessionId(): string {
      return chunks[0].sessionId;
    }
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("discard informs the sink for every open segment of the chain", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals({ pauseThrows: true });
  try {
    const sessions: string[] = [];
    const discarded: string[] = [];
    const updates: Array<{ sessionId: string; patch: Record<string, unknown> }> = [];
    const sink: WebChunkSink = {
      appendSession(record) {
        sessions.push(record.sessionId);
      },
      appendChunk() {},
      updateSession(sessionId, patch) {
        updates.push({ sessionId, patch });
      },
      discardSession(sessionId) {
        discarded.push(sessionId);
      },
    };
    const session = await createWebChunkRecording({ chunkSink: sink });
    session.pause(); // fallback: segment 1 ends
    session.resume(); // segment 2 opens
    session.discard();
    assert.equal(sessions.length, 2, "root + pause-gap continuation registered");
    assert.equal(discarded.length, 2, "every open segment row gets the discarded state");
    const gapUpdate = updates.find((update) => "pauseGapSessionIds" in update.patch);
    assert.ok(gapUpdate, "the root session records the pause-gap continuation ids");
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

test("metering: analyser on the same capture stream (mirrors the web shim)", async () => {
  setWebRecorderPlatformForTesting("web");
  FakeMediaRecorder.all = [];
  const { restore } = installFakeWebGlobals({ includeWindow: true });
  try {
    const session = await createWebChunkRecording();
    assert.equal(session.readMeteringDb(), -60, "silence → the shim's −dB floor");
    session.discard();
  } finally {
    restore();
    setWebRecorderPlatformForTesting(null);
  }
});

// ------------------------------------------------- source contract (wiring)

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

test("wiring contract: provider routes through the adapter behind the flag", () => {
  const flags = read("lib/feature-flags.ts");
  assert.match(
    flags,
    /webChunkedCapture: Platform\.OS === "web"/,
    "flag defaults to web-only",
  );

  const provider = read("lib/active-recording-context.tsx");
  // Flag gate exists exactly once and is web-only.
  assert.equal((provider.match(/usesWebChunkedCapture =/g) || []).length, 1);
  assert.match(
    provider,
    /const usesWebChunkedCapture = featureFlags\.webChunkedCapture && Platform\.OS === "web";/,
  );
  // start(): adapter branch is flag + runtime-support gated, legacy path intact.
  assert.match(
    provider,
    /if \(usesWebChunkedCapture && isWebChunkedCaptureSupported\(\)\) \{[\s\S]*?createWebChunkRecording\(/,
  );
  assert.match(
    provider,
    /const \{ recording \} = await Audio\.Recording\.createAsync\(recordingOptions, audioDeviceIdRef\.current\);/,
  );
  // stop(): the adapter blob feeds the same web upload flow (FormData "audio").
  assert.match(provider, /capturedChunkBlob = chunkResult\?\.blob \?\? undefined;/);
  assert.match(provider, /uploadForm\.append\("audio", uploadBlob, "recording\.webm"\);/);
  // Legacy fetch from the blob URI is preserved for the rollback path.
  assert.match(provider, /await globalThis\.fetch\(uri\);/);
  // pause/resume branch with the legacy call sites intact.
  assert.match(provider, /webChunkSession\.pause\(\);/);
  assert.match(provider, /recordingRef\.current\.pauseAsync\(\);/);
  assert.match(provider, /webChunkSession\.resume\(\);/);
  assert.match(provider, /recordingRef\.current\.resumeAsync\(\);/);
  // Metering reads through the adapter before the legacy status poll.
  assert.match(provider, /webChunkSession\.readMeteringDb\(\)/);
  // Teardown discards the adapter session.
  assert.match(provider, /webChunkSession\.discard\(\);/);
});
