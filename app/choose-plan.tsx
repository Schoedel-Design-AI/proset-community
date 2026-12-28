import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "@/lib/navigation";
import Feather from "@react-native-vector-icons/feather/static";
import { useSafeAreaInsets } from "react-native-safe-area-context";
const expoFetch = globalThis.fetch;
import Colors from "@/constants/colors";
import { useAuth } from "@/lib/auth-context";
import { getApiUrl, getAuthHeaders } from "@/lib/query-client";
import { sf, useTextScale, type TextScale } from "@/lib/typography";
import { useLanguage } from "@/lib/i18n";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getAnnualSavings, getPlanFeatures, PLAN_PRICES } from "@shared/plan-limits";
import {
  isUpwardPlanChange,
  STORAGE_ADDON_CATALOG,
  TOKEN_PACK_CATALOG,
  TOKEN_PACK_IDS,
  type PaidPlan,
  type PlanCommitment,
} from "@shared/stripe-catalog";
import { trackPlausibleEvent, trackPlausibleEventOnce } from "@/lib/plausible";
import {
  findRevenueCatPackage,
  getOfferings,
  getSubscriptionManagementUrl,
  setupPurchases,
} from "@/lib/purchases";
import type { PurchasesOffering, PurchasesPackage } from "react-native-purchases";

type BillingInterval = "month" | "year";
type PublicTier = "free" | "base" | "pro";
type DisplayTier = PublicTier | "super-admin";

type SubscriptionResponse = {
  tier?: string | null;
  displayTier?: string | null;
  active?: boolean;
  /**
   * The interval the account's Stripe subscription bills on. Server truth: the
   * interval lives on the Stripe price, so the client cannot infer it from the
   * tier, and a yearly customer must not be shown a monthly comparison.
   */
  planInterval?: string | null;
  /** Extra storage the account pays for, in GB. Drives the add-on row. */
  storageAddonGb?: number | null;
  billingSources?: {
    stripe?: boolean;
    revenueCat?: boolean;
  };
  checkout?: {
    amountTotal: number | null;
    currency: string | null;
  };
};

type CloudSyncStatus = {
  enabled?: boolean;
  syncAllowed?: boolean;
  inGracePeriod?: boolean;
};

const PLAN_COPY: Record<PublicTier, {
  name: string;
  monthlyPrice: number;
  yearlyPrice: number;
  description: string;
  features: string[];
  recommended?: boolean;
}> = {
  free: {
    ...PLAN_PRICES.free,
    description: "Start with core voice capture and lighter conversions.",
    features: getPlanFeatures("free"),
  },
  base: {
    ...PLAN_PRICES.base,
    description: "For day-to-day use across all standard Proset workflows.",
    recommended: true,
    features: getPlanFeatures("base"),
  },
  pro: {
    ...PLAN_PRICES.pro,
    description: "For heavier work with advanced usage behavior already included.",
    features: getPlanFeatures("pro"),
  },
};

/** Bilingual plan card copy (ES = Mexican/Latin American, tú form). */
const PLAN_COPY_ES: Record<PublicTier, { description: string }> = {
  free: { description: "Comienza con la captura de voz esencial y conversiones ligeras." },
  base: { description: "Para el uso diario en todos los flujos estándar de Proset." },
  pro: { description: "Para trabajo intenso con funciones avanzadas ya incluidas." },
};


function normalizePlanTier(tier?: string | null): PublicTier {
  const normalizedTier = String(tier || "").toLowerCase();
  if (normalizedTier === "pro") return "pro";
  if (normalizedTier === "base" || normalizedTier === "plus" || normalizedTier === "cloud_plus") return "base";
  return "free";
}

function normalizeDisplayTier(tier?: string | null, displayTier?: string | null): DisplayTier {
  const normalizedDisplay = String(displayTier || tier || "").toLowerCase();
  if (normalizedDisplay === "super-admin") return "super-admin";
  return normalizePlanTier(normalizedDisplay);
}

function normalizeBillingInterval(value?: string | null): BillingInterval | null {
  const normalized = String(value || "").toLowerCase();
  if (normalized === "year" || normalized === "yearly" || normalized === "annual") return "year";
  if (normalized === "month" || normalized === "monthly") return "month";
  return null;
}

function formatPrice(cents: number, language: string = "en") {
  return cents === 0 ? (language === "es" ? "Gratis" : "Free") : `$${(cents / 100).toFixed(2)}`;
}

export default function ChoosePlanScreen() {
  const insets = useSafeAreaInsets();
  const { user, refreshUser } = useAuth();
  const { language, t } = useLanguage();
  const ts = useTextScale();
  const styles = useMemo(() => makeStyles(ts), [ts]);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>("month");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [currentTier, setCurrentTier] = useState<PublicTier>("free");
  const [displayTier, setDisplayTier] = useState<DisplayTier>("free");
  const [, setCloudSyncActive] = useState(false);
  const [stateLoading, setStateLoading] = useState(true);
  const [offering, setOffering] = useState<PurchasesOffering | null>(null);
  const [billingEnabled, setBillingEnabled] = useState(true);
  const [billingStatusFailed, setBillingStatusFailed] = useState(false);
  const [billingReloadKey, setBillingReloadKey] = useState(0);
  const [planPurchasesEnabled, setPlanPurchasesEnabled] = useState(true);
  const [hasActivePaidSubscription, setHasActivePaidSubscription] = useState(false);
  const [hasActiveWebSubscription, setHasActiveWebSubscription] = useState(false);
  const [planInterval, setPlanInterval] = useState<BillingInterval | null>(null);
  const [storageAddonGb, setStorageAddonGb] = useState(0);
  const [preselectedPlan, setPreselectedPlan] = useState<PublicTier | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const plansTopRef = useRef(0);
  const cardTopRef = useRef<Partial<Record<PublicTier, number>>>({});

  // Pre-highlight a plan chosen on the landing page (stashed by login.tsx).
  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem("proset-plan-intent")
      .then((val) => {
        if (cancelled) return;
        if (val === "free" || val === "base" || val === "pro") {
          setPreselectedPlan(val);
        }
        return AsyncStorage.removeItem("proset-plan-intent");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Scroll the pre-selected card into view once its layout is known.
  useEffect(() => {
    if (!preselectedPlan) return;
    const cardY = cardTopRef.current[preselectedPlan];
    if (typeof cardY !== "number") return;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({
        y: Math.max(0, plansTopRef.current + cardY - 20),
        animated: true,
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [preselectedPlan]);

  const [promoCode, setPromoCode] = useState("");
  const [redeemingPromo, setRedeemingPromo] = useState(false);
  const [promoMessage, setPromoMessage] = useState<{type: "error"|"success", text: string} | null>(null);
  // Set when the customer returns from a completed hosted checkout. Without a
  // forward action this page is a dead end: the plan they just bought renders as
  // "Current Plan", the other paid plans are locked, and nothing returns them to
  // the app with the entitlement they just paid for.
  const [checkoutConfirmedTier, setCheckoutConfirmedTier] = useState<string | null>(null);
  // The proration disclosure is tap-to-reveal: it is a real purchase fact worth
  // stating, and the app's design rules put explanatory copy behind a tooltip
  // rather than on the card. The trigger is an info icon; the text carries the
  // accessibility label so nothing is lost to a screen reader.
  const [showProrationTooltip, setShowProrationTooltip] = useState(false);

  /**
   * Account state, applied in ONE place. A completed upgrade and a fresh page
   * load must land on the same screen state; two appliers would drift, and the
   * drift would show up as a customer whose plan screen still offers the plan
   * they just bought.
   */
  const applySubscriptionState = useCallback((subscription: SubscriptionResponse | null) => {
    setCurrentTier(normalizePlanTier(subscription?.tier));
    setDisplayTier(normalizeDisplayTier(subscription?.tier, subscription?.displayTier));
    setHasActivePaidSubscription(
      subscription?.billingSources?.stripe === true
      || subscription?.billingSources?.revenueCat === true,
    );
    setHasActiveWebSubscription(subscription?.billingSources?.stripe === true);
    setPlanInterval(normalizeBillingInterval(subscription?.planInterval));
    setStorageAddonGb(typeof subscription?.storageAddonGb === "number" ? subscription.storageAddonGb : 0);
  }, []);

  const refreshSubscriptionState = useCallback(async () => {
    const subscription = await expoFetch(new URL("/api/stripe/subscription", getApiUrl()).toString(), {
      credentials: "include",
      headers: getAuthHeaders(),
    })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null) as SubscriptionResponse | null;
    applySubscriptionState(subscription);
  }, [applySubscriptionState]);

  const handleRedeemPromo = useCallback(async () => {
    const code = promoCode.trim();
    if (!code) return;
    setRedeemingPromo(true);
    setPromoMessage(null);
    try {
      const baseUrl = getApiUrl();
      const response = await expoFetch(new URL("/api/stripe/redeem-coupon", baseUrl).toString(), {
        method: "POST",
        credentials: "include",
        headers: {
          ...getAuthHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || (language === "es" ? "Código promocional no válido." : "Invalid promo code."));
      }
      setPromoMessage({ type: "success", text: language === "es" ? `¡Listo! Ahora tienes acceso ${data.tier}.` : `Success! You now have ${data.tier} access.` });
      setPromoCode("");
      await refreshUser();
      
      const [subscriptionRes] = await Promise.all([
        expoFetch(new URL("/api/stripe/subscription", baseUrl).toString(), {
          credentials: "include",
          headers: getAuthHeaders(),
        }).then((response) => response.ok ? response.json() : null).catch(() => null),
      ]);
      const subscription = subscriptionRes as SubscriptionResponse | null;
      if (subscription) {
          applySubscriptionState(subscription);
      }
    } catch (err: any) {
      setPromoMessage({ type: "error", text: err?.message || (language === "es" ? "Código promocional no válido." : "Invalid promo code.") });
    } finally {
      setRedeemingPromo(false);
    }
  }, [promoCode, refreshUser, language, applySubscriptionState]);

  useEffect(() => {
    const loadState = async () => {
      setStateLoading(true);
      try {
        const baseUrl = getApiUrl();
        let billingStatus: any = null;
        let statusFailed = false;
        try {
          const statusResponse = await expoFetch(new URL(
            Platform.OS === "web" ? "/api/stripe/status" : "/api/billing/status",
            baseUrl,
          ).toString(), {
            credentials: "include",
            headers: getAuthHeaders(),
          });
          if (!statusResponse.ok) {
            statusFailed = true;
          } else {
            billingStatus = await statusResponse.json().catch(() => {
              statusFailed = true;
              return null;
            });
            if (!billingStatus) statusFailed = true;
          }
        } catch {
          statusFailed = true;
        }
        setBillingStatusFailed(statusFailed);
        const webBillingEnabled = statusFailed ? true : Platform.OS !== "web" || billingStatus?.enabled !== false;
        setBillingEnabled(webBillingEnabled);
        setPlanPurchasesEnabled(statusFailed ? true : billingStatus?.planPurchasesEnabled !== false);
        if (Platform.OS === "web") {
          const params = new URLSearchParams(window.location.search);
          const sessionId = params.get("session_id");
          if (webBillingEnabled && params.get("subscription") === "success" && sessionId) {
            const reconciliation = await expoFetch(new URL("/api/stripe/reconcile-checkout", baseUrl).toString(), {
              method: "POST",
              credentials: "include",
              headers: {
                ...getAuthHeaders(),
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ sessionId }),
            });
            if (!reconciliation.ok) {
              throw new Error(language === "es" ? "Tu pago se completó, pero Proset aún está verificando la suscripción. Actualiza esta página en un momento." : "Your payment succeeded, but Proset is still verifying the subscription. Refresh this page in a moment.");
            }
            const confirmedSubscription = await reconciliation.json() as SubscriptionResponse;
            const confirmedTier = normalizePlanTier(confirmedSubscription.tier);
            if (confirmedSubscription.active && confirmedTier !== "free") {
              const amountTotal = confirmedSubscription.checkout?.amountTotal;
              const currency = confirmedSubscription.checkout?.currency?.toUpperCase();
              trackPlausibleEventOnce(`subscription-purchase:${sessionId}`, "subscription_purchase", {
                props: {
                  plan: confirmedTier,
                  billing_source: "stripe",
                },
                ...(currency === "USD" && typeof amountTotal === "number"
                  ? { revenue: { currency: "USD", amount: amountTotal / 100 } }
                  : {}),
              });
            }
            await refreshUser();
            setCheckoutConfirmedTier(confirmedTier);
            window.history.replaceState({}, "", "/choose-plan");
          }
        } else {
          await setupPurchases(user?.id);
          const offerings = await getOfferings();
          setOffering(offerings?.current || null);
        }

        const [subscriptionRes, cloudSyncRes] = await Promise.all([
          webBillingEnabled
            ? expoFetch(new URL("/api/stripe/subscription", baseUrl).toString(), {
                credentials: "include",
                headers: getAuthHeaders(),
              }).then((response) => response.ok ? response.json() : null).catch(() => null)
            : Promise.resolve(null),
          expoFetch(new URL("/api/cloud-sync", baseUrl).toString(), {
            credentials: "include",
            headers: getAuthHeaders(),
          }).then((response) => response.ok ? response.json() : null).catch(() => null),
        ]);

        const subscription = subscriptionRes as SubscriptionResponse | null;
        const cloudSync = cloudSyncRes as CloudSyncStatus | null;

        applySubscriptionState(subscription);
        setCloudSyncActive(Boolean(cloudSync?.enabled || cloudSync?.syncAllowed || cloudSync?.inGracePeriod));
      } finally {
        setStateLoading(false);
      }
    };

    loadState();
  }, [refreshUser, user?.id, language, applySubscriptionState, billingReloadKey]);

  const findNativePackage = useCallback((plan: PublicTier, interval: BillingInterval): PurchasesPackage | undefined => {
    if (plan === "free") return undefined;
    return findRevenueCatPackage(offering, plan, interval);
  }, [offering]);

  // ---------------------------------------------------------------------------
  // The page has TWO jobs and they are not one screen.
  //
  // A free account is CHOOSING: compare the ladder, one primary CTA. A paying
  // account is CHANGING, and for it the page must do three things — state the
  // plan it holds, make the next step up actually purchasable, and keep every
  // downgrade-shaped control honest about where it leads. The single static
  // ladder this replaced did the opposite for a paying account: it disabled
  // every paid plan the account did not already hold and left "Continue with
  // Free" — a no-op that only flags hasSeenPlanSelection — as the ONE live
  // control, so the only thing the page offered a paying customer was a
  // cancellation-shaped button that cancelled nothing.
  // ---------------------------------------------------------------------------
  const isPayingAccount = hasActivePaidSubscription;
  const accountInterval: BillingInterval = planInterval || billingInterval;
  const currentCommitment: PlanCommitment | null = currentTier === "free"
    ? null
    : { tier: currentTier as PaidPlan, interval: accountInterval };
  const upgradeTier: PaidPlan | null = currentTier === "base" ? "pro" : null;
  // In place only for an UPWARD move, on the interval the account already holds:
  // Base/yearly → Pro/monthly lowers the financial commitment even though it
  // raises the tier, so it belongs to the billing portal, not to a guess here.
  const upgradeCommitment: PlanCommitment | null = upgradeTier
    ? { tier: upgradeTier, interval: accountInterval }
    : null;
  const canUpgradeInPlace = Platform.OS === "web"
    && isPayingAccount
    && !!currentCommitment
    && !!upgradeCommitment
    && isUpwardPlanChange(currentCommitment, upgradeCommitment);
  // Android is one Play subscription with Base and Pro as base plans, and Play
  // prorates a plan change at the store. The same insight is therefore delivered
  // as a link into the store's own picker rather than an in-app charge this
  // build has never exercised. A Stripe-billed account on Android belongs to the
  // web subscription panel instead.
  const upgradeInStore = Platform.OS !== "web"
    && isPayingAccount
    && !hasActiveWebSubscription
    && !!upgradeTier;
  const showsUpgradeCard = canUpgradeInPlace || upgradeInStore;
  const visiblePlans: PublicTier[] = showsUpgradeCard && upgradeTier
    ? [upgradeTier]
    : isPayingAccount
      ? []
      : ["free", "base", "pro"];
  // The annual/monthly toggle exists to price a plan someone is choosing
  // between. A paying account changes plan inside the interval it already holds
  // (the route refuses a cross-interval move), so the toggle would only offer
  // something the server declines.
  const showIntervalToggle = !isPayingAccount;

  const openManagePlan = useCallback(async () => {
    trackPlausibleEvent("manage_plan_opened");
    if (Platform.OS !== "web" && !hasActiveWebSubscription) {
      const managementUrl = await getSubscriptionManagementUrl();
      if (managementUrl) {
        await Linking.openURL(managementUrl);
        return;
      }
    }
    router.push("/settings/account?tab=subscription" as any);
  }, [hasActiveWebSubscription]);

  const handleSelectPlan = useCallback(async (planKey: PublicTier) => {
    setLoading(planKey);
    setError("");

    if (Platform.OS === "web") {
      trackPlausibleEvent("plan_selected", {
        props: { plan: planKey, interval: billingInterval },
      });
    }

    try {
      if (planKey === "free") {
        const baseUrl = getApiUrl();
        const response = await expoFetch(new URL("/api/plan-selection/complete", baseUrl).toString(), {
          method: "POST",
          credentials: "include",
          headers: {
            ...getAuthHeaders(),
            "Content-Type": "application/json",
          },
        });

        if (!response.ok) {
          throw new Error(language === "es" ? "No se pudo guardar tu selección de plan." : "Could not save your plan selection.");
        }

        await refreshUser();
        router.replace("/");
        return;
      }

      // Web in-place upgrade — deliberately NOT the Checkout route. A Checkout
      // Session always creates a NEW subscription, so an upgrade sent through it
      // bills the customer for two plans. This updates the subscription they
      // already hold and prorates the difference. (Kept under the prepaid
      // model: the server's planPurchasesEnabled flag parks this route the
      // same way it parks plan checkout, and tests/server/billing-readiness
      // pins this anti-double-billing contract.)
      if (canUpgradeInPlace && upgradeTier && planKey === upgradeTier) {
        const changeUrl = new URL("/api/stripe/change-plan", getApiUrl()).toString();
        const changeResponse = await expoFetch(changeUrl, {
          method: "POST",
          credentials: "include",
          headers: {
            ...getAuthHeaders(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ plan: planKey, interval: accountInterval }),
        });
        const changeData = await changeResponse.json().catch(() => null);
        if (!changeResponse.ok || !changeData?.replaced) {
          throw new Error(
            changeData?.error
            || (language === "es"
              ? "No se pudo cambiar tu plan. Inténtalo de nuevo."
              : "Could not change your plan. Please try again."),
          );
        }
        trackPlausibleEvent("plan_upgraded", {
          props: { from: currentTier, to: planKey, interval: accountInterval },
        });
        await refreshUser();
        await refreshSubscriptionState();
        setCheckoutConfirmedTier(normalizePlanTier(changeData.tier));
        scrollRef.current?.scrollTo({ y: 0, animated: true });
        return;
      }

      // Prepaid AI Credits (2026-11-26): the dead FIRST-TIME subscription
      // purchase this screen used to charge — the /api/stripe/checkout-plan
      // POST (now a parked 503 route server-side) and the Google Play
      // subscription sheet — is gone. The screen/route stay for signup and
      // account state, and paid capability is bought as one-time AI Credit
      // packs in the subscription panel on either surface.
      setError(
        language === "es"
          ? "Las suscripciones ya no se venden aquí. Los Créditos de IA se compran una sola vez en Proset: Ajustes → Suscripción."
          : "Subscriptions are no longer sold here. AI Credits are bought one-time inside Proset: Settings → Subscription.",
      );
    } catch (err: any) {
      setError(err?.message || (language === "es" ? "Algo salió mal. Inténtalo de nuevo." : "Something went wrong. Please try again."));
    } finally {
      setLoading(null);
    }
  }, [accountInterval, billingInterval, canUpgradeInPlace, currentTier, language, refreshSubscriptionState, refreshUser, upgradeTier]);

  const webTopPadding = Platform.OS === "web" ? 24 : 0;
  const monthSuffix = language === "es" ? "/mes" : "/month";
  const yearSuffix = language === "es" ? "/año" : "/year";
  const intervalLabel = billingInterval === "month" ? monthSuffix : yearSuffix;
  // The plan the account actually holds. A just-confirmed checkout wins over the
  // value read before it, so the account card states the tier the customer paid
  // for even on the render that follows the purchase.
  const confirmedTierKey: PublicTier | null = checkoutConfirmedTier
    ? normalizePlanTier(checkoutConfirmedTier)
    : null;
  const activePlanKey: PublicTier = confirmedTierKey || normalizePlanTier(currentTier);
  // One primary action per screen: on a free account the recommended plan owns
  // the filled button and the alternative is outlined; on a paying account the
  // upgrade owns it.
  const primaryPlanKey: PublicTier = showsUpgradeCard && upgradeTier ? upgradeTier : "base";
  // Funnel evidence for the state this whole change is about: a paying account
  // being shown an upgrade it can actually complete.
  useEffect(() => {
    if (!showsUpgradeCard) return;
    trackPlausibleEventOnce("upgrade-cta", "upgrade_cta_shown", {
      props: {
        from: currentTier,
        to: upgradeTier || "",
        interval: accountInterval,
        platform: Platform.OS,
      },
    });
  }, [showsUpgradeCard, currentTier, upgradeTier, accountInterval, hasActiveWebSubscription]);
  // Annual plans cost 10 months' price, so annual = 2 months free ≈ 17% off.
  const annualSavePercent = useMemo(
    () => getAnnualSavings(PLAN_PRICES.base.monthlyPrice, PLAN_PRICES.base.yearlyPrice)?.percentOff ?? null,
    [],
  );
  const annualSaveLabel = annualSavePercent != null
    ? (language === "es" ? `Ahorra ${annualSavePercent}%` : `Save ${annualSavePercent}%`)
    : null;

  return (
    <View style={[styles.container, { paddingTop: insets.top + webTopPadding }]}>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Feather name={isPayingAccount ? "credit-card" : "layers"} size={30} color={Colors.primary} />
          <Text style={styles.title}>
            {isPayingAccount
              ? (language === "es" ? "Suscripción" : "Subscription")
              : (language === "es" ? "Elige tu plan" : "Choose Your Plan")}
          </Text>
          {isPayingAccount ? null : (
            <Text style={styles.subtitle}>
              {planPurchasesEnabled
                ? (language === "es"
                  ? "Free, Base y Pro. Paga anualmente y recibe 2 meses gratis."
                  : "Free, Base, and Pro. Pay annually and get 2 months free.")
                : (language === "es"
                  ? "Cada cuenta recibe 10,000 Créditos de IA gratis al mes. Compra un paquete cuando necesites más."
                  : "Every account gets 10,000 free AI Credits a month. Buy a pack whenever you need more.")}
            </Text>
          )}
        </View>

        {showIntervalToggle && planPurchasesEnabled ? (
        <View style={styles.intervalToggle}>
          {([
            { key: "month" as const, label: language === "es" ? "Mensual" : "Monthly" },
            { key: "year" as const, label: language === "es" ? "Anual" : "Annual" },
          ]).map((option) => {
            const isActive = billingInterval === option.key;
            return (
              <Pressable
                key={option.key}
                style={[styles.intervalBtn, isActive && styles.intervalBtnActive]}
                onPress={() => setBillingInterval(option.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                aria-pressed={isActive}
              >
                <Text style={[styles.intervalBtnText, isActive && styles.intervalBtnTextActive]}>{option.label}</Text>
                {option.key === "year" && annualSaveLabel ? (
                  <View style={[styles.intervalSaveBadge, isActive && styles.intervalSaveBadgeActive]}>
                    <Text style={[styles.intervalSaveBadgeText, isActive && styles.intervalSaveBadgeTextActive]}>{annualSaveLabel}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        ) : null}

        {error ? (
          <View style={styles.errorBanner}>
            <Feather name="alert-circle" size={16} color={Colors.error} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {stateLoading ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="small" color={Colors.primary} />
            <Text style={styles.loadingText}>{language === "es" ? "Cargando plan actual…" : "Loading current plan…"}</Text>
          </View>
        ) : null}

        {Platform.OS === "web" && billingStatusFailed ? (
          <View style={styles.errorBanner}>
            <Feather name="alert-circle" size={16} color={Colors.error} />
            <Text style={styles.errorText}>
              {language === "es"
                ? "No pudimos cargar el estado de facturación. Revisa tu conexión e inténtalo de nuevo."
                : "Couldn't load billing status. Check your connection and try again."}
            </Text>
            <Pressable
              onPress={() => setBillingReloadKey((key) => key + 1)}
              accessibilityRole="button"
              accessibilityLabel={language === "es" ? "Reintentar" : "Retry"}
              testID="retry-billing-status"
              style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
            >
              <Text style={{ color: Colors.primary, fontFamily: "Inter_600SemiBold", fontSize: sf(13, ts) }}>
                {language === "es" ? "Reintentar" : "Retry"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {Platform.OS === "web" && !billingEnabled && !billingStatusFailed ? (
          <View style={styles.errorBanner}>
            <Feather name="info" size={16} color={Colors.textSecondary} />
            <Text style={styles.errorText}>
              {typeof window !== "undefined" && window.location.hostname.startsWith("stage.")
                ? (language === "es" ? "La facturación está desactivada en el sitio de pruebas. Usa proset.ai para suscripciones." : "Billing is disabled on the staging site. Use proset.ai for subscriptions.")
                : (language === "es" ? "La facturación no está disponible en este momento." : "Billing is currently unavailable.")}
            </Text>
          </View>
        ) : null}

        {/* Account state, STATED instead of implied. A paying customer needs
            three things the old card did not carry: which plan is active, what
            it costs, and the two actions that matter — back to the app, and the
            place where billing is managed. The forward action stays gated on "a
            paid plan is active" rather than only on a fresh checkout return, so a
            refresh, a back-navigation or an arrival from a receipt email is never
            a dead end. */}
        {(checkoutConfirmedTier || hasActivePaidSubscription) ? (
          <View style={styles.accountCard} testID="current-plan-card">
            <View style={styles.accountCardHeader}>
              <Feather name="check-circle" size={18} color={Colors.primary} />
              <Text style={styles.accountCardTier}>
                {PLAN_COPY[activePlanKey].name.toUpperCase()}
              </Text>
              <View style={[styles.badge, styles.currentBadge]}>
                <Text style={[styles.badgeText, styles.currentBadgeText]}>
                  {language === "es" ? "Actual" : "Current"}
                </Text>
              </View>
            </View>
            <Text style={styles.accountCardPrice}>
              {formatPrice(
                accountInterval === "year"
                  ? PLAN_COPY[activePlanKey].yearlyPrice
                  : PLAN_COPY[activePlanKey].monthlyPrice,
                language,
              )}
              <Text style={styles.planPeriod}>{accountInterval === "year" ? yearSuffix : monthSuffix}</Text>
            </Text>
            <View style={styles.accountCardActions}>
              <Pressable
                style={styles.accountActionPrimary}
                onPress={() => router.replace("/")}
                accessibilityRole="button"
                testID="continue-to-app"
              >
                <Text style={styles.accountActionPrimaryText}>
                  {language === "es" ? "Continuar a Proset" : "Continue to Proset"}
                </Text>
              </Pressable>
              <Pressable
                style={styles.accountActionSecondary}
                onPress={() => { void openManagePlan(); }}
                accessibilityRole="button"
                testID="manage-plan"
              >
                <Text style={styles.accountActionSecondaryText}>
                  {language === "es" ? "Administrar" : "Manage"}
                </Text>
                <Feather name="chevron-right" size={16} color={Colors.text} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Prepaid model (2026-11-26): with plan checkout parked, this screen is
            the first-run "what does it cost" moment, so it must not offer plans
            that cannot be bought. It explains the free monthly grant, states
            what purchased credits unlock, shows the pack ladder, and routes the
            two real choices: start free, or buy credits. Restoring subscriptions
            is one env flag (PROSET_PLAN_PURCHASES_ENABLED=true) and brings the
            plan grid back unchanged. */}
        {planPurchasesEnabled ? (
        <View style={styles.plansContainer} onLayout={(e) => { plansTopRef.current = e.nativeEvent.layout.y; }}>
          {visiblePlans.map((planKey) => {
            const plan = PLAN_COPY[planKey];
            const isCurrent = displayTier !== "super-admin" && currentTier === planKey;
            // A paying account changes plan inside the interval it already holds,
            // so its card is priced on the account's own interval — not on the
            // toggle, which a paying account does not see.
            const cardInterval: BillingInterval = isPayingAccount ? accountInterval : billingInterval;
            const displayedPrice = cardInterval === "month" ? plan.monthlyPrice : plan.yearlyPrice;
            // Annual savings: yearly is 10x monthly, so ~2 months free (~17% off).
            const annualSavings = planKey !== "free"
              ? getAnnualSavings(plan.monthlyPrice, plan.yearlyPrice)
              : null;
            const showAnnualSavings = cardInterval === "year" && annualSavings !== null && planKey !== "free";
            const billingUnavailable = planKey !== "free" && ((Platform.OS === "web" && (!billingEnabled || billingStatusFailed)) || !planPurchasesEnabled);
            const isSecondaryAction = planKey !== "free" && planKey !== primaryPlanKey;
            // Effective monthly rate from the displayed yearly price so the
            // annual-savings anchor stays accurate.
            const effectiveMonthlyCents = annualSavings ? Math.round(displayedPrice / 12) : 0;
            // Bilingual card copy (bug fix: descriptions/features were English-only)
            const planDescription = language === "es" ? PLAN_COPY_ES[planKey].description : plan.description;
            const planFeatures = getPlanFeatures(planKey, language);
            const nativePackage = Platform.OS !== "web" && planKey !== "free"
              ? findNativePackage(planKey, cardInterval)
              : undefined;
            const nativeBillingUnavailable =
              Platform.OS !== "web" && planKey !== "free" && !nativePackage;
            const nativeBillingBlockedByWeb =
              Platform.OS !== "web" && planKey !== "free" && hasActiveWebSubscription;
            const displayedPriceLabel = nativePackage?.product.priceString
              || (nativeBillingUnavailable
                ? (language === "es" ? "No disponible" : "Unavailable")
                : formatPrice(displayedPrice, language));
            const cardIntervalLabel = cardInterval === "month" ? monthSuffix : yearSuffix;
            // Labels state what the click DOES, and nothing here is a paid plan
            // the account already holds: an in-place move up says so, and a
            // store-managed plan change goes to the store that owns it.
            const actionLabel = planKey === "free"
              ? (language === "es" ? "Continuar con Free" : "Continue with Free")
              : billingUnavailable
                ? (language === "es" ? "Compras en pausa" : "Purchases paused")
              : nativeBillingBlockedByWeb
                ? (language === "es" ? "Administrado en la web" : "Managed on web")
              : nativeBillingUnavailable
                ? (language === "es" ? "No disponible en Google Play" : "Unavailable in Google Play")
              : upgradeInStore
                ? (language === "es" ? "Cambiar en Google Play" : "Change in Google Play")
              : isCurrent
                ? (language === "es" ? "Plan actual" : "Current Plan")
              : canUpgradeInPlace
                ? (language === "es" ? `Mejorar a ${plan.name}` : `Upgrade to ${plan.name}`)
              : `${language === "es" ? "Elegir" : "Choose"} ${plan.name}`;
            const cardDisabled = loading !== null
              || billingUnavailable
              || nativeBillingUnavailable
              || nativeBillingBlockedByWeb
              || (isCurrent && planKey !== "free");

            return (
              <View
                key={planKey}
                onLayout={(e) => { cardTopRef.current[planKey] = e.nativeEvent.layout.y; }}
                style={[
                  styles.planCard,
                  plan.recommended && !isPayingAccount && styles.planCardRecommended,
                  showsUpgradeCard && planKey === upgradeTier && styles.planCardRecommended,
                  isCurrent && styles.planCardCurrent,
                  preselectedPlan === planKey && !isCurrent && styles.planCardPreselected,
                ]}
              >
                <View style={styles.planHeaderRow}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  {plan.recommended && !isPayingAccount ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{language === "es" ? "Recomendado" : "Recommended"}</Text>
                    </View>
                  ) : null}
                  {showsUpgradeCard && planKey === upgradeTier ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{language === "es" ? "Mejora" : "Upgrade"}</Text>
                    </View>
                  ) : null}
                  {isCurrent ? (
                    <View style={[styles.badge, styles.currentBadge]}>
                      <Text style={[styles.badgeText, styles.currentBadgeText]}>{language === "es" ? "Actual" : "Current"}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.planPrice}>
                  {displayedPriceLabel}
                  {plan.monthlyPrice ? <Text style={styles.planPeriod}>{cardIntervalLabel}</Text> : null}
                </Text>
                {showAnnualSavings ? (
                  <View style={styles.annualSavingsRow}>
                    <Feather name="trending-down" size={14} color={Colors.primary} />
                    <Text style={styles.annualSavingsText}>
                      {language === "es"
                        ? `${annualSavings?.monthsFree} meses gratis · equivale a ${formatPrice(effectiveMonthlyCents, language)}/mes`
                        : `${annualSavings?.monthsFree} months free · just ${formatPrice(effectiveMonthlyCents, language)}/mo`}
                    </Text>
                  </View>
                ) : null}
                <Text style={styles.planDescription}>{planDescription}</Text>
                <View style={styles.featuresContainer}>
                  {planFeatures.map((feature) => (
                    <View key={feature} style={styles.featureRow}>
                      <Feather name="check" size={14} color={!isSecondaryAction ? Colors.primary : Colors.textSecondary} />
                      <Text style={styles.featureText}>{feature}</Text>
                    </View>
                  ))}
                </View>
                <Pressable
                    style={[
                      styles.selectButton,
                      isSecondaryAction && styles.selectButtonSecondary,
                      planKey === "free" && styles.selectButtonFree,
                      cardDisabled && styles.selectButtonDisabled,
                    ]}
                    onPress={() => {
                      // The store owns a Play plan change: open the store's own
                      // picker rather than charging in-app for a change this build
                      // has never exercised.
                      if (upgradeInStore) {
                        void openManagePlan();
                        return;
                      }
                      void handleSelectPlan(planKey);
                    }}
                    disabled={cardDisabled}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: cardDisabled }}
                    testID={`select-plan-${planKey}`}
                  >
                    {loading === planKey ? (
                      <ActivityIndicator size="small" color={Colors.white} />
                    ) : (
                      <Text style={[styles.selectButtonText, (planKey === "free" || isSecondaryAction) && styles.selectButtonTextSecondary]}>
                        {actionLabel}
                      </Text>
                    )}
                </Pressable>
                {canUpgradeInPlace && planKey === upgradeTier ? (
                  <View style={styles.prorationBlock}>
                    <Pressable
                      onPress={() => setShowProrationTooltip((v) => !v)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={language === "es"
                        ? "Se cobra hoy la diferencia prorrateada."
                        : "The prorated difference is charged today."}
                      testID="upgrade-proration-info"
                    >
                      <Feather name="info" size={14} color={Colors.textMuted} />
                    </Pressable>
                    {showProrationTooltip ? (
                      <View style={styles.prorationTooltip}>
                        <Text style={styles.prorationTooltipText}>
                          {language === "es"
                            ? "Se cobra hoy la diferencia prorrateada."
                            : "The prorated difference is charged today."}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
        ) : (
          <View style={[styles.planCard, styles.planCardRecommended]} testID="prepaid-start-card">
            <View style={styles.planHeaderRow}>
              <Text style={styles.planName}>{language === "es" ? "Créditos de IA" : "AI Credits"}</Text>
              <View style={styles.currentBadge}>
                <Text style={[styles.badgeText, styles.currentBadgeText]}>
                  {language === "es" ? "Sin suscripción" : "No subscription"}
                </Text>
              </View>
            </View>
            <Text style={styles.planDescription}>
              {language === "es"
                ? "Cada cuenta recibe 10,000 Créditos de IA gratis al mes. Los créditos comprados nunca expiran y además desbloquean grabaciones de 15 minutos, importación de archivos y multimedia, 2 GB en la nube y Cloud Sync."
                : "Every account gets 10,000 free AI Credits each month. Purchased credits never expire and also unlock 15-minute recordings, file and media import, 2 GB of cloud storage, and Cloud Sync."}
            </Text>
            <View style={{ marginTop: 12, marginBottom: 4 }}>
              {TOKEN_PACK_IDS.map((packId) => (
                <View key={packId} style={styles.addonRow}>
                  <Feather name="zap" size={16} color={Colors.primary} />
                  <Text style={styles.addonLabel}>
                    {TOKEN_PACK_CATALOG[packId].tokenAmount.toLocaleString()}
                    {language === "es" ? " créditos" : " credits"}
                  </Text>
                  <Text style={styles.addonPrice}>{formatPrice(TOKEN_PACK_CATALOG[packId].unitAmount, language)}</Text>
                </View>
              ))}
            </View>
            <Pressable
              style={styles.selectButton}
              onPress={() => { void handleSelectPlan("free"); }}
              accessibilityRole="button"
              testID="start-with-free-credits"
            >
              <Text style={styles.selectButtonText}>
                {language === "es" ? "Empezar con créditos gratis" : "Start with free credits"}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.selectButton, styles.selectButtonSecondary]}
              onPress={() => router.push("/settings/account?tab=subscription" as any)}
              accessibilityRole="button"
              testID="buy-credits"
            >
              <Text style={[styles.selectButtonText, styles.selectButtonTextSecondary]}>
                {language === "es" ? "Comprar Créditos de IA" : "Buy AI Credits"}
              </Text>
            </Pressable>
          </View>
        )}

        {/* Add-ons, for the plan that can actually buy them. The purchase path
            stays where it already lives (the subscription panel owns the token
            and storage checkouts); this is the entry point paying customers were
            missing, not a second checkout surface to keep in sync. */}
        {isPayingAccount && currentTier === "pro" && billingEnabled ? (
          <View style={styles.addonsSection}>
            <Text style={styles.addonsTitle}>{language === "es" ? "Complementos" : "Add-ons"}</Text>
            {[
              {
                key: "credits",
                icon: "zap" as const,
                label: language === "es" ? "Créditos de IA" : "AI Credits",
                fromCents: Math.min(...Object.values(TOKEN_PACK_CATALOG).map((pack) => pack.unitAmount)),
              },
              {
                key: "storage",
                icon: "hard-drive" as const,
                label: language === "es" ? "Almacenamiento" : "Storage",
                fromCents: Math.min(...Object.values(STORAGE_ADDON_CATALOG).map((addon) => addon.monthlyAmount)),
              },
            ].map((addon) => (
              <Pressable
                key={addon.key}
                style={styles.addonRow}
                onPress={() => { void openManagePlan(); }}
                accessibilityRole="button"
                testID={`addon-${addon.key}`}
              >
                <Feather name={addon.icon} size={18} color={Colors.primary} />
                <Text style={styles.addonLabel}>{addon.label}</Text>
                <Text style={styles.addonPrice}>
                  {`${language === "es" ? "desde" : "from"} ${formatPrice(addon.fromCents, language)}`}
                </Text>
                <Feather name="chevron-right" size={16} color={Colors.textSecondary} />
              </Pressable>
            ))}
            {storageAddonGb > 0 ? (
              <Text style={styles.addonActive}>
                {language === "es" ? `+${storageAddonGb} GB activos` : `+${storageAddonGb} GB active`}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* The downgrade path, demoted instead of faked. It used to be the Free
            card's filled "Continue with Free" button, which on a paying account
            looked like a cancellation and was a no-op navigation. It now says
            what it does and goes where it can actually be done, which is also
            where the customer is told what a downgrade costs them. */}
        {isPayingAccount ? (
          <Pressable
            style={styles.quietAction}
            onPress={() => { void openManagePlan(); }}
            accessibilityRole="button"
            testID="cancel-plan"
          >
            <Feather name="x-circle" size={16} color={Colors.textSecondary} />
            <Text style={styles.quietActionText}>
              {language === "es" ? "Cancelar plan" : "Cancel plan"}
            </Text>
          </Pressable>
        ) : null}

        {Platform.OS !== "web" ? (
          <>
            {hasActiveWebSubscription ? (
              <Text style={styles.billingTerms}>
                {language === "es"
                  ? "Esta cuenta ya tiene una suscripción web activa. Adminístrala en proset.ai antes de cambiar a Google Play para evitar dos cobros."
                  : "This account already has an active web subscription. Manage it at proset.ai before switching to Google Play to avoid duplicate charges."}
              </Text>
            ) : null}
            <Text style={styles.billingTerms}>
              {language === "es"
                ? "Las suscripciones se cobran a tu cuenta de Google Play y se renuevan automáticamente por el período y precio mostrados, a menos que las canceles. Puedes administrarlas o cancelarlas en Google Play; el acceso continúa hasta el final del período pagado."
                : "Subscriptions are charged to your Google Play account and automatically renew for the displayed period and price unless canceled. You can manage or cancel in Google Play; access continues through the paid period."}
            </Text>
          </>
        ) : null}

        <View style={styles.legalLinks} testID="choose-plan-legal-links">
          <Pressable onPress={() => router.push("/terms")} accessibilityRole="link" testID="choose-plan-terms-link" style={styles.legalLink}>
            <Text style={styles.legalLinkText}>{t("terms.title" as any)}</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/refund")} accessibilityRole="link" testID="choose-plan-refund-link" style={styles.legalLink}>
            <Text style={styles.legalLinkText}>{t("refund.title" as any)}</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/privacy")} accessibilityRole="link" testID="choose-plan-privacy-link" style={styles.legalLink}>
            <Text style={styles.legalLinkText}>{t("privacy.title" as any)}</Text>
          </Pressable>
        </View>

        {Platform.OS === "web" && billingEnabled ? <View style={styles.promoContainer}>
          <Text style={styles.promoTitle}>{language === "es" ? "¿Tienes un código promocional?" : "Have a promo code?"}</Text>
          <View style={styles.promoInputRow}>
            <TextInput
              style={styles.promoInput}
              placeholder={language === "es" ? "Ingresa el código" : "Enter code"}
              placeholderTextColor={Colors.textMuted}
              value={promoCode}
              onChangeText={(text) => {
                setPromoCode(text.toUpperCase());
                setPromoMessage(null);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!redeemingPromo}
            />
            <Pressable 
              style={[styles.promoButton, (!promoCode.trim() || redeemingPromo) && styles.promoButtonDisabled]} 
              onPress={handleRedeemPromo}
              disabled={!promoCode.trim() || redeemingPromo}
            >
              {redeemingPromo ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.promoButtonText}>{language === "es" ? "Canjear" : "Redeem"}</Text>}
            </Pressable>
          </View>
          {promoMessage && (
            <View style={[styles.promoMessage, promoMessage.type === "success" ? styles.promoMessageSuccess : styles.promoMessageError]}>
              <Feather name={promoMessage.type === "success" ? "check-circle" : "alert-circle"} size={14} color={promoMessage.type === "success" ? Colors.primary : Colors.error} />
              <Text style={[styles.promoMessageText, promoMessage.type === "success" ? styles.promoMessageTextSuccess : styles.promoMessageTextError]}>
                {promoMessage.text}
              </Text>
            </View>
          )}
        </View> : null}

      </ScrollView>
    </View>
  );
}

function makeStyles(ts: TextScale) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: Colors.background,
    },
    scrollContent: {
      padding: 20,
      paddingBottom: 40,
      gap: 16,
      // Wide desktop viewports: the plan cards used to stretch the whole
      // window (measured 1865px wide on a 1905px laptop screen). Keep one
      // readable, centered column instead — same width as the recordings list.
      width: "100%",
      maxWidth: 720,
      alignSelf: "center",
    },
    header: {
      alignItems: "center",
      gap: 8,
      marginBottom: 8,
    },
    title: {
      fontSize: sf(24, ts),
      fontFamily: "Inter_700Bold",
      color: Colors.text,
      textAlign: "center",
    },
    subtitle: {
      fontSize: sf(14, ts),
      color: Colors.textSecondary,
      lineHeight: sf(20, ts),
      textAlign: "center",
      maxWidth: 500,
      fontFamily: "Inter_400Regular",
    },
    intervalToggle: {
      flexDirection: "row",
      alignSelf: "center",
      backgroundColor: Colors.surface,
      borderRadius: 14,
      padding: 4,
      gap: 4,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    intervalBtn: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingVertical: 10,
      minHeight: 44,
      borderRadius: 10,
    },
    intervalBtnActive: {
      backgroundColor: Colors.primary,
    },
    intervalBtnText: {
      color: Colors.textSecondary,
      fontFamily: "Inter_600SemiBold",
      fontSize: sf(13, ts),
    },
    intervalBtnTextActive: {
      color: Colors.white,
    },
    intervalSaveBadge: {
      backgroundColor: "rgba(0,180,216,0.12)",
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      marginLeft: 6,
    },
    intervalSaveBadgeActive: {
      backgroundColor: "rgba(255,255,255,0.22)",
    },
    intervalSaveBadgeText: {
      color: Colors.primary,
      fontFamily: "Inter_700Bold",
      fontSize: sf(10, ts),
    },
    intervalSaveBadgeTextActive: {
      color: Colors.white,
    },
    annualSavingsRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: -4,
      marginBottom: 4,
    },
    annualSavingsText: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
      fontSize: sf(13, ts),
      flexShrink: 1,
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: "rgba(248, 113, 113, 0.1)",
      borderRadius: 12,
      padding: 12,
    },
    errorText: {
      color: Colors.error,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
      flex: 1,
    },
    loadingState: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingVertical: 8,
    },
    loadingText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_400Regular",
    },
    plansContainer: {
      gap: 16,
    },
    planCard: {
      backgroundColor: Colors.surface,
      borderRadius: 20,
      padding: 20,
      borderWidth: 1,
      borderColor: Colors.border,
      gap: 10,
    },
    planCardRecommended: {
      borderColor: Colors.primary,
      borderWidth: 2,
    },
    planCardCurrent: {
      borderColor: Colors.primary,
      borderWidth: 2,
    },
    planCardPreselected: {
      borderColor: Colors.primary,
      borderWidth: 2,
      backgroundColor: "rgba(0,180,216,0.08)",
    },
    planHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexWrap: "wrap",
    },
    badge: {
      backgroundColor: "rgba(0,180,216,0.12)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    badgeText: {
      color: Colors.primary,
      fontFamily: "Inter_600SemiBold",
      fontSize: sf(11, ts),
    },
    currentBadge: {
      backgroundColor: "rgba(255,255,255,0.08)",
    },
    currentBadgeText: {
      color: Colors.text,
    },
    planName: {
      color: Colors.text,
      fontSize: sf(24, ts),
      fontFamily: "Inter_700Bold",
    },
    planPrice: {
      color: Colors.text,
      fontSize: sf(34, ts),
      fontFamily: "Inter_700Bold",
    },
    planPeriod: {
      color: Colors.textSecondary,
      fontSize: sf(16, ts),
      fontFamily: "Inter_400Regular",
    },
    planDescription: {
      color: Colors.textSecondary,
      fontSize: sf(14, ts),
      lineHeight: sf(20, ts),
      fontFamily: "Inter_400Regular",
    },
    featuresContainer: {
      gap: 8,
      marginTop: 4,
    },
    featureRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    featureText: {
      flex: 1,
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      lineHeight: sf(19, ts),
      fontFamily: "Inter_400Regular",
    },
    selectButton: {
      marginTop: 6,
      backgroundColor: Colors.primary,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
    },
    selectButtonFree: {
      backgroundColor: Colors.surfaceLight,
      borderWidth: 1,
      borderColor: Colors.border,
    },
    selectButtonDisabled: {
      opacity: 0.65,
    },
    selectButtonText: {
      color: Colors.white,
      fontSize: sf(14, ts),
      fontFamily: "Inter_600SemiBold",
      textAlign: "center",
    },
    selectButtonTextFree: {
      color: Colors.text,
    },
    // Secondary = every paid card except the one the page is recommending, so
    // exactly one filled primary action exists per screen.
    selectButtonSecondary: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: Colors.primary,
    },
    selectButtonTextSecondary: {
      color: Colors.text,
    },
    // The proration disclosure, tap-to-reveal. Same shape as the app's other
    // tooltips (recording detail): an info icon in a Pressable, the text
    // revealed below it on demand.
    prorationBlock: {
      alignItems: "center",
      gap: 6,
      marginTop: 6,
    },
    prorationTooltip: {
      backgroundColor: "rgba(0, 180, 216, 0.06)",
      borderRadius: 8,
      padding: 10,
      alignSelf: "stretch",
    },
    prorationTooltipText: {
      color: Colors.textSecondary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_400Regular",
      lineHeight: sf(17, ts),
      textAlign: "center",
    },
    helperText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
      lineHeight: sf(19, ts),
      marginTop: 4,
    },
    billingTerms: {
      color: Colors.textMuted,
      fontSize: sf(12, ts),
      lineHeight: sf(18, ts),
      fontFamily: "Inter_400Regular",
      textAlign: "center",
      paddingHorizontal: 8,
    },
    superAdminNote: {
      backgroundColor: Colors.surface,
      borderRadius: 16,
      padding: 18,
      borderWidth: 1,
      borderColor: Colors.border,
      gap: 6,
    },
    superAdminTitle: {
      color: Colors.text,
      fontSize: sf(18, ts),
      fontFamily: "Inter_700Bold",
      textTransform: "none",
    },
    superAdminText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_400Regular",
      lineHeight: sf(19, ts),
    },
    promoContainer: {
      backgroundColor: Colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: Colors.border,
      marginTop: 8,
      gap: 12,
    },
    promoTitle: {
      color: Colors.text,
      fontSize: sf(15, ts),
      fontFamily: "Inter_600SemiBold",
    },
    promoInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      width: "100%",
    },
    promoInput: {
      flex: 1,
      minWidth: 0,
      flexShrink: 1,
      backgroundColor: Colors.background,
      borderWidth: 1,
      borderColor: Colors.border,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_500Medium",
    },
    promoButton: {
      backgroundColor: Colors.primary,
      borderRadius: 10,
      paddingHorizontal: 12,
      justifyContent: "center",
      alignItems: "center",
      minWidth: 80,
      minHeight: 44,
      flexShrink: 0,
    },
    legalLinks: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
    },
    legalLink: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 8,
    },
    legalLinkText: {
      color: Colors.primary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_500Medium",
      textDecorationLine: "underline",
    },
    // Account state for a paying customer. Terse by design (no instructional
    // copy on the UI): the plan name, what it costs, and two actions.
    accountCard: {
      padding: 16,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: Colors.primary,
      backgroundColor: "rgba(0,180,216,0.1)",
      gap: 10,
    },
    accountCardHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    accountCardTier: {
      flex: 1,
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_600SemiBold",
      letterSpacing: 0.5,
    },
    accountCardPrice: {
      color: Colors.text,
      fontSize: sf(22, ts),
      fontFamily: "Inter_700Bold",
    },
    accountCardActions: {
      flexDirection: "row",
      gap: 8,
      flexWrap: "wrap",
    },
    accountActionPrimary: {
      flexGrow: 1,
      backgroundColor: Colors.primary,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    accountActionPrimaryText: {
      color: Colors.white,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
    accountActionSecondary: {
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: Colors.border,
      backgroundColor: Colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 44,
    },
    accountActionSecondaryText: {
      color: Colors.text,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
    addonsSection: {
      backgroundColor: Colors.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: Colors.border,
      gap: 4,
    },
    addonsTitle: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    addonRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 44,
    },
    addonLabel: {
      flex: 1,
      color: Colors.text,
      fontSize: sf(14, ts),
      fontFamily: "Inter_500Medium",
    },
    addonPrice: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_400Regular",
    },
    addonActive: {
      color: Colors.primary,
      fontSize: sf(12, ts),
      fontFamily: "Inter_500Medium",
    },
    // Demoted downgrade path: present and findable, never the most prominent
    // thing on a page whose job is to sell.
    quietAction: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      alignSelf: "center",
      minHeight: 44,
      paddingHorizontal: 12,
    },
    quietActionText: {
      color: Colors.textSecondary,
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
    },
    promoButtonDisabled: {
      opacity: 0.6,
    },
    promoButtonText: {
      color: Colors.white,
      fontSize: sf(13, ts),
      fontFamily: "Inter_600SemiBold",
    },
    promoMessage: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      padding: 10,
      borderRadius: 8,
    },
    promoMessageSuccess: {
      backgroundColor: "rgba(0,180,216,0.1)",
    },
    promoMessageError: {
      backgroundColor: "rgba(248, 113, 113, 0.1)",
    },
    promoMessageText: {
      fontSize: sf(13, ts),
      fontFamily: "Inter_500Medium",
    },
    promoMessageTextSuccess: {
      color: Colors.primary,
    },
    promoMessageTextError: {
      color: Colors.error,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: Colors.overlay,
      justifyContent: "center",
      alignItems: "center",
      padding: 20,
    },
  });
}
