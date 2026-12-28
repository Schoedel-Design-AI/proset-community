import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Public pricing single source (plans AND packs, 2026-12-26).
 *
 * Proset Notes sells Base and Pro subscriptions beside the five one-time AI
 * Credit packs. The canonical numbers live in `shared/plan-limits.ts`
 * (PLAN_PRICES, TIER_TOKEN_ALLOWANCES) and `shared/stripe-catalog.ts`
 * (TOKEN_PACK_CATALOG); they are parsed here rather than imported so this file
 * stays runnable with plain `node --test`.
 *
 * Why this matters beyond cosmetics: one of the scanned surfaces is the
 * Community Edition overlay, which is pushed to the PUBLIC repo that AI
 * crawlers read. A stale price in a snapshot becomes an answer a model repeats
 * back to a prospective customer. The CE overlay is self-hosted with no
 * billing, so it keeps the pack ladder only and must not quote hosted plan
 * prices.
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
 * Retired prices that must not resurface. Live plan prices ($3.49, $34.90,
 * $5.99/mo, $59.90) are deliberately NOT in this list — Base and Pro are sold
 * again, and the landing/llms/docs reference pages state them.
 */
const RETIRED_PLAN_PRICES = [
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

test("public surfaces state the plan prices and the pack ladder", async () => {
  for (const path of [
    "server/templates/llms-full.txt",
    "server/templates/landing-page.html",
  ]) {
    const source = await read(path);
    assert.ok(source.includes("$10"), `${path} must state the $10 entry pack`);
    assert.ok(source.includes("$200"), `${path} must state the $200 top pack`);
    assert.match(source, /AI Credits/i, `${path} must price in AI Credits`);
    assert.ok(source.includes("$3.49"), `${path} must state the Base monthly price`);
    assert.ok(source.includes("$34.90"), `${path} must state the Base yearly price`);
    assert.ok(source.includes("$5.99"), `${path} must state the Pro monthly price`);
    assert.ok(source.includes("$59.90"), `${path} must state the Pro yearly price`);
    assert.ok(source.includes("50,000"), `${path} must state the Base monthly allowance`);
    assert.ok(source.includes("200,000"), `${path} must state the Pro monthly allowance`);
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
  // The CE overlay is a self-hosted snapshot pushed to the public repo. Its
  // pack price facts must stay identical to the live file; it has no billing,
  // so it keeps saying there is no subscription while the hosted product now
  // sells Base/Pro beside the packs.
  const section = (source) => {
    const start = source.indexOf("## Pricing");
    assert.ok(start > -1, "llms-full.txt must carry a ## Pricing section");
    const rest = source.slice(start);
    const end = rest.indexOf("\n## ", 1);
    return (end === -1 ? rest : rest.slice(0, end)).trim();
  };
  const live = section(await read("server/templates/llms-full.txt"));
  const ce = section(await read("scripts/ce-export/extra/server/templates/llms-full.txt"));

  const PACK_FACTS = ["10,000", "2,500", "60,000", "2,000,000", "$10", "$200"];
  for (const fact of PACK_FACTS) {
    assert.ok(live.includes(fact), `the live llms pricing section must state ${fact}`);
    assert.ok(ce.includes(fact), `the CE overlay pricing section must state ${fact}`);
  }
  // Hosted product: plans are sold beside packs.
  for (const fact of ["$3.49", "$34.90", "$5.99", "$59.90", "50,000 AI Credits", "200,000 AI Credits"]) {
    assert.ok(live.includes(fact), `the live llms pricing section must state ${fact}`);
  }
  // Self-hosted CE: no billing, no hosted plan prices.
  assert.match(ce, /No subscription/i, "the CE pricing section must state there is no subscription");
  assert.doesNotMatch(ce, /\$3\.49|\$34\.90|\$59\.90|\$5\.99\s*\/\s*(mo|month|yr|year)\b/, "CE must not quote hosted plan prices");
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
