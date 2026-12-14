import { useCallback, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  RECORD_SCRIPT_STORAGE_KEY,
  normalizeStoredScript,
} from "./record-script";

/**
 * The saved script for the Record screen's panel.
 * Loads once when the screen mounts; `save` updates the value and writes it.
 * A failed read or write is reported in the console and ignored: the panel
 * still works for this session and must never block a recording.
 */
export function useRecordScript() {
  const [text, setText] = useState("");

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(RECORD_SCRIPT_STORAGE_KEY)
      .then((stored) => {
        if (active) setText(normalizeStoredScript(stored));
      })
      .catch((err) => {
        console.warn("[record-script] could not load the saved script:", err);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = useCallback((next: string) => {
    const clean = normalizeStoredScript(next);
    setText(clean);
    AsyncStorage.setItem(RECORD_SCRIPT_STORAGE_KEY, clean).catch((err) => {
      console.warn("[record-script] could not save the script:", err);
    });
  }, []);

  return { text, save };
}
