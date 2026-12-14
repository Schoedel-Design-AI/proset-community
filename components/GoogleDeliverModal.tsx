import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Modal,
  StyleSheet,
  Text,
  View,
  Pressable,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Linking,
  Platform,
  AppState,
  KeyboardAvoidingView,
} from "react-native";
import Feather from "@react-native-vector-icons/feather/static";
import Colors from "@/constants/colors";
import { getApiUrl, getAuthHeaders } from "@/lib/query-client";
import { WebBrowser } from "@/lib/web-browser";
import * as Haptics from "@/lib/haptics";
import { sf, type TextScale } from "@/lib/typography";
import type { GoogleAccountPublic } from "./GoogleWorkspaceSection";
import { ChipRow } from "./ChipRow";

export type GoogleDeliverTarget = "docs" | "notes" | "calendar" | "tasks" | "slides" | "sheets";

const TARGET_OPTIONS: Array<{
  key: GoogleDeliverTarget;
  label: string;
  labelEs: string;
  icon: React.ComponentProps<typeof Feather>["name"];
}> = [
  { key: "docs", label: "Docs", labelEs: "Docs", icon: "file-text" },
  { key: "notes", label: "Notes", labelEs: "Notas", icon: "edit-3" },
  { key: "calendar", label: "Calendar", labelEs: "Calendario", icon: "calendar" },
  { key: "tasks", label: "Tasks", labelEs: "Tareas", icon: "check-square" },
  { key: "slides", label: "Slides", labelEs: "Slides", icon: "monitor" },
  { key: "sheets", label: "Sheets", labelEs: "Sheets", icon: "grid" },
];

function defaultTargetForConversion(conversionType: string, hasDeckId: boolean): GoogleDeliverTarget {
  if (hasDeckId || conversionType === "slide_deck") return "slides";
  if (conversionType === "calendar_event") return "calendar";
  if (["todo_list", "action_items", "scaffolded_action_items", "adhd_plan"].includes(conversionType)) {
    return "tasks";
  }
  if (["spreadsheet", "statistics", "freelancer_time_log"].includes(conversionType)) {
    return "sheets";
  }
  if (["notes", "summary", "bullet_points", "quick_research"].includes(conversionType)) {
    return "notes";
  }
  return "docs";
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LOOKUP: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function formatClock12(hhmm: string): string {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return hhmm;
  const h24 = parseInt(m[1], 10);
  const mins = m[2];
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mins} ${suffix}`;
}

function parseTimeToken24(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /\ball[\s-]?day\b|\bnone\b/i.test(trimmed)) return "";
  const hm = trimmed.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?\b/i);
  if (hm) {
    let h = parseInt(hm[1], 10);
    const m = parseInt(hm[2], 10);
    const ampm = hm[3]?.toUpperCase();
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }
  }
  const hOnly = trimmed.match(/\b(\d{1,2})\s*(AM|PM)\b/i);
  if (hOnly) {
    let h = parseInt(hOnly[1], 10);
    const ampm = hOnly[2].toUpperCase();
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    if (h >= 0 && h <= 23) return `${String(h).padStart(2, "0")}:00`;
  }
  return "";
}

function parseIsoDateFromText(raw: string): string {
  const iso = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const nat = raw.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  if (nat) {
    const mon = MONTH_LOOKUP[nat[1].toLowerCase()];
    if (mon) {
      return `${nat[3]}-${String(mon).padStart(2, "0")}-${String(parseInt(nat[2], 10)).padStart(2, "0")}`;
    }
  }
  return "";
}

function formatIsoDateShort(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const mon = SHORT_MONTHS[parseInt(m[2], 10) - 1] || m[2];
  return `${mon} ${parseInt(m[3], 10)}, ${m[1]}`;
}

type CalendarEventMeta = {
  title: string | null;
  schedule: string | null;
  startDate: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  eventCount: number;
};

function isValidIsoDate(raw: string): boolean {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function formatDateInputDraft(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "").slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

function formatTimeInputDraft(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const base = isValidIsoDate(isoDate)
    ? (() => {
        const [y, m, d] = isoDate.split("-").map(Number);
        return new Date(Date.UTC(y, m - 1, d));
      })()
    : (() => {
        const now = new Date();
        return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
      })();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

function oauthReturnToForPlatform(): string {
  return Platform.OS === "web"
    ? "/settings/integrations?tab=google"
    : "aiforms:///settings/integrations?tab=google";
}

function extractCalendarEventMeta(content: string): CalendarEventMeta {
  const empty: CalendarEventMeta = {
    title: null,
    schedule: null,
    startDate: "",
    startTime: "",
    endTime: "",
    allDay: true,
    eventCount: 0,
  };
  const text = String(content || "").trim();
  if (!text) return empty;

  // 1. Check JSON event block first
  const jsonCandidate =
    text.match(/```json\s*([\s\S]*?)```/i)?.[1]
    || text.match(/\[\s*\{[\s\S]*\}\s*\]/)?.[0];
  if (jsonCandidate) {
    try {
      const parsed = JSON.parse(jsonCandidate);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.events)
          ? parsed.events
          : [parsed];
      const validEvents = arr.filter(
        (item: any) => item && typeof item === "object" && typeof item.title === "string" && item.title.trim(),
      );
      const first = validEvents[0];
      if (first) {
        const startDate = parseIsoDateFromText(String(first.startDate || ""));
        const startTime = parseTimeToken24(String(first.startTime || ""));
        const endTime = parseTimeToken24(String(first.endTime || ""));
        const allDay = Boolean(first.allDay || !startTime);
        let schedule: string | null = null;
        if (startDate) {
          const dateLabel = formatIsoDateShort(startDate);
          if (startTime && !allDay) {
            schedule = endTime
              ? `${dateLabel} · ${formatClock12(startTime)} – ${formatClock12(endTime)}`
              : `${dateLabel} · ${formatClock12(startTime)}`;
          } else {
            schedule = dateLabel;
          }
        }
        return {
          title: first.title.trim(),
          schedule,
          startDate,
          startTime: allDay ? "" : startTime,
          endTime: allDay ? "" : endTime,
          allDay,
          eventCount: validEvents.length,
        };
      }
    } catch {}
  }

  // 2. Check plain-text CALENDAR FIELDS or SUMMARY key-value lines
  const fieldsMatch = text.match(/(?:^|\n)\s*(?:#{1,6}\s*)?CALENDAR FIELDS[^\n]*\n([\s\S]*)$/i);
  const scanText = fieldsMatch ? fieldsMatch[1] : text;
  let title: string | null = null;
  let startDate = "";
  let startTime = "";
  let endTime = "";
  let allDay: boolean | null = null;
  let eventCount = 0;

  for (const rawLine of scanText.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s+/, "").replace(/^\*\*([^*]+)\*\*\s*:/, "$1:");
    const kv = line.match(/^([a-zA-Z][a-zA-Z0-9 _-]{1,24})\s*:\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase().replace(/[\s_-]+/g, "");
    const val = kv[2].trim();
    if (key === "title" || key === "event") {
      eventCount += 1;
      if (!title) title = val;
    } else if (!startDate && (key === "startdate" || key === "date")) {
      startDate = parseIsoDateFromText(val);
    } else if (key === "starttime" || key === "time") {
      const range = val.split(/\s*(?:-|–|—|\bto\b)\s*/i);
      if (range.length === 2 && parseTimeToken24(range[0]) && parseTimeToken24(range[1])) {
        if (!startTime) {
          startTime = parseTimeToken24(range[0]);
          endTime = parseTimeToken24(range[1]);
          allDay = false;
        }
      } else if (!startTime) {
        startTime = parseTimeToken24(val);
        if (/\ball[\s-]?day\b/i.test(val)) allDay = true;
      }
    } else if (!endTime && key === "endtime") {
      endTime = parseTimeToken24(val);
    } else if (allDay === null && key === "allday") {
      if (/^(true|yes)$/i.test(val)) allDay = true;
      else if (/^(false|no)$/i.test(val)) allDay = false;
    }
  }

  const resolvedAllDay = allDay !== null ? allDay || !startTime : !startTime;
  let schedule: string | null = null;
  if (startDate) {
    const dateLabel = formatIsoDateShort(startDate);
    if (startTime && !resolvedAllDay) {
      schedule = endTime
        ? `${dateLabel} · ${formatClock12(startTime)} – ${formatClock12(endTime)}`
        : `${dateLabel} · ${formatClock12(startTime)}`;
    } else {
      schedule = dateLabel;
    }
  }
  return {
    title,
    schedule,
    startDate,
    startTime: resolvedAllDay ? "" : startTime,
    endTime: resolvedAllDay ? "" : endTime,
    allDay: resolvedAllDay,
    eventCount: startDate && title ? Math.max(1, eventCount) : 0,
  };
}

function deriveTitle(content: string, fallback: string): string {
  const calendarMeta = extractCalendarEventMeta(content);
  if (calendarMeta.title) return calendarMeta.title;

  const lines = String(content || "").trim().split("\n");
  for (const raw of lines.slice(0, 6)) {
    const line = raw.trim();
    if (/^#{1,3}\s*(?:TITLE:\s*)?.+/i.test(line)) {
      const cleaned = line.replace(/^#+\s*(?:TITLE:\s*)?/i, "").trim();
      if (cleaned) return cleaned;
    }
    const subj = line.match(/^(?:subject|title)\s*:\s*(.+)$/i);
    if (subj?.[1]?.trim()) return subj[1].trim();
  }
  return fallback || "Untitled";
}

async function googleFetch(path: string, init: RequestInit = {}) {
  const baseUrl = getApiUrl();
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...((init.headers as Record<string, string>) || {}),
  };
  return fetch(new URL(path, baseUrl).toString(), {
    ...init,
    credentials: "include",
    headers,
  });
}

function withGoogleAuthUser(rawUrl: string, email?: string): string {
  if (!email) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (
      (parsed.hostname === "google.com" || parsed.hostname.endsWith(".google.com"))
      && !parsed.searchParams.has("authuser")
    ) {
      parsed.searchParams.set("authuser", email);
      return parsed.toString();
    }
  } catch {}
  return rawUrl;
}

export function GoogleDeliverModal({
  visible,
  onClose,
  accounts,
  defaults,
  sensitiveScopesEnabled,
  conversionType,
  content,
  fallbackTitle,
  deckId,
  language,
  ts,
}: {
  visible: boolean;
  onClose: () => void;
  accounts: GoogleAccountPublic[];
  defaults: Record<string, string>;
  sensitiveScopesEnabled: boolean;
  conversionType: string;
  content: string;
  fallbackTitle: string;
  deckId?: string | null;
  language: string;
  ts: TextScale;
}) {
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const isEs = language === "es";

  const visibleTargets = useMemo(
    () =>
      sensitiveScopesEnabled
        ? TARGET_OPTIONS
        : TARGET_OPTIONS.filter((opt) => opt.key !== "calendar" && opt.key !== "tasks"),
    [sensitiveScopesEnabled],
  );

  const [target, setTarget] = useState<GoogleDeliverTarget>("docs");
  const [accountId, setAccountId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [notesMode, setNotesMode] = useState<"append" | "new">("append");

  const [subTargets, setSubTargets] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [consentUrl, setConsentUrl] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [result, setResult] = useState<{
    url: string | null;
    created: number;
    deliveredTitle?: string | null;
    deliveredSchedule?: string | null;
  } | null>(null);
  const calendarPreview = useMemo(() => extractCalendarEventMeta(content), [content]);
  const [eventDate, setEventDate] = useState("");
  const [eventStartTime, setEventStartTime] = useState("");
  const [eventEndTime, setEventEndTime] = useState("");
  const [eventAllDay, setEventAllDay] = useState(true);

  useEffect(() => {
    if (!visible) return;
    const rawTarget = defaultTargetForConversion(conversionType, Boolean(deckId));
    const initialTarget =
      !sensitiveScopesEnabled && (rawTarget === "calendar" || rawTarget === "tasks")
        ? "docs"
        : rawTarget;
    setTarget(initialTarget);
    setTitle(deriveTitle(content, fallbackTitle));
    setEventDate(calendarPreview.startDate);
    setEventStartTime(calendarPreview.startTime);
    setEventEndTime(calendarPreview.endTime);
    setEventAllDay(calendarPreview.allDay);
    setNotesMode("append");
    setErrorText(null);
    setResult(null);
    setConsentUrl(null);
    const svcKey = initialTarget === "notes" ? "docs" : initialTarget;
    const defaultAcc = defaults[svcKey] && accounts.some((a) => a.id === defaults[svcKey])
      ? defaults[svcKey]
      : accounts[0]?.id ?? null;
    setAccountId(defaultAcc);
  }, [visible, conversionType, deckId, content, fallbackTitle, accounts, defaults, sensitiveScopesEnabled, calendarPreview]);

  const loadSubTargets = useCallback(
    async (nextTarget: GoogleDeliverTarget, nextAccountId: string | null) => {
      setConsentUrl(null);
      setErrorText(null);
      setSubTargets([]);
      setSelectedSubId(null);

      if (nextTarget !== "calendar" && nextTarget !== "tasks") return;

      setLoadingSubs(true);
      try {
        const params = new URLSearchParams();
        if (nextAccountId) params.set("accountId", nextAccountId);
        params.set("returnTo", oauthReturnToForPlatform());
        const query = `?${params.toString()}`;
        const endpoint = nextTarget === "calendar"
          ? `/api/google/calendars${query}`
          : `/api/google/task-lists${query}`;
        const res = await googleFetch(endpoint);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorText(data.error || (isEs ? "Error al cargar" : "Load failed"));
          return;
        }
        if (data.requiresConsent) {
          setConsentUrl(data.connectUrl || null);
          return;
        }
        if (nextTarget === "calendar") {
          const list = (data.calendars || []).map((c: any) => ({
            id: String(c.id),
            name: c.summary || c.id,
          }));
          setSubTargets(list);
          setSelectedSubId(list[0]?.id ?? "primary");
        } else {
          const list = (data.taskLists || []).map((l: any) => ({
            id: String(l.id),
            name: l.title || l.id,
          }));
          setSubTargets(list);
          setSelectedSubId(list[0]?.id ?? "@default");
        }
      } catch (err: any) {
        setErrorText(err?.message || (isEs ? "Error al cargar" : "Load failed"));
      } finally {
        setLoadingSubs(false);
      }
    },
    [isEs],
  );

  useEffect(() => {
    if (visible && accountId) {
      void loadSubTargets(target, accountId);
    }
  }, [visible, target, accountId, loadSubTargets]);

  const pendingConsentRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      pendingConsentRef.current = false;
      return;
    }
    const refreshAfterConsent = () => {
      if (!pendingConsentRef.current) return;
      pendingConsentRef.current = false;
      if (accountId) {
        void loadSubTargets(target, accountId);
      }
    };
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("focus", refreshAfterConsent);
      return () => window.removeEventListener("focus", refreshAfterConsent);
    }
    let lastState = AppState.currentState;
    const sub = AppState.addEventListener("change", (nextState) => {
      const prev = lastState;
      lastState = nextState;
      if ((prev === "background" || prev === "inactive") && nextState === "active") {
        refreshAfterConsent();
      }
    });
    return () => sub.remove();
  }, [visible, accountId, target, loadSubTargets]);

  const handleOpenConsent = useCallback(async (url: string) => {
    pendingConsentRef.current = true;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      await WebBrowser.openBrowserAsync(url);
    }
  }, []);

  const isSingleCalendarEdit = target === "calendar" && calendarPreview.eventCount <= 1;
  const calendarDateReady = !isSingleCalendarEdit || isValidIsoDate(eventDate);

  const handleConfirmSend = useCallback(async () => {
    if (!calendarDateReady) return;
    setSending(true);
    setErrorText(null);
    try {
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : undefined;
      const res = await googleFetch("/api/google/deliver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed: true,
          target,
          accountId: accountId || undefined,
          title: title.trim() || fallbackTitle,
          content,
          deckId: deckId || undefined,
          notesMode,
          calendarId: target === "calendar" ? selectedSubId || "primary" : undefined,
          taskListId: target === "tasks" ? selectedSubId || "@default" : undefined,
          timeZone: tz,
          returnTo: oauthReturnToForPlatform(),
          ...(isSingleCalendarEdit
            ? {
                eventOverride: {
                  startDate: eventDate.trim(),
                  startTime: eventAllDay ? "" : eventStartTime.trim(),
                  endTime: eventAllDay ? "" : eventEndTime.trim(),
                  allDay: eventAllDay,
                },
              }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.error === "consent_required") {
        setConsentUrl(data.connectUrl || null);
        return;
      }
      if (!res.ok || !data.success) {
        setErrorText(data.error || (isEs ? "Error al enviar" : "Send failed"));
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setResult({
        url: data.url || null,
        created: data.created || 1,
        deliveredTitle: typeof data.deliveredTitle === "string" ? data.deliveredTitle : null,
        deliveredSchedule: typeof data.deliveredSchedule === "string" ? data.deliveredSchedule : null,
      });
    } catch (err: any) {
      setErrorText(err?.message || (isEs ? "Error al enviar" : "Send failed"));
    } finally {
      setSending(false);
    }
  }, [
    calendarDateReady,
    target,
    accountId,
    title,
    fallbackTitle,
    content,
    deckId,
    notesMode,
    selectedSubId,
    isSingleCalendarEdit,
    eventDate,
    eventAllDay,
    eventStartTime,
    eventEndTime,
    isEs,
  ]);

  if (!visible) return null;

  const activeAccountEmail = accounts.find((acc) => acc.id === accountId)?.email;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={styles.backdrop} onPress={onClose}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation?.()}>
            <View style={styles.header}>
              <Feather name="globe" size={18} color={Colors.primary} />
              <Text style={styles.headerTitle}>Google</Text>
              <Pressable
                onPress={onClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={isEs ? "Cerrar" : "Close"}
              >
                <Feather name="x" size={20} color={Colors.textSecondary} />
              </Pressable>
            </View>

            {result ? (
              <View style={styles.successBox}>
                <Feather name="check-circle" size={28} color={Colors.success} />
                <Text style={styles.successLabel}>
                  {result.created > 1
                    ? `${result.created}`
                    : result.deliveredTitle || title.trim() || "Google"}
                </Text>
                {(result.deliveredSchedule || (target === "calendar" && calendarPreview.schedule)) ? (
                  <View style={styles.schedulePill}>
                    <Feather name="calendar" size={13} color={Colors.primary} />
                    <Text style={styles.schedulePillText}>
                      {result.deliveredSchedule || calendarPreview.schedule}
                    </Text>
                  </View>
                ) : null}
                {activeAccountEmail ? (
                  <Text style={styles.successAccountEmail} numberOfLines={1}>
                    {activeAccountEmail}
                  </Text>
                ) : null}
                <View style={styles.successActions}>
                  {result.url && (
                    <Pressable
                      style={styles.primaryBtn}
                      onPress={() => {
                        const targetUrl = withGoogleAuthUser(result.url!, activeAccountEmail);
                        if (Platform.OS === "web" && typeof window !== "undefined") {
                          window.open(targetUrl, "_blank", "noopener,noreferrer");
                        } else {
                          void Linking.openURL(targetUrl);
                        }
                      }}
                      accessibilityRole="link"
                    >
                      <Feather name="external-link" size={14} color={Colors.white} />
                      <Text style={styles.primaryBtnText}>{isEs ? "Abrir" : "Open"}</Text>
                    </Pressable>
                  )}
                  <Pressable style={styles.secondaryBtn} onPress={onClose} accessibilityRole="button">
                    <Text style={styles.secondaryBtnText}>{isEs ? "Listo" : "Done"}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.formScrollBody}
              >
              {accounts.length > 1 && (
                <ChipRow style={styles.accountRow}>
                  {accounts.map((acc) => {
                    const active = acc.id === accountId;
                    return (
                      <Pressable
                        key={acc.id}
                        style={[styles.accountChip, active && styles.accountChipActive]}
                        onPress={() => setAccountId(acc.id)}
                        accessibilityRole="button"
                      >
                        <Text style={[styles.accountChipText, active && styles.accountChipTextActive]} numberOfLines={1}>
                          {acc.email}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ChipRow>
              )}

              <View style={styles.pillGrid}>
                {visibleTargets.map((opt) => {
                  const active = target === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      style={[styles.pill, active && styles.pillActive]}
                      onPress={() => setTarget(opt.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      testID={`google-deliver-target-${opt.key}`}
                    >
                      <Feather
                        name={opt.icon}
                        size={13}
                        color={active ? Colors.white : Colors.textSecondary}
                      />
                      <Text style={[styles.pillText, active && styles.pillTextActive]}>
                        {isEs ? opt.labelEs : opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {target === "notes" && (
                <View style={styles.modeRow}>
                  <Pressable
                    style={[styles.modeChip, notesMode === "append" && styles.modeChipActive]}
                    onPress={() => setNotesMode("append")}
                    accessibilityRole="button"
                  >
                    <Feather name="book" size={12} color={notesMode === "append" ? Colors.primary : Colors.textSecondary} />
                    <Text style={[styles.modeChipText, notesMode === "append" && styles.modeChipTextActive]}>
                      Proset Notes
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.modeChip, notesMode === "new" && styles.modeChipActive]}
                    onPress={() => setNotesMode("new")}
                    accessibilityRole="button"
                  >
                    <Feather name="file-plus" size={12} color={notesMode === "new" ? Colors.primary : Colors.textSecondary} />
                    <Text style={[styles.modeChipText, notesMode === "new" && styles.modeChipTextActive]}>
                      {isEs ? "Nuevo Doc" : "New Doc"}
                    </Text>
                  </Pressable>
                </View>
              )}

              {(target === "calendar" || target === "tasks") && (
                <View style={styles.subBox}>
                  {loadingSubs ? (
                    <ActivityIndicator size="small" color={Colors.primary} style={{ paddingVertical: 10 }} />
                  ) : consentUrl ? (
                    <Pressable
                      style={styles.primaryBtn}
                      onPress={() => void handleOpenConsent(consentUrl)}
                      accessibilityRole="button"
                    >
                      <Feather name="unlock" size={14} color={Colors.white} />
                      <Text style={styles.primaryBtnText}>
                        {isEs ? "Autorizar" : "Authorize"}
                      </Text>
                    </Pressable>
                  ) : (
                    <ScrollView style={styles.subList} nestedScrollEnabled>
                      {subTargets.map((item) => {
                        const active = selectedSubId === item.id;
                        return (
                          <Pressable
                            key={item.id}
                            style={[styles.subRow, active && styles.subRowActive]}
                            onPress={() => setSelectedSubId(item.id)}
                            accessibilityRole="button"
                          >
                            <Text style={[styles.subText, active && styles.subTextActive]} numberOfLines={1}>
                              {item.name}
                            </Text>
                            {active && <Feather name="check" size={14} color={Colors.primary} />}
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}
                </View>
              )}

              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder={isEs ? "Título" : "Title"}
                placeholderTextColor={Colors.textMuted}
                style={styles.input}
                accessibilityLabel={isEs ? "Título" : "Title"}
              />

              {target === "calendar" ? (
                calendarPreview.eventCount > 1 ? (
                  <View style={styles.scheduleRow}>
                    <Feather name="calendar" size={13} color={Colors.primary} />
                    <Text style={styles.scheduleRowText}>
                      {isEs
                        ? `${calendarPreview.eventCount} eventos`
                        : `${calendarPreview.eventCount} events`}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.calendarFieldsWrap}>
                    <View style={styles.calendarFieldRow}>
                      <View
                        style={[
                          styles.calendarInputBox,
                          !isValidIsoDate(eventDate) && styles.calendarInputMissing,
                        ]}
                      >
                        <Feather
                          name="calendar"
                          size={14}
                          color={isValidIsoDate(eventDate) ? Colors.primary : Colors.warning}
                        />
                        {Platform.OS === "web" ? (
                          React.createElement("input", {
                            type: "date",
                            value: eventDate,
                            onChange: (e: any) => setEventDate(String(e?.target?.value || "")),
                            "aria-label": isEs ? "Fecha" : "Date",
                            "data-testid": "google-calendar-date-input",
                            style: {
                              flex: 1,
                              minWidth: 0,
                              background: "transparent",
                              border: "none",
                              outline: "none",
                              color: Colors.text,
                              fontFamily: "Inter_400Regular, sans-serif",
                              fontSize: sf(13, ts),
                              colorScheme: "dark",
                            },
                          })
                        ) : (
                          <>
                            <TextInput
                              value={eventDate}
                              onChangeText={(val) => setEventDate(formatDateInputDraft(val))}
                              placeholder="YYYY-MM-DD"
                              placeholderTextColor={Colors.textMuted}
                              keyboardType="numbers-and-punctuation"
                              autoCorrect={false}
                              autoCapitalize="none"
                              maxLength={10}
                              style={styles.calendarNativeInput}
                              accessibilityLabel={isEs ? "Fecha" : "Date"}
                              testID="google-calendar-date-input"
                            />
                            <Pressable
                              onPress={() => setEventDate((d) => shiftIsoDate(d, -1))}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={isEs ? "Día anterior" : "Previous day"}
                            >
                              <Feather name="chevron-left" size={16} color={Colors.textSecondary} />
                            </Pressable>
                            <Pressable
                              onPress={() => setEventDate((d) => shiftIsoDate(d, 1))}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={isEs ? "Día siguiente" : "Next day"}
                            >
                              <Feather name="chevron-right" size={16} color={Colors.textSecondary} />
                            </Pressable>
                          </>
                        )}
                      </View>
                      <Pressable
                        style={[styles.allDayChip, eventAllDay && styles.allDayChipActive]}
                        onPress={() => {
                          const nextAllDay = !eventAllDay;
                          setEventAllDay(nextAllDay);
                          if (!nextAllDay && !eventStartTime) {
                            setEventStartTime("09:00");
                            setEventEndTime("10:00");
                          }
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: eventAllDay }}
                        testID="google-calendar-allday-toggle"
                      >
                        <Text style={[styles.allDayChipText, eventAllDay && styles.allDayChipTextActive]}>
                          {isEs ? "Todo el día" : "All day"}
                        </Text>
                      </Pressable>
                    </View>

                    {!eventAllDay && (
                      <View style={styles.calendarFieldRow}>
                        <View style={styles.calendarInputBox}>
                          <Feather name="clock" size={14} color={Colors.textSecondary} />
                          {Platform.OS === "web" ? (
                            React.createElement("input", {
                              type: "time",
                              value: eventStartTime,
                              onChange: (e: any) => setEventStartTime(String(e?.target?.value || "")),
                              "aria-label": isEs ? "Inicio" : "Start",
                              "data-testid": "google-calendar-start-input",
                              style: {
                                flex: 1,
                                minWidth: 0,
                                background: "transparent",
                                border: "none",
                                outline: "none",
                                color: Colors.text,
                                fontFamily: "Inter_400Regular, sans-serif",
                                fontSize: sf(13, ts),
                                colorScheme: "dark",
                              },
                            })
                          ) : (
                            <TextInput
                              value={eventStartTime}
                              onChangeText={(val) => setEventStartTime(formatTimeInputDraft(val))}
                              placeholder="09:00"
                              placeholderTextColor={Colors.textMuted}
                              keyboardType="numbers-and-punctuation"
                              autoCorrect={false}
                              autoCapitalize="none"
                              maxLength={5}
                              style={styles.calendarNativeInput}
                              accessibilityLabel={isEs ? "Inicio" : "Start"}
                              testID="google-calendar-start-input"
                            />
                          )}
                        </View>
                        <Text style={styles.timeSeparator}>–</Text>
                        <View style={styles.calendarInputBox}>
                          {Platform.OS === "web" ? (
                            React.createElement("input", {
                              type: "time",
                              value: eventEndTime,
                              onChange: (e: any) => setEventEndTime(String(e?.target?.value || "")),
                              "aria-label": isEs ? "Fin" : "End",
                              "data-testid": "google-calendar-end-input",
                              style: {
                                flex: 1,
                                minWidth: 0,
                                background: "transparent",
                                border: "none",
                                outline: "none",
                                color: Colors.text,
                                fontFamily: "Inter_400Regular, sans-serif",
                                fontSize: sf(13, ts),
                                colorScheme: "dark",
                              },
                            })
                          ) : (
                            <TextInput
                              value={eventEndTime}
                              onChangeText={(val) => setEventEndTime(formatTimeInputDraft(val))}
                              placeholder="10:00"
                              placeholderTextColor={Colors.textMuted}
                              keyboardType="numbers-and-punctuation"
                              autoCorrect={false}
                              autoCapitalize="none"
                              maxLength={5}
                              style={styles.calendarNativeInput}
                              accessibilityLabel={isEs ? "Fin" : "End"}
                              testID="google-calendar-end-input"
                            />
                          )}
                        </View>
                      </View>
                    )}
                  </View>
                )
              ) : null}

              <ScrollView style={styles.previewBox} nestedScrollEnabled>
                <Text style={styles.previewText} numberOfLines={7}>
                  {content}
                </Text>
              </ScrollView>

              {errorText && (
                <View style={styles.errorRow}>
                  <Feather name="alert-circle" size={14} color={Colors.error} />
                  <Text style={styles.errorText} numberOfLines={2}>{errorText}</Text>
                </View>
              )}

              <View style={styles.footer}>
                <Pressable style={styles.secondaryBtn} onPress={onClose} accessibilityRole="button">
                  <Text style={styles.secondaryBtnText}>{isEs ? "Cancelar" : "Cancel"}</Text>
                </Pressable>
                <Pressable
                  style={[styles.primaryBtn, (sending || Boolean(consentUrl) || !calendarDateReady) && { opacity: 0.5 }]}
                  disabled={sending || Boolean(consentUrl) || !calendarDateReady}
                  onPress={() => void handleConfirmSend()}
                  accessibilityRole="button"
                  testID="google-deliver-confirm"
                >
                  {sending ? (
                    <ActivityIndicator size="small" color={Colors.white} />
                  ) : (
                    <>
                      <Feather name="send" size={14} color={Colors.white} />
                      <Text style={styles.primaryBtnText}>{isEs ? "Enviar" : "Send"}</Text>
                    </>
                  )}
                </Pressable>
              </View>
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (ts: TextScale) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.65)",
      justifyContent: "center",
      alignItems: "center",
      padding: 16,
    },
    sheet: {
      width: "100%",
      maxWidth: 460,
      maxHeight: "90%",
      backgroundColor: Colors.surface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: Colors.border,
      padding: 16,
      gap: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    headerTitle: {
      flex: 1,
      color: Colors.text,
      fontSize: sf(16, ts),
      fontFamily: "Inter_600SemiBold",
    },
    accountRow: {
      flexGrow: 0,
    },
    accountChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
      marginRight: 6,
    },
    accountChipActive: {
      borderColor: Colors.primary,
    },
    accountChipText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
    },
    accountChipTextActive: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
    },
    pillGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
    },
    pillActive: {
      backgroundColor: Colors.primary,
      borderColor: Colors.primary,
    },
    pillText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_600SemiBold",
    },
    pillTextActive: {
      color: Colors.white,
    },
    modeRow: {
      flexDirection: "row",
      gap: 8,
    },
    modeChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
    },
    modeChipActive: {
      borderColor: Colors.primary,
    },
    modeChipText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
    },
    modeChipTextActive: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
    },
    subBox: {
      maxHeight: 120,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
      padding: 6,
    },
    subList: {
      maxHeight: 108,
    },
    subRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 7,
      paddingHorizontal: 8,
      borderRadius: 6,
      gap: 8,
    },
    subRowActive: {
      backgroundColor: Colors.surface,
    },
    subText: {
      flex: 1,
      color: Colors.text,
      fontSize: sf(13, ts),
      fontFamily: "Inter_400Regular",
    },
    subTextActive: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
    },
    input: {
      backgroundColor: Colors.surfaceLight,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_400Regular",
    },
    previewBox: {
      maxHeight: 100,
      backgroundColor: Colors.surfaceLight,
      borderRadius: 8,
      padding: 10,
    },
    previewText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
      lineHeight: 18,
    },
    errorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    errorText: {
      flex: 1,
      color: Colors.error,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
    },
    footer: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: Colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 8,
    },
    primaryBtnText: {
      color: Colors.white,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
    secondaryBtn: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    secondaryBtnText: {
      color: Colors.text,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
    successBox: {
      alignItems: "center",
      paddingVertical: 16,
      gap: 12,
    },
    successLabel: {
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_600SemiBold",
      textAlign: "center",
    },
    successAccountEmail: {
      color: Colors.textMuted,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
      textAlign: "center",
    },
    formScrollBody: {
      gap: 12,
    },
    scheduleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 2,
    },
    scheduleRowText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
    },
    calendarFieldsWrap: {
      gap: 8,
    },
    calendarFieldRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    calendarInputBox: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: Colors.surfaceLight,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      paddingHorizontal: 10,
      paddingVertical: 7,
      minHeight: 38,
    },
    calendarInputMissing: {
      borderColor: Colors.warning,
    },
    calendarNativeInput: {
      flex: 1,
      color: Colors.text,
      fontSize: sf(13, ts),
      fontFamily: "Inter_400Regular",
      padding: 0,
    },
    allDayChip: {
      paddingHorizontal: 10,
      paddingVertical: 8,
      minHeight: 38,
      justifyContent: "center",
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
    },
    allDayChipActive: {
      borderColor: Colors.primary,
      backgroundColor: Colors.primary + "1A",
    },
    allDayChipText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_500Medium",
    },
    allDayChipTextActive: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
    },
    timeSeparator: {
      color: Colors.textMuted,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
    },
    schedulePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: Colors.surfaceLight,
    },
    schedulePillText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
    },
    successActions: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4,
    },
  });
