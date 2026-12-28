import { useCallback, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "@/lib/haptics";
import {
  loopPlaybackStorageKey,
  parseLoopPlaybackPreference,
  serializeLoopPlaybackPreference,
} from "@shared/recording-loop-playback";

/**
 * Per-recording loop-playback preference for the recording detail player.
 *
 * - Account-scoped and stored on this device only.
 * - Hydration is exposed as a promise so playAudio can wait for the saved
 *   preference before creating a sound (avoiding the short-recording race).
 * - A toggle before hydration finishes wins over the stored value.
 */
export function useRecordingLoopPlayback(
  recordingId: string | undefined | null,
  userId?: string | null,
) {
  const [loopPlayback, setLoopPlayback] = useState(false);
  const loopPlaybackRef = useRef(false);
  const loopTouchedRef = useRef(false);
  const hydrationRef = useRef<Promise<void>>(Promise.resolve());

  const key = recordingId ? loopPlaybackStorageKey(recordingId, userId) : null;

  useEffect(() => {
    let cancelled = false;
    loopPlaybackRef.current = false;
    loopTouchedRef.current = false;
    setLoopPlayback(false);
    if (!key) {
      hydrationRef.current = Promise.resolve();
      return;
    }
    hydrationRef.current = AsyncStorage.getItem(key)
      .then((stored) => {
        if (cancelled || loopTouchedRef.current) return;
        const enabled = parseLoopPlaybackPreference(stored);
        loopPlaybackRef.current = enabled;
        setLoopPlayback(enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);

  const toggleLoopPlayback = useCallback(() => {
    const next = !loopPlaybackRef.current;
    loopTouchedRef.current = true;
    loopPlaybackRef.current = next;
    setLoopPlayback(next);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (key) {
      AsyncStorage.setItem(key, serializeLoopPlaybackPreference(next)).catch(() => {});
    }
    return next;
  }, [key]);

  const waitForHydration = useCallback(() => hydrationRef.current, []);

  return { loopPlayback, loopPlaybackRef, toggleLoopPlayback, waitForHydration };
}
