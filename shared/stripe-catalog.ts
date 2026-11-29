// CE copy of the hosted catalog: identical to the app's, minus the Music Pack
// add-on. The Music Pack is a hosted revenue add-on excluded from the community
// edition (2026-08-26 decision), so its catalog entry, its `music_pack` addon id
// and the shared/music-pack.ts import that priced it are all absent here. Token
// packs, storage add-ons and the plan-change helpers are unchanged — they hold
// public prices only, no Stripe price ids.

import { PLAN_PRICES } from "./plan-limits";

export type PaidPlan = "base" | "pro";
export type BillingInterval = "month" | "year";
export type StripeCatalogItem = PaidPlan;

export const STRIPE_CATALOG_VERSION = "proset-v1";

export const STRIPE_PLAN_CATALOG: Record<PaidPlan, {
  name: string;
  description: string;
  tier: PaidPlan;
  monthlyAmount: number;
  yearlyAmount: number;
  monthlyLookupKey: string;
  yearlyLookupKey: string;
}> = {
  base: {
    name: "Proset Base",
    description: "Proset Base plan with included transcription and conversion limits.",
    tier: "base",
    monthlyAmount: PLAN_PRICES.base.monthlyPrice,
    yearlyAmount: PLAN_PRICES.base.yearlyPrice,
    monthlyLookupKey: "proset_base_month",
    yearlyLookupKey: "proset_base_year",
  },
  pro: {
    name: "Proset Pro",
    description: "Proset Pro plan with Base features plus higher limits and priority support.",
    tier: "pro",
    monthlyAmount: PLAN_PRICES.pro.monthlyPrice,
    yearlyAmount: PLAN_PRICES.pro.yearlyPrice,
    monthlyLookupKey: "proset_pro_month",
    yearlyLookupKey: "proset_pro_year",
  },
};

export function getStripeLookupKey(item: StripeCatalogItem, interval: BillingInterval): string {
  const catalog = STRIPE_PLAN_CATALOG[item];
  return interval === "year" ? catalog.yearlyLookupKey : catalog.monthlyLookupKey;
}

// ---------------------------------------------------------------------------
// Token packs (one-time, consumable, Pro-only) and storage add-ons (recurring
// monthly, Pro-only). These are add-ons on top of an active Pro plan and are
// purchased/credited separately from the base/pro plan subscriptions.
// ---------------------------------------------------------------------------

/**
 * Prepaid AI Credit packs (one-time, never-expiring). Barry's locked ladder
 * (2026-11-26): $5/$10/$20/$50/$100/$200 with a linear volume ladder — each
 * larger tier adds 1,000 credits per dollar spent. `tokens_25k` stays the $5
 * pack (same size as the previous $4.99 entry, price moved to a round $5.00).
 */
export type TokenPackId =
  | "tokens_25k"
  | "tokens_60k"
  | "tokens_140k"
  | "tokens_400k"
  | "tokens_900k"
  | "tokens_2m";
export type StorageAddonId = "storage_5gb" | "storage_25gb" | "storage_100gb";

export type TokenPackCatalogEntry = {
  name: string;
  description: string;
  lookupKey: string;
  tokenAmount: number;
  unitAmount: number; // USD cents, one-time
  /**
   * True when buying this pack also unlocks the Pro feature ladder (30-minute
   * takes, 60-minute media import, 5 GB storage, 50 MB file imports, 1 GB
   * uploads) for the life of the account.
   *
   * It unlocks LIMITS, not a bigger monthly allowance: the free 10,000 credits
   * per month are unaffected, because prepaid means you pay for what you use.
   * See `getEffectiveFeatureTier` in server/usage-service.ts, which reads the
   * recorded unlock rather than the tier.
   */
  unlocksPro?: boolean;
};

export type StorageAddonCatalogEntry = {
  name: string;
  description: string;
  lookupKey: string;
  gb: number;
  monthlyAmount: number; // USD cents, recurring monthly
};

export const TOKEN_PACK_CATALOG: Record<TokenPackId, TokenPackCatalogEntry> = {
  tokens_25k: {
    name: "25,000 AI Credits",
    description: "Add 25,000 AI Credits to your balance.",
    lookupKey: "proset_tokens_25k",
    tokenAmount: 25000,
    unitAmount: 500,
  },
  tokens_60k: {
    name: "60,000 AI Credits",
    description: "Add 60,000 AI Credits to your balance.",
    lookupKey: "proset_tokens_60k",
    tokenAmount: 60000,
    unitAmount: 1000,
  },
  tokens_140k: {
    name: "140,000 AI Credits",
    description: "Add 140,000 AI Credits to your balance.",
    lookupKey: "proset_tokens_140k",
    tokenAmount: 140000,
    unitAmount: 2000,
  },
  tokens_400k: {
    name: "400,000 AI Credits",
    description: "Add 400,000 AI Credits to your balance.",
    lookupKey: "proset_tokens_400k",
    tokenAmount: 400000,
    unitAmount: 5000,
  },
  tokens_900k: {
    name: "900,000 AI Credits",
    description: "Add 900,000 AI Credits to your balance, and unlock Pro limits for good.",
    lookupKey: "proset_tokens_900k",
    tokenAmount: 900000,
    unitAmount: 10000,
    unlocksPro: true,
  },
  tokens_2m: {
    name: "2,000,000 AI Credits",
    description: "Add 2,000,000 AI Credits to your balance, and unlock Pro limits for good.",
    lookupKey: "proset_tokens_2m",
    tokenAmount: 2000000,
    unitAmount: 20000,
    unlocksPro: true,
  },
};

export const STORAGE_ADDON_CATALOG: Record<StorageAddonId, StorageAddonCatalogEntry> = {
  storage_5gb: {
    name: "+5 GB Storage",
    description: "Add 5 GB of storage to your Pro plan.",
    lookupKey: "proset_storage_5gb",
    gb: 5,
    monthlyAmount: 99,
  },
  storage_25gb: {
    name: "+25 GB Storage",
    description: "Add 25 GB of storage to your Pro plan.",
    lookupKey: "proset_storage_25gb",
    gb: 25,
    monthlyAmount: 299,
  },
  storage_100gb: {
    name: "+100 GB Storage",
    description: "Add 100 GB of storage to your Pro plan.",
    lookupKey: "proset_storage_100gb",
    gb: 100,
    monthlyAmount: 599,
  },
};

export const TOKEN_PACK_IDS = Object.keys(TOKEN_PACK_CATALOG) as TokenPackId[];
export const STORAGE_ADDON_IDS = Object.keys(STORAGE_ADDON_CATALOG) as StorageAddonId[];

export function isTokenPackId(value: string): value is TokenPackId {
  return Object.prototype.hasOwnProperty.call(TOKEN_PACK_CATALOG, value);
}

export function isStorageAddonId(value: string): value is StorageAddonId {
  return Object.prototype.hasOwnProperty.call(STORAGE_ADDON_CATALOG, value);
}

/**
 * Whether buying (or having bought) this pack unlocks the Pro feature ladder.
 * Accepts a pack id (`tokens_2m`); store product ids resolve through
 * `getTokenPackIdForProduct` in shared/revenuecat-catalog.ts.
 */
export function tokenPackUnlocksPro(value?: string | null): boolean {
  return getTokenPackById(value)?.unlocksPro === true;
}

export function getTokenPackById(value?: string | null): TokenPackCatalogEntry | null {
  const normalized = String(value || "").trim();
  return isTokenPackId(normalized) ? TOKEN_PACK_CATALOG[normalized] : null;
}

export function getStorageAddonById(value?: string | null): StorageAddonCatalogEntry | null {
  const normalized = String(value || "").trim();
  return isStorageAddonId(normalized) ? STORAGE_ADDON_CATALOG[normalized] : null;
}

export function getStorageAddonByLookupKey(lookupKey?: string | null): StorageAddonCatalogEntry | null {
  const normalized = String(lookupKey || "").trim();
  if (!normalized) return null;
  return STORAGE_ADDON_IDS
    .map((id) => STORAGE_ADDON_CATALOG[id])
    .find((entry) => entry.lookupKey === normalized) || null;
}

// ---------------------------------------------------------------------------
// In-place plan changes
// ---------------------------------------------------------------------------

/**
 * A plan commitment is the tier PLUS the interval it is billed on. Both are
 * needed to decide whether a requested change is an increase: the interval
 * lives only on the Stripe price, so a tier-only comparison cannot tell a
 * monthly Base customer from a yearly one.
 */
export type PlanCommitment = { tier: PaidPlan; interval: BillingInterval };

const PLAN_TIER_RANK: Record<PaidPlan, number> = { base: 1, pro: 2 };

/**
 * True when `target` is a same-or-higher commitment than `current` — the only
 * moves a plan screen may make IN PLACE (a `subscriptions.update` against the
 * subscription the customer already holds).
 *
 * Upward only, deliberately. A tier drop, or an annual→monthly shortfall, is a
 * cancellation-shaped action: it removes entitlement and it does not refund
 * anything (Stripe applies the negative proration as account credit), so it
 * belongs in the billing portal, where the customer sees the effective date and
 * what they lose. Everything else — including a cross-interval upgrade such as
 * Base/yearly → Pro/monthly, which lowers the financial commitment even though
 * it raises the tier — is routed to the portal rather than guessed at.
 */
export function isUpwardPlanChange(current: PlanCommitment, target: PlanCommitment): boolean {
  if (current.tier === target.tier && current.interval === target.interval) return false;
  if (PLAN_TIER_RANK[target.tier] < PLAN_TIER_RANK[current.tier]) return false;
  if (target.interval === "month" && current.interval === "year") return false;
  return true;
}
