/**
 * IndexedDB chunk store for the web capture adapter (recording-persistence
 * plan, Task 6). Every `ondataavailable` chunk from the adapter is appended
 * here the moment it arrives, so a closed tab loses at most one ~30 s
 * timeslice instead of the whole take. On the next page load the provider
 * scans for an "open" session that belongs to the signed-in user, within the
 * 24 h freshness window, and offers the continue-variant banner
 * ("Continue interrupted recording?"); Continue stitches the chunks in index
 * order and feeds the EXISTING `/api/upload-audio` flow — no new endpoint.
 *
 * Integrity rules (locked decisions):
 *  - a session is only ever "uploaded"/removed after user choice + upload
 *    success (restore upload failure keeps the rows for the next init);
 *  - sessions with a failed/degraded store fail open to in-memory chunks
 *    (recording still completes in-session; the restore banner is suppressed
 *    because an in-memory session cannot survive a closed tab anyway);
 *  - every DB call is try/caught — persistence must never break capture.
 *
 * Storage pressure: `navigator.storage.persist()` is requested once per
 * recording start (best-effort, silent), and sessions older than
 * MAX_RESTORE_AGE MS are silently cleaned on scan.
 */

import type { WebChunkRecord, WebChunkSessionRecord } from "./web-recording-adapter";

// The store's records live in the adapter module; re-exported for the
// provider/browser call sites so they never import the adapter directly.
export type { WebChunkRecord, WebChunkSessionRecord };

export const RECORDING_CHUNK_DB_NAME = "proset-recording-chunks";
export const RECORDING_CHUNK_DB_VERSION = 1;
const CHUNKS_STORE = "chunks";
const SESSIONS_STORE = "sessions";

/** Sessions older than this are silently cleaned on scan, never bannered. */
export const MAX_RESTORE_AGE_MS = 24 * 60 * 60 * 1000;

/** The provider-facing outcome of a restore scan (pure decision below). */
export interface RestorableScanOutcome {
  rootSessionId: string;
  /** Ordered pause-gap continuation segments to stitch after the root. */
  chainSessionIds: string[];
  startedAtMs: number;
  language: string;
  mimeType: string;
}

export interface RestorableDecision {
  restorable: RestorableScanOutcome | null;
  /** Sessions to silently clean (stale, foreign, superseded chains). */
  cleanupIds: string[];
}

// ---- Pure decision logic (unit-testable without IDB) ------------------------

/**
 * Restore decision matrix (Task 6 verification (c)):
 *  - open session + same user + fresh (≤ maxAge) → banner offer;
 *  - different user / stale / non-open → silently cleaned, no banner;
 *  - when several interrupted chains exist, the NEWEST eligible root wins
 *    and every other open session is included in the cleanup list.
 *
 * A "root" is an open session that is not listed as a pause-gap continuation
 * of any other open session; the chain follows the root's
 * `pauseGapSessionIds` (existing sessions only, order preserved).
 */
export function decideRestorableSession(
  sessions: WebChunkSessionRecord[],
  currentUserId: string | null,
  nowMs: number,
  maxAgeMs: number = MAX_RESTORE_AGE_MS,
): RestorableDecision {
  const open = sessions.filter(
    (session) => session && typeof session.sessionId === "string" && session.state === "open",
  );
  const openById = new Map(open.map((session) => [session.sessionId, session]));
  const referenced = new Set<string>();
  for (const session of open) {
    for (const gapId of session.pauseGapSessionIds ?? []) {
      referenced.add(gapId);
    }
  }
  const roots = open.filter((session) => !referenced.has(session.sessionId));
  const eligible = roots.filter((session) => {
    if (session.userId === null || session.userId !== currentUserId) return false;
    const age = nowMs - session.startedAtMs;
    return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
  });

  let best: WebChunkSessionRecord | null = null;
  for (const session of eligible) {
    if (best === null || session.startedAtMs > best.startedAtMs) best = session;
  }

  if (best === null) {
    return { restorable: null, cleanupIds: open.map((session) => session.sessionId) };
  }

  const chainSessionIds = (best.pauseGapSessionIds ?? []).filter((gapId) =>
    openById.has(gapId),
  );
  const chain = new Set([best.sessionId, ...chainSessionIds]);
  return {
    restorable: {
      rootSessionId: best.sessionId,
      chainSessionIds,
      startedAtMs: best.startedAtMs,
      language: best.language,
      mimeType: best.mimeType,
    },
    cleanupIds: open
      .filter((session) => !chain.has(session.sessionId))
      .map((session) => session.sessionId),
  };
}

// ---- Store ----------------------------------------------------------------

export interface WebRecordingChunkStore {
  /** False once the store failed open to memory (banner must be suppressed). */
  isPersisted(): boolean;

  // Sink shape (Adapter → store, fire-and-forget, must never throw):
  appendSession(record: WebChunkSessionRecord): void;
  appendChunk(chunk: WebChunkRecord): void;
  updateSession(sessionId: string, patch: Partial<WebChunkSessionRecord>): void;
  discardSession(sessionId: string): void;

  // Provider flows (awaited):
  getSession(sessionId: string): Promise<WebChunkSessionRecord | null>;
  getChunks(sessionId: string): Promise<WebChunkRecord[]>;
  /** Stitch chunks of the sessions, in the given order, in index order. */
  stitchSessions(
    sessionIds: string[],
  ): Promise<{ blob: Blob; mimeType: string; durationMs: number; sessionIds: string[] } | null>;
  scanForRestorable(
    currentUserId: string | null,
    nowMs: number,
    maxAgeMs?: number,
  ): Promise<RestorableScanOutcome | null>;
  /** Upload success → state "uploaded" + chunk rows deleted. */
  markSessionsUploaded(sessionIds: string[]): Promise<void>;
  /** Upload failed → chunks retained for a future retry; banner suppressed. */
  markSessionsStitched(sessionIds: string[]): Promise<void>;
  /** User discard / stale-foreign cleanup → rows deleted. */
  discardSessionsById(sessionIds: string[]): Promise<void>;
}

// ---- Platform seam (same idiom as lib/web-media-session.ts) ---------------

let platformOsOverride: string | null = null;
let cachedPlatformOs: string | undefined;

function resolvePlatformOs(): string {
  try {
    return require("react-native").Platform.OS;
  } catch {
    // No react-native bundle (node test environment) — treat as non-web; the
    // tests force the web branch with the seam + a fake indexedDB global.
    return "unsupported";
  }
}

function currentPlatformOs(): string {
  if (platformOsOverride !== null) return platformOsOverride;
  if (cachedPlatformOs === undefined) cachedPlatformOs = resolvePlatformOs();
  return cachedPlatformOs;
}

/** Test seam: force the platform-guard branch. Pass null to restore real behavior. */
export function setWebRecordingPersistencePlatformForTesting(os: string | null): void {
  platformOsOverride = os;
}

/**
 * Once per recording start (provider calls it in start()): ask the browser to
 * keep the chunk storage durable under quota pressure. Best-effort and
 * silent — a denial changes nothing except long-term chunk retention.
 */
let storagePersistenceRequested = false;
export function requestWebStoragePersistence(): void {
  if (storagePersistenceRequested) return;
  storagePersistenceRequested = true;
  try {
    if (typeof navigator === "undefined") return;
    const storage = (navigator as Navigator).storage;
    if (!storage || typeof storage.persist !== "function") return;
    storage.persist().catch(() => {});
  } catch {
    // silent — best-effort only
  }
}

class IndexedDbRecordingChunkStore implements WebRecordingChunkStore {
  private db: IDBDatabase | null = null;
  private memoryOnly = false;
  private consecutiveWriteFailures = 0;
  private readonly memoryChunks = new Map<string, WebChunkRecord[]>();
  private readonly memorySessions = new Map<string, WebChunkSessionRecord>();
  /** Per-session write queue — keeps put → state/delete ordering per session. */
  private readonly sessionQueues = new Map<string, Promise<void>>();

  isPersisted(): boolean {
    return !this.memoryOnly;
  }

  static async open(): Promise<IndexedDbRecordingChunkStore> {
    const store = new IndexedDbRecordingChunkStore();
    try {
      store.db = await openDatabase();
    } catch (err) {
      console.warn(
        "[web-recording-persistence] indexedDB unavailable — chunks stay in memory for this page:",
        err,
      );
      store.memoryOnly = true;
    }
    return store;
  }

  // ---------------------------------------------------------------- sink

  appendSession(record: WebChunkSessionRecord): void {
    this.memorySessions.set(record.sessionId, { ...record });
    if (this.memoryOnly) return;
    this.enqueue(record.sessionId, async () => {
      this.assertDurable();
      await this.putValue(SESSIONS_STORE, record);
    });
  }

  appendChunk(chunk: WebChunkRecord): void {
    const list = this.memoryChunks.get(chunk.sessionId) ?? [];
    list.push(chunk);
    this.memoryChunks.set(chunk.sessionId, list);
    if (this.memoryOnly) return;
    this.enqueue(chunk.sessionId, async () => {
      this.assertDurable();
      await this.putValue(CHUNKS_STORE, chunk);
    });
  }

  updateSession(sessionId: string, patch: Partial<WebChunkSessionRecord>): void {
    const current = this.memorySessions.get(sessionId);
    if (current) {
      this.memorySessions.set(sessionId, { ...current, ...patch, updatedAtMs: Date.now() });
    }
    if (this.memoryOnly) return;
    this.enqueue(sessionId, async () => {
      this.assertDurable();
      const existing = await this.getSessionRow(sessionId);
      if (existing) {
        await this.putValue(SESSIONS_STORE, { ...existing, ...patch, updatedAtMs: Date.now() });
      } else {
        const memory = this.memorySessions.get(sessionId);
        if (memory) {
          await this.putValue(SESSIONS_STORE, { ...memory, ...patch, updatedAtMs: Date.now() });
        }
      }
    });
  }

  discardSession(sessionId: string): void {
    const record = this.memorySessions.get(sessionId);
    if (record) {
      record.state = "discarded";
      record.updatedAtMs = Date.now();
      this.memoryChunks.delete(sessionId);
    }
    if (this.memoryOnly) return;
    this.enqueue(sessionId, async () => {
      this.assertDurable();
      await this.applySessionState(sessionId, "discarded", true, false);
    });
  }

  // ---------------------------------------------------------- provider API

  async getSession(sessionId: string): Promise<WebChunkSessionRecord | null> {
    const memory = this.memorySessions.get(sessionId);
    if (memory) return { ...memory };
    if (this.memoryOnly) return null;
    try {
      const row = await this.getSessionRow(sessionId);
      return row ? { ...row } : null;
    } catch (err) {
      console.warn("[web-recording-persistence] session read failed:", err);
      return null;
    }
  }

  async getChunks(sessionId: string): Promise<WebChunkRecord[]> {
    const memory = this.memoryChunks.get(sessionId);
    if (memory) return [...memory].sort((a, b) => a.index - b.index);
    if (this.memoryOnly) return [];
    try {
      const all = await this.getAllChunks();
      return all
        .filter((chunk) => chunk.sessionId === sessionId)
        .sort((a, b) => a.index - b.index);
    } catch (err) {
      console.warn("[web-recording-persistence] chunk read failed:", err);
      return [];
    }
  }

  async stitchSessions(
    sessionIds: string[],
  ): Promise<{ blob: Blob; mimeType: string; durationMs: number; sessionIds: string[] } | null> {
    await this.drainWrites(sessionIds);
    const collected: WebChunkRecord[] = [];
    for (const sessionId of sessionIds) {
      collected.push(...(await this.getChunks(sessionId)));
    }
    if (collected.length === 0) return null;
    const mimeType = collected[0].mimeType;
    // Never stitch across container formats (plan Risk 4): filter to chunks
    // that agree with the chain's first mimeType.
    const compatible = mimeType ? collected.filter((chunk) => chunk.mimeType === mimeType) : collected;
    if (compatible.length !== collected.length) {
      console.warn(
        "[web-recording-persistence] dropping chain chunks with mismatched mimeType:",
        collected.length - compatible.length,
      );
    }
    if (compatible.length === 0) return null;
    const parts = compatible.map((chunk) => chunk.blob);
    const blob = mimeType ? new Blob(parts, { type: mimeType }) : new Blob(parts);
    const first = compatible[0];
    const last = compatible[compatible.length - 1];
    const durationMs = compatible.length > 1 ? last.wallMs - first.wallMs : 0;
    return { blob, mimeType, durationMs, sessionIds: [...sessionIds] };
  }

  async scanForRestorable(
    currentUserId: string | null,
    nowMs: number,
    maxAgeMs: number = MAX_RESTORE_AGE_MS,
  ): Promise<RestorableScanOutcome | null> {
    const outcome = decideRestorableSession(await this.listAllSessions(), currentUserId, nowMs, maxAgeMs);
    if (outcome.cleanupIds.length > 0) {
      // Stale or foreign sessions: silently cleaned, no banner (locked rules).
      try {
        await this.discardSessionsById(outcome.cleanupIds);
      } catch (err) {
        console.warn("[web-recording-persistence] cleanup write failed:", err);
      }
    }
    return outcome.restorable;
  }

  async markSessionsUploaded(sessionIds: string[]): Promise<void> {
    await this.drainWrites(sessionIds);
    for (const sessionId of sessionIds) {
      await this.setState(sessionId, "uploaded", true, "session upload mark failed");
    }
  }

  async markSessionsStitched(sessionIds: string[]): Promise<void> {
    await this.drainWrites(sessionIds);
    for (const sessionId of sessionIds) {
      await this.setState(sessionId, "stitched", false, "session stitched mark failed");
    }
  }

  async discardSessionsById(sessionIds: string[]): Promise<void> {
    await this.drainWrites(sessionIds);
    for (const sessionId of sessionIds) {
      await this.setState(sessionId, "discarded", true, "session discard failed");
    }
  }

  // ------------------------------------------------------------- internals

  private assertDurable(): void {
    if (!this.db) throw new Error("no indexedDB handle");
  }

  private enqueue(sessionId: string, operation: () => Promise<void>): void {
    const previous = this.sessionQueues.get(sessionId) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (this.memoryOnly) return;
      try {
        await operation();
        this.consecutiveWriteFailures = 0;
      } catch (err) {
        this.onWriteFailure(err);
      }
    });
    this.sessionQueues.set(sessionId, next);
  }

  private onWriteFailure(err: unknown): void {
    this.consecutiveWriteFailures += 1;
    console.warn(
      `[web-recording-persistence] indexedDB write failed (${this.consecutiveWriteFailures}):`,
      err,
    );
    if (this.consecutiveWriteFailures >= 2) {
      // Locked rule: a write throwing twice consecutively fails open to
      // memory — capture keeps working in-session, the banner is suppressed.
      this.memoryOnly = true;
      console.warn(
        "[web-recording-persistence] failing open to in-memory chunks for the rest of this page",
      );
    }
  }

  private async putValue(storeName: typeof CHUNKS_STORE | typeof SESSIONS_STORE, value: unknown): Promise<void> {
    const db = this.db;
    if (!db) throw new Error("no indexedDB handle");
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(value as never);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("put failed"));
        tx.onabort = () => reject(tx.error ?? new Error("put aborted"));
      } catch (err) {
        reject(err);
      }
    });
  }

  private async getSessionRow(sessionId: string): Promise<WebChunkSessionRecord | null> {
    const db = this.db;
    if (!db) throw new Error("no indexedDB handle");
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(SESSIONS_STORE, "readonly");
        const request = tx.objectStore(SESSIONS_STORE).get(sessionId);
        request.onsuccess = () => resolve((request.result as WebChunkSessionRecord | undefined) ?? null);
        request.onerror = () => reject(request.error ?? new Error("session get failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  private async getAllRows<T>(storeName: typeof CHUNKS_STORE | typeof SESSIONS_STORE): Promise<T[]> {
    const db = this.db;
    if (!db) throw new Error("no indexedDB handle");
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(storeName, "readonly");
        const request = tx.objectStore(storeName).getAll();
        request.onsuccess = () => resolve((request.result ?? []) as T[]);
        request.onerror = () => reject(request.error ?? new Error("getAll failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  private async getAllChunks(): Promise<WebChunkRecord[]> {
    return this.getAllRows<WebChunkRecord>(CHUNKS_STORE);
  }

  private async listAllSessions(): Promise<WebChunkSessionRecord[]> {
    if (this.memoryOnly) return [...this.memorySessions.values()];
    let persisted: WebChunkSessionRecord[] = [];
    try {
      persisted = await this.getAllRows<WebChunkSessionRecord>(SESSIONS_STORE);
    } catch (err) {
      console.warn("[web-recording-persistence] session list read failed:", err);
    }
    const merged = new Map(persisted.map((record) => [record.sessionId, record]));
    // Live in-page records win — they are the freshest possible state.
    for (const [sessionId, record] of this.memorySessions) {
      merged.set(sessionId, record);
    }
    return [...merged.values()];
  }

  private async drainWrites(sessionIds: string[]): Promise<void> {
    const pending = sessionIds
      .map((sessionId) => this.sessionQueues.get(sessionId))
      .filter((promise): promise is Promise<void> => promise !== undefined);
    await Promise.all(pending.map((promise) => promise.catch(() => {})));
  }

  private async setState(
    sessionId: string,
    state: WebChunkSessionRecord["state"],
    deleteChunks: boolean,
    label: string,
  ): Promise<void> {
    const record = this.memorySessions.get(sessionId);
    if (record) {
      record.state = state;
      record.updatedAtMs = Date.now();
      if (deleteChunks) this.memoryChunks.delete(sessionId);
    }
    if (this.memoryOnly) return;
    try {
      await this.applySessionState(sessionId, state, deleteChunks, true);
    } catch (err) {
      console.warn(`[web-recording-persistence] ${label}:`, err);
    }
  }

  private async applySessionState(
    sessionId: string,
    state: WebChunkSessionRecord["state"],
    deleteChunks: boolean,
    allowMemoryFallback: boolean,
  ): Promise<void> {
    this.assertDurable();
    const db = this.db;
    if (!db) throw new Error("no indexedDB handle");
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction([SESSIONS_STORE, CHUNKS_STORE], "readwrite");
        const sessionStore = tx.objectStore(SESSIONS_STORE);
        const chunkStore = tx.objectStore(CHUNKS_STORE);
        const getRequest = sessionStore.get(sessionId);
        getRequest.onsuccess = () => {
          const row = getRequest.result as WebChunkSessionRecord | undefined;
          const nextRow = row ?? (allowMemoryFallback ? this.memorySessions.get(sessionId) : undefined);
          if (nextRow) {
            sessionStore.put({ ...nextRow, state, updatedAtMs: Date.now() });
          }
          if (deleteChunks) {
            const getAllRequest = chunkStore.getAll();
            getAllRequest.onsuccess = () => {
              const rows = (getAllRequest.result ?? []) as WebChunkRecord[];
              for (const rowChunk of rows) {
                if (rowChunk.sessionId === sessionId) {
                  chunkStore.delete([sessionId, rowChunk.index]);
                }
              }
            };
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("session state transaction failed"));
        tx.onabort = () => reject(tx.error ?? new Error("session state transaction aborted"));
      } catch (err) {
        reject(err);
      }
    });
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(RECORDING_CHUNK_DB_NAME, RECORDING_CHUNK_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
          db.createObjectStore(CHUNKS_STORE, { keyPath: ["sessionId", "index"] });
        }
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          db.createObjectStore(SESSIONS_STORE, { keyPath: "sessionId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("indexedDB open failed"));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Open (and cache-free) the chunk store. Returns null when the platform is
 * not web or `indexedDB` is unavailable — the adapter then records chunks
 * in-memory only and the restore flow is suppressed for that page.
 */
export async function openWebRecordingChunkStore(): Promise<WebRecordingChunkStore | null> {
  if (currentPlatformOs() !== "web") return null;
  try {
    if (typeof indexedDB === "undefined") return null;
  } catch {
    return null;
  }
  const store = await IndexedDbRecordingChunkStore.open();
  return store;
}
