import React, { useEffect, useMemo, useRef, useState } from "react";
import {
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
import Colors from "@/constants/colors";
import { useActiveRecording } from "@/lib/active-recording-context";
import { getStringAsync } from "@/lib/clipboard";
import { MAX_RECORD_SCRIPT_LENGTH } from "@/lib/record-script";
import * as Haptics from "@/lib/haptics";
import { useKeepScreenAwake } from "@/lib/keep-awake";
import { useLanguage } from "@/lib/i18n";
import { useTextScale, sf, type TextScale } from "@/lib/typography";
import { formatDuration } from "@/lib/utils";

/**
 * Script panel for the Record screen.
 *
 * A bottom sheet: it covers the lower part of the screen and leaves the top
 * visible. It shows its own elapsed time and Done button, so a reader never
 * has to close it to stop a take. It only reads the recording session; it
 * never starts, pauses or stops a recording by itself.
 *
 * Two modes. Reading (default) shows the saved text in large type. Editing
 * shows a text box; the text is saved when editing ends or the panel closes.
 *
 * Clear removes the saved script in both modes. It asks first, on the row
 * the button is on, so one stray tap cannot erase a long script.
 */
export default function RecordScriptSheet({
  visible,
  text,
  onSave,
  onCollapse,
  onDone,
}: {
  visible: boolean;
  /** The saved script. */
  text: string;
  /** Stores a new script. */
  onSave: (text: string) => void;
  /** Closes the panel without ending the recording. */
  onCollapse: () => void;
  /** Ends the recording, the same as Done on the record card. */
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const ts = useTextScale();
  const insets = useSafeAreaInsets();
  const { state, duration } = useActiveRecording();
  const styles = useMemo(() => makeStyles(ts), [ts]);
  useKeepScreenAwake(visible);

  // A modal window does not shrink when the keyboard opens (the same reason
  // FeedbackModal tracks the keyboard), so the sheet is lifted by the
  // keyboard's height and kept short enough to stay on screen. One rule for
  // Android and iOS; web has no on-screen keyboard events.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS === "web") return;
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setKeyboardHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const keyboardUp = keyboardHeight > 0;

  // Reading position: hiding the panel (for example to pause) and opening it
  // again returns to the same line. The ScrollView is created fresh each time
  // the panel opens, so the offset is restored once its content has a size.
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffset = useRef(0);
  const restoreScroll = useRef(false);
  useEffect(() => {
    if (visible && scrollOffset.current > 0) restoreScroll.current = true;
  }, [visible]);

  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState("");
  // Clear is offered in reading view only when there is a saved script to
  // remove. In the text box the draft is checked where the button is shown.
  const hasScript = text.trim() !== "";
  const [confirmClear, setConfirmClear] = useState(false);

  const startEdit = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraft(text);
    setEdit(true);
  };

  const finishEdit = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSave(draft);
    setEdit(false);
    scrollOffset.current = 0;
  };

  const paste = async () => {
    const clip = await getStringAsync();
    if (clip.trim() !== "") setDraft(clip);
  };

  // One rule for every way the panel closes (hide button, backdrop, system
  // back gesture, and the automatic close when the recording ends): an edit in
  // progress is stored, so closing mid-edit never throws away what was typed,
  // and the panel next opens in reading mode.
  useEffect(() => {
    if (visible) return;
    // The question is closed whether or not an edit was in progress.
    setConfirmClear(false);
    if (!edit) return;
    onSave(draft);
    setEdit(false);
    scrollOffset.current = 0;
  }, [visible, edit, draft, onSave]);

  // Hiding the panel is handled here as well as in the effect above, so the
  // reset does not wait for a later render.
  const handleCollapse = () => {
    setConfirmClear(false);
    if (edit) {
      onSave(draft);
      setEdit(false);
      scrollOffset.current = 0;
    }
    onCollapse();
  };

  const handleDone = () => {
    setConfirmClear(false);
    if (edit) {
      onSave(draft);
      setEdit(false);
      scrollOffset.current = 0;
    }
    onDone();
  };

  const requestClear = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    // The question is answered with the buttons, not by typing. Closing the
    // keyboard gives the sheet its full height back, so the two answers stay
    // on screen on a small phone.
    if (Platform.OS !== "web") Keyboard.dismiss();
    setConfirmClear(true);
  };

  const clearScript = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setDraft("");
    onSave("");
    scrollOffset.current = 0;
    setConfirmClear(false);
  };

  const canFinish = state === "recording" || state === "paused";

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleCollapse}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleCollapse}
          accessibilityRole="button"
          accessibilityLabel={t("record.script.collapse")}
          testID="record-script-backdrop"
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: insets.bottom + 12 },
            keyboardUp && { marginBottom: keyboardHeight, maxHeight: "55%" },
          ]}
        >
          <View style={styles.grip} />

          <View style={styles.header}>
            <Pressable
              onPress={handleCollapse}
              hitSlop={10}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel={t("record.script.collapse")}
              testID="record-script-collapse"
            >
              <Feather name="chevron-down" size={22} color={Colors.textSecondary} />
            </Pressable>
            <Text style={[styles.title, { fontSize: ts.body }]} accessibilityRole="header">
              {t("record.script.title")}
            </Text>
            <View style={styles.headerRight}>
              <View style={styles.timerBox} testID="record-script-timer">
                {state === "recording" && <View style={styles.liveDot} />}
                <Text style={[styles.timerText, { fontSize: ts.sm }]}>{formatDuration(duration)}</Text>
              </View>
              {canFinish && (
                <Pressable
                  onPress={handleDone}
                  style={({ pressed }) => [styles.doneButton, pressed && styles.doneButtonPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.done")}
                  testID="record-script-done"
                >
                  <Feather name="check" size={18} color={Colors.white} />
                  <Text style={[styles.doneText, { fontSize: ts.sm }]}>{t("common.done")}</Text>
                </Pressable>
              )}
            </View>
          </View>

          {edit ? (
            <>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                multiline
                autoFocus
                maxLength={MAX_RECORD_SCRIPT_LENGTH}
                style={[styles.input, { fontSize: ts.body }]}
                placeholder={t("record.script.placeholder")}
                placeholderTextColor={Colors.textMuted}
                accessibilityLabel={t("record.script.title")}
                testID="record-script-input"
              />
              <View style={styles.toolRow}>
                {confirmClear ? null : draft.trim() === "" ? (
                  <Pressable
                    onPress={() => void paste()}
                    style={({ pressed }) => [styles.toolButton, pressed && styles.toolButtonPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={t("record.script.paste")}
                    testID="record-script-paste"
                  >
                    <Feather name="clipboard" size={18} color={Colors.text} />
                    <Text style={[styles.toolText, { fontSize: ts.body2 }]}>{t("record.script.paste")}</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={requestClear}
                    style={({ pressed }) => [styles.toolButton, pressed && styles.toolButtonPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={t("record.script.clear")}
                    testID="record-script-clear"
                  >
                    <Feather name="trash-2" size={18} color={Colors.text} />
                    <Text style={[styles.toolText, { fontSize: ts.body2 }]}>{t("record.script.clear")}</Text>
                  </Pressable>
                )}
                {confirmClear ? null : (
                <Pressable
                  onPress={finishEdit}
                  style={({ pressed }) => [
                    styles.toolButton,
                    styles.toolButtonPrimary,
                    pressed && styles.toolButtonPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={t("record.script.finishEdit")}
                  testID="record-script-finish-edit"
                >
                  <Feather name="check" size={18} color={Colors.white} />
                  <Text style={[styles.toolText, styles.toolTextPrimary, { fontSize: ts.body2 }]}>
                    {t("record.script.finishEdit")}
                  </Text>
                </Pressable>
                )}
              </View>
            </>
          ) : (
            <>
              <ScrollView
                ref={scrollRef}
                testID="record-script-scroll"
                showsVerticalScrollIndicator
                onScroll={(e) => {
                  scrollOffset.current = e.nativeEvent.contentOffset.y;
                }}
                scrollEventThrottle={16}
                onContentSizeChange={() => {
                  if (!restoreScroll.current) return;
                  restoreScroll.current = false;
                  scrollRef.current?.scrollTo({ y: scrollOffset.current, animated: false });
                }}
              >
                <Text
                  selectable
                  style={[styles.scriptText, { fontSize: ts.heading3 }]}
                  testID="record-script-text"
                >
                  {text}
                </Text>
              </ScrollView>
              <View style={styles.toolRow}>
                {!confirmClear && hasScript && (
                  <Pressable
                    onPress={requestClear}
                    style={({ pressed }) => [styles.toolButton, pressed && styles.toolButtonPressed]}
                    accessibilityRole="button"
                    accessibilityLabel={t("record.script.clear")}
                    testID="record-script-clear"
                  >
                    <Feather name="trash-2" size={18} color={Colors.text} />
                    <Text style={[styles.toolText, { fontSize: ts.body2 }]}>{t("record.script.clear")}</Text>
                  </Pressable>
                )}
                {!confirmClear && (
                <Pressable
                  onPress={startEdit}
                  style={({ pressed }) => [styles.toolButton, pressed && styles.toolButtonPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={t("record.script.edit")}
                  testID="record-script-edit"
                >
                  <Feather name="edit-3" size={18} color={Colors.text} />
                  <Text style={[styles.toolText, { fontSize: ts.body2 }]}>{t("record.script.edit")}</Text>
                </Pressable>
                )}
              </View>
            </>
          )}

          {confirmClear && (
            <View
              style={styles.confirmRow}
              accessibilityLiveRegion="polite"
              testID="record-script-clear-confirm"
            >
              <Text style={[styles.confirmText, { fontSize: ts.body2 }]}>{t("record.script.clearConfirm")}</Text>
              <Pressable
                onPress={() => setConfirmClear(false)}
                style={({ pressed }) => [styles.confirmButton, pressed && styles.toolButtonPressed]}
                accessibilityRole="button"
                accessibilityLabel={t("record.script.keep")}
                testID="record-script-clear-cancel"
              >
                <Text style={[styles.confirmText, { fontSize: ts.body2 }]}>{t("record.script.keep")}</Text>
              </Pressable>
              <Pressable
                onPress={clearScript}
                style={({ pressed }) => [styles.confirmButton, styles.confirmDanger, pressed && styles.toolButtonPressed]}
                accessibilityRole="button"
                accessibilityLabel={t("record.script.clearYes")}
                testID="record-script-clear-yes"
              >
                <Feather name="trash-2" size={18} color={Colors.error} />
                <Text style={[styles.confirmText, styles.confirmDangerText, { fontSize: ts.body2 }]}>
                  {t("record.script.clearYes")}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (ts: TextScale) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      alignItems: "center",
      backgroundColor: "rgba(10, 22, 40, 0.6)",
    },
    sheet: {
      width: "100%",
      maxWidth: 720,
      maxHeight: "62%",
      backgroundColor: Colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderWidth: 1,
      borderColor: Colors.border,
      paddingHorizontal: 16,
      ...(Platform.OS === "web"
        ? ({ boxShadow: "0 -8px 40px rgba(0, 0, 0, 0.35)" } as object)
        : {}),
    },
    grip: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: Colors.border,
      marginTop: 8,
      marginBottom: 4,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 52,
    },
    headerButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      justifyContent: "center",
      alignItems: "center",
    },
    headerRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginLeft: "auto",
    },
    title: {
      fontFamily: "Inter_600SemiBold",
      color: Colors.text,
    },
    timerBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: Colors.recording,
    },
    timerText: {
      fontFamily: "Inter_400Regular",
      color: Colors.textSecondary,
      fontVariant: ["tabular-nums"],
    },
    doneButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 22,
      backgroundColor: Colors.recordingButton,
    },
    doneButtonPressed: {
      opacity: 0.8,
    },
    doneText: {
      fontFamily: "Inter_600SemiBold",
      color: Colors.white,
    },
    input: {
      flex: 1,
      minHeight: 120,
      color: Colors.text,
      fontFamily: "Inter_400Regular",
      paddingTop: 8,
    },
    scriptText: {
      fontFamily: "Inter_400Regular",
      color: Colors.text,
      lineHeight: sf(34, ts),
    },
    toolRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 12,
      paddingVertical: 8,
    },
    toolButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 16,
      borderRadius: 24,
      backgroundColor: Colors.surfaceLight,
    },
    toolButtonPrimary: {
      backgroundColor: Colors.primaryButton,
    },
    toolButtonPressed: {
      opacity: 0.8,
    },
    toolText: {
      fontFamily: "Inter_600SemiBold",
      color: Colors.text,
    },
    toolTextPrimary: {
      color: Colors.white,
    },
    confirmRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 8,
      paddingVertical: 8,
    },
    confirmText: {
      flexShrink: 1,
      flexGrow: 1,
      fontFamily: "Inter_400Regular",
      color: Colors.text,
    },
    confirmButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 48,
      paddingHorizontal: 16,
      borderRadius: 24,
      backgroundColor: Colors.surfaceLight,
    },
    confirmDanger: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: Colors.error,
    },
    confirmDangerText: {
      color: Colors.error,
    },
  });
