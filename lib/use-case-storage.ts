import AsyncStorage from "@react-native-async-storage/async-storage";
import type { UseCaseCard } from "./use-cases";

const STATE_KEY_PREFIX = "useCases:state:v2";

export type UseCaseReturn = {
  id: string;
  useCaseId: string;
  recordingId: string;
  typeKey: string;
  titleKey: string;
  dueAt: string;
  mode: "read" | "retake";
};

export type RecordingUseCaseLink = {
  useCaseId: string;
  /** The destination actually chosen; differs when a free fallback was used. */
  typeKey: string;
  /** Whether the question is still part of the conversion context. */
  promptEnabled?: boolean;
};

type UseCaseState = {
  introSeen: boolean;
  pinned: string[];
  dismissals: Record<string, number>;
  returns: UseCaseReturn[];
  links: Record<string, RecordingUseCaseLink>;
};

function freshState(): UseCaseState {
  return {
    introSeen: false,
    pinned: [],
    dismissals: {},
    returns: [],
    links: {},
  };
}

function cloneState(state: UseCaseState): UseCaseState {
  return {
    introSeen: state.introSeen === true,
    pinned: [...state.pinned],
    dismissals: { ...state.dismissals },
    returns: state.returns.map((entry) => ({ ...entry })),
    links: Object.fromEntries(
      Object.entries(state.links).map(([id, link]) => [id, { ...link }]),
    ),
  };
}

// Device-local state is account-scoped so one signed-in user's prompt choices,
// pins, and Returns never surface under another account.
let activeScope = "guest";

export function setUseCaseStorageScope(userId?: string | null): void {
  activeScope = userId && userId.trim() ? userId.trim() : "guest";
}

function stateKey(): string {
  return `${STATE_KEY_PREFIX}:${activeScope}`;
}

function normalizeState(parsed: Partial<UseCaseState> | null | undefined): UseCaseState {
  const source = parsed ?? {};
  return {
    introSeen: source.introSeen === true,
    pinned: Array.isArray(source.pinned)
      ? source.pinned.filter((id) => typeof id === "string")
      : [],
    dismissals:
      source.dismissals && typeof source.dismissals === "object"
        ? { ...source.dismissals }
        : {},
    returns: Array.isArray(source.returns) ? source.returns.map((entry) => ({ ...entry })) : [],
    links:
      source.links && typeof source.links === "object"
        ? Object.fromEntries(
            Object.entries(source.links).map(([id, link]) => [id, { ...link }]),
          )
        : {},
  };
}

async function readState(key: string): Promise<UseCaseState> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return freshState();
    return normalizeState(JSON.parse(raw) as Partial<UseCaseState>);
  } catch {
    return freshState();
  }
}

async function writeState(key: string, state: UseCaseState): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Device-local convenience state must never block the recording flow.
  }
}

// Serialize read-modify-write mutations. Without this queue, a pin and a
// dismissal performed in the same tick can overwrite each other.
let mutationQueue: Promise<unknown> = Promise.resolve();

function mutate(fn: (state: UseCaseState) => void): Promise<UseCaseState> {
  const key = stateKey();
  const run = mutationQueue.then(async () => {
    const state = await readState(key);
    fn(state);
    await writeState(key, state);
    return cloneState(state);
  });
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function getUseCaseIntroSeen(): Promise<boolean> {
  return (await readState(stateKey())).introSeen;
}

export async function markUseCaseIntroSeen(): Promise<void> {
  await mutate((state) => {
    state.introSeen = true;
  });
}

export async function getPinnedUseCaseIds(): Promise<string[]> {
  return [...(await readState(stateKey())).pinned];
}

export async function setUseCasePinned(id: string, pinned: boolean): Promise<string[]> {
  const state = await mutate((current) => {
    const without = current.pinned.filter((entry) => entry !== id);
    current.pinned = pinned ? [...without, id].slice(-3) : without;
  });
  return [...state.pinned];
}

export async function getUseCaseDismissals(): Promise<Record<string, number>> {
  return { ...(await readState(stateKey())).dismissals };
}

export async function dismissUseCaseCard(id: string): Promise<void> {
  await mutate((state) => {
    state.dismissals[id] = (state.dismissals[id] || 0) + 1;
  });
}

export function buildUseCaseReturn(
  card: UseCaseCard,
  recordingId: string,
  typeKey: string,
  now = new Date(),
): UseCaseReturn | null {
  if (!card.revisit) return null;
  const due = new Date(now);
  due.setDate(due.getDate() + card.revisit.days);
  return {
    id: `${card.id}:${recordingId}`,
    useCaseId: card.id,
    recordingId,
    typeKey,
    titleKey: card.titleKey,
    dueAt: due.toISOString(),
    mode: card.revisit.mode,
  };
}

export async function addUseCaseReturn(
  card: UseCaseCard,
  recordingId: string,
  typeKey: string,
  now = new Date(),
): Promise<UseCaseReturn | null> {
  const entry = buildUseCaseReturn(card, recordingId, typeKey, now);
  if (!entry) return null;
  await mutate((state) => {
    state.returns = [...state.returns.filter((item) => item.id !== entry.id), entry];
  });
  return entry;
}

export async function getUseCaseReturns(): Promise<UseCaseReturn[]> {
  return (await readState(stateKey())).returns.map((entry) => ({ ...entry }));
}

export async function getDueUseCaseReturns(now = new Date()): Promise<UseCaseReturn[]> {
  const stamp = now.getTime();
  const state = await readState(stateKey());
  return state.returns
    .filter((entry) => {
      const due = Date.parse(entry.dueAt);
      return Number.isFinite(due) && due <= stamp;
    })
    .map((entry) => ({ ...entry }));
}

export async function removeUseCaseReturn(id: string): Promise<void> {
  await mutate((state) => {
    state.returns = state.returns.filter((entry) => entry.id !== id);
  });
}

export async function snoozeUseCaseReturn(id: string, days = 1): Promise<void> {
  await mutate((state) => {
    state.returns = state.returns.map((entry) => {
      if (entry.id !== id) return entry;
      const due = new Date();
      due.setDate(due.getDate() + days);
      return { ...entry, dueAt: due.toISOString() };
    });
  });
}

export async function setRecordingUseCaseLink(
  recordingId: string,
  link: RecordingUseCaseLink,
): Promise<void> {
  await mutate((state) => {
    state.links[recordingId] = link;
  });
}

export async function getRecordingUseCaseLink(
  recordingId: string,
): Promise<RecordingUseCaseLink | null> {
  const state = await readState(stateKey());
  const link = state.links[recordingId];
  return link ? { ...link } : null;
}

export async function clearRecordingUseCaseLink(recordingId: string): Promise<void> {
  await mutate((state) => {
    delete state.links[recordingId];
  });
}

export async function removeUseCaseDataForRecording(
  recordingId: string,
  userId?: string | null,
): Promise<void> {
  if (userId) setUseCaseStorageScope(userId);
  await mutate((state) => {
    delete state.links[recordingId];
    state.returns = state.returns.filter((entry) => entry.recordingId !== recordingId);
  });
}

/** Remove one account's local use-case state after account deletion. */
export async function clearUseCaseStorage(userId: string): Promise<void> {
  if (!userId) return;
  const key = `${STATE_KEY_PREFIX}:${userId}`;
  try {
    // Wait for any already-queued writes for this account so they cannot
    // recreate the key after it is removed.
    await mutationQueue;
    await AsyncStorage.removeItem(key);
  } catch {
    // Convenience state only.
  }
}
