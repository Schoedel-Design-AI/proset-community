import { Platform } from "react-native";

/**
 * Community Edition feature flags.
 *
 * Keep the platform-resolved flags aligned with main. The hosted use-case
 * library stays off in CE for now: it is tied to the hosted AI-credit catalog
 * and the new main-app navigation. Turning it off hides the entry points and
 * leaves recordings, conversions, and stored local state untouched.
 */
export const featureFlags = {
  persistentRecording:
    Platform.OS === "web" || Platform.OS === "android" || Platform.OS === "ios",

  webChunkedCapture: Platform.OS === "web",

  conversionDestinations: false,

  recordScript: true,

  useCaseLibrary: false,
} as const;

export type FeatureFlagName = keyof typeof featureFlags;
