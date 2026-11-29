import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "../../shared/schema";
import { storage } from "../../server/storage";
import { isConversionTypeAllowed } from "../../server/usage-service";

/**
 * The conversion catalogue follows the prepaid ladder (2026-11-26).
 *
 * The limits moved to the effective ladder when credits became the paid product,
 * but the conversion-type gate kept reading the subscription-honest tier. The
 * result was a quiet contradiction: a credit buyer's account promised 15-minute
 * recordings and 2 GB of storage, while the same account was told a plain
 * `blog_post` conversion "requires a plan" — because the gate saw real tier
 * "free". Buying the $100/$200 packs was worse: the docs promise the full
 * conversion catalogue, and the Academic Pack types were still refused.
 *
 * These tests pin the rule: the FEATURE tier decides which types may run; the real
 * tier still decides how much monthly allowance there is.
 */

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "conv-user",
    name: "Conversion Tester",
    email: "conv@example.test",
    emailVerified: 1,
    userNumber: 4242,
    firstName: "Conv",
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
    // The effective-tier lookup reads the credit buckets; an account with no
    // purchases resolves to the free ladder.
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

// One type only the base ladder has (not in TIER_CONVERSION_TYPES.free).
const BASE_ONLY_TYPE = "blog_post";

test("a Pro pack unlocks the Base catalogue without changing the real tier", async () => {
  await withUser(makeUser({ proLadderUnlockedAt: new Date().toISOString() }), async () => {
    const result = await isConversionTypeAllowed("conv-user", BASE_ONLY_TYPE);
    assert.equal(result.allowed, true, "a Pro pack buyer must be able to run base-ladder conversions");
    assert.equal(result.tier, "pro", "the gate reports the tier it actually decided on");
  });
});

test("a free account is still refused the same type", async () => {
  await withUser(makeUser(), async () => {
    const result = await isConversionTypeAllowed("conv-user", BASE_ONLY_TYPE);
    assert.equal(result.allowed, false, "no credits and no pack means the free catalogue");
    assert.equal(result.tier, "free");
    // The refusal names the ladder that would unlock it — that string is what the
    // upgrade message shows, so it must be the ladder, not a plan name.
    assert.equal(result.requiredTier, "base");
  });
});

test("a free-tier type keeps working for everyone", async () => {
  await withUser(makeUser(), async () => {
    const result = await isConversionTypeAllowed("conv-user", "summary");
    assert.equal(result.allowed, true, "the free catalogue must not regress");
  });
});

/**
 * Packs are for anyone who pays; the Saint Pack stays hidden (Barry, 2026-11-26).
 *
 * The Academic Pack's tier gate is `base`, which every account with bought AI
 * Credits reaches — so the $5 pack gets the same 14 conversion types as the $200
 * one. The Pro packs still differ, but in limits (longer takes, bigger files, more
 * storage), not in which conversions exist.
 *
 * The Saint Pack keeps `requiredTier: "pro"` AND stays unshipped, so it is hidden
 * from every role except the super admin's preview. Unshipping is what does the
 * hiding — the tier gate alone would expose it the moment someone held Pro limits.
 */

import { SELF_SERVICE_MODULE_CATALOG } from "../../shared/self-service-modules";
import { getSelfServiceModuleState } from "../../server/usage-service";

test("the Academic Pack is gated on paying, not on the biggest packs", () => {
  assert.equal(
    SELF_SERVICE_MODULE_CATALOG.academic.requiredTier,
    "base",
    "any paying account must reach the Academic Pack",
  );
});

test("the Saint Pack is still gated on pro and still unshipped", () => {
  assert.equal(SELF_SERVICE_MODULE_CATALOG.saint.requiredTier, "pro");
});

test("a plain credit buyer reaches the Academic Pack; a free account does not", async () => {
  const originalModules = storage.userModules.getByUser;
  try {
    storage.userModules.getByUser = (async () => []) as any;

    // No credits and no pack: the free ladder, so the pack is not eligible.
    await withUser(makeUser(), async () => {
      const state = await getSelfServiceModuleState("conv-user", "academic");
      assert.ok(state, "the pack still reports a state, it is simply not eligible");
      assert.equal(state!.eligible, false, "a free account is not eligible");
    }, 0);

    await withUser(makeUser(), async () => {
      const state = await getSelfServiceModuleState("conv-user", "academic");
      assert.equal(state!.eligible, true, "any paid pack is eligible");
      assert.equal(state!.effectiveEnabled, true, "and it is on by default");
    }, 25000);
  } finally {
    storage.userModules.getByUser = originalModules;
  }
});

test("the Saint Pack stays invisible even to an account holding Pro limits", async () => {
  const originalModules = storage.userModules.getByUser;
  try {
    storage.userModules.getByUser = (async () => []) as any;
    await withUser(makeUser({ proLadderUnlockedAt: new Date().toISOString() }), async () => {
      const state = await getSelfServiceModuleState("conv-user", "saint");
      assert.equal(state, null, "unshipped means hidden for everyone but the super admin");
    }, 1000000);
  } finally {
    storage.userModules.getByUser = originalModules;
  }
});
