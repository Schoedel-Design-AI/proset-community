import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Prepaid AI Credits pricing contract (2026-11-26).
 *
 * The landing page no longer sells subscriptions: the pricing section shows the
 * six one-time AI Credit packs from TOKEN_PACK_CATALOG ($5/25k … $200/2M) plus
 * the free monthly trial line. This guard fails if subscription pricing
 * ($/month boards, plan CTAs) resurfaces on the landing surfaces, or if any of
 * the six pack cards loses its price, credits amount, or bilingual i18n keys.
 *
 * Covers BOTH landing templates: the live `server/templates/landing-page.html`
 * and the Community Edition overlay (a public snapshot — a retired price in it
 * is an answer an AI crawler repeats back, same reason as
 * tests/plan-price-single-source-contract.test.mjs).
 */

// The five packs, keyed exactly as shared/stripe-catalog.ts TOKEN_PACK_CATALOG.
const PACKS = [
  { key: "60k", price: "$10", credits: "60,000" },
  { key: "140k", price: "$20", credits: "140,000" },
  { key: "400k", price: "$50", credits: "400,000" },
  { key: "900k", price: "$100", credits: "900,000" },
  { key: "2m", price: "$200", credits: "2,000,000" },
];

const PRICING_KEYS = [
  "pricing-title",
  "pricing-subtitle",
  "pricing-free-line",
  "pack-badge-popular",
  "pack-summary",
  ...PACKS.flatMap((pack) => [`pack-name-${pack.key}`, `pack-value-${pack.key}`]),
  "pricing-cta",
  "pricing-note",
  "pricing-note-recording",
];

const LEGACY_PLAN_KEYS = [
  "plan-free-name",
  "plan-free-summary",
  "plan-free-cta",
  "plan-base-badge",
  "plan-base-name",
  "plan-base-annual",
  "plan-base-summary",
  "plan-base-feature-1",
  "plan-base-cta",
  "plan-pro-name",
  "plan-pro-annual",
  "plan-pro-summary",
  "plan-pro-feature-1",
  "plan-pro-cta",
  "price-month",
];

const TEMPLATES = [
  "server/templates/landing-page.html",
  "scripts/ce-export/overrides/server/templates/landing-page.html",
];

const read = (path) => readFile(path, "utf8");

/** The pricing section = from the pricing-section tag to its closing tag. */
function pricingSection(html) {
  const start = html.indexOf('<section class="pricing-section"');
  assert.ok(start !== -1, "template must have a pricing-section");
  const end = html.indexOf("</section>", start);
  assert.ok(end !== -1, "pricing section must be closed");
  return html.slice(start, end);
}

const count = (haystack, needle) => haystack.split(needle).length - 1;

for (const path of TEMPLATES) {
  test(`${path}: pricing section shows all five AI Credit packs`, async () => {
    const html = await read(path);
    const section = pricingSection(html);
    for (const pack of PACKS) {
      assert.ok(
        section.includes(pack.price) && section.includes(pack.credits),
        `pricing section must show the ${pack.key} pack (${pack.price} / ${pack.credits} credits)`,
      );
    }
    // Count PACK CARDS, not every element that starts with the same class name:
    // the live template also renders a `pricing-card-cta` anchor inside each card
    // (a buy path plus analytics tracking), while the CE overlay deliberately has
    // no checkout CTAs at all.
    const packCards = count(section, 'class="pricing-card"')
      + count(section, 'class="pricing-card pricing-card-featured"');
    assert.equal(packCards, 5, "pricing grid must carry exactly five pack cards");
    assert.equal(
      count(section, 'data-pack="tokens_'),
      5,
      "each pack card must be tagged with its pack id",
    );
  });

  test(`${path}: no subscription pricing or plan CTAs resurface on the landing`, async () => {
    const html = await read(path);
    // Retired subscription price boards and /month cadence.
    assert.ok(!html.includes("$3.49"), "landing must not quote the retired Base plan price");
    assert.ok(!html.includes("$5.99"), "landing must not quote the retired Pro plan price");
    assert.ok(!pricingSection(html).includes("/month"), "pricing section must not quote a per-month cadence");
    for (const key of LEGACY_PLAN_KEYS) {
      assert.equal(count(html, `"${key}"`), 0, `legacy plan key "${key}" must be gone`);
    }
    const section = pricingSection(html);
    for (const planParam of ["plan=free", "plan=base", "plan=pro"]) {
      assert.ok(!section.includes(planParam), `pricing section must not link a plan intent (${planParam})`);
    }
    assert.ok(!section.includes("price-month"), "pricing section must not render a monthly cadence");
  });

  test(`${path}: bilingual i18n keys exist for the pack pricing (en + es)`, async () => {
    const html = await read(path);
    for (const key of PRICING_KEYS) {
      // Dictionary entries are `"key": "value"` — counting the quoted key WITH
      // its colon deliberately ignores the data-i18n="key" attribute uses.
      assert.equal(
        count(html, `"${key}":`),
        2,
        `i18n key "${key}" must be defined in BOTH the en and es dictionaries`,
      );
    }
  });

  test(`${path}: free trial line states the 10,000 starter grant and 2,500 monthly drip`, async () => {
    const html = await read(path);
    // EN default text in markup + ES dict value.
    assert.ok(html.includes("pricing-free-line"), "free trial line key must be present");
    assert.ok(
      /10,000 free starter AI Credits|10,000 Créditos de IA de bienvenida/.test(html),
      "free trial copy must state the 10,000 starter credits",
    );
    assert.ok(
      html.includes("2,500"),
      "free trial copy must state the 2,500 ongoing monthly drip",
    );
  });
}
