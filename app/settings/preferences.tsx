import React, { useState, useMemo, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  Platform,
  Switch,
} from "react-native";
import { router } from "@/lib/navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@react-native-vector-icons/feather/static";
import * as Haptics from "@/lib/haptics";
import Colors from "@/constants/colors";
import { useResponsiveLayout } from "@/lib/useResponsiveLayout";
import { useLanguage, type Language } from "@/lib/i18n";
import { useTextScale, useTextSizePref, sf, type TextScale, type TextSizePreference } from "@/lib/typography";
import { useClarifyMode, type ClarifyMode } from "@/lib/clarify-mode";
import { prepareOnDeviceTranscription, isModelDownloaded } from "@/lib/parakeet";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AUTO_RECORD_ON_OPEN_STORAGE_KEY, parseAutoRecordSetting } from "@/lib/auto-record-on-open";
import {
  TRANSCRIPTION_LANGUAGES,
  useTranscriptionLanguage,
  type TranscriptionLanguagePref,
} from "@/lib/transcription-language";


function TextSizeSetting() {
  const { t } = useLanguage();
  const { pref, setPref } = useTextSizePref();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  const options: { key: TextSizePreference; label: string }[] = [
    { key: "small", label: t("settings.textSizeSmall" as any) },
    { key: "medium", label: t("settings.textSizeMedium" as any) },
    { key: "large", label: t("settings.textSizeLarge" as any) },
  ];
  return (
    <View style={aStyles.section}>
      <View style={aStyles.menuRow}>
        <Feather name="type" size={18} color={Colors.textSecondary} />
        <Text style={[aStyles.menuLabel, { flex: 1 }]}>{t("settings.textSize" as any)}</Text>
        <View style={aStyles.langToggle}>
          {options.map((o) => (
            <Pressable
              key={o.key}
              style={[aStyles.langPill, pref === o.key && aStyles.langPillActive]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setPref(o.key);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: pref === o.key }}
              aria-pressed={pref === o.key}
              accessibilityLabel={o.label}
            >
              <Text style={[aStyles.langPillText, pref === o.key && aStyles.langPillTextActive]}>{o.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Text style={{ color: Colors.textMuted, fontSize: ts.body, lineHeight: ts.body * 1.5, paddingHorizontal: 16, paddingBottom: 12 }}>
        {t("settings.textSizePreview" as any)}
      </Text>
    </View>
  );
}

function ClarifyModeSetting() {
  const { t } = useLanguage();
  const { clarifyMode, setClarifyMode } = useClarifyMode();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  const options: { key: ClarifyMode; label: string }[] = [
    { key: "always", label: t("settings.clarifyModeAlways" as any) },
    { key: "when_needed", label: t("settings.clarifyModeWhenNeeded" as any) },
    { key: "never", label: t("settings.clarifyModeNever" as any) },
  ];
  return (
    <View style={aStyles.section}>
      <View style={aStyles.menuRow}>
        <Feather name="help-circle" size={18} color={Colors.textSecondary} />
        <Text style={[aStyles.menuLabel, { flex: 1 }]}>{t("settings.clarifyMode" as any)}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 14 }}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            style={[aStyles.clarifySeg, clarifyMode === o.key && aStyles.clarifySegActive]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setClarifyMode(o.key);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: clarifyMode === o.key }}
            aria-pressed={clarifyMode === o.key}
            accessibilityLabel={o.label}
          >
            <Text
              style={[aStyles.langPillText, clarifyMode === o.key && aStyles.langPillTextActive]}
            >
              {o.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}


function OnDeviceTranscriptionSetting() {
  const { t } = useLanguage();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  const [prepState, setPrepState] = useState<"idle" | "working" | "ready">("idle");
  const [prepPercent, setPrepPercent] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const prepared = await isModelDownloaded();
      if (live) setPrepState(prepared ? "ready" : "idle");
    })();
    return () => { live = false; };
  }, []);

  const startPreparation = () => {
    setPrepState("working");
    setPrepPercent(0);
    void prepareOnDeviceTranscription((percent) => setPrepPercent(percent)).then((result) => {
      setPrepState(result === "ready" ? "ready" : "idle");
      setPrepPercent(null);
    });
  };

  return (
    <View style={aStyles.section}>
      <View style={aStyles.menuRow}>
        <Feather name="smartphone" size={18} color={Colors.textSecondary} />
        <Text style={[aStyles.menuLabel, { flex: 1 }]}>{t("settings.prepareOnDeviceTitle" as any)}</Text>
      </View>
      <Text style={[aStyles.menuLabel, { fontSize: ts.body2, color: Colors.textMuted, paddingHorizontal: 16, paddingBottom: 10 }]}>
        {t("settings.prepareOnDeviceDesc" as any)}
      </Text>
      {prepState === "ready" ? (
        <Text style={[aStyles.menuLabel, { fontSize: ts.body2, paddingHorizontal: 16 }]}>
          {t("settings.prepareOnDeviceReady" as any)}
        </Text>
      ) : prepState === "working" ? (
        <Text style={[aStyles.menuLabel, { fontSize: ts.body2, paddingHorizontal: 16 }]}>
          {t("settings.prepareOnDevicePreparing" as any, { percent: prepPercent ?? 0 })}
        </Text>
      ) : (
        <Pressable
          style={[aStyles.langPill, { alignSelf: "flex-start", marginBottom: 14, marginHorizontal: 16 }]}
          onPress={startPreparation}
          accessibilityRole="button"
          accessibilityLabel={t("settings.prepareOnDeviceAction" as any)}
          testID="prepare-on-device-transcription"
        >
          <Text style={aStyles.langPillText}>{t("settings.prepareOnDeviceAction" as any)}</Text>
        </Pressable>
      )}
    </View>
  );
}

function AutoRecordOnOpenSetting() {
  const { t } = useLanguage();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(AUTO_RECORD_ON_OPEN_STORAGE_KEY).then((val) => {
      if (live) setEnabled(parseAutoRecordSetting(val));
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  return (
    <View style={aStyles.section}>
      <View style={aStyles.menuRow}>
        <Feather name="mic" size={18} color={Colors.textSecondary} />
        <Text style={[aStyles.menuLabel, { flex: 1 }]}>{t("settings.autoRecordOnOpen" as any)}</Text>
        <Switch
          value={enabled}
          onValueChange={(val) => {
            setEnabled(val);
            // Default is OFF; only the exact strings "true"/"false" are stored.
            void AsyncStorage.setItem(AUTO_RECORD_ON_OPEN_STORAGE_KEY, val ? "true" : "false");
          }}
          trackColor={{ false: Colors.border, true: Colors.primary }}
          thumbColor="#fff"
          accessibilityLabel={t("settings.autoRecordOnOpen" as any)}
          accessibilityState={{ selected: enabled }}
          testID="auto-record-on-open"
        />
      </View>
      <Text style={[aStyles.menuLabel, { fontSize: ts.body2, color: Colors.textMuted, paddingHorizontal: 16, paddingBottom: 10 }]}>
        {t("settings.autoRecordOnOpenHint" as any)}
      </Text>
    </View>
  );
}


function TranscriptionLanguageSetting() {
  const { language } = useLanguage();
  const { pref, setPref } = useTranscriptionLanguage();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  return (
    <View style={aStyles.section}>
      <View style={aStyles.menuRow}>
        <Feather name="mic" size={18} color={Colors.textSecondary} />
        <View style={{ flex: 1 }}>
          <Text style={aStyles.menuLabel}>
            {language === "es" ? "Idioma de transcripción" : "Transcription language"}
          </Text>
          <Text style={aStyles.menuSubLabel}>
            {language === "es"
              ? "Para la transcripción en la nube. Automático lo detecta de tu grabación."
              : "For cloud transcription. Auto detects it from your recording."}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingBottom: 14 }}>
        {TRANSCRIPTION_LANGUAGES.map((option) => (
          <Pressable
            key={option.key}
            style={[aStyles.clarifySeg, pref === option.key && aStyles.clarifySegActive]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setPref(option.key as TranscriptionLanguagePref);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: pref === option.key }}
            aria-pressed={pref === option.key}
            accessibilityLabel={option.label}
          >
            <Text
              style={[aStyles.langPillText, pref === option.key && aStyles.langPillTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {option.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {Platform.OS === "android" ? (
        <Text style={{ fontSize: sf(12, ts), fontFamily: "Inter_400Regular", color: Colors.textMuted, lineHeight: sf(17, ts), paddingHorizontal: 16, paddingBottom: 14 }}>
          {language === "es"
            ? "La transcripción en el dispositivo sigue siendo solo en inglés."
            : "On-device transcription remains English-only."}
        </Text>
      ) : null}
    </View>
  );
}

export default function PreferencesScreen() {
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const { t, language, setLanguage } = useLanguage();
  const ts = useTextScale();
  const aStyles = useMemo(() => makeAStyles(ts), [ts]);
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const [privacyExpanded, setPrivacyExpanded] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: Colors.background, paddingTop: insets.top + webTopInset }}>
      <View style={[styles.header, { maxWidth: layout.contentMaxWidth, alignSelf: "center", width: "100%", paddingHorizontal: layout.contentPadding }]}>
        <Pressable
          style={styles.backBtn}
          onPress={() => {
            // UP to the settings hub, deterministically — never a history pop.
            // A history pop answers "where was I?", which for a settings
            // sub-screen can be a completed Stripe checkout; the arrow means
            // "one level up".
            router.replace("/settings" as any);
          }}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t("a11y.goBack")}
        >
          <Feather name="arrow-left" size={24} color={Colors.text} />
        </Pressable>
        <Text style={styles.headerTitle} accessibilityRole="header">
          {language === "es" ? "Preferencias" : "Preferences"}
        </Text>

      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: layout.contentPadding,
          paddingTop: 8,
          paddingBottom: insets.bottom + (Platform.OS === "web" ? 34 : 24),
          maxWidth: layout.contentMaxWidth,
          alignSelf: "center",
          width: "100%",
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={aStyles.section}>
          <View style={aStyles.menuRow}>
            <Feather name="globe" size={18} color={Colors.textSecondary} />
            <Text style={[aStyles.menuLabel, { flex: 1 }]}>{t("lang.language")}</Text>
            <View style={aStyles.langToggle}>
              <Pressable style={[aStyles.langPill, language === "en" && aStyles.langPillActive]} onPress={() => setLanguage("en" as Language)} accessibilityRole="button" accessibilityState={{ selected: language === "en" }} aria-pressed={language === "en"}>
                <Text style={[aStyles.langPillText, language === "en" && aStyles.langPillTextActive]}>EN</Text>
              </Pressable>
              <Pressable style={[aStyles.langPill, language === "es" && aStyles.langPillActive]} onPress={() => setLanguage("es" as Language)} accessibilityRole="button" accessibilityState={{ selected: language === "es" }} aria-pressed={language === "es"}>
                <Text style={[aStyles.langPillText, language === "es" && aStyles.langPillTextActive]}>ES</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <TranscriptionLanguageSetting />

        <TextSizeSetting />

        <ClarifyModeSetting />

        <AutoRecordOnOpenSetting />

        {Platform.OS === "android" ? <OnDeviceTranscriptionSetting /> : null}

        <Pressable
          style={styles.privacyCard}
          onPress={() => setPrivacyExpanded(!privacyExpanded)}
          accessibilityRole="button"
          accessibilityLabel={t("privacy.title")}
          accessibilityState={{ expanded: privacyExpanded }}
        >
          <View style={styles.privacyHeader}>
            <Feather name="shield" size={16} color={Colors.primary} />
            <Text style={styles.privacyTitle}>{t("privacy.title")}</Text>
            <Feather name={privacyExpanded ? "chevron-up" : "chevron-down"} size={18} color={Colors.textMuted} />
          </View>
          {privacyExpanded && (
            <View style={styles.privacyBody}>
              <View style={styles.privacyItem}>
                <Feather name="shield" size={14} color={Colors.textMuted} />
                <Text style={styles.privacyText}>{t("privacy.localBody")}</Text>
              </View>
              <View style={styles.privacyItem}>
                <Feather name="lock" size={14} color={Colors.textMuted} />
                <Text style={styles.privacyText}>{t("privacy.voiceBody")}</Text>
              </View>
              <View style={styles.privacyItem}>
                <Feather name="user" size={14} color={Colors.textMuted} />
                <Text style={styles.privacyText}>{t("privacy.anonymousId")}</Text>
              </View>
              <View style={styles.privacyItem}>
                <Feather name="download" size={14} color={Colors.textMuted} />
                <Text style={styles.privacyText}>{t("privacy.ownershipBody")}</Text>
              </View>
            </View>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

const makeAStyles = (ts: TextScale) => StyleSheet.create({
  section: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 0,
    marginBottom: 16,
    overflow: "hidden",
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
    minHeight: 48,
  },
  menuLabel: {
    fontSize: sf(15, ts),
    fontFamily: "Inter_500Medium",
    color: Colors.text,
  },
  menuSubLabel: {
    marginTop: 4,
    fontSize: sf(12, ts),
    fontFamily: "Inter_400Regular",
    color: Colors.textMuted,
    lineHeight: sf(17, ts),
  },
  advisoryCard: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 4,
  },
  advisoryCardWarn: {
    backgroundColor: "rgba(245, 158, 11, 0.08)",
  },
  advisoryText: {
    fontSize: sf(12, ts),
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    lineHeight: sf(17, ts),
  },
  langToggle: {
    flexDirection: "row",
    backgroundColor: Colors.surfaceLight,
    borderRadius: 8,
    borderWidth: 0,
    overflow: "hidden",
  },
  langPill: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  langPillActive: {
    backgroundColor: "rgba(0, 180, 216, 0.2)",
  },
  langPillText: {
    fontSize: sf(13, ts),
    fontFamily: "Inter_500Medium",
    color: Colors.textMuted,
  },
  langPillTextActive: {
    color: Colors.primary,
    fontFamily: "Inter_600SemiBold",
  },
  clarifySeg: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: Colors.surfaceLight,
    alignItems: "center",
    justifyContent: "center",
  },
  clarifySegActive: {
    backgroundColor: "rgba(0, 180, 216, 0.2)",
  },
});

const makeStyles = (ts: TextScale) => StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: {
    fontSize: sf(18, ts),
    fontFamily: "Inter_700Bold",
    color: Colors.text,
  },
  privacyCard: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    borderWidth: 0,
    marginBottom: 24,
  },
  privacyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  privacyTitle: {
    flex: 1,
    fontSize: sf(14, ts),
    fontFamily: "Inter_600SemiBold",
    color: Colors.text,
  },
  privacyBody: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  privacyItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 10,
  },
  privacyText: {
    flex: 1,
    fontSize: sf(13, ts),
    fontFamily: "Inter_400Regular",
    color: Colors.textSecondary,
    lineHeight: 18,
  },
});
