import React from "react";
import { View, Pressable, Text, StyleSheet } from "react-native";
import { router } from "@/lib/navigation";
import Feather from "@react-native-vector-icons/feather/static";
import Colors from "@/constants/colors";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/i18n";

/**
 * Distance between the measured bottom edge of the host's header row and the
 * top of this menu. Exported once so every host anchors identically instead of
 * each screen inventing its own number.
 */
export const AVATAR_MENU_ANCHOR_GAP = 8;

type Props = {
  visible: boolean;
  onClose: () => void;
  // Tri-state on purpose: `false` means we know the account is on a free plan
  // (label reads "Subscribe"), `true` means paid, and `undefined` means the
  // caller has no tier data — a neutral "Subscription" label is then correct,
  // whereas guessing "free" would tell a paying customer to subscribe.
  isPaidPlan?: boolean;
  // Both offsets are REQUIRED and deliberately have no default. This component
  // does not know where its anchor sits: the host measures its own header row
  // (onLayout -> `headerBottom`) and passes `headerBottom + AVATAR_MENU_ANCHOR_GAP`
  // plus the right inset its positioning parent requires. An optional prop with
  // a fallback would let a host compile while opening an unpositioned menu, and
  // any fallback number fits no screen — required props make the type checker
  // the guard instead.
  topOffset: number;
  rightOffset: number;
};

export default function ProfileDropdown({ visible, onClose, isPaidPlan, topOffset, rightOffset }: Props) {
  const { logout } = useAuth();
  const { t } = useLanguage();

  if (!visible) return null;

  const subscriptionLabel = isPaidPlan === false ? t("drawer.subscribe") : t("subscription.title");

  const navigate = (route: string) => {
    onClose();
    router.push(route as any);
  };

  return (
    <View style={[styles.menu, { top: topOffset, right: rightOffset }]}>
      {/* Points at the live billing panel (Settings → Account): the prepaid
          pivot retired the /choose-plan subscribe page, and this menu is how
          users find "AI Credits & billing" — the legacy plans page behind it
          was the one surface still selling the retired plans. */}
      <Pressable
        style={styles.item}
        onPress={() => navigate("/settings/account?tab=subscription")}
        accessibilityLabel={subscriptionLabel}
        accessibilityRole="button"
        testID="dropdown-subscription"
      >
        <Feather name="credit-card" size={16} color={Colors.textSecondary} />
        <Text style={styles.itemText}>{subscriptionLabel}</Text>
      </Pressable>
      <Pressable
        style={styles.item}
        onPress={() => navigate("/settings")}
        accessibilityLabel={t("a11y.settings")}
        accessibilityRole="button"
      >
        <Feather name="settings" size={16} color={Colors.textSecondary} />
        <Text style={styles.itemText}>{t("a11y.settings")}</Text>
      </Pressable>
      <Pressable
        style={styles.item}
        onPress={() => navigate("/recordings")}
        accessibilityLabel={t("app.recordings")}
        accessibilityRole="button"
        testID="dropdown-recordings"
      >
        <Feather name="list" size={16} color={Colors.textSecondary} />
        <Text style={styles.itemText}>{t("app.recordings")}</Text>
      </Pressable>
      <Pressable
        style={styles.item}
        onPress={() => {
          onClose();
          logout();
        }}
        accessibilityLabel={t("settings.signOut")}
        accessibilityRole="button"
        testID="sign-out-button"
      >
        <Feather name="log-out" size={16} color={Colors.warning || "#F59E0B"} />
        <Text style={[styles.itemText, { color: Colors.warning || "#F59E0B" }]}>{t("settings.signOut")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: "absolute",
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingVertical: 6,
    minWidth: 180,
    zIndex: 9999,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  itemText: {
    fontSize: 15,
    color: Colors.text,
    fontFamily: "Inter_500Medium",
  },
});
