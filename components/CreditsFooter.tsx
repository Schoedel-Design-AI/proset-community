import React, { useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { router, useSegments } from "@/lib/navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Colors from "@/constants/colors";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/i18n";
import { useActiveRecording } from "@/lib/active-recording-context";

/**
 * Credits footer — the balance, always in sight.
 *
 * Modelled on Hosty's stats bar: a thin full-width strip at the bottom of the
 * working view, small secondary text, one line, no chrome. Hosty writes
 * "Today: N tokens · $X"; the prepaid equivalent is the credit balance, because
 * under pay-as-you-go the balance IS the account state a person manages.
 *
 * Three deliberate properties:
 *
 *   - It fails silent. A failed or slow /api/usage/summary renders nothing rather
 *     than a stale or invented number (Barry's rule: silence beats wrong feedback).
 *   - It never carries a personal property into analytics, and it makes no request
 *     when signed out.
 *   - It only appears on content surfaces where the screens already reserve ~34px
 *     of bottom padding, so the strip sits in that padding and covers no content.
 */

// Screens whose bottom padding can host the strip. Deliberately excludes /record
// (the recorder owns the bottom of the screen), /recording/[id] (the player does),
// the auth screens, and Settings, where the packs themselves are the subject.
const HOST_SEGMENTS = new Set(["index", undefined, "recordings", "files", "thought-threads", "thought-thread"]);
// Segments where the floating recording pill occupies the same strip of pixels.
const MINI_BAR_SEGMENTS = new Set(["record", "recording", "login", "signup", "verify-email", "mfa-setup"]);

type UsageSummary = {
  tokenBalance?: number;
  monthlyTokenBalance?: number;
  purchasedTokenBalance?: number;
  monthlyTokenAllowance?: number;
};

// Transcription bills 10 credits per second (shared/plan-limits.ts), so 600
// credits is one minute of audio — the unit a person can reason about.
const CREDITS_PER_MINUTE = 600;
// "Low" means roughly ten minutes of transcription left: enough to be useful,
// close enough to act on.
const LOW_BALANCE_CREDITS = 6000;

export default function CreditsFooter() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { state: recordingState } = useActiveRecording();

  const segment = segments[0] as string | undefined;

  const { data } = useQuery<UsageSummary>({
    queryKey: ["/api/usage/summary"],
    enabled: !!user,
    // The client default is staleTime: Infinity with no focus refetch, which would
    // pin the balance at whatever it was on first mount. A balance has to move.
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const balance = typeof data?.tokenBalance === "number" ? data.tokenBalance : null;

  const visible = useMemo(() => {
    if (!user || balance === null) return false;
    if (!HOST_SEGMENTS.has(segment)) return false;
    if (MINI_BAR_SEGMENTS.has(segment ?? "")) return false;
    // The recording pill floats over this strip; do not fight it for the pixels.
    if (recordingState === "recording" || recordingState === "paused") return false;
    return true;
  }, [user, balance, segment, recordingState]);

  if (!visible) return null;

  const credits = balance as number;
  const low = credits < LOW_BALANCE_CREDITS;
  const minutes = Math.floor(credits / CREDITS_PER_MINUTE);
  const formatted = credits.toLocaleString(language === "es" ? "es-MX" : "en-US");
  const balanceLabel = language === "es"
    ? `${formatted} Créditos de IA`
    : `${formatted} AI Credits`;
  // Below a minute of audio, a minute count reads as "0 min" — say "less than a
  // minute" instead of implying the account is empty when it still has credits.
  const usageLabel = credits > 0 && minutes < 1
    ? (language === "es" ? "menos de 1 min de audio" : "under 1 min of audio")
    : language === "es"
      ? `~${minutes} min de audio`
      : `~${minutes} min of audio`;
  const actionLabel = language === "es" ? "Comprar más" : "Buy more";

  const line = `${balanceLabel} · ${usageLabel}${low ? ` · ${actionLabel}` : ""}`;

  return (
    <View
      style={[
        styles.bar,
        { paddingBottom: Platform.OS === "web" ? 6 : Math.max(6, insets.bottom) },
      ]}
      pointerEvents={low ? "auto" : "none"}
      testID="credits-footer"
    >
      {low ? (
        <Pressable
          onPress={() => router.push("/settings/account?tab=subscription" as any)}
          accessibilityRole="button"
          accessibilityLabel={
            language === "es"
              ? `${balanceLabel}. ${usageLabel}. Comprar más Créditos de IA.`
              : `${balanceLabel}. ${usageLabel}. Buy more AI Credits.`
          }
          testID="credits-footer-buy"
        >
          <Text style={styles.text}>{line}</Text>
        </Pressable>
      ) : (
        <Text style={styles.text} accessibilityLabel={line}>
          {line}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Hosty's .stats-bar: 0.72rem secondary text, centred, 6px vertical padding,
  // translucent slab, min-height 26px. Same feel, same weight in the layout.
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingTop: 6,
    minHeight: 26,
    backgroundColor: "rgba(15, 23, 42, 0.5)",
  },
  text: {
    fontSize: 11,
    lineHeight: 15,
    color: Colors.textSecondary,
    textAlign: "center",
  },
});
