import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "../../shared/schema";
import { storage } from "../../server/storage";
import {
  effectiveFeatureTierFromBuckets,
  getEffectiveFeatureTier,
  getUserTier,
} from "../../server/usage-service";
import { TIER_LIMITS, TIER_TOKEN_ALLOWANCES } from "../../shared/plan-limits";

/**
 * Pro limits bought with a credit pack (Barry, 2026-11-26).
 *
 * The $100 (900,000) and $200 (2,000,000) packs carry the Pro feature ladder.
 * This is the runtime half of that contract — the source-level assertions live in
 * tests/pro-ladder-pack-contract.test.mjs. What matters here:
 *
 *   1. The LADDER moves: 30-minute takes, 5 GB storage, 60-minute media imports.
 *   2. The ALLOWANCE does not: a $200 buyer still gets the free 10,000 credits a
 *      month, because prepaid means paying for what you use, and a Pro-sized
 *      monthly allowance would be a subscription promise nobody bought.
 *   3. Someone who bought only credits still rides the base ladder.
 */

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "pack-user",
    name: "Pack Tester",
    email: "pack@example.test",
    emailVerified: 1,
    userNumber: 4242,
    firstName: "Pack",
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

async function withUser(user: User, run: () => Promise<void>): Promise<void> {
  const originalGet = storage.users.get;
  try {
    storage.users.get = async () => user;
    await run();
  } finally {
    storage.users.get = originalGet;
  }
}

test("a pack that carries the Pro ladder raises the limits and nothing else", async () => {
  const user = makeUser({ proLadderUnlockedAt: new Date().toISOString() });

  await withUser(user, async () => {
    const ladder = await getEffectiveFeatureTier("pack-user");
    assert.equal(ladder, "pro", "the feature ladder must be Pro");

    // The limits that change.
    assert.equal(TIER_LIMITS[ladder].maxRecordingSeconds, 1800, "30-minute takes");
    assert.equal(TIER_LIMITS[ladder].maxMediaImportSeconds, 3600, "60-minute media import");
    assert.equal(TIER_LIMITS[ladder].storageMb, 5120, "5 GB of cloud storage");
    assert.equal(TIER_LIMITS[ladder].maxFileImportMB, 50, "50 MB file imports");
    assert.equal(TIER_LIMITS[ladder].maxMediaUploadMB, 1024, "1 GB uploads");

    // The promise that does NOT change: metering still reads the real tier, so the
    // monthly allowance stays the free 10,000.
    assert.equal(await getUserTier("pack-user"), "free", "the unlock must not become a tier grant");
    assert.equal(
      TIER_TOKEN_ALLOWANCES[await getUserTier("pack-user")],
      10000,
      "a $200 buyer still gets 10,000 free credits a month, not Pro's 200,000",
    );
  });
});

test("credits without a Pro pack stay on the base ladder", async () => {
  assert.equal(effectiveFeatureTierFromBuckets("free", 25000), "base");
  assert.equal(TIER_LIMITS.base.maxRecordingSeconds, 900, "15-minute takes");
  assert.equal(TIER_LIMITS.base.storageMb, 2048, "2 GB of cloud storage");
});

test("no credits and no pack is still free", async () => {
  assert.equal(effectiveFeatureTierFromBuckets("free", 0), "free");
  assert.equal(TIER_LIMITS.free.maxRecordingSeconds, 180, "3-minute takes");
});
