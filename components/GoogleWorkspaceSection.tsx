import React, { useState, useCallback, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  Pressable,
  ActivityIndicator,
  Platform,
  Alert,
} from "react-native";
import Feather from "@react-native-vector-icons/feather/static";
import Colors from "@/constants/colors";
import { getApiUrl, getAuthHeaders } from "@/lib/query-client";
import { WebBrowser } from "@/lib/web-browser";
import * as Haptics from "@/lib/haptics";
import { sf, type TextScale } from "@/lib/typography";

export type GoogleServiceKey = "identity" | "calendar" | "tasks" | "drive" | "docs" | "sheets" | "slides";

export type GoogleAccountPublic = {
  id: string;
  email: string;
  hd: string | null;
  name: string | null;
  picture: string | null;
  isWorkspace: boolean;
  scopes: string[];
  services: GoogleServiceKey[];
  status: "connected" | "needs_reconnect" | "revoked";
  lastError: string | null;
  lastUsedAt: string | number | null;
  createdAt: string | number;
};

export type GoogleStatusResponse = {
  integration: {
    available: boolean;
    oauthClientConfigured: boolean;
    tokenKeyConfigured: boolean;
    stateSecretConfigured: boolean;
    sensitiveScopesEnabled?: boolean;
    missing: string[];
  };
  accounts: GoogleAccountPublic[];
  defaults: Record<string, string>;
};

const SERVICE_PILLS: Array<{
  key: "docs" | "notes" | "calendar" | "tasks" | "slides" | "sheets";
  service: GoogleServiceKey;
  label: string;
  labelEs: string;
  icon: React.ComponentProps<typeof Feather>["name"];
}> = [
  { key: "docs", service: "docs", label: "Docs", labelEs: "Docs", icon: "file-text" },
  { key: "notes", service: "docs", label: "Notes", labelEs: "Notas", icon: "edit-3" },
  { key: "calendar", service: "calendar", label: "Calendar", labelEs: "Calendario", icon: "calendar" },
  { key: "tasks", service: "tasks", label: "Tasks", labelEs: "Tareas", icon: "check-square" },
  { key: "slides", service: "slides", label: "Slides", labelEs: "Slides", icon: "monitor" },
  { key: "sheets", service: "sheets", label: "Sheets", labelEs: "Sheets", icon: "grid" },
];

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

export function GoogleWorkspaceSection({
  status,
  loading,
  onRefresh,
  language,
  ts,
}: {
  status: GoogleStatusResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  language: string;
  ts: TextScale;
}) {
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const isEs = language === "es";

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const openOAuthUrl = useCallback(
    async (url: string) => {
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.location.href = url;
      } else {
        await WebBrowser.openBrowserAsync(url);
        await onRefresh();
      }
    },
    [onRefresh],
  );

  const handleStartConnect = useCallback(
    async (opts?: { service?: GoogleServiceKey; accountId?: string; loginHint?: string }) => {
      const key = opts?.accountId ? `${opts.accountId}:${opts.service || "base"}` : "add";
      setBusyKey(key);
      setErrorText(null);
      try {
        const service = opts?.service || "drive";
        const query = new URLSearchParams();
        const returnTo =
          Platform.OS === "web"
            ? "/settings/integrations?tab=google"
            : "aiforms:///settings/integrations?tab=google";
        query.set("returnTo", returnTo);
        if (opts?.accountId) query.set("accountId", opts.accountId);
        if (opts?.loginHint) query.set("loginHint", opts.loginHint);

        const res = await googleFetch(`/api/google/oauth/${service}/start?${query.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) {
          setErrorText(data.error || (isEs ? "Error al conectar" : "Connection failed"));
          return;
        }
        await openOAuthUrl(data.url);
      } catch (err: any) {
        setErrorText(err?.message || (isEs ? "Error al conectar" : "Connection failed"));
      } finally {
        setBusyKey(null);
      }
    },
    [isEs, openOAuthUrl],
  );

  const handleSetDefault = useCallback(
    async (service: GoogleServiceKey, accountId: string) => {
      setBusyKey(`def:${accountId}:${service}`);
      setErrorText(null);
      try {
        const res = await googleFetch("/api/google/defaults", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ service, accountId }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setErrorText(data.error || (isEs ? "Error" : "Error"));
          return;
        }
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        await onRefresh();
      } finally {
        setBusyKey(null);
      }
    },
    [isEs, onRefresh],
  );

  const handleReconnect = useCallback(
    async (account: GoogleAccountPublic) => {
      setBusyKey(`reconnect:${account.id}`);
      setErrorText(null);
      try {
        const returnTo =
          Platform.OS === "web"
            ? "/settings/integrations?tab=google"
            : "aiforms:///settings/integrations?tab=google";
        const res = await googleFetch(`/api/google/accounts/${encodeURIComponent(account.id)}/reconnect`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ returnTo }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) {
          setErrorText(data.error || (isEs ? "Error" : "Error"));
          return;
        }
        await openOAuthUrl(data.url);
      } finally {
        setBusyKey(null);
      }
    },
    [isEs, openOAuthUrl],
  );

  const handleDisconnect = useCallback(
    (account: GoogleAccountPublic) => {
      const run = async () => {
        setBusyKey(`del:${account.id}`);
        setErrorText(null);
        try {
          const res = await googleFetch(`/api/google/accounts/${encodeURIComponent(account.id)}`, {
            method: "DELETE",
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            setErrorText(data.error || (isEs ? "Error" : "Error"));
            return;
          }
          await onRefresh();
        } finally {
          setBusyKey(null);
        }
      };

      if (Platform.OS === "web") {
        if (typeof window !== "undefined" && window.confirm(`${isEs ? "Desconectar" : "Disconnect"} ${account.email}?`)) {
          void run();
        }
        return;
      }

      Alert.alert(account.email, isEs ? "¿Desconectar?" : "Disconnect?", [
        { text: isEs ? "Cancelar" : "Cancel", style: "cancel" },
        { text: isEs ? "Desconectar" : "Disconnect", style: "destructive", onPress: () => void run() },
      ]);
    },
    [isEs, onRefresh],
  );

  if (loading && !status) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="small" color={Colors.primary} />
      </View>
    );
  }

  const accounts = status?.accounts || [];
  const defaults = status?.defaults || {};
  const sensitiveScopesEnabled = Boolean(status?.integration?.sensitiveScopesEnabled);
  const visibleServicePills = sensitiveScopesEnabled
    ? SERVICE_PILLS
    : SERVICE_PILLS.filter((p) => p.service !== "calendar" && p.service !== "tasks");

  return (
    <View style={styles.wrap}>
      {errorText && (
        <View style={styles.errorRow}>
          <Feather name="alert-circle" size={14} color={Colors.error} />
          <Text style={styles.errorText} numberOfLines={2}>{errorText}</Text>
        </View>
      )}

      {accounts.map((account) => {
        const needsReconnect = account.status !== "connected";
        const monogram = (account.name || account.email || "G").trim().charAt(0).toUpperCase();

        return (
          <View key={account.id} style={styles.card} testID={`google-account-card-${account.id}`}>
            <View style={styles.headerRow}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{monogram}</Text>
              </View>
              <View style={styles.identity}>
                <View style={styles.emailRow}>
                  <Text style={styles.email} numberOfLines={1}>{account.email}</Text>
                  <View style={[styles.dot, needsReconnect && styles.dotWarn]} />
                </View>
                {account.hd && (
                  <Text style={styles.domain} numberOfLines={1}>{account.hd}</Text>
                )}
              </View>
              <View style={styles.actions}>
                {needsReconnect && (
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => void handleReconnect(account)}
                    disabled={busyKey === `reconnect:${account.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`Reconnect ${account.email}`}
                  >
                    {busyKey === `reconnect:${account.id}` ? (
                      <ActivityIndicator size="small" color={Colors.warning} />
                    ) : (
                      <Feather name="refresh-cw" size={15} color={Colors.warning} />
                    )}
                  </Pressable>
                )}
                <Pressable
                  style={styles.iconBtn}
                  onPress={() => handleDisconnect(account)}
                  disabled={busyKey === `del:${account.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Disconnect ${account.email}`}
                  testID={`google-disconnect-${account.id}`}
                >
                  {busyKey === `del:${account.id}` ? (
                    <ActivityIndicator size="small" color={Colors.error} />
                  ) : (
                    <Feather name="trash-2" size={15} color={Colors.error} />
                  )}
                </Pressable>
              </View>
            </View>

            <View style={styles.pillGrid}>
              {visibleServicePills.map((pill) => {
                const granted = account.services.includes(pill.service);
                const isDefault = defaults[pill.service] === account.id;
                const pillBusy =
                  busyKey === `${account.id}:${pill.service}` ||
                  busyKey === `def:${account.id}:${pill.service}`;

                return (
                  <Pressable
                    key={pill.key}
                    style={[
                      styles.serviceChip,
                      granted && styles.serviceChipGranted,
                      isDefault && granted && styles.serviceChipDefault,
                    ]}
                    onPress={() => {
                      if (!granted) {
                        void handleStartConnect({
                          service: pill.service,
                          accountId: account.id,
                          loginHint: account.email,
                        });
                      } else if (accounts.length > 1 && !isDefault) {
                        void handleSetDefault(pill.service, account.id);
                      }
                    }}
                    disabled={pillBusy}
                    accessibilityRole="button"
                    accessibilityLabel={`${pill.label} ${granted ? "enabled" : "connect"}`}
                    testID={`google-service-chip-${pill.key}`}
                  >
                    {pillBusy ? (
                      <ActivityIndicator size="small" color={Colors.primary} />
                    ) : (
                      <Feather
                        name={pill.icon}
                        size={13}
                        color={granted ? Colors.primary : Colors.textMuted}
                      />
                    )}
                    <Text
                      style={[
                        styles.serviceChipText,
                        granted && styles.serviceChipTextGranted,
                      ]}
                    >
                      {isEs ? pill.labelEs : pill.label}
                    </Text>
                    {granted ? (
                      <Feather
                        name={isDefault ? "check" : "circle"}
                        size={11}
                        color={isDefault ? Colors.success : Colors.textMuted}
                      />
                    ) : (
                      <Feather name="plus" size={11} color={Colors.textMuted} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}

      <Pressable
        style={[styles.addBtn, busyKey === "add" && { opacity: 0.6 }]}
        onPress={() => void handleStartConnect()}
        disabled={busyKey === "add"}
        accessibilityRole="button"
        accessibilityLabel={isEs ? "Conectar Google" : "Connect Google"}
        testID="google-connect-button"
      >
        {busyKey === "add" ? (
          <ActivityIndicator size="small" color={Colors.white} />
        ) : (
          <>
            <Feather name={accounts.length > 0 ? "user-plus" : "link"} size={15} color={Colors.white} />
            <Text style={styles.addBtnText}>
              {accounts.length > 0
                ? isEs ? "Agregar Google" : "Add Google"
                : isEs ? "Conectar Google" : "Connect Google"}
            </Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

const makeStyles = (ts: TextScale) =>
  StyleSheet.create({
    wrap: {
      gap: 10,
      paddingTop: 8,
    },
    center: {
      paddingVertical: 32,
      alignItems: "center",
    },
    errorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: Colors.error,
      backgroundColor: Colors.surface,
    },
    errorText: {
      flex: 1,
      color: Colors.error,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
    },
    card: {
      backgroundColor: Colors.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: Colors.border,
      padding: 12,
      gap: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    avatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: Colors.surfaceLight,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: {
      color: Colors.primary,
      fontSize: sf(14, ts),
      fontFamily: "Inter_600SemiBold",
    },
    identity: {
      flex: 1,
      minWidth: 0,
    },
    emailRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    email: {
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_600SemiBold",
      flexShrink: 1,
    },
    dot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: Colors.success,
    },
    dotWarn: {
      backgroundColor: Colors.warning,
    },
    domain: {
      color: Colors.textSecondary,
      fontSize: sf(11, ts),
      fontFamily: "Inter_400Regular",
      marginTop: 2,
    },
    actions: {
      flexDirection: "row",
      gap: 6,
    },
    iconBtn: {
      width: 34,
      height: 34,
      borderRadius: 8,
      backgroundColor: Colors.surfaceLight,
      alignItems: "center",
      justifyContent: "center",
    },
    pillGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    serviceChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surfaceLight,
    },
    serviceChipGranted: {
      borderColor: Colors.border,
    },
    serviceChipDefault: {
      borderColor: Colors.primary,
    },
    serviceChipText: {
      color: Colors.textMuted,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
    },
    serviceChipTextGranted: {
      color: Colors.text,
      fontFamily: "Inter_600SemiBold",
    },
    addBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: Colors.primary,
      paddingVertical: 11,
      paddingHorizontal: 16,
      borderRadius: 10,
    },
    addBtnText: {
      color: Colors.white,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
  });
