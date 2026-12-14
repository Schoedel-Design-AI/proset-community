import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Pro is attached to the two largest credit packs (Barry, 2026-11-26).
 *
 * $100 (900,000 credits) and $200 (2,000,000 credits) buy the Pro feature ladder:
 * 30-minute takes, 60-minute media import, 5 GB storage, 50 MB file imports and
 * 1 GB uploads. The smaller packs stay on the base ladder.
 *
 * The rule that makes this safe is what it does NOT do:
 *
 *   - It is not a tier grant. Granting the real tier would also raise the monthly
 *     allowance to Pro's 200,000, which is a subscription promise nobody bought;
 *     prepaid means paying for what you use. The unlock is recorded separately
 *     (`proLadderUnlockedAt`) and only the feature ladder reads it, so a $200
 *     buyer still gets 10,000 free credits per month, not 200,000.
 *   - It is permanent, like the credits it comes with. Nothing downgrades an
 *     account whose packs are exhausted.
 *   - It is granted on BOTH billing channels. Stripe (web) and RevenueCat (Play)
 *     resolve the same catalog question, so an Android buyer and a web buyer get
 *     the same thing.
 */

const read = (path) => readFile(path, "utf8");

const CATALOG = "shared/stripe-catalog.ts";
const RC_CATALOG = "shared/revenuecat-catalog.ts";
const USAGE = "server/usage-service.ts";
const STRIPE = "server/stripe-service.ts";
const RC_WEBHOOK = "server/revenuecat-webhooks.ts";
const PANEL = "app/settings/_subscription-panel.tsx";
const LANDING = "server/templates/landing-page.html";
const CE_LANDING = "scripts/ce-export/overrides/server/templates/landing-page.html";
const ROUTER = "server/modules/billing/router.ts";

test("exactly the $50, $100, and $200 packs carry the Pro ladder", async () => {
  const catalog = await read(CATALOG);
  // Scan one pack block at a time (2-space key, 2-space closing brace) — a
  // non-greedy match across the whole file would hand every pack the first flag
  // it found and pass for the wrong reason.
  const blocks = [...catalog.matchAll(/^ {2}(tokens_\w+): \{([\s\S]*?)^ {2}\},/gm)];
  assert.ok(blocks.length >= 5, "expected to parse at least the five pack blocks, saw " + blocks.length);
  const proPacks = blocks.filter(([, , body]) => /unlocksPro: true/.test(body)).map((m) => m[1]);
  assert.deepEqual(
    proPacks.sort(),
    ["tokens_2m", "tokens_400k", "tokens_900k"],
    "only the $50 (400k), $100 (900k), and $200 (2m) packs may unlock Pro, found: " + proPacks.join(", "),
  );
});

test("the unlock is a recorded limit, not a tier grant", async () => {
  const usage = await read(USAGE);
  assert.match(
    usage,
    /if \(user\?\.proLadderUnlockedAt\) return "pro";/,
    "the feature ladder must read the recorded unlock",
  );
  assert.match(usage, /export async function getEffectiveFeatureTier/, "the ladder is what changes");
  // The monthly allowance still keys on the real tier, so this must not become a
  // grantedTier write anywhere in the purchase paths.
  const stripe = await read(STRIPE);
  const webhook = await read(RC_WEBHOOK);
  // The unlock must be written as its own field, never folded into a tier grant:
  // a grantedTier of pro would quietly raise the monthly allowance to 200,000.
  assert.match(
    stripe,
    /\.update\(user\.id, \{ proLadderUnlockedAt: new Date\(\)\.toISOString\(\) \}\)/,
    "Stripe must write proLadderUnlockedAt on its own",
  );
  assert.match(
    webhook,
    /\.\.\.\(unlocksPro \? \{ proLadderUnlockedAt: now \} : \{\}\)/,
    "the Play webhook must add proLadderUnlockedAt on its own",
  );
  for (const [name, source] of [["stripe-service", stripe], ["revenuecat-webhooks", webhook]]) {
    assert.doesNotMatch(
      source,
      /grantedTier:\s*"pro"/,
      `${name} must not grant the pro TIER for a pack purchase — limits only`,
    );
  }
});

test("both billing channels resolve the same catalog question", async () => {
  const stripe = await read(STRIPE);
  const webhook = await read(RC_WEBHOOK);
  assert.match(stripe, /if \(tokenPackUnlocksPro\(options\.billingItem\)\)/, "Stripe must ask the pack catalog");
  assert.match(webhook, /const packId = getTokenPackIdForProduct\(productId\);/, "Play must map its product id to a pack");
  assert.match(webhook, /tokenPackUnlocksPro\(packId\)/, "Play must ask the same catalog question");
  const rcCatalog = await read(RC_CATALOG);
  assert.match(rcCatalog, /export function getTokenPackIdForProduct/, "the product-to-pack mapping must live in the shared catalog");
});

test("the packs say so, in both languages, on every public surface", async () => {
  const landing = await read(LANDING);
  const ce = await read(CE_LANDING);
  const panel = await read(PANEL);

  for (const [name, source] of [["landing", landing], ["CE landing", ce]]) {
    const badges = source.split('data-i18n="pack-pro"').length - 1;
    assert.equal(badges, 3, `${name} must badge exactly the three Pro packs ($50, $100, $200), found ${badges}`);
  }
  assert.match(landing, /"pack-pro": "More models \+ Pro limits",/);
  assert.match(landing, /"pack-pro": "Más modelos \+ límites Pro",/);
  assert.match(panel, /\{pack\.unlocksPro \? \(/, "the purchase panel must mark the Pro packs");
  assert.match(panel, /"Más modelos \+ límites Pro" : "More models \+ Pro limits"/);
});

test("the retired Pro subscription route cannot bypass the parked-plans switch", async () => {
  const router = await read(ROUTER);
  const route = router.slice(router.indexOf('router.post("/stripe/pro-access/checkout"'));
  const head = route.slice(0, 900);
  assert.match(
    head,
    /if \(!getBillingPurchasePolicy\(\)\.planPurchasesEnabled\) \{/,
    "the legacy pro-access checkout must honour PROSET_PLAN_PURCHASES_ENABLED",
  );
  assert.match(head, /code: "plans_not_for_sale"/);
});
