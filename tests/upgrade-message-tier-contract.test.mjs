import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Message and gate contract for the PREPAID model (Barry, 2026-11-26).
 *
 * History matters here. The previous version of this file enforced a *tier-aware*
 * pair of messages, because Pro was the top tier: telling a Pro account to
 * "upgrade" was a dead end with no door, and a comped account could not buy a
 * credit pack at all, so it must never have been told to buy one.
 *
 * Under pay-as-you-go there is no tier above another, and every account — comps and
 * admins included — buys the same one-time AI Credit packs. Two consequences:
 *
 *   1. The exhausted message and its call to action are the SAME for everyone, and
 *      the action is the pack ladder. A branch on `tier === "pro"` would now always
 *      be false — dead code guarding a product that is not sold.
 *   2. Nothing user-facing may offer a plan upgrade or a subscription, because
 *      neither exists; the only purchase is a credit pack.
 */

const read = (path) => readFile(path, "utf8");

const RECORDING_SCREEN = "app/recording/[id].tsx";
const RECORDINGS_LIST = "app/recordings.tsx";
const SUBSCRIPTION_PANEL = "app/settings/_subscription-panel.tsx";
const INTEGRATIONS = "app/settings/integrations.tsx";
const BILLING_ROUTER = "server/modules/billing/router.ts";
const I18N = "lib/i18n.tsx";

test("the credit-exhausted message is one prepaid string, not a tier branch", async () => {
  const screen = await read(RECORDING_SCREEN);
  assert.match(
    screen,
    /const creditsExhaustedMessage = \(\) => t\("upgrade\.creditsExhaustedPrepaid" as any\);/,
    "credit-exhausted copy must be the single prepaid string",
  );
  assert.match(
    screen,
    /const storageFullMessage = \(\) => t\("upgrade\.storageFullPrepaid" as any\);/,
    "storage-full copy must be the single prepaid string",
  );
  // No call site may reintroduce the retired tier split.
  for (const retired of ["creditsExhaustedPro", "storageFullTop"]) {
    assert.equal(
      screen.split(retired).length - 1,
      0,
      `the recording screen must not reference the retired ${retired} copy`,
    );
  }
  assert.doesNotMatch(
    screen,
    /const isTopTier = userTier === "pro"/,
    "there is no top tier to branch on any more",
  );
});

test("the exhausted-credits call to action buys credits and lands on the packs", async () => {
  const screen = await read(RECORDING_SCREEN);
  assert.match(
    screen,
    /accessibilityLabel=\{t\("upgrade\.buyCredits" as any\)\}/,
    "the modal action must be labelled for what it does",
  );
  // The modal is about credits, so the button opens the pack ladder — not the
  // settings hub, which was one screen short of the purchase.
  assert.match(
    screen,
    /router\.push\("\/settings\/account\?tab=subscription" as any\);/,
    "the CTA must open the AI Credit panel",
  );
  assert.doesNotMatch(
    screen,
    /t\("upgrade\.(upgradeNow|managePlan)" as any\)/,
    "no surface may offer a plan upgrade or plan management",
  );
});

test("the media-import error uses the same prepaid copy", async () => {
  const list = await read(RECORDINGS_LIST);
  assert.match(
    list,
    /insufficient_tokens: "upgrade\.creditsExhaustedPrepaid",/,
    "the import error must point at credit packs for every account",
  );
});

test("the add-on cards are gated on the credit ladder, never on a plan", async () => {
  const panel = await read(SUBSCRIPTION_PANEL);
  // Credit packs: open to every account.
  assert.match(panel, /billingEnabled && addonPurchasesEnabled \? \(/);
  // Storage: needs the base ladder bought credits unlock, and is web-only because
  // Play cannot sell a recurring add-on without a subscription base plan.
  assert.match(
    panel,
    /billingEnabled && addonPurchasesEnabled && Platform\.OS === "web" && hasBaseLadder/,
    "the storage card must key on the credit ladder",
  );
  assert.match(
    panel,
    /const hasBaseLadder = currentTier !== "free" \|\| featureTier !== "free" \|\| purchasedTokenBalance > 0;/,
    "the ladder flag must mirror the server's effective-tier rule",
  );
  assert.equal(
    panel.split('currentTier === "pro"').length - 1,
    0,
    "no add-on card may be gated on the retired pro tier",
  );
});

test("the storage checkout gate follows the credit ladder server-side", async () => {
  const router = await read(BILLING_ROUTER);
  assert.match(
    router,
    /const featureTier = await getEffectiveFeatureTier\(user\.id\);/,
    "the route must gate on the same effective tier every other paid feature uses",
  );
  assert.match(router, /if \(featureTier === "free"\) \{/);
  assert.match(router, /code: "storage_requires_credits"/);
  assert.equal(
    router.split('subStatus.tier !== "pro"').length - 1,
    0,
    "the retired Pro-only gate must not come back",
  );
});

test("no user-facing copy offers a subscription or a plan upgrade", async () => {
  const i18n = await read(I18N);
  const integrations = await read(INTEGRATIONS);

  // The prepaid pair exists exactly once per language.
  for (const key of [
    "upgrade.creditsExhaustedPrepaid",
    "upgrade.storageFullPrepaid",
    "upgrade.buyCredits",
  ]) {
    const occurrences = i18n.split(`"${key}"`).length - 1;
    assert.equal(occurrences, 2, `${key} must exist exactly once per language, found ${occurrences}`);
  }

  // Copy that reaches an exhausted account must not tell it to upgrade a plan.
  for (const key of [
    "upgrade.creditsExhaustedPrepaid",
    "upgrade.storageFullPrepaid",
    "upgrade.insufficientTokens",
    "mediaImport.error.insufficient_tokens",
  ]) {
    for (const match of i18n.matchAll(new RegExp(`"${key.replace(/\./g, "\\.")}": "([^"]+)"`, "g"))) {
      assert.doesNotMatch(
        match[1],
        /\bupgrade\b|\bplan\b|\bsubscribe\b/i,
        `${key} must not offer an upgrade or a plan: ${match[1]}`,
      );
    }
  }

  // Cloud Sync is sold by buying credits, so its card may not say "Subscribe" or
  // advertise Base/Pro plans.
  assert.doesNotMatch(integrations, /Subscribe to Cloud Sync|Suscribirse a Cloud Sync/);
  assert.doesNotMatch(integrations, /Base and Pro plans|planes Base y Pro/);
  assert.doesNotMatch(integrations, /Included in Base & Pro|Incluido en Base y Pro/);
});
