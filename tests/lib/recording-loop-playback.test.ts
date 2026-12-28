import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

import {
  LOOP_PLAYBACK_KEY_PREFIX,
  loopPlaybackStorageKey,
  parseLoopPlaybackPreference,
  serializeLoopPlaybackPreference,
} from "../../shared/recording-loop-playback";

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

// The CE override only exists in the main tree; the CE export does not ship
// scripts/ce-export, so gate it the way other parity tests do.
const RECORDING_SCREENS = [
  "app/recording/[id].tsx",
  "scripts/ce-export/overrides/app/recording/[id].tsx",
].filter((file) => existsSync(file));

function read(path: string): string {
  return readFileSync(path, "utf8");
}

test("loop preference storage keys are account-scoped and parse strictly", () => {
  assert.ok(loopPlaybackStorageKey("rec1", "user-a").startsWith(LOOP_PLAYBACK_KEY_PREFIX));
  assert.notEqual(
    loopPlaybackStorageKey("rec1", "user-a"),
    loopPlaybackStorageKey("rec1", "user-b"),
    "two accounts on one device must not share a loop preference",
  );
  assert.equal(loopPlaybackStorageKey("rec1", null), loopPlaybackStorageKey("rec1", "local"));
  assert.equal(parseLoopPlaybackPreference("1"), true);
  assert.equal(parseLoopPlaybackPreference("0"), false);
  assert.equal(parseLoopPlaybackPreference(null), false);
  assert.equal(parseLoopPlaybackPreference("true"), false);
  assert.equal(serializeLoopPlaybackPreference(true), "1");
  assert.equal(serializeLoopPlaybackPreference(false), "0");
});

test("both recording screens use the shared loop hook and accessible switch control", () => {
  for (const file of RECORDING_SCREENS) {
    const source = read(file);
    assert.match(source, /import \{ useRecordingLoopPlayback \} from "@\/lib\/recording-loop-playback";/);
    assert.match(source, /useRecordingLoopPlayback\(id, user\?\.id\)/);
    assert.match(source, /await waitForHydration\(\);/);
    assert.match(source, /const loopToggleDisabled = !hasPlayableAudio \|\| isAudioPreparing;/);
    assert.match(source, /onPress=\{handleToggleLoopPlayback\}/);
    assert.match(source, /disabled=\{loopToggleDisabled\}/);
    assert.match(source, /testID="loop-button"/);
    assert.match(source, /accessibilityRole="switch"/);
    assert.match(source, /accessibilityState=\{\{ checked: loopPlayback, disabled: loopToggleDisabled \}\}/);
    assert.match(source, /aria-checked=\{loopPlayback\}/);
    assert.match(source, /aria-disabled=\{loopToggleDisabled\}/);
    assert.match(source, /accessibilityHint=\{t\("a11y\.loopPlaybackHint"\)\}/);
    assert.match(source, /<Feather name="repeat" size=\{16\}/);
    assert.match(source, /playerActionBtnActive/);
    assert.ok(
      !source.includes("LOOP_PLAYBACK_KEY_PREFIX"),
      `${file}: storage key logic must live in the shared hook, not the screen`,
    );
  }
});

test("the recordings context deletes the loop preference with the recording", () => {
  const source = read("lib/recordings-context.tsx");
  assert.match(source, /import \{ loopPlaybackStorageKey \} from "@shared\/recording-loop-playback";/);
  assert.match(
    source,
    /AsyncStorage\.removeItem\(loopPlaybackStorageKey\(id, user\?\.id\)\)\.catch\(\(\) => \{\}\);/,
  );
});

test("loop accessibility strings exist in both dictionaries", () => {
  const source = read("lib/i18n.tsx");
  for (const key of ["a11y.loopPlayback", "a11y.loopPlaybackHint"]) {
    const values = source
      .split(`"${key}": "`)
      .slice(1)
      .map((chunk) => chunk.slice(0, chunk.indexOf('",')));
    assert.equal(values.length, 2, `${key} must be defined once per dictionary`);
    assert.notEqual(values[0], values[1], `${key} must be translated, not copied`);
    for (const value of values) {
      assert.ok(value.length > 0, `${key} must not be empty`);
    }
  }
});

test("the repeat icon is shimmed for the web build", () => {
  const shim = read("lib/Feather.web.tsx");
  assert.match(shim, /"repeat": `/, "lib/Feather.web.tsx must carry the repeat icon");
});

test("audio wrapper loops natively and handles pause/unload races", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proset-audio-loop-"));
  try {
    const bundleFor = async (platform: "web" | "android") => {
      writeFileSync(join(dir, `rn-${platform}.js`), `export const Platform = { OS: "${platform}" };\n`);
      writeFileSync(
        join(dir, "query-client.js"),
        `export const authFetch = async () => { throw new Error("unexpected fetch"); };\nexport const getAuthHeaders = () => ({});\n`,
      );
      writeFileSync(join(dir, "i18n.js"), `export const getCurrentLanguage = () => "en";\n`);
      writeFileSync(join(dir, "nitro-sound.js"), `export const createSound = () => globalThis.__makeFakeSound();\n`);
      writeFileSync(join(dir, "file-access.js"), `export const Dirs = { DocumentDir: "/tmp" };\n`);
      const out = join(dir, `audio-${platform}.cjs`);
      await build({
        entryPoints: [join(ROOT, "lib/audio.ts")],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: out,
        logLevel: "silent",
        plugins: [
          {
            name: "stubs",
            setup(b) {
              b.onResolve({ filter: /^react-native$/ }, () => ({ path: join(dir, `rn-${platform}.js`) }));
              b.onResolve({ filter: /^react-native-nitro-sound$/ }, () => ({ path: join(dir, "nitro-sound.js") }));
              b.onResolve({ filter: /^react-native-file-access$/ }, () => ({ path: join(dir, "file-access.js") }));
              b.onResolve({ filter: /^\.\/query-client$/ }, () => ({ path: join(dir, "query-client.js") }));
              b.onResolve({ filter: /^\.\/i18n$/ }, () => ({ path: join(dir, "i18n.js") }));
            },
          },
        ],
      });
      return out;
    };

    // --- Web: HTMLAudioElement.loop mirrors the requested state ---
    const webBundle = await bundleFor("web");
    const webInstances: any[] = [];
    (globalThis as any).Audio = class FakeAudio {
      loop = false;
      paused = true;
      preload = "";
      currentTime = 0;
      duration = 2;
      constructor(public src: string) {
        webInstances.push(this);
      }
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    };
    const web = require(webBundle);
    const { sound: webSound } = await web.Audio.Sound.createAsync(
      { uri: "data:audio/mp3;base64,AAAA" },
      { shouldPlay: true, loop: true },
      () => {},
    );
    assert.equal(webInstances[0].loop, true, "web sound must start looping");
    await webSound.setLoopAsync(false);
    assert.equal(webInstances[0].loop, false, "setLoopAsync(false) must clear the element loop");
    await webSound.setLoopAsync(true);
    assert.equal(webInstances[0].loop, true, "setLoopAsync(true) must set the element loop");
    await webSound.unloadAsync();
    assert.equal(webInstances[0].paused, true, "unloadAsync must pause web playback");

    // --- Native: nitro-sound setLooping is used, no JS restart ---
    const nativeBundle = await bundleFor("android");
    const makeFakeSound = () => {
      let resolveStart: (() => void) | null = null;
      let startDeferred = false;
      return {
        looping: false,
        endListener: null as null | ((e: any) => void),
        activePlayListener: false,
        startPlayerCalls: 0,
        stopPlayerCalls: 0,
        pausePlayerCalls: 0,
        setLoopingCalls: [] as boolean[],
        setLooping(v: boolean) {
          this.looping = v;
          this.setLoopingCalls.push(v);
        },
        addPlaybackEndListener(cb: (e: any) => void) {
          this.endListener = cb;
        },
        removePlaybackEndListener() {
          this.endListener = null;
        },
        addPlayBackListener() {
          this.activePlayListener = true;
        },
        removePlayBackListener() {
          this.activePlayListener = false;
        },
        async startPlayer() {
          this.startPlayerCalls += 1;
          if (startDeferred) {
            await new Promise<void>((resolve) => {
              resolveStart = resolve;
            });
          }
          return "ok";
        },
        async stopPlayer() {
          this.stopPlayerCalls += 1;
          return "ok";
        },
        async pausePlayer() {
          this.pausePlayerCalls += 1;
          return "ok";
        },
        async resumePlayer() {
          return "ok";
        },
        async seekToPlayer() {
          return "ok";
        },
        setDeferred(v: boolean) {
          startDeferred = v;
          resolveStart = null;
        },
        releaseStart() {
          resolveStart?.();
          resolveStart = null;
        },
      };
    };
    let fakeSound: ReturnType<typeof makeFakeSound>;
    (globalThis as any).__makeFakeSound = () => {
      fakeSound = makeFakeSound();
      return fakeSound;
    };
    const native = require(nativeBundle);
    const statuses: any[] = [];
    const { sound: nativeSound } = await native.Audio.Sound.createAsync(
      { uri: "file:///tmp/test.m4a" },
      { shouldPlay: false, loop: true },
      (s: any) => statuses.push(s),
    );
    assert.equal(fakeSound!.looping, true, "native sound must set native looping on creation");
    await nativeSound.setLoopAsync(false);
    assert.equal(fakeSound!.looping, false, "setLoopAsync must update native looping");
    await nativeSound.playAsync();
    assert.equal(fakeSound!.startPlayerCalls, 1);
    assert.equal(fakeSound!.activePlayListener, true);
    fakeSound!.endListener?.({ currentPosition: 2000, duration: 2000 });
    assert.equal(statuses.some((s) => s.didJustFinish === true), true, "non-looping finish must report didJustFinish");
    assert.equal(fakeSound!.startPlayerCalls, 1, "finish must not restart the player in JS");
    await nativeSound.unloadAsync();

    // Pause while startPlayer is in flight: the newly started player is paused.
    (globalThis as any).__makeFakeSound();
    const { sound: pauseSound } = await native.Audio.Sound.createAsync(
      { uri: "file:///tmp/test.m4a" },
      { shouldPlay: false },
      () => {},
    );
    fakeSound!.setDeferred(true);
    const playPromise = pauseSound.playAsync();
    await new Promise((r) => setTimeout(r, 0));
    await pauseSound.pauseAsync();
    fakeSound!.releaseStart();
    await playPromise;
    assert.equal(fakeSound!.pausePlayerCalls >= 2, true, "pause during start must pause the newly started player");
    assert.equal((await pauseSound.getStatusAsync()).isPlaying, false);
    await pauseSound.unloadAsync();

    // Unload while startPlayer is in flight: stop the player it created.
    (globalThis as any).__makeFakeSound();
    const { sound: unloadSound } = await native.Audio.Sound.createAsync(
      { uri: "file:///tmp/test.m4a" },
      { shouldPlay: false },
      () => {},
    );
    fakeSound!.setDeferred(true);
    const racingPlay = unloadSound.playAsync();
    await new Promise((r) => setTimeout(r, 0));
    await unloadSound.unloadAsync();
    fakeSound!.releaseStart();
    await racingPlay;
    assert.equal(fakeSound!.stopPlayerCalls >= 2, true, "unload race must stop the newly created player");
    assert.equal(fakeSound!.activePlayListener, false, "unload race must not add a playback listener");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("patched nitro-sound exposes native looping on Android and iOS", () => {
  const patchPath = "patches/react-native-nitro-sound+0.2.15.patch";
  if (!existsSync(patchPath)) return; // CE export does not ship patches
  const patch = read(patchPath);
  assert.match(patch, /setLooping\(looping: Boolean\): Unit/, "Android spec must expose setLooping");
  assert.match(patch, /isLooping = looping/, "Android MediaPlayer must apply native looping");
  assert.match(patch, /numberOfLoops = self\.looping \? -1 : 0/, "iOS AVAudioPlayer must apply native looping");
  assert.match(patch, /func setLooping\(looping: Bool\)/, "iOS must expose setLooping");
  assert.ok(!patch.includes("android/build/"), "patch must not contain build artifacts");
});
