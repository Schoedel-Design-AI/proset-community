/**
 * One-shot alert shown on the record screen when a previous session's
 * recording was interrupted (e.g. the app or browser was force-quit or the
 * tab was closed mid-take).
 *
 * Two variants (recording-persistence plan, Task 3 + Task 6):
 *
 *  1. Lost-take variant — the legacy `Audio.Recording` path cannot survive
 *     process death, so the take could not be restored (`lostTakeNotice`).
 *  2. Continue variant (Task 6) — on web with chunked capture the take's
 *     chunks DID survive in IndexedDB
 *     (`restorableSession`): the user picks Continue (stitch → existing
 *     upload flow) or Discard (rows deleted). Never auto-uploaded; the
 *     offer is dismissed with either choice.
 *
 * The signals live in ActiveRecordingProvider: `lostTakeNotice` is raised
 * exactly once per detection and `restorableSession` is raised once per
 * restore scan. Both are cleared when the user answers.
 * Styling mirrors the record screen's web-error banner (app/record.tsx
 * `webErrorBanner`) — Task 6 reuses the Task 3 banner's patterns and the
 * i18n keys reserved in lib/i18n.tsx.
 */

import React, { useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  Pressable,
} from "react-native";
import Feather from "@react-native-vector-icons/feather/static";
import Colors from "@/constants/colors";
import { useLanguage } from "@/lib/i18n";
import { useTextScale, sf, type TextScale } from "@/lib/typography";
import { useActiveRecording } from "@/lib/active-recording-context";

export default function InterruptedRecordingBanner() {
  const {
    lostTakeNotice,
    dismissLostTakeNotice,
    restorableSession,
    continueRestoredRecording,
    discardRestoredRecording,
  } = useActiveRecording();
  const { t } = useLanguage();
  const ts = useTextScale();
  const styles = useMemo(() => makeStyles(ts), [ts]);

  // Continue variant (Task 6): the interrupted take IS recoverable.
  if (restorableSession) {
    return (
      <View
        style={styles.banner}
        testID="interrupted-recording-restore-banner"
        accessibilityLiveRegion="polite"
      >
        <Feather name="play-circle" size={16} color={Colors.recording} />
        <Text style={[styles.text, { fontSize: ts.body2 }]}>
          {t("record.interruptedBannerContinueTitle")}
        </Text>
        <Pressable
          style={styles.actionButton}
          onPress={continueRestoredRecording}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t("record.interruptedBannerContinueConfirm")}
          testID="interrupted-recording-restore-continue"
        >
          <Text style={[styles.actionButtonText, { fontSize: ts.body2 }]}>
            {t("record.interruptedBannerContinueConfirm")}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.actionButton, styles.actionButtonMuted]}
          onPress={discardRestoredRecording}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t("record.interruptedBannerContinueDiscard")}
          testID="interrupted-recording-restore-discard"
        >
          <Text style={[styles.actionButtonTextMuted, { fontSize: ts.body2 }]}>
            {t("record.interruptedBannerContinueDiscard")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!lostTakeNotice) return null;

  return (
    <View
      style={styles.banner}
      testID="interrupted-recording-banner"
      accessibilityLiveRegion="polite"
    >
      <Feather name="alert-triangle" size={16} color={Colors.recording} />
      <Text style={[styles.text, { fontSize: ts.body2 }]}>
        {t("record.interruptedBannerBody")}
      </Text>
      <Pressable
        style={styles.dismissButton}
        onPress={dismissLostTakeNotice}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t("common.close")}
        testID="interrupted-recording-banner-dismiss"
      >
        <Feather name="x" size={16} color={Colors.textMuted} />
      </Pressable>
    </View>
  );
}

const makeStyles = (ts: TextScale) => StyleSheet.create({
  banner: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 12,
    marginHorizontal: 20,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.28)",
  },
  text: {
    flex: 1,
    fontFamily: "Inter_500Medium",
    color: Colors.text,
    lineHeight: sf(20, ts),
  },
  dismissButton: {
    padding: 2,
  },
  actionButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: "rgba(239, 68, 68, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.3)",
  },
  actionButtonMuted: {
    backgroundColor: "transparent",
    borderWidth: 0,
  },
  actionButtonText: {
    fontFamily: "Inter_500Medium",
    color: Colors.text,
    lineHeight: sf(20, ts),
  },
  actionButtonTextMuted: {
    fontFamily: "Inter_500Medium",
    color: Colors.textMuted,
    lineHeight: sf(20, ts),
  },
});
