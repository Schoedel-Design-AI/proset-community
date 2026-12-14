import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Prepaid AI Credits are the paid product (Barry, 2026-11-26).
 *
 * The old contract here pinned every surface to the subscription price board
 * ($3.49 Base / $5.99 Pro per month). That product is no longer sold: plan
 * checkout is parked behind `PROSET_PLAN_PURCHASES_ENABLED`, and the public
 * price board is the six one-time AI Credit packs. So the guard inverts — it now
 * fails when a surface quotes a RETIRED subscription price, or when a public
 * surface stops stating the pack ladder at all.
 *
 * The canonical pack prices live in `shared/stripe-catalog.ts`
 * (`TOKEN_PACK_CATALOG`) and are parsed here rather than imported so this file
 * stays runnable with plain `node --test`.
 *
 * Why this matters beyond cosmetics: one of the scanned surfaces is the
 * Community Edition overlay, which is pushed to the PUBLIC repo that AI
 * crawlers read. A retired price in a snapshot becomes an answer a model repeats
 * back to a prospective customer.
 */

const read = (path) => readFile(path, "utf8");

/** Public price board surfaces — landing, llms.txt (hosted + CE overlay), docs. */
const PRICING_SURFACES = [
  "server/templates/llms-full.txt",
  "scripts/ce-export/extra/server/templates/llms-full.txt",
  "server/templates/landing-page.html",
  "lib/i18n.tsx",
  "docs-site/docs/reference/plans-and-limits.md",
  "docs-site/i18n/es/docusaurus-plugin-content-docs/current/reference/plans-and-limits.md",
];

/**
 * Retired subscription prices. `$5.99` is ALSO a live storage add-on amount and
 * `$9.99` is the (parked) Music Pack, so those two patterns require a plan
 * cadence and are exempted on lines that name the other product.
 */
const RETIRED_PLAN_PRICES = [
  { pattern: /\$3\.49/, label: "$3.49 Base plan" },
  { pattern: /\$34\.90/, label: "$34.90 Base yearly plan" },
  { pattern: /\$59\.90/, label: "$59.90 Pro yearly plan" },
  {
    pattern: /\$5\.99\s*\/\s*(mo|month|yr|year)\b/,
    label: "$5.99/mo Pro plan",
    allowIfLineMatches: /storage/i,
  },
  { pattern: /\$49\.95/, label: "$49.95/yr" },
  { pattern: /\$99\.95/, label: "$99.95/yr" },
  { pattern: /\$5\s*\/\s*(mo|month)\b/, label: "$5/mo (retired plan)" },
  {
    pattern: /\$9\.99\s*\/\s*(mo|month)\b/,
    label: "$9.99/mo Music Pack",
    allowIfLineMatches: /music/i,
  },
  { pattern: /\$19\.99\s*\/\s*(mo|month)\b/, label: "$19.99/mo (retired plan)" },
  { pattern: /\$4\.99\s*\/\s*(mo|month)\b/, label: "$4.99/mo (retired Cloud Sync)" },
];

/** Parse TOKEN_PACK_CATALOG out of the canonical catalog module. */
async function canonicalPacks() {
  const source = await read("shared/stripe-catalog.ts");
  const catalogStart = source.indexOf("TOKEN_PACK_CATALOG");
  assert.ok(catalogStart > -1, "shared/stripe-catalog.ts must declare TOKEN_PACK_CATALOG");
  const body = source.slice(catalogStart);
  const packs = [];
  const pattern = /([a-z0-9_]+):\s*\{[\s\S]{0,400}?tokenAmount:\s*(\d+),[\s\S]{0,120}?unitAmount:\s*(\d+),/g;
  for (const match of body.matchAll(pattern)) {
    packs.push({ id: match[1], tokenAmount: Number(match[2]), unitAmount: Number(match[3]) });
  }
  return packs;
}

test("the pack ladder is the single source of public pricing", async () => {
  const packs = await canonicalPacks();
  assert.equal(packs.length, 5, `expected five price points, parsed ${packs.length}`);
  // Ascending price, ascending size — the ladder is readable as a table.
  const byPrice = [...packs].sort((a, b) => a.unitAmount - b.unitAmount);
  assert.equal(byPrice[0].unitAmount, 1000, "entry pack must be $10");
  assert.equal(byPrice[4].unitAmount, 20000, "top pack must be $200");
  for (let i = 1; i < byPrice.length; i += 1) {
    assert.ok(
      byPrice[i].tokenAmount > byPrice[i - 1].tokenAmount,
      `${byPrice[i].id} must carry more credits than ${byPrice[i - 1].id}`,
    );
  }
  // Volume ladder: each tier pays at least as many credits per dollar as the last.
  let lastRate = 0;
  for (const pack of byPrice) {
    const rate = pack.tokenAmount / (pack.unitAmount / 100);
    assert.ok(rate >= lastRate, `${pack.id} pays fewer credits per dollar than the tier below it`);
    lastRate = rate;
  }
});

test("public surfaces state the entry and top pack prices", async () => {
  for (const path of [
    "server/templates/llms-full.txt",
    "scripts/ce-export/extra/server/templates/llms-full.txt",
    "server/templates/landing-page.html",
  ]) {
    const source = await read(path);
    assert.ok(source.includes("$10"), `${path} must state the $10 entry pack`);
    assert.ok(source.includes("$200"), `${path} must state the $200 top pack`);
    assert.match(source, /AI Credits/i, `${path} must price in AI Credits`);
  }
});

test("no price surface still quotes a retired subscription price", async () => {
  for (const path of PRICING_SURFACES) {
    const source = await read(path);
    source.split("\n").forEach((line, i) => {
      for (const { pattern, label, allowIfLineMatches } of RETIRED_PLAN_PRICES) {
        if (allowIfLineMatches && allowIfLineMatches.test(line)) continue;
        assert.doesNotMatch(
          line,
          pattern,
          `${path}:${i + 1} still quotes the retired ${label}: ${line.trim().slice(0, 110)}`,
        );
      }
    });
  }
});

test("the Community Edition overlay does not drift from the live llms file", async () => {
  // The specific leak: the CE overlay is a snapshot pushed to the public repo, so
  // if it lags the live file the retired price board reaches AI crawlers and comes
  // back in model answers. Prose may differ (the CE copy must not advertise
  // hosted-only model lanes), but every PRICE FACT must be identical, and both
  // must state that nothing is sold on subscription.
  const section = (source) => {
    const start = source.indexOf("## Pricing");
    assert.ok(start > -1, "llms-full.txt must carry a ## Pricing section");
    const rest = source.slice(start);
    const end = rest.indexOf("\n## ", 1);
    return (end === -1 ? rest : rest.slice(0, end)).trim();
  };
  const live = section(await read("server/templates/llms-full.txt"));
  const ce = section(await read("scripts/ce-export/extra/server/templates/llms-full.txt"));

  const PRICE_FACTS = ["10,000", "2,500", "60,000", "2,000,000", "$10", "$200"];
  for (const fact of PRICE_FACTS) {
    assert.ok(live.includes(fact), `the live llms pricing section must state ${fact}`);
    assert.ok(ce.includes(fact), `the CE overlay pricing section must state ${fact}`);
  }
  for (const [label, source] of [["live", live], ["CE", ce]]) {
    assert.match(source, /No subscription/i, `the ${label} pricing section must state there is no subscription`);
    assert.doesNotMatch(source, /\$\d+\s*\/\s*(mo|month|yr|year)\b/, `the ${label} pricing section must not quote a subscription cadence price`);
  }
});

test("the retired Cloud Sync add-on is not advertised at a price", async () => {
  // Cloud Sync is part of the base ladder that purchased credits unlock; the
  // standalone `/api/stripe/cloud-sync/checkout` route returns 404, so any price
  // beside those CTAs is fiction.
  // A price, not a JS template literal: require a dollar sign followed by a digit.
  const pricePattern = /\$\d/;
  const integrations = await read("app/settings/integrations.tsx");
  const cloudSyncLabels = integrations
    .split("\n")
    .filter((line) => /Cloud Sync/.test(line) && pricePattern.test(line));
  assert.deepEqual(
    cloudSyncLabels.map((l) => l.trim()),
    [],
    "Cloud Sync CTAs must not carry a price; the standalone add-on was retired",
  );
});
