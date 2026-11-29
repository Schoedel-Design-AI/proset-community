import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "../../shared/schema";
import { storage } from "../../server/storage";
import { getEffectiveFeatureTier } from "../../server/usage-service";
import {
  CLASS_MODEL_CATALOG,
  getConversionModelClassOptionsForFeatureTier,
  isModelSelectableForFeatureTier,
  partitionClassCatalogForFeatureTier,
  resolveConversionModelRouteChain,
  resolvePreferencesForFeatureTier,
  type ConversionModelClass,
  type UserSelectableConversionModelId,
} from "../../server/conversion-model-routing";

/**
 * "More models" — the model-option tier gate (Barry, 2026-11-26).
 *
 * The conversion catalog is five Ollama Cloud open models per class,
 * cheap-first. The regate splits it:
 *
 *   - Free and base feature tiers (any pack below $100, or no pack) see the
 *     FIRST THREE entries per class.
 *   - A Pro feature tier — which on the prepaid ladder only a $100/$200 pack
 *     buys (proLadderUnlockedAt, read by getEffectiveFeatureTier) — sees all
 *     five. The unlock is one-time and permanent.
 *
 * The gating is named after the perk: "More models" (ES "Más modelos"). Three
 * rules make it safe:
 *
 *   1. The PUT validation REJECTS an explicit pick of a tier-locked model with
 *      403 (the client shows it disabled with an upsell) rather than silently
 *      falling back.
 *   2. STORED preferences referencing a tier-locked model resolve gracefully to
 *      the class default — the same shape as the classCatalog.includes guard,
 *      applied to the tier partition.
 *   3. Metering is untouched: the route chain falls back to the class default
 *      order; the real tier never changes how credits are spent.
 */

const ALL_CLASSES = Object.keys(CLASS_MODEL_CATALOG) as ConversionModelClass[];

test("non-Pro feature tiers see the first three cheap-first entries per class", () => {
  for (const tier of ["free", "base", undefined, null]) {
    for (const klass of ALL_CLASSES) {
      const partition = partitionClassCatalogForFeatureTier(klass, tier as never);
      assert.deepEqual(
        partition.unlocked,
        CLASS_MODEL_CATALOG[klass].slice(0, 3),
        `${klass} must show its first three cheap-first entries for tier ${String(tier)}`,
      );
      assert.deepEqual(
        partition.lockedByTier,
        CLASS_MODEL_CATALOG[klass].slice(3),
        `${klass} must name exactly the locked two for tier ${String(tier)}`,
      );
    }
  }
});

test("each class leads with its surveyed top pick under the gate", () => {
  const leads: Record<ConversionModelClass, UserSelectableConversionModelId> = {
    simple: "gemma4",
    intermediate: "mimo_v2_6_pro",
    advanced: "deepseek_v4_pro",
    academic: "kimi_k3",
    saint: "gemma4",
  };
  for (const [klass, lead] of Object.entries(leads) as [ConversionModelClass, UserSelectableConversionModelId][]) {
    assert.equal(
      partitionClassCatalogForFeatureTier(klass, "free").unlocked[0],
      lead,
      `${klass} lead must stay ${lead} under the gate`,
    );
  }
});

test("the Pro feature tier unlocks all five per class", () => {
  for (const klass of ALL_CLASSES) {
    const partition = partitionClassCatalogForFeatureTier(klass, "pro");
    assert.deepEqual(partition.unlocked, CLASS_MODEL_CATALOG[klass]);
    assert.deepEqual(partition.lockedByTier, []);
  }
});

test("tier-locked ids are not selectable; within-three ids are", () => {
  assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", "free"), false);
  assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", "base"), false);
  assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", "pro"), true);
  assert.equal(isModelSelectableForFeatureTier("gemma4", "simple", "free"), true);
  // The locked two in the five-per-class catalog are positions 4 and 5.
  const lockedTwo = CLASS_MODEL_CATALOG.simple.slice(3) as UserSelectableConversionModelId[];
  assert.deepEqual(lockedTwo, ["minimax_m3_1_flash", "nemotron_3_super"]);
  for (const id of lockedTwo) {
    assert.equal(isModelSelectableForFeatureTier(id, "simple", "free"), false);
  }
  // Position-3 ids unlock exactly at the boundary: minimax rides spot 3 in
  // intermediate (selectable), nemotron rides spot 5 in intermediate (locked).
  assert.equal(isModelSelectableForFeatureTier("minimax_m3_1_flash", "intermediate", "free"), true);
  assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "intermediate", "free"), false);
});

test("the tiered option payload carries labels and served model strings for the locked two", () => {
  const { unlocked, lockedByTier } = getConversionModelClassOptionsForFeatureTier("simple", "free");
  assert.equal(unlocked.length, 3);
  assert.equal(lockedByTier.length, 2);
  for (const option of [...unlocked, ...lockedByTier]) {
    assert.ok(option.label && option.model, `option ${option.id} must carry label + served model for the disabled row`);
  }
  assert.equal(lockedByTier.map((o) => o.id).join(","), "minimax_m3_1_flash,nemotron_3_super");
});

test("stored preferences referencing locked models resolve gracefully to the class default", () => {
  const resolved = resolvePreferencesForFeatureTier(
    {
      simpleModelId: "nemotron_3_super",
      intermediateModelId: "gemma4",
      advancedModelId: "hy4",
    },
    "free",
  ) ?? {};
  assert.equal(resolved.simpleModelId, null, "a locked stored pick drops to the class default");
  assert.equal(resolved.advancedModelId, null, "a locked stored pick drops to the class default");
  assert.equal(resolved.intermediateModelId, "gemma4", "an unlocked stored pick is kept");

  const pro = resolvePreferencesForFeatureTier({ simpleModelId: "nemotron_3_super" }, "pro") ?? {};
  assert.equal(pro.simpleModelId, "nemotron_3_super", "Pro keeps every stored pick");

  // Legacy behavior: with no tier supplied the preferences pass through
  // unchanged (existing two-arg callers keep working).
  const unfiltered = resolvePreferencesForFeatureTier({ simpleModelId: "nemotron_3_super" }, undefined) ?? {};
  assert.equal(unfiltered.simpleModelId, "nemotron_3_super");
});

test("the route chain ignores a locked stored preference for a non-Pro tier", () => {
  const lockedPrefs = {
    simpleModelId: "nemotron_3_super" as UserSelectableConversionModelId | null,
    intermediateModelId: null,
    advancedModelId: null,
    academicModelId: null,
    saintModelId: null,
    regularModelId: null,
  };
  const gated = resolveConversionModelRouteChain("summary", lockedPrefs, "free");
  assert.equal(
    gated.routes[0].selectedModelId,
    "gemma4",
    "a non-Pro account defaults to the class lead, not the locked stored pick",
  );
  assert.equal(gated.routes[0].reason, "configured_bucket_default");

  const pro = resolveConversionModelRouteChain("summary", lockedPrefs, "pro");
  assert.equal(pro.routes[0].selectedModelId, "nemotron_3_super");
  assert.equal(pro.routes[0].reason, "user_selected_model");
});

// Reused from conversion-catalogue-ladder.test.ts (tested withUser pattern):
// the mock store keeps the run isolated even with .env present.
function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "tier-gate-user",
    name: "Tier Gate Tester",
    email: "tier-gate@example.test",
    emailVerified: 1,
    userNumber: 4243,
    firstName: "Tier",
    jobType: "testing",
    cloudSyncEnabled: 0,
    forcePasswordChange: 0,
    role: "user",
    twoFactorEnabled: 0,
    cachedTier: "free",
    proAccessEnabled: 0,
    hasSeenPlanSelection: 0,
    tokenBalance: 0,
    storageAddonGb: 0,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  } as User;
}

async function withUser(
  user: User,
  run: () => Promise<void>,
  purchasedBalance = 0,
): Promise<void> {
  const originalGet = storage.users.get;
  const originalMutate = storage.tokenBalances.mutate;
  try {
    storage.users.get = async () => user;
    storage.tokenBalances.mutate = async (userId: string) => ({
      total: purchasedBalance,
      monthly: 0,
      purchased: purchasedBalance,
      credited: false,
    }) as any;
    await run();
  } finally {
    storage.users.get = originalGet;
    storage.tokenBalances.mutate = originalMutate;
  }
}

test("getEffectiveFeatureTier drives the gate the way the feature ladder reads it", async () => {
  // A $100/$200 pack buyer (proLadderUnlockedAt, real tier still free):
  await withUser(makeUser({ proLadderUnlockedAt: new Date().toISOString() }), async () => {
    const tier = await getEffectiveFeatureTier("tier-gate-user");
    assert.equal(tier, "pro");
    assert.equal(partitionClassCatalogForFeatureTier("simple", tier).lockedByTier.length, 0);
    assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", tier), true);
  }, 900000);

  // A $5-$50 pack buyer rides the base ladder, no unlock:
  await withUser(makeUser(), async () => {
    const tier = await getEffectiveFeatureTier("tier-gate-user");
    assert.equal(tier, "base");
    assert.equal(partitionClassCatalogForFeatureTier("simple", tier).unlocked.length, 3);
    assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", tier), false);
  }, 25000);

  // A free account with neither grant nor purchase:
  await withUser(makeUser(), async () => {
    const tier = await getEffectiveFeatureTier("tier-gate-user");
    assert.equal(tier, "free");
    assert.equal(isModelSelectableForFeatureTier("nemotron_3_super", "simple", tier), false);
  });
});
