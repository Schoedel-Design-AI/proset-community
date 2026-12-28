import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@react-native-vector-icons/feather/static";
import { useQuery } from "@tanstack/react-query";
import Colors from "@/constants/colors";
import { useLanguage } from "@/lib/i18n";
import { useTextScale, sf, type TextScale } from "@/lib/typography";
import { useResponsiveLayout } from "@/lib/useResponsiveLayout";
import { useAuth } from "@/lib/auth-context";
import { useRecordings } from "@/lib/recordings-context";
import { router } from "@/lib/navigation";
import { apiRequest } from "@/lib/query-client";
import * as Haptics from "@/lib/haptics";
import ConversionContent from "@/components/ConversionContent";
import {
  getUseCaseCard,
  localizedConversionTypeLabel,
  resolveUseCaseAccess,
  USE_CASE_CARDS,
  type UseCaseCard,
} from "@/lib/use-cases";
import type { ConversionAccess } from "@/lib/conversion-availability";
import type { SelfServiceModuleState } from "@/shared/self-service-modules";
import { CONVERSION_TYPES, getRequiredTierForConversionType } from "@/lib/utils";
import {
  dismissUseCaseCard,
  getDueUseCaseReturns,
  getPinnedUseCaseIds,
  getUseCaseDismissals,
  markUseCaseIntroSeen,
  removeUseCaseReturn,
  setUseCasePinned,
  setUseCaseStorageScope,
  snoozeUseCaseReturn,
  type UseCaseReturn,
} from "@/lib/use-case-storage";

type UsageSummary = {
  tier?: string;
  featureTier?: string;
  isSuperAdmin?: boolean;
};

type ModulesResponse = {
  modules?: SelfServiceModuleState[];
};

export type UseCaseStartHandler = (
  card: UseCaseCard,
  effectiveTypeKey: string,
  mode: "voice" | "text",
) => void;

export type UseCaseRecordingHandler = (
  card: UseCaseCard,
  effectiveTypeKey: string,
  recordingId: string,
) => void | Promise<void>;

const STARTER_IDS = ["plan_tomorrow", "think_decision", "difficult_message"];

async function fetchJson<T>(path: string): Promise<T> {
  const response = await apiRequest("GET", path);
  return response.json() as Promise<T>;
}

export default function UseCasesSheet({
  visible,
  onClose,
  onStart,
  onOpenRecording,
  presetRecordingId,
}: {
  visible: boolean;
  onClose: () => void;
  onStart: UseCaseStartHandler;
  onOpenRecording: UseCaseRecordingHandler;
  /** When set, the sheet offers existing-source cards for this recording only. */
  presetRecordingId?: string;
}) {
  const { t, language } = useLanguage();
  const ts = useTextScale();
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { user } = useAuth();
  const { recordings } = useRecordings();
  setUseCaseStorageScope(user?.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState<string[]>([]);
  const [dismissals, setDismissals] = useState<Record<string, number>>({});
  const [sessionDismissed, setSessionDismissed] = useState<string[]>([]);
  const [returns, setReturns] = useState<UseCaseReturn[]>([]);
  const [choosingRecording, setChoosingRecording] = useState(false);
  const [chosenTypeKey, setChosenTypeKey] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const usageQuery = useQuery<UsageSummary>({
    queryKey: ["/api/usage/summary", user?.id ?? "guest"],
    queryFn: () => fetchJson<UsageSummary>("/api/usage/summary"),
    enabled: visible && !!user,
  });
  const modulesQuery = useQuery<ModulesResponse>({
    queryKey: ["/api/modules/self", user?.id ?? "guest"],
    queryFn: () => fetchJson<ModulesResponse>("/api/modules/self"),
    enabled: visible && !!user,
  });

  const access: ConversionAccess = useMemo(() => {
    const tier = String(usageQuery.data?.featureTier || usageQuery.data?.tier || "free") as ConversionAccess["tier"];
    return {
      tier,
      isSuperAdmin: usageQuery.data?.isSuperAdmin === true,
      moduleStates: modulesQuery.data?.modules ?? [],
      moduleStatesLoaded: modulesQuery.data !== undefined,
    };
  }, [modulesQuery.data, usageQuery.data]);

  const resetTransientState = useCallback(() => {
    setSelectedId(null);
    setQuery("");
    setChoosingRecording(false);
    setChosenTypeKey(null);
    setKeyboardHeight(0);
  }, []);

  const close = useCallback(() => {
    resetTransientState();
    onClose();
  }, [onClose, resetTransientState]);

  useEffect(() => {
    if (visible) return;
    resetTransientState();
  }, [visible, resetTransientState]);

  const { refetch: refetchUsage } = usageQuery;
  const { refetch: refetchModules } = modulesQuery;

  const refreshLocal = useCallback(() => {
    void user?.id;
    void markUseCaseIntroSeen();
    void getPinnedUseCaseIds().then(setPinned);
    void getUseCaseDismissals().then(setDismissals);
    void getDueUseCaseReturns().then(setReturns);
  }, [user?.id]);

  useEffect(() => {
    if (!visible) return;
    refreshLocal();
    if (user?.id) {
      void refetchUsage();
      void refetchModules();
    }
  }, [refetchModules, refetchUsage, refreshLocal, user?.id, visible]);

  useEffect(() => {
    setPinned([]);
    setDismissals({});
    setReturns([]);
    setSessionDismissed([]);
    setSelectedId(null);
    setQuery("");
    setChoosingRecording(false);
    setChosenTypeKey(null);
  }, [user?.id]);

  useEffect(() => {
    if (!visible || Platform.OS === "web") return;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [visible]);

  const text = useCallback((key: string) => t(key as any), [t]);

  const accessFor = useCallback(
    (card: UseCaseCard) => {
      const resolved = resolveUseCaseAccess(card, access);
      if (resolved.state === "hidden") return resolved;
      if (user) {
        if (!usageQuery.data) {
          return { state: "checking", effectiveTypeKey: card.typeKey, reason: "usage" } as const;
        }
        const moduleName = CONVERSION_TYPES.find((type) => type.value === card.typeKey)?.module;
        if (moduleName && !modulesQuery.data) {
          return { state: "checking", effectiveTypeKey: card.typeKey, reason: "modules" } as const;
        }
      }
      return resolved;
    },
    [access, modulesQuery.data, usageQuery.data, user],
  );

  const visibleCards = useMemo(() => {
    const pool = presetRecordingId
      ? USE_CASE_CARDS.filter((card) => card.inputMode !== "new_take")
      : USE_CASE_CARDS;
    return pool.filter(
      (card) =>
        accessFor(card).state !== "hidden" &&
        (dismissals[card.id] || 0) < 3 &&
        !sessionDismissed.includes(card.id),
    );
  }, [accessFor, dismissals, presetRecordingId, sessionDismissed]);

  const filteredCards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return visibleCards.filter((card) => {
      if (!needle) return true;
      const haystack = [card.titleKey, card.questionKey, card.whyKey, ...card.tags]
        .map((key) => t(key as any))
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [query, t, visibleCards]);

  const starterCards = useMemo(
    () => (STARTER_IDS.map((id) => getUseCaseCard(id)).filter(Boolean) as UseCaseCard[])
      .filter((card) => visibleCards.includes(card) && !pinned.includes(card.id)),
    [pinned, visibleCards],
  );
  const moreCards = useMemo(
    () => filteredCards.filter(
      (card) => !STARTER_IDS.includes(card.id) && !pinned.includes(card.id),
    ),
    [filteredCards, pinned],
  );
  const pinnedCards = useMemo(
    () => (pinned.map((id) => getUseCaseCard(id)).filter(Boolean) as UseCaseCard[])
      .filter((card) => visibleCards.includes(card)),
    [pinned, visibleCards],
  );

  const visibleReturns = useMemo(
    () => returns.filter(
      (entry) => entry.mode === "retake" || recordings.some((recording) => recording.id === entry.recordingId),
    ),
    [recordings, returns],
  );

  const selectedCard = selectedId ? getUseCaseCard(selectedId) : undefined;
  const selectedAccess = selectedCard ? accessFor(selectedCard) : undefined;

  const chooseCard = useCallback((card: UseCaseCard) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedId(card.id);
    setChoosingRecording(false);
    setChosenTypeKey(null);
  }, []);

  const startCard = useCallback(
    (card: UseCaseCard, effectiveTypeKey: string, mode: "voice" | "text") => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onStart(card, effectiveTypeKey, mode);
      close();
    },
    [close, onStart],
  );

  const openRecording = useCallback(
    (card: UseCaseCard, effectiveTypeKey: string, recordingId: string) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onOpenRecording(card, effectiveTypeKey, recordingId);
      close();
    },
    [close, onOpenRecording],
  );

  const togglePinned = useCallback(async (id: string) => {
    const isPinned = pinned.includes(id);
    const next = await setUseCasePinned(id, !isPinned);
    setPinned(next);
  }, [pinned]);

  const dismissCard = useCallback(async (id: string) => {
    await dismissUseCaseCard(id);
    setDismissals((current) => ({ ...current, [id]: (current[id] || 0) + 1 }));
    setSessionDismissed((current) => [...current, id]);
    setSelectedId(null);
  }, []);

  const removeReturn = useCallback(async (id: string) => {
    await removeUseCaseReturn(id);
    setReturns((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const snoozeReturn = useCallback(async (id: string) => {
    await snoozeUseCaseReturn(id, 1);
    setReturns((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const openReturn = useCallback(
    (entry: UseCaseReturn) => {
      const card = getUseCaseCard(entry.useCaseId);
      if (!card) return;
      if (entry.mode === "read") {
        router.push({ pathname: "/recording/[id]", params: { id: entry.recordingId } });
      } else {
        onStart(card, entry.typeKey, "voice");
      }
      void removeUseCaseReturn(entry.id);
      close();
    },
    [close, onStart],
  );

  const renderCard = (card: UseCaseCard, compact = false) => {
    const state = accessFor(card);
    if (state.state === "hidden") return null;
    const label = localizedConversionTypeLabel(card.typeKey, t);
    const typeInfo = CONVERSION_TYPES.find((type) => type.value === card.typeKey);
    const requiredTier = typeInfo?.module
      ? t(`module.${typeInfo.module}` as any)
      : getRequiredTierForConversionType(card.typeKey) === "free"
        ? t("useCases.badge.free" as any)
        : getRequiredTierForConversionType(card.typeKey) === "pro"
          ? t("useCases.badge.pro" as any)
          : t("useCases.badge.base" as any);
    const badgeLabel = state.state === "checking"
      ? t("useCases.checkingShort" as any)
      : requiredTier;
    const estimate = card.inputMode === "existing_source"
      ? t("useCases.existingShort" as any)
      : t("useCases.cardTime" as any, { seconds: card.seconds });
    return (
      <Pressable
        key={card.id}
        onPress={() => chooseCard(card)}
        style={({ pressed }) => [styles.card, compact && styles.cardCompact, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${text(card.titleKey)}. ${text(card.whyKey)}`}
        testID={`use-case-card-${card.id}`}
      >
        <View style={styles.cardTopRow}>
          <Text style={[styles.cardTitle, { fontSize: ts.body }]}>{text(card.titleKey)}</Text>
          <View style={styles.badge}>
            {(state.state === "locked" || state.state === "enable_module") && (
              <Feather name="lock" size={11} color={Colors.textMuted} style={{ marginRight: 4 }} />
            )}
            <Text style={[styles.badgeText, { fontSize: ts.sm }]}>{badgeLabel}</Text>
          </View>
        </View>
        <Text style={[styles.cardWhy, { fontSize: ts.body2 }]} numberOfLines={compact ? 2 : 3}>
          {text(card.whyKey)}
        </Text>
        <View style={styles.cardMetaRow}>
          <Feather name="arrow-right" size={14} color={Colors.primary} />
          <Text style={[styles.cardMeta, { fontSize: ts.sm }]}>
            {t("useCases.destination" as any, { type: label })}
            {" · "}
            {estimate}
          </Text>
        </View>
      </Pressable>
    );
  };

  const renderRecordingPicker = (card: UseCaseCard, effectiveTypeKey: string) => {
    const sorted = [...recordings]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 20);
    return (
      <View style={styles.detailSection}>
        {card.inputMode !== "existing_source" && (
                    <Pressable
                      onPress={() => startCard(card, effectiveTypeKey, "voice")}
                      style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                      accessibilityRole="button"
                      testID="use-case-recording-picker-voice"
                    >
                      <Feather name="mic" size={17} color={Colors.primary} />
                      <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                        {t("useCases.startVoice" as any)}
                      </Text>
                    </Pressable>
                  )}
                  <Text style={[styles.detailSectionTitle, { fontSize: ts.body }]}>
                    {t("useCases.chooseRecording" as any)}
                  </Text>
        <Text style={[styles.detailMuted, { fontSize: ts.body2 }]}>
          {t("useCases.chooseRecordingHelp" as any)}
        </Text>
        {sorted.length === 0 ? (
          <View style={styles.emptyRecordings}>
            <Text style={[styles.detailMuted, { fontSize: ts.body2 }]}>
              {card.inputMode === "existing_source"
              ? t("useCases.noRecordingsExisting" as any)
              : t("useCases.noRecordings" as any)}
            </Text>
            {card.inputMode !== "existing_source" && (
              <Pressable
                onPress={() => startCard(card, effectiveTypeKey, "voice")}
                style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                accessibilityRole="button"
                testID="use-case-record-instead"
              >
                <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                  {t("useCases.startVoice" as any)}
                </Text>
              </Pressable>
            )}
            {card.inputMode !== "new_take" && (
              <Pressable
                onPress={() => startCard(card, effectiveTypeKey, "text")}
                style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                accessibilityRole="button"
                testID="use-case-type-source-empty"
              >
                <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                  {t("useCases.typeSource" as any)}
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          sorted.map((recording) => (
            <Pressable
              key={recording.id}
              onPress={() => openRecording(card, effectiveTypeKey, recording.id)}
              style={({ pressed }) => [styles.recordingRow, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={recording.title}
              testID={`use-case-recording-${recording.id}`}
            >
              <Feather name="file-text" size={17} color={Colors.textSecondary} />
              <Text style={[styles.recordingTitle, { fontSize: ts.body2 }]} numberOfLines={1}>
                {recording.title}
              </Text>
              <Feather name="chevron-right" size={17} color={Colors.textMuted} />
            </Pressable>
          ))
        )}
      </View>
    );
  };

  const renderDetail = (card: UseCaseCard) => {
    const state = selectedAccess;
    if (!state || state.state === "hidden") return null;
    const destinationLabel = localizedConversionTypeLabel(
      state.state === "available" || state.state === "locked" || state.state === "enable_module"
        ? state.effectiveTypeKey
        : card.typeKey,
      t,
    );
    const fallback = state.state === "enable_module" || state.state === "locked"
      ? state.fallbackTypeKey
      : undefined;
    const canUseDirectly = state.state === "available";

    return (
      <View style={styles.detailWrap}>
        <View style={styles.detailHeader}>
          <Pressable
            onPress={() => {
              setSelectedId(null);
              setChoosingRecording(false);
              setChosenTypeKey(null);
            }}
            hitSlop={10}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel={t("useCases.back" as any)}
            testID="use-case-back"
          >
            <Feather name="arrow-left" size={20} color={Colors.text} />
          </Pressable>
          <Text style={[styles.detailTitle, { fontSize: ts.heading3 }]} numberOfLines={2}>
            {text(card.titleKey)}
          </Text>
          <Pressable
            onPress={() => void togglePinned(card.id)}
            hitSlop={10}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel={pinned.includes(card.id) ? t("useCases.remove" as any) : t("useCases.keep" as any)}
            testID="use-case-pin"
          >
            <Feather
              name={pinned.includes(card.id) ? "bookmark" : "bookmark"}
              size={20}
              color={pinned.includes(card.id) ? Colors.primary : Colors.textSecondary}
            />
          </Pressable>
        </View>

        <ScrollView
          style={styles.detailScroll}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={[styles.question, { fontSize: ts.body }]}>{text(card.questionKey)}</Text>
          <Text style={[styles.detailMuted, { fontSize: ts.body2 }]}>{text(card.whyKey)}</Text>
          <View style={styles.destinationRow}>
            <Feather name="arrow-right" size={16} color={Colors.primary} />
            <Text style={[styles.destinationText, { fontSize: ts.body2 }]}>
              {t("useCases.destination" as any, { type: destinationLabel })}
            </Text>
          </View>
          <Text style={[styles.estimateText, { fontSize: ts.sm }]}>
            {card.inputMode === "existing_source"
              ? t("useCases.existingInput" as any)
              : t("useCases.recordingTime" as any, { seconds: card.seconds })}
          </Text>
          {card.inputMode !== "existing_source" && (
            <Text style={[styles.exampleNote, { fontSize: ts.sm }]}>
              {t("useCases.rambleHint" as any)}
            </Text>
          )}

          <View style={styles.exampleBox}>
            <Text style={[styles.detailSectionTitle, { fontSize: ts.body }]}>
              {t("useCases.example" as any)}
            </Text>
            <Text style={[styles.exampleLabel, { fontSize: ts.sm }]}>
              {t("useCases.sourceExample" as any)}
            </Text>
            <Text style={[styles.exampleSource, { fontSize: ts.body2 }]}>
              {text(card.example.sourceKey)}
            </Text>
            <Text style={[styles.exampleLabel, { fontSize: ts.sm }]}>
              {t("useCases.outputExample" as any)}
            </Text>
            <ConversionContent content={text(card.example.outputKey)} conversionType={card.typeKey} />
            <Text style={[styles.exampleNote, { fontSize: ts.sm }]}>
              {t("useCases.exampleNote" as any)}
            </Text>
          </View>

          {choosingRecording && state.state === "available" && renderRecordingPicker(card, chosenTypeKey ?? state.effectiveTypeKey)}

          {state.state === "checking" && (
            <View style={styles.checkingBox}>
              <Text style={[styles.detailMuted, { fontSize: ts.body2, flex: 1 }]}>
                {(state.reason === "usage" ? usageQuery.isFetching : modulesQuery.isFetching)
                  ? t("useCases.checkingAccess" as any)
                  : t("useCases.accessUnavailable" as any)}
              </Text>
              {(state.reason === "usage" ? usageQuery.isFetching : modulesQuery.isFetching) ? (
                <ActivityIndicator size="small" color={Colors.primary} />
              ) : (
                <Pressable
                  onPress={() => {
                    if (state.reason === "usage") void usageQuery.refetch();
                    else void modulesQuery.refetch();
                  }}
                  style={styles.retryButton}
                  accessibilityRole="button"
                  testID="use-case-retry-access"
                >
                  <Feather name="refresh-cw" size={15} color={Colors.primary} />
                  <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                    {t("useCases.retryAccess" as any)}
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {!choosingRecording && (
            <View style={styles.actions}>
              {presetRecordingId && canUseDirectly && (
                <Pressable
                  onPress={() => openRecording(card, state.effectiveTypeKey, presetRecordingId)}
                  style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-use-on-recording"
                >
                  <Feather name="file-text" size={18} color={Colors.white} />
                  <Text style={[styles.primaryButtonText, { fontSize: ts.body }]}>
                    {t("useCases.useOnThisRecording" as any)}
                  </Text>
                </Pressable>
              )}
                {canUseDirectly && !presetRecordingId && card.inputMode !== "existing_source" && (
                <Pressable
                  onPress={() => startCard(card, state.effectiveTypeKey, "voice")}
                  style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-start-voice"
                >
                  <Feather name="mic" size={18} color={Colors.white} />
                  <Text style={[styles.primaryButtonText, { fontSize: ts.body }]}>
                    {t("useCases.startVoice" as any)}
                  </Text>
                </Pressable>
              )}

              {canUseDirectly && !presetRecordingId && card.inputMode === "new_take" && (
                <Pressable
                  onPress={() => startCard(card, state.effectiveTypeKey, "text")}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-start-text"
                >
                  <Feather name="edit-3" size={17} color={Colors.primary} />
                  <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                    {t("useCases.typeInstead" as any)}
                  </Text>
                </Pressable>
              )}

              {canUseDirectly && !presetRecordingId && card.inputMode !== "new_take" && (
                <Pressable
                  onPress={() => {
                    setChosenTypeKey(state.effectiveTypeKey);
                    setChoosingRecording(true);
                  }}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-choose-recording"
                >
                  <Feather name="file-text" size={17} color={Colors.primary} />
                  <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                    {t("useCases.chooseRecording" as any)}
                  </Text>
                </Pressable>
              )}

              {canUseDirectly && !presetRecordingId && card.inputMode !== "new_take" && (
                <Pressable
                  onPress={() => startCard(card, state.effectiveTypeKey, "text")}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-type-source"
                >
                  <Feather name="edit-3" size={17} color={Colors.primary} />
                  <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                    {t("useCases.typeSource" as any)}
                  </Text>
                </Pressable>
              )}

              {state.state === "locked" && (
                <Pressable
                  onPress={() => router.push("/choose-plan" as any)}
                  style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-unlock"
                >
                  <Feather name="zap" size={18} color={Colors.white} />
                  <Text style={[styles.primaryButtonText, { fontSize: ts.body }]}>
                    {t("useCases.unlock" as any)}
                  </Text>
                </Pressable>
              )}

              {state.state === "enable_module" && (
                <Pressable
                  onPress={() => router.push("/settings/ai-config" as any)}
                  style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-enable-module"
                >
                  <Feather name="sliders" size={18} color={Colors.white} />
                  <Text style={[styles.primaryButtonText, { fontSize: ts.body }]}>
                    {t("useCases.enablePack" as any, { pack: state.moduleLabel })}
                  </Text>
                </Pressable>
              )}

              {!canUseDirectly && fallback && (
                <Pressable
                  onPress={() => {
                    if (presetRecordingId) {
                      openRecording(card, fallback, presetRecordingId);
                      return;
                    }
                    if (card.inputMode !== "new_take") {
                      setChosenTypeKey(fallback);
                      setChoosingRecording(true);
                      return;
                    }
                    startCard(card, fallback, "voice");
                  }}
                  style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
                  accessibilityRole="button"
                  testID="use-case-fallback"
                >
                  <Feather name="unlock" size={17} color={Colors.primary} />
                  <Text style={[styles.secondaryButtonText, { fontSize: ts.body2 }]}>
                    {t("useCases.useFallback" as any, {
                      type: localizedConversionTypeLabel(fallback, t),
                    })}
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => void dismissCard(card.id)}
                style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
                accessibilityRole="button"
                testID="use-case-dismiss"
              >
                <Text style={[styles.dismissText, { fontSize: ts.sm }]}>
                  {t("useCases.dismiss" as any)}
                </Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable
          style={styles.backdrop}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={t("useCases.close" as any)}
          testID="use-cases-backdrop"
        />
        <View
          style={[
            styles.sheet,
            {
              marginBottom: keyboardHeight,
              maxHeight: keyboardHeight > 0 ? "72%" : "90%",
              maxWidth: layout.contentMaxWidth,
            },
          ]}
        >
          <View style={styles.grabber} />
          {selectedCard ? (
            renderDetail(selectedCard)
          ) : (
            <>
              <View style={styles.header}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { fontSize: ts.heading3 }]} accessibilityRole="header">
                    {t("useCases.title" as any)}
                  </Text>
                  <Text style={[styles.subtitle, { fontSize: ts.body2 }]}>
                    {t("useCases.subtitle" as any)}
                  </Text>
                </View>
                <Pressable
                  onPress={close}
                  hitSlop={10}
                  style={styles.backButton}
                  accessibilityRole="button"
                  accessibilityLabel={t("useCases.close" as any)}
                  testID="use-cases-close"
                >
                  <Feather name="x" size={22} color={Colors.textSecondary} />
                </Pressable>
              </View>

              <View style={styles.searchBox}>
                <Feather name="search" size={16} color={Colors.textMuted} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t("useCases.search" as any)}
                  placeholderTextColor={Colors.textMuted}
                  style={[styles.searchInput, { fontSize: ts.body2 }]}
                  accessibilityLabel={t("useCases.search" as any)}
                  testID="use-cases-search"
                />
                {query.length > 0 && (
                  <Pressable
                    onPress={() => setQuery("")}
                    hitSlop={8}
                    style={styles.iconTarget}
                    accessibilityRole="button"
                    accessibilityLabel={t("useCases.clearSearch" as any)}
                    testID="use-cases-clear-search"
                  >
                    <Feather name="x-circle" size={16} color={Colors.textMuted} />
                  </Pressable>
                )}
              </View>

              <ScrollView
                style={styles.list}
                contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
                keyboardShouldPersistTaps="handled"
              >
                {!user && (
                  <View style={styles.signInCard}>
                    <Text style={[styles.detailMuted, { fontSize: ts.body2 }]}>
                      {t("useCases.signIn" as any)}
                    </Text>
                  </View>
                )}

                {user && !usageQuery.data && !usageQuery.isError && (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator size="small" color={Colors.primary} />
                  </View>
                )}

                {visibleReturns.length > 0 && !query && (
                  <View style={styles.section}>
                    <Text style={[styles.sectionTitle, { fontSize: ts.body }]}>
                      {t("useCases.returns" as any)}
                    </Text>
                    {visibleReturns.map((entry) => {
                      const card = getUseCaseCard(entry.useCaseId);
                      if (!card) return null;
                      return (
                        <View key={entry.id} style={styles.returnCard}>
                          <Feather name="rotate-ccw" size={17} color={Colors.primary} />
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.returnTitle, { fontSize: ts.body2 }]}>
                              {text(entry.titleKey)}
                            </Text>
                            <Text style={[styles.detailMuted, { fontSize: ts.sm }]}>
                              {t("useCases.returnDue" as any, {
                                date: new Date(entry.dueAt).toLocaleDateString(language === "es" ? "es-MX" : "en-US", {
                                  month: "short",
                                  day: "numeric",
                                }),
                              })}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => openReturn(entry)}
                            hitSlop={8}
                            style={styles.returnActionTarget}
                            accessibilityRole="button"
                            accessibilityLabel={t("useCases.openReturn" as any)}
                            testID={`use-case-return-open-${entry.id}`}
                          >
                            <Text style={[styles.returnAction, { fontSize: ts.body2 }]}>
                              {t("useCases.openReturn" as any)}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void snoozeReturn(entry.id)}
                            hitSlop={8}
                            style={styles.iconTarget}
                            accessibilityRole="button"
                            accessibilityLabel={t("useCases.notNow" as any)}
                            testID={`use-case-return-later-${entry.id}`}
                          >
                            <Feather name="clock" size={17} color={Colors.textMuted} />
                          </Pressable>
                          <Pressable
                            onPress={() => void removeReturn(entry.id)}
                            hitSlop={8}
                            style={styles.iconTarget}
                            accessibilityRole="button"
                            accessibilityLabel={t("useCases.dismissReturn" as any)}
                            testID={`use-case-return-dismiss-${entry.id}`}
                          >
                            <Feather name="x" size={17} color={Colors.textMuted} />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                )}

                {pinnedCards.length > 0 && !query && (
                  <View style={styles.section}>
                    <Text style={[styles.sectionTitle, { fontSize: ts.body }]}>
                      {t("useCases.pinned" as any)}
                    </Text>
                    {pinnedCards.map((card) => renderCard(card, true))}
                  </View>
                )}

                {!query && starterCards.length > 0 && (
                  <View style={styles.section}>
                    <Text style={[styles.sectionTitle, { fontSize: ts.body }]}>
                      {t("useCases.startHere" as any)}
                    </Text>
                    {starterCards.map((card) => renderCard(card, true))}
                  </View>
                )}

                {(query || moreCards.length > 0) && (
                  <View style={styles.section}>
                    {!query && moreCards.length > 0 && (
                      <Text style={[styles.sectionTitle, { fontSize: ts.body }]}>
                        {t("useCases.more" as any)}
                      </Text>
                    )}
                    {filteredCards.length === 0 ? (
                      <Text style={[styles.detailMuted, { fontSize: ts.body2, padding: 16 }]}>
                        {t("useCases.noResults" as any)}
                      </Text>
                    ) : (
                      (query ? filteredCards : moreCards).map((card) => renderCard(card))
                    )}
                  </View>
                )}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (ts: TextScale) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      alignItems: "center",
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "rgba(5, 13, 24, 0.72)",
    },
    sheet: {
      width: "100%",
      backgroundColor: Colors.background,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderWidth: 1,
      borderColor: Colors.border,
      overflow: "hidden",
    },
    grabber: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 2,
      backgroundColor: Colors.border,
      marginTop: 10,
      marginBottom: 6,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 12,
    },
    title: {
      color: Colors.text,
      fontFamily: "Inter_700Bold",
    },
    subtitle: {
      color: Colors.textSecondary,
      marginTop: 4,
      lineHeight: 20,
    },
    backButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    iconTarget: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    returnActionTarget: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    searchBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginHorizontal: 18,
      marginBottom: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surface,
      minHeight: 46,
    },
    searchInput: {
      flex: 1,
      color: Colors.text,
      paddingVertical: 10,
    },
    list: {
      flexGrow: 0,
    },
    section: {
      paddingHorizontal: 18,
      paddingTop: 10,
      gap: 10,
    },
    sectionTitle: {
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
    },
    card: {
      backgroundColor: Colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: Colors.border,
      padding: 14,
      gap: 7,
    },
    cardCompact: {
      paddingVertical: 12,
    },
    cardTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    cardTitle: {
      flex: 1,
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      borderWidth: 1,
      borderColor: Colors.border,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
      backgroundColor: Colors.surfaceLight,
    },
    badgeText: {
      color: Colors.textMuted,
      fontFamily: "Inter_500Medium",
    },
    cardWhy: {
      color: Colors.textSecondary,
      lineHeight: 20,
    },
    cardMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 2,
    },
    cardMeta: {
      color: Colors.primary,
      fontFamily: "Inter_500Medium",
    },
    pressed: {
      opacity: 0.72,
    },
    detailWrap: {
      flex: 1,
      minHeight: 300,
    },
    detailHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    detailTitle: {
      flex: 1,
      color: Colors.text,
      fontFamily: "Inter_700Bold",
    },
    detailScroll: {
      flexGrow: 0,
      paddingHorizontal: 18,
    },
    question: {
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
      lineHeight: 24,
      marginBottom: 8,
    },
    detailMuted: {
      color: Colors.textSecondary,
      lineHeight: 20,
    },
    destinationRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 14,
      marginBottom: 14,
    },
    destinationText: {
      color: Colors.primary,
      fontFamily: "Inter_500Medium",
    },
    estimateText: {
      color: Colors.textMuted,
      marginBottom: 12,
    },
    exampleBox: {
      backgroundColor: Colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: Colors.border,
      padding: 14,
      gap: 8,
      marginBottom: 14,
    },
    detailSectionTitle: {
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
    },
    exampleLabel: {
      color: Colors.textMuted,
      fontFamily: "Inter_600SemiBold",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginTop: 6,
    },
    exampleSource: {
      color: Colors.textSecondary,
      lineHeight: 20,
      fontStyle: "italic",
    },
    exampleNote: {
      color: Colors.textMuted,
      lineHeight: 18,
      marginTop: 8,
    },
    detailSection: {
      gap: 8,
      marginBottom: 14,
    },
    checkingBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: Colors.surface,
      borderWidth: 1,
      borderColor: Colors.border,
      marginBottom: 12,
    },
    retryButton: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 10,
    },
    actions: {
      gap: 10,
      paddingBottom: 8,
    },
    primaryButton: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: Colors.primaryButton,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 16,
    },
    primaryButtonText: {
      color: Colors.white,
      fontFamily: "Inter_600SemiBold",
    },
    secondaryButton: {
      minHeight: 46,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surface,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 16,
    },
    secondaryButtonText: {
      color: Colors.primary,
      fontFamily: "Inter_500Medium",
    },
    dismissButton: {
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    dismissText: {
      color: Colors.textMuted,
      textDecorationLine: "underline",
    },
    recordingRow: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: Colors.surface,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    recordingTitle: {
      flex: 1,
      color: Colors.text,
    },
    emptyRecordings: {
      gap: 10,
      alignItems: "flex-start",
    },
    returnCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: Colors.surface,
      borderWidth: 1,
      borderColor: Colors.border,
      borderRadius: 12,
      padding: 12,
    },
    returnTitle: {
      color: Colors.text,
      fontFamily: "Inter_500Medium",
    },
    returnAction: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
      paddingHorizontal: 4,
    },
    signInCard: {
      marginHorizontal: 18,
      marginTop: 12,
      padding: 14,
      borderRadius: 12,
      backgroundColor: Colors.surface,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    loadingRow: {
      paddingVertical: 20,
      alignItems: "center",
    },
  });
