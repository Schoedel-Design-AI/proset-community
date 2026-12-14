// lib/web-media-session (recording-persistence plan, Task 4): the platform
// guard must short-circuit BEFORE navigator access, publishing must set
// metadata + playbackState, pause publishes the paused state, clear resets
// both, and native never touches the fake navigator. react-native cannot
// load under node --test, so the module resolves it lazily and the tests
// force the guard branch with setPlatformOsForTesting().
import assert from "node:assert/strict";
import test from "node:test";

import type { RecordingNotificationCopy } from "../../lib/recording-foreground-service";
import {
  clearRecordingSession,
  publishPausedSession,
  publishRecordingSession,
  setPlatformOsForTesting,
} from "../../lib/web-media-session";

interface FakeMediaSessionState {
  metadata: unknown;
  playbackState: string | undefined;
}

const copy = (body: string): RecordingNotificationCopy => ({
  title: "Recording",
  body,
  channelName: "notification",
});

function installFakeWebNavigator() {
  const state: FakeMediaSessionState = {
    metadata: undefined,
    playbackState: undefined,
  };
  const fakeNavigator = { mediaSession: state };
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousMediaMetadata = Object.getOwnPropertyDescriptor(globalThis, "MediaMetadata");

  Object.defineProperty(globalThis, "navigator", { configurable: true, value: fakeNavigator });
  Object.defineProperty(globalThis, "MediaMetadata", {
    configurable: true,
    value: class FakeMediaMetadata {
      title: string;
      artist: string;
      album: string;
      constructor(init: { title: string; artist: string; album: string }) {
        this.title = init.title;
        this.artist = init.artist;
        this.album = init.album;
      }
    },
  });

  return {
    state,
    restore() {
      if (previousNavigator) {
        Object.defineProperty(globalThis, "navigator", previousNavigator);
      } else {
        Reflect.deleteProperty(globalThis, "navigator");
      }
      if (previousMediaMetadata) {
        Object.defineProperty(globalThis, "MediaMetadata", previousMediaMetadata);
      } else {
        Reflect.deleteProperty(globalThis, "MediaMetadata");
      }
    },
  };
}

test("publishRecordingSession sets MediaMetadata and playbackState 'playing'", () => {
  setPlatformOsForTesting("web");
  const { state, restore } = installFakeWebNavigator();
  try {
    publishRecordingSession(copy("00:05"));
    assert.equal(state.playbackState, "playing");
    const meta = state.metadata as { title: string; artist: string; album: string };
    assert.ok(meta, "metadata must be set");
    assert.equal(meta.title, "Recording");
    assert.equal(meta.artist, "Proset Notes");
    assert.equal(meta.album, "00:05");
    // Real browsers would receive an actual MediaMetadata instance, not a
    // plain object — assert against the injected constructor.
    assert.ok(state.metadata instanceof (globalThis as any).MediaMetadata);
  } finally {
    setPlatformOsForTesting(null);
    restore();
  }
});

test("publishPausedSession sets MediaMetadata and playbackState 'paused'", () => {
  setPlatformOsForTesting("web");
  const { state, restore } = installFakeWebNavigator();
  try {
    publishPausedSession(copy("00:10"));
    assert.equal(state.playbackState, "paused");
    const meta = state.metadata as { title: string; artist: string; album: string };
    assert.equal(meta.album, "00:10");
  } finally {
    setPlatformOsForTesting(null);
    restore();
  }
});

test("clearRecordingSession resets metadata to null and playbackState 'none'", () => {
  setPlatformOsForTesting("web");
  const { state, restore } = installFakeWebNavigator();
  try {
    publishRecordingSession(copy("00:05"));
    assert.equal(state.playbackState, "playing");
    clearRecordingSession();
    assert.equal(state.metadata, null);
    assert.equal(state.playbackState, "none");
  } finally {
    setPlatformOsForTesting(null);
    restore();
  }
});

test("native platform short-circuits BEFORE navigator access — no-op, no touch", () => {
  setPlatformOsForTesting("android");
  const { state, restore } = installFakeWebNavigator();
  try {
    publishRecordingSession(copy("00:05"));
    publishPausedSession(copy("00:10"));
    clearRecordingSession();
    // Untouched: the guard ran before any navigator property was read or written.
    assert.equal(state.metadata, undefined);
    assert.equal(state.playbackState, undefined);
  } finally {
    setPlatformOsForTesting(null);
    restore();
  }
});

test("web platform without navigator or without mediaSession stays silent", () => {
  setPlatformOsForTesting("web");
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  assert.doesNotThrow(() => {
    try {
      Reflect.deleteProperty(globalThis, "navigator");
      publishRecordingSession(copy("00:05"));
      Reflect.defineProperty(globalThis, "navigator", previousNavigator ?? { configurable: true, value: undefined });
      publishRecordingSession(copy("00:06"));
      publishPausedSession(copy("00:07"));
      clearRecordingSession();
    } finally {
      if (previousNavigator) {
        Reflect.defineProperty(globalThis, "navigator", previousNavigator);
      }
    }
  });
});

test("a throwing mediaSession must not crash the recording path", () => {
  setPlatformOsForTesting("web");
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const throwingSession: Record<string, unknown> = {};
  Object.defineProperty(throwingSession, "metadata", {
    set() {
      throw new Error("insecure context");
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaSession: throwingSession },
  });
  try {
    assert.doesNotThrow(() => publishRecordingSession(copy("00:05")));
    assert.doesNotThrow(() => clearRecordingSession());
  } finally {
    if (previousNavigator) {
      Object.defineProperty(globalThis, "navigator", previousNavigator);
    }
    setPlatformOsForTesting(null);
  }
});
