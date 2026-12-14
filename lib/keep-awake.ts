import { useEffect } from "react";
import { Platform } from "react-native";
import {
  activateKeepAwake,
  deactivateKeepAwake,
} from "@sayem314/react-native-keep-awake";

/**
 * Keeps the screen on while `active` is true, so a user reading a script does
 * not lose it to the screen timeout.
 *
 * Android and iOS: the library sets the system keep-screen-on flag and
 * disables the idle timer, and releases both on cleanup.
 *
 * Web: the library's web entry file is an empty stub (every function does
 * nothing), so this uses the browser's own Screen Wake Lock instead. A browser
 * releases the lock when the tab is hidden, so it is requested again when the
 * tab becomes visible. Browsers without the Wake Lock API get no keep-awake
 * on web; nothing else is affected.
 */
export function useKeepScreenAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;

    if (Platform.OS !== "web") {
      activateKeepAwake();
      return () => {
        deactivateKeepAwake();
      };
    }

    const wakeLock = navigator.wakeLock;
    if (!wakeLock) return;

    let sentinel: WakeLockSentinel | null = null;
    let finished = false;

    const request = async () => {
      if (finished || sentinel || document.visibilityState !== "visible") return;
      try {
        const held = await wakeLock.request("screen");
        if (finished) {
          // The panel closed while the browser was still granting the lock.
          await held.release();
          return;
        }
        sentinel = held;
        held.addEventListener("release", () => {
          if (sentinel === held) sentinel = null;
        });
      } catch {
        // The browser refused (for example a low battery state). Reading
        // still works; only the keep-awake is lost.
        sentinel = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void request();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void request();

    return () => {
      finished = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [active]);
}
