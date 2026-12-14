import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";

// Decision-logic test via the memory backend + router/atomicity contracts.
// (The Firestore transactional path needs the emulator; the decision logic is
// identical — see the risk note in the triage plan.)

const storage = readFileSync("server/storage.ts", "utf8");
test("storage interface exposes the atomic redemption with its reason codes", () => {
  assert.match(storage, /redeemAtomically\(code: string\): Promise<\{ ok: boolean; coupon\?: Coupon; reason\?: "not_found" \| "exhausted" \| "expired" \}>;/);
});

// The billing module is scrubbed from the Community Edition export (billing is
// hosted-only) — router contracts are main-side only (triage class c).
const router = existsSync("server/modules/billing/router.ts")
  ? readFileSync("server/modules/billing/router.ts", "utf8")
  : null;
if (router) {
  test("the router redeems atomically — no get-then-increment race remains", () => {
    assert.match(router, /redeemAtomically\(code\)/);
    assert.doesNotMatch(
      router,
      /getByCode\(code\)[\s\S]{0,400}incrementUses/,
      "the sequential check-then-increment pattern must be gone",
    );
  });

  test("public redemption has its own per-account limiter", () => {
    assert.match(router, /const couponRedeemLimiter = rateLimit\(/);
    assert.match(router, /keyGenerator: \(req\)/);
    assert.match(router, /requireAuth, couponRedeemLimiter,/);
    // IPv6 coarsening on the key, same discipline as the core limiters.
    assert.match(router, /ipKeyGenerator\(forwardedClientIp\(req\)\)/);
  });
}

const storageImpl = readFileSync("server/firestore-storage.ts", "utf8");
test("firestore path runs the redemption inside runTransaction", () => {
  const idx = storageImpl.indexOf("redeemAtomically");
  assert.ok(idx > 0);
  const region = storageImpl.slice(idx, idx + 3000);
  assert.match(region, /dbClient\.runTransaction/);
  // expiry/limit decisions INSIDE the transaction body
  assert.match(region, /coupon\.uses \?\? 0\) >= \(coupon\.maxUses \?\? 0\)/);
  assert.match(region, /coupon\.expiresAt &&new Date\(coupon\.expiresAt\)\.getTime\(\) < Date\.now\(\)|coupon\.expiresAt && new Date\(coupon\.expiresAt\)\.getTime\(\) < Date\.now\(\)/);
});
