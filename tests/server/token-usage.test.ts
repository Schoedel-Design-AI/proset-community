import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TRANSCRIPTION_TOKENS_PER_SECOND, TIER_ALLOWED_FILE_TYPES, TIER_LIMITS, TIER_TOKEN_ALLOWANCES } from "../../shared/plan-limits";

test("token-based usage: transcription hard gate and conversion soft gate without overage debt", async (t) => {
  const mockPath = join(tmpdir(), `proset-token-usage-${randomUUID()}.json`);
  process.env.MOCK_DB_PATH = mockPath;
  process.env.NODE_ENV = "test";

  const [{ storage }, usageService] = await Promise.all([
    import("../../server/storage"),
    import("../../server/usage-service"),
  ]);

  t.after(async () => {
    await unlink(mockPath).catch(() => undefined);
  });

  const userId = `token-user-${randomUUID()}`;
  await storage.users.create({
    id: userId,
    email: `${userId}@example.test`,
    name: "Token User",
    firstName: "Token",
    jobType: "other",
    emailVerified: 1,
    cachedTier: "free",
    tierCachedAt: new Date().toISOString(),
    cloudSyncEnabled: 0,
    tokenBalance: 0,
  });

  // Pure pricing helpers. Rate comes from the shared constant so a policy
  // change (e.g. 1 → 2 tokens/sec, 2026-09-17) does not silently break this
  // test — it either updates or fails loudly at the constant's site.
  const rate = TRANSCRIPTION_TOKENS_PER_SECOND;
  assert.equal(usageService.transcriptionTokenCost(30), 30 * rate);
  assert.equal(usageService.transcriptionTokenCost(0), 0);
  assert.equal(usageService.computeConversionTokenCost({ usage: { prompt_tokens: 100, completion_tokens: 50 } }), 150);
  assert.equal(usageService.computeConversionTokenCost({ usage: { input_tokens: 10, output_tokens: 5 } }), 15);
  assert.equal(usageService.computeConversionTokenCost({ usage: { total_tokens: 42 } }), 42);
  // No usage object → ~4 chars/token estimate: (40 + 40) / 4 = 20.
  assert.equal(
    usageService.computeConversionTokenCost({ inputText: "x".repeat(40), outputText: "y".repeat(40) }),
    20,
  );

  // Lazy monthly credit: the first read credits the Free monthly drip (2,500).
  const first = await usageService.getUserTokenBalance(userId);
  assert.equal(first.balance, 2500);
  assert.equal(first.monthlyAllowance, 2500);
  assert.equal(first.credited, true);

  // A second read in the same month must not double-credit.
  const second = await usageService.getUserTokenBalance(userId);
  assert.equal(second.balance, 2500);
  assert.equal(second.credited, false);

  // Transcription hard gate: at rate=r, 30s costs 30 × r tokens.
  const gateCost = 30 * rate;
  const gate = await usageService.checkTranscriptionLimit(userId, 30);
  assert.equal(gate.allowed, true);
  assert.equal(gate.cost, gateCost);

  await usageService.deductTranscriptionTokens(userId, 30);
  assert.equal((await usageService.getUserTokenBalance(userId)).balance, 2500 - gateCost);

  // Hard gate blocks when the cost exceeds the running balance.
  assert.equal((await usageService.checkTranscriptionLimit(userId, 20000)).allowed, false);

  // Conversion gate: allowed while balance covers required credits, and blocks
  // when pre-flight floor exceeds balance (prevents 1-credit 24× abuse).
  assert.equal((await usageService.checkConversionLimit(userId, "summary")).allowed, true);
  assert.equal(
    (await usageService.checkConversionLimit(
      userId,
      "academic_research",
      usageService.estimateMinimumConversionCredits({ inputChars: 40_000, modelId: "kimi-k3:latest" }),
    )).allowed,
    false,
  );

  // :latest Ollama aliases must map to their real multipliers, never 50× unknown.
  assert.equal(
    usageService.computeConversionTokenCost({ usage: { prompt_tokens: 100, completion_tokens: 50 }, modelId: "gemma4:latest" }),
    150,
  );
  assert.equal(
    usageService.computeConversionTokenCost({ usage: { prompt_tokens: 100, completion_tokens: 50 }, modelId: "glm-5.3:latest" }),
    1125,
  );

  // A conversion can consume the remaining balance, but prepaid billing never
  // creates an automatic negative overage.
  await usageService.deductConversionTokens(userId, 20000);
  assert.equal((await usageService.getUserTokenBalance(userId)).balance, 0);

  // Once balance reaches zero, further conversions are blocked.
  assert.equal((await usageService.checkConversionLimit(userId, "summary")).allowed, false);

  // Purchased (never-expiring) credits unlock the base feature ladder for a
  // non-subscriber; the monthly allowance stays the free pool either way.
  const prepaidUserId = `prepaid-user-${randomUUID()}`;
  await storage.users.create({
    id: prepaidUserId,
    email: `${prepaidUserId}@example.test`,
    name: "Prepaid User",
    firstName: "Prepaid",
    jobType: "other",
    emailVerified: 1,
    cachedTier: "free",
    tierCachedAt: new Date().toISOString(),
    cloudSyncEnabled: 0,
    tokenBalance: 0,
    purchasedTokenBalance: 50_000,
    tokenAllowanceMonth: new Date().toISOString().slice(0, 7),
  });
  assert.equal(await usageService.getEffectiveFeatureTier(prepaidUserId), "base");
  // Feature limits ride the effective (base) ladder...
  assert.equal(await usageService.getMaxRecordingSeconds(prepaidUserId), TIER_LIMITS.base.maxRecordingSeconds);
  assert.equal(await usageService.getAllowedFileTypes(prepaidUserId), TIER_ALLOWED_FILE_TYPES.base);
  // ...while the real tier stays subscription-honest on metering/reporting.
  assert.equal((await usageService.getUserTokenBalance(prepaidUserId)).monthlyAllowance, TIER_TOKEN_ALLOWANCES.free);
});

test("concurrent pack redemptions preserve both purchased-credit increments", async () => {
  const { storage } = await import("../../server/storage");
  const userId = `concurrent-pack-${randomUUID()}`;
  await storage.users.create({
    id: userId,
    email: `${userId}@example.test`,
    name: "Concurrent Pack User",
    firstName: "Concurrent",
    jobType: "other",
    emailVerified: 1,
    cachedTier: "pro",
    cloudSyncEnabled: 1,
    tokenBalance: 0,
    monthlyTokenBalance: 0,
    purchasedTokenBalance: 0,
    tokenAllowanceMonth: new Date().toISOString().slice(0, 7),
  });

  const results = await Promise.all([
    storage.billingRedemptions.apply({
      id: `pi_${randomUUID()}`,
      userId,
      kind: "token_pack",
      productId: "tokens_60k",
    }, {}, 60_000),
    storage.billingRedemptions.apply({
      id: `pi_${randomUUID()}`,
      userId,
      kind: "token_pack",
      productId: "tokens_60k",
    }, {}, 60_000),
  ]);

  assert.deepEqual(results, ["applied", "applied"]);
  const user = await storage.users.get(userId);
  assert.equal(user?.monthlyTokenBalance, 0);
  assert.equal(user?.purchasedTokenBalance, 120_000);
  assert.equal(user?.tokenBalance, 120_000);
});

test("conversion token cost applies the selected model's multiplier", async () => {
  const usageService = await import("../../server/usage-service");
  const usage = { prompt_tokens: 100, completion_tokens: 50 };
  const base = usageService.computeConversionTokenCost({ usage });
  const premium = usageService.computeConversionTokenCost({
    usage,
    modelId: "deepseek_advanced",
  });
  assert.equal(base, 150);
  assert.equal(premium, 525); // 150 * 3.5
  const frontier = usageService.computeConversionTokenCost({ usage, modelId: "gpt-6-sol" });
  assert.equal(frontier, 2400); // 150 * 16
});

test("multiplier rounds up per-model", async () => {
  const usageService = await import("../../server/usage-service");
  const usage = { prompt_tokens: 1, completion_tokens: 0 };
  assert.equal(usageService.computeConversionTokenCost({ usage, modelId: "deepseek_advanced" }), 4); // 1 × 3.5 → ceil 4
  assert.equal(usageService.computeConversionTokenCost({ usage, modelId: "gpt-5.4" }), 24); // 1 × 23.5 → ceil 24
});

test("no modelId keeps today's behavior", async () => {
  const usageService = await import("../../server/usage-service");
  const usage = { prompt_tokens: 10, completion_tokens: 10 };
  assert.equal(usageService.computeConversionTokenCost({ usage }), 20);
});

test("transcription bills at 10 tokens per second", async () => {
  // 10,000 free credits ≈ 17 minutes of audio at this rate (Barry, 2026-11-25).
  assert.equal(TRANSCRIPTION_TOKENS_PER_SECOND, 10);
  const usageService = await import("../../server/usage-service");
  assert.equal(usageService.transcriptionTokenCost(60), 600); // 1 minute of audio
});

test("purchased credits grant the base feature ladder to non-subscribers (pure)", async () => {
  const usageService = await import("../../server/usage-service");
  assert.equal(usageService.effectiveFeatureTierFromBuckets("free", 0), "free");
  assert.equal(usageService.effectiveFeatureTierFromBuckets("free", 1234), "base");
  assert.equal(usageService.effectiveFeatureTierFromBuckets("free", null), "free");
  // Non-free tier grants (test/admin, subscriptions) pass through untouched.
  assert.equal(usageService.effectiveFeatureTierFromBuckets("pro", 0), "pro");
  assert.equal(usageService.effectiveFeatureTierFromBuckets("base", 0), "base");
});
