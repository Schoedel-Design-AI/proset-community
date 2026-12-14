// IndexedDB chunk store tests (recording-persistence plan, Task 6).
//
// A real indexedDB cannot be exercised under node --test, so a minimal
// in-memory fake of the subset the store uses (open/upgrade, transaction,
// put/get/getAll/delete) is installed on globalThis with save/restore — the
// same fake-globals precedent as tests/lib/web-media-session.test.ts.
// The restore decision matrix itself is pure (decideRestorableSession) and
// is verified directly against the real implementation.
import assert from "node:assert/strict";
import test from "node:test";

import {
  decideRestorableSession,
  MAX_RESTORE_AGE_MS,
  openWebRecordingChunkStore,
  requestWebStoragePersistence,
  setWebRecordingPersistencePlatformForTesting,
  type WebChunkRecord,
  type WebChunkSessionRecord,
} from "../../lib/web-recording-persistence";

// ------------------------------------------------------------ fake indexeDB

class FakeRequest {
  result: unknown = undefined;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

function keyOf(keyPath: string | string[], value: Record<string, unknown>): string {
  if (Array.isArray(keyPath)) {
    return JSON.stringify(keyPath.map((field) => value[field]));
  }
  return String(value[keyPath as string]);
}

function rawKey(key: unknown): string {
  return Array.isArray(key) ? JSON.stringify(key) : String(key);
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private pending = 0;
  private failed = false;

  constructor(
    private readonly tables: Map<string, { rows: Map<string, Record<string, unknown>>; keyPath: string | string[] }>,
    private readonly names: string[],
    public readonly mode: "readonly" | "readwrite",
    private readonly failWrites: boolean,
  ) {}

  objectStore(name: string): FakeObjectStore {
    if (!this.names.includes(name)) {
      throw new Error(`object store "${name}" is not part of this transaction`);
    }
    const table = this.tables.get(name);
    if (!table) throw new Error(`unknown object store "${name}"`);
    return new FakeObjectStore(this, table, name);
  }

  track(): void {
    this.pending += 1;
  }

  settle(request: FakeRequest, result: unknown): void {
    this.pending -= 1;
    const done = this.pending === 0;
    queueMicrotask(() => {
      request.result = result;
      request.onsuccess?.();
      if (done) queueMicrotask(() => this.finish());
    });
  }

  fail(request: FakeRequest, error: Error): void {
    this.pending -= 1;
    const done = this.pending === 0;
    queueMicrotask(() => {
      this.failed = true;
      request.error = error;
      request.onerror?.();
      if (done) queueMicrotask(() => this.finish());
    });
  }

  private finish(): void {
    if (this.pending > 0) return; // handlers queued more work; wait again
    if (this.failed) {
      this.failed = false;
      this.onabort?.();
      this.onerror?.();
    } else {
      this.oncomplete?.();
    }
  }

  isWriteBlocked(): boolean {
    return this.mode === "readwrite" && this.failWrites;
  }
}

class FakeObjectStore {
  constructor(
    private readonly tx: FakeTransaction,
    private readonly table: { rows: Map<string, Record<string, unknown>>; keyPath: string | string[] },
    public readonly name: string,
  ) {}

  put(value: Record<string, unknown>): FakeRequest {
    const request = new FakeRequest();
    if (this.tx.isWriteBlocked()) {
      this.tx.track();
      this.tx.fail(request, new Error("quota exceeded (injected)"));
      return request;
    }
    this.tx.track();
    const key = keyOf(this.table.keyPath, value);
    queueMicrotask(() => {
      this.table.rows.set(key, value);
      this.tx.settle(request, key);
    });
    return request;
  }

  get(key: unknown): FakeRequest {
    const request = new FakeRequest();
    this.tx.track();
    queueMicrotask(() => {
      this.tx.settle(request, this.table.rows.get(rawKey(key)) ?? undefined);
    });
    return request;
  }

  getAll(): FakeRequest {
    const request = new FakeRequest();
    this.tx.track();
    queueMicrotask(() => {
      this.tx.settle(request, [...this.table.rows.values()]);
    });
    return request;
  }

  delete(key: unknown): FakeRequest {
    const request = new FakeRequest();
    if (this.tx.isWriteBlocked()) {
      this.tx.track();
      this.tx.fail(request, new Error("quota exceeded (injected)"));
      return request;
    }
    this.tx.track();
    queueMicrotask(() => {
      this.table.rows.delete(rawKey(key));
      this.tx.settle(request, undefined);
    });
    return request;
  }
}

class FakeDatabase {
  readonly tables = new Map<string, { rows: Map<string, Record<string, unknown>>; keyPath: string | string[] }>();
  readonly objectStoreNames = { contains: (name: string) => this.tables.has(name) };

  constructor(
    private readonly failWrites: boolean,
    public readonly injectedBroken: boolean,
  ) {}

  createObjectStore(name: string, options?: { keyPath?: string | string[] }): void {
    this.tables.set(name, {
      rows: new Map(),
      keyPath: options?.keyPath ?? "",
    });
  }

  transaction(storeNames: string | string[], mode: "readonly" | "readwrite"): FakeTransaction {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    const tx = new FakeTransaction(this.tables, names, mode, this.failWrites);
    if (this.injectedBroken) {
      // Degenerate: every transaction errors.
      tx.track();
      queueMicrotask(() => tx.fail(new FakeRequest(), new Error("indexedDB connection lost")));
    }
    return tx;
  }
}

class FakeOpenRequest extends FakeRequest {
  onupgradeneeded: (() => void) | null = null;
}

class FakeIDBFactory {
  constructor(
    private readonly failWrites: boolean,
    private readonly openFails: boolean,
    public readonly database = new FakeDatabase(failWrites, false),
  ) {}

  open(name: string, version: number): FakeOpenRequest {
    const request = new FakeOpenRequest();
    queueMicrotask(() => {
      if (this.openFails || this.database.injectedBroken) {
        request.error = new Error("indexedDB open failed (injected)");
        request.onerror?.();
        return;
      }
      request.result = this.database;
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
    });
    return request;
  }
}

interface FakeIdbHarness {
  restore(): void;
  database: FakeDatabase;
}

function installFakeIndexedDb(
  options: { failWrites?: boolean; openFails?: boolean } = {},
): FakeIdbHarness {
  const factory = new FakeIDBFactory(options.failWrites ?? false, options.openFails ?? false);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: factory });
  return {
    database: factory.database,
    restore() {
      if (previous) {
        Object.defineProperty(globalThis, "indexedDB", previous);
      } else {
        Reflect.deleteProperty(globalThis, "indexedDB");
      }
    },
  };
}

function makeSession(overrides: Partial<WebChunkSessionRecord> & { sessionId: string }): WebChunkSessionRecord {
  return {
    startedAtMs: Date.now() - 60_000,
    language: "es",
    userId: "user-1",
    mimeType: "audio/webm;codecs=opus",
    state: "open",
    updatedAtMs: Date.now(),
    ...overrides,
  };
}

async function drainMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

// ------------------------------------------------- pure restore decision (c)

test("(c) restore decision matrix", () => {
  const nowMs = Date.now();
  const fresh = nowMs - 60_000;

  // (same user + fresh open) → restorable.
  const offered = decideRestorableSession([makeSession({ sessionId: "s1", startedAtMs: fresh })], "user-1", nowMs);
  assert.equal(offered.restorable?.rootSessionId, "s1");
  assert.deepEqual(offered.cleanupIds, []);

  // foreign user → no banner + silently cleaned.
  const foreign = decideRestorableSession(
    [makeSession({ sessionId: "s1", userId: "user-2", startedAtMs: fresh })],
    "user-1",
    nowMs,
  );
  assert.equal(foreign.restorable, null);
  assert.deepEqual(foreign.cleanupIds, ["s1"]);

  // stale (> 24h) → no banner + silently cleaned.
  const stale = decideRestorableSession(
    [makeSession({ sessionId: "s1", startedAtMs: nowMs - MAX_RESTORE_AGE_MS - 1 })],
    "user-1",
    nowMs,
  );
  assert.equal(stale.restorable, null);
  assert.deepEqual(stale.cleanupIds, ["s1"]);

  // uploaded / discarded / stitched rows are never offered and never cleaned
  // as "open" (they are not part of the restore lifecycle anymore).
  const settled = decideRestorableSession(
    [makeSession({ sessionId: "s1", state: "uploaded" }), makeSession({ sessionId: "s2", state: "discarded" })],
    "user-1",
    nowMs,
  );
  assert.equal(settled.restorable, null);
  assert.deepEqual(settled.cleanupIds, []);

  // anonymous (userId null) open sessions under a signed-in user → cleaned.
  const anonymous = decideRestorableSession(
    [makeSession({ sessionId: "s1", userId: null })],
    "user-1",
    nowMs,
  );
  assert.equal(anonymous.restorable, null);
  assert.deepEqual(anonymous.cleanupIds, ["s1"]);

  // signed-out scan cleans everything.
  const signedOut = decideRestorableSession([makeSession({ sessionId: "s1" })], null, nowMs);
  assert.equal(signedOut.restorable, null);
  assert.deepEqual(signedOut.cleanupIds, ["s1"]);

  // pause-gap chain: the root carries the continuation ids; the chain is
  // stitched root → gaps; a gap id that no longer exists is skipped.
  const chainRoot = makeSession({ sessionId: "root", pauseGapSessionIds: ["gap1", "gap2", "missing"] });
  const gap1 = makeSession({ sessionId: "gap1" });
  const gap2 = makeSession({ sessionId: "gap2" });
  const chain = decideRestorableSession([chainRoot, gap1, gap2], "user-1", nowMs);
  assert.equal(chain.restorable?.rootSessionId, "root");
  assert.deepEqual(chain.restorable?.chainSessionIds, ["gap1", "gap2"]);
  assert.deepEqual(chain.cleanupIds, []);

  // when several interrupted chains exist, the NEWEST eligible root wins and
  // the rest are cleaned.
  const older = decideRestorableSession(
    [
      makeSession({ sessionId: "older", startedAtMs: fresh - 60_000 }),
      makeSession({ sessionId: "newer", startedAtMs: fresh }),
    ],
    "user-1",
    nowMs,
  );
  assert.equal(older.restorable?.rootSessionId, "newer");
  assert.deepEqual(older.cleanupIds, ["older"]);
});

// ------------------------------------------------------------ store behavior

test("chunk order is preserved in stitchSessions (index order, blob concat, mimeType)", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb();
  try {
    const store = (await openWebRecordingChunkStore())!;
    assert.ok(store, "store opens against the fake indexedDB");
    assert.equal(store.isPersisted(), true);

    const sessionId = "s-order";
    store.appendSession(makeSession({ sessionId, startedAtMs: 1_000, mimeType: "audio/webm;codecs=opus" }));
    // Deliberately out of index order — persistence must re-sort by index.
    const chunk = (index: number, text: string, wallMs: number): WebChunkRecord => ({
      sessionId,
      index,
      blob: new Blob([text]),
      mimeType: "audio/webm;codecs=opus",
      wallMs,
    });
    store.appendChunk(chunk(2, "c-tri", 9_000));
    store.appendChunk(chunk(0, "header", 1_000));
    store.appendChunk(chunk(1, "b-two", 5_000));

    const stitched = await store.stitchSessions([sessionId]);
    assert.ok(stitched, "stitch produces a blob");
    assert.deepEqual(stitched.sessionIds, [sessionId]);
    assert.equal(stitched.mimeType, "audio/webm;codecs=opus");
    assert.equal(await stitched.blob.text(), "headerb-twoc-tri");
    assert.equal(stitched.blob.type, "audio/webm;codecs=opus");
    assert.equal(stitched.durationMs, 9_000 - 1_000, "duration spans first→last chunk wallMs");

    // Cross-format chunks are never concatenated (plan Risk 4).
    store.appendChunk({ sessionId, index: 3, blob: new Blob(["mp4-junk"]), mimeType: "audio/mp4", wallMs: 12_000 });
    const stitchedAgain = await store.stitchSessions([sessionId]);
    assert.equal(await stitchedAgain!.blob.text(), "headerb-twoc-tri");
    assert.equal(stitchedAgain!.blob.type, "audio/webm;codecs=opus");

    // A stitch across a chain keeps the given session order.
    store.appendSession(makeSession({ sessionId: "gap", startedAtMs: 9_005 }));
    store.appendChunk({ sessionId: "gap", index: 0, blob: new Blob(["gap-header"]), mimeType: "audio/webm;codecs=opus", wallMs: 9_100 });
    const chained = await store.stitchSessions([sessionId, "gap"]);
    assert.equal(await chained!.blob.text(), "headerb-twoc-trigap-header");
    assert.deepEqual(chained!.sessionIds, [sessionId, "gap"]);
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("markSessionsUploaded deletes the chunk rows and marks the session uploaded", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb();
  try {
    const store = (await openWebRecordingChunkStore())!;
    const sessionId = "s-uploaded";
    store.appendSession(makeSession({ sessionId }));
    store.appendChunk({ sessionId, index: 0, blob: new Blob(["header"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });
    store.appendChunk({ sessionId, index: 1, blob: new Blob(["tail"]), mimeType: "audio/webm;codecs=opus", wallMs: 2 });
    await store.markSessionsUploaded([sessionId]);

    assert.deepEqual(await store.getChunks(sessionId), [], "uploaded → chunk rows deleted");
    const session = await store.getSession(sessionId);
    assert.equal(session?.state, "uploaded");
    assert.equal(await store.stitchSessions([sessionId]), null, "nothing remains to stitch");
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("markSessionsStitched keeps the chunks but suppresses the banner", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb();
  try {
    const store = (await openWebRecordingChunkStore())!;
    const sessionId = "s-stitched";
    store.appendSession(makeSession({ sessionId }));
    store.appendChunk({ sessionId, index: 0, blob: new Blob(["keep"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });

    await store.markSessionsStitched([sessionId]);
    const session = await store.getSession(sessionId);
    assert.equal(session?.state, "stitched");
    assert.deepEqual(await store.getChunks(sessionId).then((chunks) => chunks.map((chunk) => chunk.index)), [0]);

    // The scan NEVER offers non-open sessions.
    const outcome = await store.scanForRestorable("user-1", Date.now());
    assert.equal(outcome, null);
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("(d) quota failure: two consecutive write failures fail open to memory", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb({ failWrites: true });
  try {
    const store = (await openWebRecordingChunkStore())!;
    assert.ok(store);
    const sessionId = "s-failopen";
    store.appendSession(makeSession({ sessionId }));
    store.appendChunk({ sessionId, index: 0, blob: new Blob(["one"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });
    store.appendChunk({ sessionId, index: 1, blob: new Blob(["two"]), mimeType: "audio/webm;codecs=opus", wallMs: 2 });
    // Drain the per-session write queue by stitching (it drains first).
    const stitched = await store.stitchSessions([sessionId]);
    assert.equal(await stitched!.blob.text(), "onetwo", "recording still completes in-session from memory");
    assert.equal(store.isPersisted(), false, "two consecutive write failures → fail-open");
    // Lock rule: the provider suppresses the restore banner for fail-open
    // stores (it consults isPersisted() before scanning) — an in-memory
    // session cannot survive a tab close, so there is nothing to restore.
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("(d) unavailable indexedDB → store never opens; chunks stay adapter-memory only", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Reflect.deleteProperty(globalThis, "indexedDB");
  try {
    assert.equal(await openWebRecordingChunkStore(), null, "no indexedDB → no store");
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "indexedDB", previous);
    } else {
      Reflect.deleteProperty(globalThis, "indexedDB");
    }
    setWebRecordingPersistencePlatformForTesting(null);
  }
});

test("scanForRestorable offers the eligible session and silently cleans stale/foreign rows", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb();
  try {
    const store = (await openWebRecordingChunkStore())!;
    const nowMs = Date.now();
    const freshId = "s-fresh";
    const staleId = "s-stale";
    const foreignId = "s-foreign";
    store.appendSession(makeSession({ sessionId: freshId, startedAtMs: nowMs - 60_000, userId: "user-1", language: "es" }));
    store.appendChunk({ sessionId: freshId, index: 0, blob: new Blob(["fresh-audio"]), mimeType: "audio/webm;codecs=opus", wallMs: nowMs - 59_000 });
    store.appendSession(makeSession({ sessionId: staleId, startedAtMs: nowMs - MAX_RESTORE_AGE_MS - 5_000, userId: "user-1" }));
    store.appendChunk({ sessionId: staleId, index: 0, blob: new Blob(["stale"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });
    store.appendSession(makeSession({ sessionId: foreignId, userId: "user-2" }));
    store.appendChunk({ sessionId: foreignId, index: 0, blob: new Blob(["foreign"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });

    const outcome = await store.scanForRestorable("user-1", nowMs);
    assert.ok(outcome, "the fresh own-user session is offered");
    assert.equal(outcome.rootSessionId, freshId);
    assert.deepEqual(outcome.chainSessionIds, []);
    assert.equal(outcome.language, "es");

    // Cleared rows: stale + foreign chunks gone, sessions no longer open.
    assert.deepEqual(await store.getChunks(staleId), []);
    assert.deepEqual(await store.getChunks(foreignId), []);
    assert.equal((await store.getSession(staleId))?.state, "discarded");
    assert.equal((await store.getSession(foreignId))?.state, "discarded");

    // The offered session survives (user choice pending).
    assert.equal(await (await store.stitchSessions([freshId]))!.blob.text(), "fresh-audio");

    // Nothing to offer anymore once the user's only session settles.
    await store.discardSessionsById([freshId]);
    assert.equal(await store.scanForRestorable("user-1", nowMs), null);
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("open fails with an injected broken database → store degrades to memory-only", async () => {
  setWebRecordingPersistencePlatformForTesting("web");
  const harness = installFakeIndexedDb({ openFails: true });
  try {
    const store = (await openWebRecordingChunkStore())!;
    assert.ok(store, "the factory still hands back a (degraded) store object");
    assert.equal(store.isPersisted(), false, "degraded store must suppress the banner");
    store.appendSession(makeSession({ sessionId: "s-mem" }));
    store.appendChunk({ sessionId: "s-mem", index: 0, blob: new Blob(["mem"]), mimeType: "audio/webm;codecs=opus", wallMs: 1 });
    const stitched = await store.stitchSessions(["s-mem"]);
    assert.equal(await stitched!.blob.text(), "mem");
  } finally {
    harness.restore();
    setWebRecordingPersistencePlatformForTesting(null);
    await drainMicrotasks();
  }
});

test("platform guard + storage persistence probe", async () => {
  setWebRecordingPersistencePlatformForTesting("android");
  try {
    assert.equal(await openWebRecordingChunkStore(), null, "non-web never opens a chunk store");
    assert.doesNotThrow(() => requestWebStoragePersistence(), "persist() probe is silent without navigator/storage");
  } finally {
    setWebRecordingPersistencePlatformForTesting(null);
  }
});
