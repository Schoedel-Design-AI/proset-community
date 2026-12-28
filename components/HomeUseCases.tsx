import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@react-native-vector-icons/feather/static";
import Colors from "@/constants/colors";
import { router, useLocalSearchParams } from "@/lib/navigation";
import { useAuth } from "@/lib/auth-context";
import { useRecordings } from "@/lib/recordings-context";
import { useLanguage } from "@/lib/i18n";
import { useTextScale, sf, type TextScale } from "@/lib/typography";
import { canUseUseCaseLibrary } from "@/lib/use-case-pilot";
import { useResponsiveLayout } from "@/lib/useResponsiveLayout";
import * as Haptics from "@/lib/haptics";
import { generateId } from "@/lib/utils";
import {
  getFloatingActionBottomOffset,
  CORNER_TEXT_ACTION_SIZE,
} from "@/constants/record-layout";
import {
  getDueUseCaseReturns,
  getUseCaseIntroSeen,
  markUseCaseIntroSeen,
  setRecordingUseCaseLink,
  setUseCaseStorageScope,
} from "@/lib/use-case-storage";
import UseCasesSheet, {
  type UseCaseRecordingHandler,
  type UseCaseStartHandler,
} from "./UseCasesSheet";

/**
 * Home entry point for the use-case library.
 *
 * Home's primary action stays the recorder. This button is the only persistent
 * addition. The sheet opens itself once for a new empty account, and when a
 * Return is due; otherwise the user decides when to open it.
 */
export default function HomeUseCases() {
  const { t } = useLanguage();
  const ts = useTextScale();
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { user } = useAuth();
  const { recordings, isLoading } = useRecordings();
  const pilotEnabled = canUseUseCaseLibrary(user?.role);
  setUseCaseStorageScope(user?.id);
  const params = useLocalSearchParams<{ openUseCases?: string }>();
  const [visible, setVisible] = useState(false);
  const [dueCount, setDueCount] = useState(0);
  const autoOpenedRef = useRef(false);

  const refreshDue = useCallback(() => {
    void user?.id;
    void getDueUseCaseReturns().then((entries) => setDueCount(entries.length));
  }, [user?.id]);

  useEffect(() => {
    refreshDue();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshDue();
    });
    return () => sub.remove();
  }, [refreshDue]);

  useEffect(() => {
    autoOpenedRef.current = false;
    setDueCount(0);
  }, [user?.id]);

  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (!user || isLoading || !pilotEnabled) return;
    if (recordings.length === 0) {
      void getUseCaseIntroSeen().then((seen) => {
        if (!seen && !autoOpenedRef.current) {
          autoOpenedRef.current = true;
          setVisible(true);
        }
      });
      return;
    }
    void getDueUseCaseReturns().then((entries) => {
      if (entries.length > 0 && !autoOpenedRef.current) {
        autoOpenedRef.current = true;
        setDueCount(entries.length);
        setVisible(true);
      }
    });
  }, [isLoading, pilotEnabled, recordings.length, user, user?.id]);

  const open = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void markUseCaseIntroSeen();
    setVisible(true);
  }, []);

  const close = useCallback(() => {
    setVisible(false);
    refreshDue();
  }, [refreshDue]);

  useEffect(() => {
    if (params.openUseCases !== "1" || !pilotEnabled) return;
    void markUseCaseIntroSeen();
    setVisible(true);
    router.replace("/");
  }, [params.openUseCases, pilotEnabled]);

  const onStart = useCallback<UseCaseStartHandler>(
    (card, effectiveTypeKey, mode) => {
      if (!user) {
        router.push("/login");
        return;
      }
      void markUseCaseIntroSeen();
      if (mode === "text") {
        router.push({
          pathname: "/recording/[id]",
          params: {
            id: generateId(),
            mode: "text",
            useCaseId: card.id,
            useCaseType: effectiveTypeKey,
          },
        });
        return;
      }
      router.push({
        pathname: "/record",
        params: { useCaseId: card.id, useCaseType: effectiveTypeKey },
      });
    },
    [user],
  );

  const onOpenRecording = useCallback<UseCaseRecordingHandler>(
    async (_card, _effectiveTypeKey, recordingId) => {
      if (!user) {
        router.push("/login");
        return;
      }
      await setRecordingUseCaseLink(recordingId, {
        useCaseId: _card.id,
        typeKey: _effectiveTypeKey,
        promptEnabled: true,
      });
      router.push({
        pathname: "/recording/[id]",
        params: {
          id: recordingId,
          useCaseId: _card.id,
          useCaseType: _effectiveTypeKey,
          tab: "conversions",
        },
      });
    },
    [user],
  );

  if (!pilotEnabled) return null;

  return (
    <>
      <View
        pointerEvents="box-none"
        style={[
          styles.launcherWrap,
          {
            bottom: insets.bottom + getFloatingActionBottomOffset(CORNER_TEXT_ACTION_SIZE),
            maxWidth: layout.contentMaxWidth,
          },
        ]}
      >
        <Pressable
          onPress={open}
          style={({ pressed }) => [
            styles.launcher,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={t("useCases.open" as any)}
          testID="home-use-cases"
        >
          <Feather name="grid" size={18} color={Colors.primary} />
          <Text style={[styles.launcherText, { fontSize: ts.body2 }]}>
            {t("useCases.launcher" as any)}
          </Text>
          {dueCount > 0 && (
            <View style={styles.badge} accessibilityLabel={t("useCases.returns" as any)}>
              <Text style={[styles.badgeText, { fontSize: ts.sm }]}>{dueCount}</Text>
            </View>
          )}
        </Pressable>
      </View>
      <UseCasesSheet
        visible={visible}
        onClose={close}
        onStart={onStart}
        onOpenRecording={onOpenRecording}
      />
    </>
  );
}

const makeStyles = (ts: TextScale) =>
  StyleSheet.create({
    launcherWrap: {
      position: "absolute",
      left: 0,
      right: 0,
      alignItems: "center",
      zIndex: 2,
    },
    launcher: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: Colors.surface,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    launcherText: {
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
    },
    pressed: {
      opacity: 0.75,
    },
    badge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 5,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: Colors.primaryButton,
    },
    badgeText: {
      color: Colors.white,
      fontFamily: "Inter_700Bold",
    },
  });
