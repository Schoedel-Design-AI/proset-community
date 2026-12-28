import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Purchase surfaces must FAIL OPEN — for every product that is actually being
 * sold.
 *
 * Barry's rule: if something is going to break, it should break inside the
 * process of people giving us money rather than in the process of people not
 * giving us money. Concretely, every gate between a willing customer and a
 * checkout must default to "sell", and stopping sales must be a deliberate
 * explicit `false` that is visible in the deploy log.
 *
 * Prepaid model (2026-11-26): the product being sold is the one-time AI Credit
 * pack ladder, so THAT is what must fail open. Plan purchases are deliberately
 * parked instead — there is no subscription to sell, and plan checkout is the
 * kill switch (`PROSET_PLAN_PURCHASES_ENABLED=true` restores it with no code
 * revert). Both halves are pinned here so neither can quietly flip: credits can
 * never be routed through the parked-product helper, and plan cards can never
 * come back as a sellable surface on their own.
 */

const read = (path) => readFile(path, "utf8");

test("the client shows add-on purchases when the billing status cannot be read", async () => {
  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(
    panel,
    /const \[addonPurchasesEnabled, setAddonPurchasesEnabled\] = useState\(true\)/,
    "the add-on panel must render before/without a successful status fetch",
  );
  assert.doesNotMatch(
    panel,
    /setAddonPurchasesEnabled\(billingStatus\?\.addonPurchasesEnabled === true\)/,
    "reading the flag must not treat a missing field as 'paused'",
  );
  assert.match(
    panel,
    /setAddonPurchasesEnabled\(billingStatus\?\.addonPurchasesEnabled !== false\)/,
    "only an explicit false may hide add-on checkout",
  );
});

test("AI Credit packs are never routed through the parked-product helper", async () => {
  // `enabledOnlyWhenExplicitlyTrue` is reserved for parked PRODUCTS (Music Pack,
  // and now plan checkout). Routing the credits flag through it re-creates the
  // silent revenue stop this contract exists to prevent.
  for (const path of [
    "server/billing-policy.ts",
    "app/settings/_subscription-panel.tsx",
  ]) {
    const lines = (await read(path)).split("\n");
    for (const line of lines.filter((l) => l.includes("addonPurchasesEnabled"))) {
      assert.doesNotMatch(
        line,
        /enabledOnlyWhenExplicitlyTrue/,
        `${path} must not route addonPurchasesEnabled through the parked-product helper: ${line.trim()}`,
      );
    }
  }
  const policy = await read("server/billing-policy.ts");
  assert.match(
    policy,
    /addonPurchasesEnabled: enabledUnlessExplicitlyFalse\(process\.env\.PROSET_ADDON_PURCHASES_ENABLED\)/,
    "the credits flag must stay fail-open in the server policy",
  );
});

test("plan purchases fail open in the server policy like add-ons", async () => {
  const policy = await read("server/billing-policy.ts");
  assert.match(
    policy,
    /planPurchasesEnabled: enabledUnlessExplicitlyFalse\(process\.env\.PROSET_PLAN_PURCHASES_ENABLED\)/,
    "plan checkout is a product being sold again and must default to selling",
  );
});

test("plans and credit packs are both sellable on the client pricing surfaces", async () => {
  // choose-plan carries the plan grid, the pack ladder beside it, and both
  // purchase paths (Stripe on web, RevenueCat on Android). The subscription
  // panel is the billing hub with a plan entry point and the pack ladder.
  const choosePlan = await read("app/choose-plan.tsx");
  assert.match(choosePlan, /planPurchasesEnabled \? \(/, "the plan grid must be rendered");
  assert.match(choosePlan, /"credit-packs-card"/, "the pack ladder must sit beside the plans");
  assert.match(choosePlan, /\/api\/stripe\/checkout-plan/, "web plan checkout must be wired");
  assert.match(choosePlan, /purchasePackage\(pkg\)/, "Android plan purchase must be wired");

  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(panel, /testID="open-plans"/, "the billing panel must route to the plan surface");
  assert.match(panel, /TOKEN_PACK_IDS\.map\(/, "the billing panel must still sell credit packs");
});
