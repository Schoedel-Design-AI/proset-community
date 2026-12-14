import React, { createContext, useContext, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Transcription language preference — which language the user dictates in, so
// the server's hedged transcription chain is told what to listen for instead
// of relying purely on auto-detect. Auto keeps today's behavior: a Spanish
// interface biases the request to Spanish, everything else lets the provider
// detect. An explicit pick (e.g. Arabic) wins over the interface heuristic and
// drops providers that do not cover that language from the hedge race.

export const TRANSCRIPTION_LANGUAGE_STORAGE_KEY = "transcription_language";

export type TranscriptionLanguagePref = "auto" | "en" | "es" | "ar";

export interface TranscriptionLanguageOption {
  key: TranscriptionLanguagePref;
  /** Native-language label shown inside the segmented control. */
  label: string;
}

export const TRANSCRIPTION_LANGUAGES: TranscriptionLanguageOption[] = [
  { key: "auto", label: "Auto" },
  { key: "en", label: "English" },
  { key: "es", label: "Español" },
  { key: "ar", label: "العربية" },
];

function isTranscriptionLanguagePref(value: string | null): value is TranscriptionLanguagePref {
  return value === "auto" || value === "en" || value === "es" || value === "ar";
}

// Module-level cache so synchronous readers (the retry path in
// RecordingsProvider fires a retry without a React render pass) see the
// current preference without an AsyncStorage round-trip.
let cachedPref: TranscriptionLanguagePref = "auto";

export function cachedTranscriptionLanguagePref(): TranscriptionLanguagePref {
  return cachedPref;
}

export function cacheTranscriptionLanguagePref(pref: TranscriptionLanguagePref): void {
  cachedPref = pref;
}

export async function readTranscriptionLanguagePref(): Promise<TranscriptionLanguagePref> {
  try {
    const raw = await AsyncStorage.getItem(TRANSCRIPTION_LANGUAGE_STORAGE_KEY);
    if (raw && isTranscriptionLanguagePref(raw)) {
      cachedPref = raw;
      return raw;
    }
  } catch (error) {
    console.warn("Failed to read transcription language preference:", error);
  }
  return "auto";
}

export async function writeTranscriptionLanguagePref(pref: TranscriptionLanguagePref): Promise<void> {
  cachedPref = pref;
  try {
    await AsyncStorage.setItem(TRANSCRIPTION_LANGUAGE_STORAGE_KEY, pref);
  } catch (error) {
    console.warn("Failed to persist transcription language preference:", error);
  }
}

/**
 * Effective language hint for a transcription request.
 * An explicit pref (non-auto) wins; Auto falls back to today's behavior —
 * Spanish interface biases to Spanish so Whisper gets the Mexican-Spanish
 * prompt bias, everything else stays on provider auto-detect.
 */
export function resolveTranscriptionLanguage(
  pref: TranscriptionLanguagePref | null | undefined,
  interfaceLanguage: string | undefined,
): string | undefined {
  if (pref && pref !== "auto") return pref;
  return interfaceLanguage === "es" ? "es" : undefined;
}

interface TranscriptionLanguageContextValue {
  pref: TranscriptionLanguagePref;
  setPref: (pref: TranscriptionLanguagePref) => void;
}

const TranscriptionLanguageContext = createContext<TranscriptionLanguageContextValue | null>(null);

export function TranscriptionLanguageProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<TranscriptionLanguagePref>("auto");

  useEffect(() => {
    let mounted = true;
    readTranscriptionLanguagePref().then((loaded) => {
      if (mounted) setPrefState(loaded);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const setPref = (next: TranscriptionLanguagePref) => {
    setPrefState(next);
    void writeTranscriptionLanguagePref(next);
  };

  return (
    <TranscriptionLanguageContext.Provider value={{ pref, setPref }}>
      {children}
    </TranscriptionLanguageContext.Provider>
  );
}

export function useTranscriptionLanguage(): TranscriptionLanguageContextValue {
  const ctx = useContext(TranscriptionLanguageContext);
  if (!ctx) throw new Error("useTranscriptionLanguage must be used within TranscriptionLanguageProvider");
  return ctx;
}
