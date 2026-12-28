import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Landing pricing contract: plans AND packs (2026-12-26).
 *
 * The hosted landing page sells Base and Pro subscriptions beside the five
 * one-time AI Credit packs. Prices and allowances must match the canonical
 * sources (shared/plan-limits.ts PLAN_PRICES + TIER_TOKEN_ALLOWANCES,
 * shared/stripe-catalog.ts TOKEN_PACK_CATALOG):
 *   Base $3.49/mo · $34.90/yr · 50,000 AI Credits/month
 *   Pro  $5.99/mo · $59.90/yr · 200,000 AI Credits/month
 *   Packs $10/$20/$50/$100/$200 for 60,000/140,000/400,000/900,000/2,000,000
 *
 * The Community Edition overlay is a self-hosted snapshot with no billing, so
 * it keeps the pack ladder only and must not quote hosted plan prices. Both
 * templates must carry every pricing i18n key in their en AND es dictionaries.
 */

const PACKS = [
  { key: "60k", price: "$10", credits: "60,000" },
  { key: "140k", price: "$20", credits: "140,000" },
  { key: "400k", price: "$50", credits: "400,000" },
  { key: "900k", price: "$100", credits: "900,000" },
  { key: "2m", price: "$200", credits: "2,000,000" },
];

const PLANS = [
  { key: "base", monthly: "$3.49", yearly: "$34.90", credits: "50,000" },
  { key: "pro", monthly: "$5.99", yearly: "$59.90", credits: "200,000" },
];

const PACK_KEYS = [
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

const PLAN_KEYS = [
  "price-month",
  ...PLANS.flatMap((plan) => [
    `plan-${plan.key}-name`,
    `plan-${plan.key}-annual`,
    `plan-${plan.key}-credits`,
    `plan-${plan.key}-cta`,
  ]),
  "plan-pro-badge",
  "packs-title",
];

const LIVE = "server/templates/landing-page.html";
const CE = "scripts/ce-export/overrides/server/templates/landing-page.html";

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

function assertPackGrid(section, label) {
  for (const pack of PACKS) {
    assert.ok(
      section.includes(pack.price) && section.includes(pack.credits),
      `${label}: pricing section must show the ${pack.key} pack (${pack.price} / ${pack.credits} credits)`,
    );
  }
  assert.equal(
    count(section, 'data-pack="tokens_'),
    5,
    `${label}: each pack card must be tagged with its pack id`,
  );
}

for (const path of [LIVE, CE]) {
  test(`${path}: pricing section shows all five AI Credit packs`, async () => {
    const html = await read(path);
    assertPackGrid(pricingSection(html), path);
  });

  test(`${path}: bilingual i18n keys exist for the pricing (en + es)`, async () => {
    const html = await read(path);
    for (const key of PACK_KEYS) {
      assert.equal(
        count(html, `"${key}":`),
        2,
        `i18n key "${key}" must be defined in BOTH the en and es dictionaries`,
      );
    }
  });

  test(`${path}: free trial line states the 10,000 starter grant and 2,500 monthly drip`, async () => {
    const html = await read(path);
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

test(`${LIVE}: plan cards show both tiers with monthly and yearly prices and allowances`, async () => {
  const html = await read(LIVE);
  const section = pricingSection(html);
  for (const plan of PLANS) {
    assert.ok(
      section.includes(`data-plan="${plan.key}"`),
      `pricing section must tag the ${plan.key} plan card`,
    );
    assert.ok(section.includes(plan.monthly), `landing must quote ${plan.key} monthly price ${plan.monthly}`);
    assert.ok(section.includes(plan.yearly), `landing must quote ${plan.key} yearly price ${plan.yearly}`);
    assert.ok(
      section.includes(`${plan.credits} AI Credits`),
      `landing must state the ${plan.key} monthly allowance (${plan.credits} AI Credits)`,
    );
    assert.ok(
      section.includes(`plan=${plan.key}`),
      `the ${plan.key} plan card must link a plan intent`,
    );
  }
  assert.equal(count(section, 'data-plan="'), 2, "pricing grid must carry exactly two plan cards");
});

test(`${LIVE}: plan and pack i18n keys exist in both dictionaries`, async () => {
  const html = await read(LIVE);
  for (const key of [...PLAN_KEYS, "packs-title"]) {
    assert.equal(
      count(html, `"${key}":`),
      2,
      `i18n key "${key}" must be defined in BOTH the en and es dictionaries`,
    );
  }
});

test(`${LIVE}: the landing no longer claims there is no subscription`, async () => {
  const html = await read(LIVE);
  const section = pricingSection(html);
  assert.doesNotMatch(section, /No subscription/i, "hosted landing must not claim there is no subscription");
  assert.doesNotMatch(section, /Sin suscripción/i, "hosted landing (es) must not claim there is no subscription");
  assert.ok(section.includes("packs-title"), "the pack ladder needs its own subheading beside the plans");
});

test(`${CE}: the self-hosted overlay does not advertise hosted plan prices`, async () => {
  const html = await read(CE);
  assert.ok(!html.includes("$3.49"), "CE must not quote the hosted Base plan price");
  assert.ok(!html.includes("$5.99"), "CE must not quote the hosted Pro plan price");
  assert.ok(!pricingSection(html).includes("plan=base"), "CE must not link hosted plan checkout");
});

test("a landing plan click lands on the pricing screen after sign-in", async () => {
  // The landing plan cards link /login?...&plan=base|pro. Login must keep the
  // intent for pre-selection AND route to /choose-plan, or a returning user is
  // sent to Home with the choice forgotten.
  const login = await read("app/login.tsx");
  assert.match(login, /params\.plan === "base" \|\| params\.plan === "pro"/, "login must read the plan intent");
  assert.match(
    login,
    /planIntent \? `\/choose-plan\?plan=\$\{planIntent\}\$\{params\.interval === "year" \? "&interval=year" : ""\}` : undefined/,
    "login must route a plan click to /choose-plan with the chosen plan and yearly choice",
  );
  assert.match(login, /setItem\("proset-plan-intent", plan\)/, "login must store the plan intent for pre-selection");
});

test("the auth guard routes a signed-in landing plan or pack click to its destination", async () => {
  // A signed-in visitor clicking a landing CTA still hits /login?plan=… or
  // ?pack=…. The guard must resolve those to the same destinations instead of "/".
  const layout = await read("app/_layout.tsx");
  assert.match(layout, /return `\/choose-plan\?plan=\$\{planParam\}\$\{intervalParam === "year" \? "&interval=year" : ""\}`/);
  assert.match(layout, /\/settings\/account\?tab=subscription&pack=\$\{packParam\}/);
});

test("the billing panel selects and highlights the pack named by a deep link", async () => {
  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(panel, /useLocalSearchParams<\{ pack\?: string \}>\(\)/);
  assert.match(panel, /AsyncStorage\.getItem\("proset-pack-intent"\)/);
  assert.match(panel, /styles\.addonRowHighlight/);
  assert.match(panel, /scrollRef\.current\?\.scrollTo/);
});

test("a multi-item subscription upgrade hands off to the billing portal", async () => {
  const service = await read("server/stripe-service.ts");
  assert.match(service, /\(error as any\)\.code = "use_billing_portal"/);
  const router = await read("server/modules/billing/router.ts");
  assert.match(router, /error\?\.code === "use_billing_portal"/);
  assert.match(router, /status\(409\)\.json\(\{ code: "use_billing_portal"/);
  const choosePlan = await read("app/choose-plan.tsx");
  assert.match(choosePlan, /changeData\?\.code === "use_billing_portal"/);
  assert.match(choosePlan, /\/api\/stripe\/portal/);
});

test(`${LIVE}: the plan kill switch renders a prepaid-only pricing view`, async () => {
  const html = await read(LIVE);
  assert.match(html, /data-plans="PLAN_PURCHASES_ATTR"/, "the template must carry the plans attribute placeholder");
  assert.match(html, /html\[data-plans="off"\] \.plans-only/, "CSS must hide plans when the switch is off");
  assert.match(html, /fetch\('\/api\/billing\/status'/, "the static bundle needs a status fallback");
  for (const key of ["packs-only-title", "packs-only-subtitle"]) {
    assert.equal(count(html, `"${key}":`), 2, `i18n key "${key}" must exist in en and es`);
  }
  const server = await read("server/index.ts");
  assert.ok(
    server.includes('getBillingPurchasePolicy().planPurchasesEnabled ? "on" : "off"'),
    "the server must render data-plans from the live policy",
  );
  const build = await read("scripts/build-static-landing.mjs");
  assert.match(build, /PLAN_PURCHASES_ATTR: "on"/, "the static build must bake a value for the placeholder");
});

test("granted/promo display tiers resolve to their plan in both billing screens", async () => {
  for (const file of ["app/choose-plan.tsx", "app/settings/_subscription-panel.tsx"]) {
    const src = await read(file);
    assert.match(src, /\^promo-\(base\|pro\)\$/, `${file} must parse promo display tiers instead of collapsing to free`);
  }
  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(panel, /setGrantedPromoTier/, "the panel must surface granted access");
  assert.match(panel, /promo grant|concesión promocional/, "the panel must explain granted access");
});

test("a storage add-on cannot be bought from the other billing provider", async () => {
  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(
    panel,
    /const storageBilledByOtherChannel = Platform\.OS === "web" \? hasActiveStoreSubscription : hasActiveWebSubscription/,
  );
  assert.match(panel, /kind === "storage" && storageBilledByOtherChannel/);
  assert.match(panel, /disabled=\{addonLoading !== null \|\| storageBilledByOtherChannel\}/);
});

test("web subscriptions disclose auto-renew, cancellation, and renewal timing", async () => {
  const html = await read(LIVE);
  assert.equal(count(html, '"plan-renewal-note":'), 2, "the renewal note must exist in en and es");
  assert.match(html, /data-i18n="plan-renewal-note"/);
  assert.match(html, /"plan-renewal-note": "Base and Pro renew monthly or yearly until canceled/);
  const page = await read("app/choose-plan.tsx");
  assert.match(page, /Base and Pro plans renew automatically at the displayed period and price until canceled/);
  assert.match(page, /params\.get\("cancelled"\) === "true"/);
  assert.match(page, /You canceled checkout — no charge was made/);
  const service = await read("server/stripe-service.ts");
  assert.match(service, /currentPeriodEnd: rawPeriodEnd \? new Date\(rawPeriodEnd \* 1000\)\.toISOString\(\) : null/);
  assert.match(service, /cancelAtPeriodEnd: anySubscription\.cancel_at_period_end === true/);
  const panel = await read("app/settings/_subscription-panel.tsx");
  assert.match(panel, /Renews on \$\{renewalDateLabel\}/, "the plan card must state the next renewal");
  assert.match(panel, /Cancels at the end of the period/, "the plan card must state a pending cancellation");
});

test("refund copy names Base and Pro instead of legacy subscriptions", async () => {
  const i18n = await read("lib/i18n.tsx");
  assert.doesNotMatch(i18n, /legacy (recurring )?subscription/i, "refund copy must not call current plans legacy");
  assert.doesNotMatch(i18n, /suscripciones anteriores|suscripción anterior/i, "Spanish refund copy must not call current plans legacy");
  assert.match(i18n, /Base and Pro subscriptions and monthly storage add-ons/);
  assert.match(i18n, /planes Base y Pro y en los complementos mensuales de almacenamiento/);
});

test("the limit modal offers plans beside credit packs", async () => {
  const page = await read("app/recording/[id].tsx");
  assert.match(page, /router\.push\("\/choose-plan"/, "the modal must offer a path to plans");
  assert.match(page, /upgrade\.seePlans/);
  const i18n = await read("lib/i18n.tsx");
  assert.equal(count(i18n, '"upgrade.seePlans":'), 2, "upgrade.seePlans must exist in en and es");
});

test("navigation and settings labels name plans", async () => {
  const i18n = await read("lib/i18n.tsx");
  assert.match(i18n, /"drawer\.subscribe": "Plans & credits"/);
  assert.match(i18n, /"drawer\.subscribe": "Planes y créditos"/);
  assert.match(i18n, /"subscription\.title": "Plan & billing"/);
  const account = await read("app/settings/account.tsx");
  assert.match(account, /language === "es" \? "Plan y créditos" : "Plan & credits"/);
});

test("the yearly price is a clickable choice and survives sign-in", async () => {
  const html = await read(LIVE);
  assert.match(html, /plan=base&amp;interval=year/);
  assert.match(html, /plan=pro&amp;interval=year/);
  const choosePlan = await read("app/choose-plan.tsx");
  assert.match(choosePlan, /params\.get\("interval"\) === "year"\) setBillingInterval\("year"\)/);
});

test("the storage gate and error name plans as well as credits", async () => {
  const router = await read("server/modules/billing/router.ts");
  assert.match(router, /Extra storage needs a plan or AI Credits on the account/);
  assert.doesNotMatch(router, /Android cannot buy this at all/, "the web-only storage comment must be gone");
});

test("the plan screen surfaces load failures and offers an offering retry", async () => {
  const page = await read("app/choose-plan.tsx");
  const loadStart = page.indexOf("const loadState = async () =>");
  const loadBlock = page.slice(loadStart, page.indexOf("const findNativePackage", loadStart));
  assert.match(loadBlock, /catch \(err: any\) \{/, "loadState must catch, not only finally");
  assert.match(loadBlock, /setError\(err\?\.message/, "a load failure must reach the visible error banner");
  assert.match(page, /testID="retry-offering"/, "a failed offering must be retryable");
  assert.match(page, /Couldn't load Google Play prices\./);
  assert.match(page, /loadNativeOffering/, "offering load must be reusable");
});

test("subscription status states a Play subscription's interval", async () => {
  const service = await read("server/stripe-service.ts");
  assert.match(
    service,
    /getBillingIntervalForRevenueCatProduct\(user\.revenueCatProductId\)/,
    "a Play subscription must report its own interval, not fall back to monthly",
  );
});

test("billing management follows the biller, not the platform", async () => {
  const panel = await read("app/settings/_subscription-panel.tsx");
  const openStart = panel.indexOf("const openPortal");
  const openBlock = panel.slice(openStart, panel.indexOf("const beginAddonCheckout", openStart));
  assert.match(openBlock, /if \(hasActiveWebSubscription\) \{/, "Stripe subscriptions open the Stripe portal on any platform");
  assert.match(openBlock, /if \(hasActiveStoreSubscription\) \{/, "Play subscriptions open Play on any platform");
  assert.match(openBlock, /setBillingNotice/, "a portal failure must be shown, not swallowed");
  assert.match(panel, /Manage in Google Play/, "the web app must label a Play-billed plan honestly");
});

test("the choose-plan add-on rows open the billing panel", async () => {
  const page = await read("app/choose-plan.tsx");
  const addonsStart = page.indexOf("testID={`addon-");
  assert.ok(addonsStart > 0, "the add-on rows exist");
  const onPressStart = page.lastIndexOf("onPress=", addonsStart);
  assert.match(
    page.slice(onPressStart, addonsStart),
    /router\.push\("\/settings\/account\?tab=subscription"/,
    "add-ons are bought in the billing panel, not in Play subscription management",
  );
});

test("Android plan and pack prices read from the RevenueCat offering", async () => {
  const page = await read("app/choose-plan.tsx");
  assert.match(page, /accountNativePackage\?\.product\.priceString/, "the account card must use the Play-localized price");
  assert.match(page, /nativePack\?\.product\.priceString \?\? formatPrice\(TOKEN_PACK_CATALOG\[packId\]\.unitAmount/, "the pack ladder must use the Play-localized price");
  assert.match(page, /nativeCheapestPackPrice/, "the 'from' credit price must come from the offering");
  assert.match(page, /nativeCheapestStoragePrice/, "the 'from' storage price must come from the offering");
});

test("plan cards, landing page, and docs describe the same features", async () => {
  const limits = await read("shared/plan-limits.ts");
  assert.match(limits, /"Academic Pack included"/, "Base/Pro cards must name the Academic Pack");
  assert.match(limits, /"All 5 models \+ offline transcription"/, "Pro card must name models and offline transcription");
  assert.match(limits, /"Paquete Académico incluido"/);
  assert.match(limits, /"Los 5 modelos \+ transcripción sin conexión"/);

  const html = await read(LIVE);
  assert.doesNotMatch(html, /Included with any pack|Incluido con cualquier paquete"/, "plans also include the Academic Pack");
  assert.match(html, /Included with any plan or pack/);
  assert.match(html, /Incluido con cualquier plan o paquete/);
  for (const needle of [
    "20-min media import (25 MB files)",
    "60-min media import (50 MB files)",
    "priority support",
    "importación de medios de 20 min (archivos de 25 MB)",
    "importación de medios de 60 min (archivos de 50 MB)",
    "soporte prioritario",
  ]) {
    assert.ok(html.includes(needle), `landing plan cards must state: ${needle}`);
  }
  assert.match(html, /Cancel in Settings on the web or in Google Play on Android\./);
  assert.match(html, /Cancela en Ajustes en la web o en Google Play en Android\./);

  const docEn = await read("docs-site/docs/reference/plans-and-limits.md");
  const docEs = await read("docs-site/i18n/es/docusaurus-plugin-content-docs/current/reference/plans-and-limits.md");
  assert.match(docEn, /\| Support \| Standard \| Priority \|/);
  assert.match(docEs, /\| Soporte \| Estándar \| Prioritario \|/);
});

test("the landing page answers the cost question and localizes accessible names", async () => {
  const html = await read(LIVE);
  assert.equal((html.match(/"@type": "Question"/g) || []).length, 9, "the FAQ must include the pricing question in JSON-LD");
  assert.match(html, /"name": "How much does Proset Notes cost\?"/);
  assert.match(html, /data-i18n="faq-9-q">How much does Proset Notes cost\?</);
  assert.equal((html.match(/data-i18n-aria-label=/g) || []).length, 7, "nav links, logo, language group, and footer icons must localize aria labels");
  assert.match(html, /data-i18n-aria-label="nav-login"/);
  assert.match(html, /data-i18n-aria-label="nav-signup"/);
  assert.match(html, /data-i18n-aria-label="aria-home"/);
  assert.match(html, /data-i18n-aria-label="aria-language-selector"/);
  assert.match(html, /data-i18n-aria-label="aria-schoedeldesign"/);
  assert.match(html, /data-i18n-aria-label="aria-github"/);
  assert.match(html, /document\.querySelectorAll\('\[data-i18n-aria-label\]'\)/);
});

test("billing docs name the current settings tab and cover plan changes", async () => {
  const en = await read("docs-site/docs/how-to-guides/manage-a-subscription.md");
  const es = await read("docs-site/i18n/es/docusaurus-plugin-content-docs/current/how-to-guides/manage-a-subscription.md");
  for (const doc of [en, es]) {
    assert.doesNotMatch(doc, /Account → Credits|Cuenta → Créditos/, "docs must not point at the renamed tab");
  }
  assert.match(en, /Settings → Account → Plan & credits/);
  assert.match(es, /Ajustes → Cuenta → Plan y créditos/);
  assert.match(en, /Selecting a higher plan on Android opens Google Play/);
  assert.match(es, /Al elegir un plan superior en Android se abre la pantalla de cambio de Google Play/);
  assert.match(en, /restores an active Base or Pro plan/);
  assert.match(es, /restaura un plan Base o Pro activo/);
  assert.match(en, /title: How to Manage Plans, AI Credits, and Billing/);
  assert.match(es, /title: Cómo administrar planes, Créditos de IA y facturación/);
  const refEn = await read("docs-site/docs/reference/plans-and-limits.md");
  const refEs = await read("docs-site/i18n/es/docusaurus-plugin-content-docs/current/reference/plans-and-limits.md");
  assert.doesNotMatch(refEn + refEs, /Account → Credits|Cuenta → Créditos/);
});

test("web plan clicks keep the chosen plan and checkout notices do not linger", async () => {
  const page = await read("app/choose-plan.tsx");
  assert.match(page, /params\.get\("plan"\)/, "choose-plan must read the plan the visitor clicked");
  assert.match(page, /if \(cancelledParam\) window\.history\.replaceState\(\{\}, "", "\/choose-plan"\);/);
  assert.match(page, /setCheckoutCancelled\(false\)/, "starting a new checkout must clear the cancelled notice");
});

test("web plan management opens the Stripe portal directly and Android offers Restore", async () => {
  const page = await read("app/choose-plan.tsx");
  const manageStart = page.indexOf("const openManagePlan");
  const manageBlock = page.slice(manageStart, page.indexOf("const handleSelectPlan", manageStart));
  assert.match(manageBlock, /if \(Platform\.OS === "web"\) \{/);
  assert.match(manageBlock, /\/api\/stripe\/portal/);
  assert.match(manageBlock, /window\.location\.href = data\.url/);
  assert.match(manageBlock, /setError\(/);
  assert.match(page, /testID="restore-purchases"/, "Android customers must be able to restore from the plan screen");
  assert.match(page, /handleRestorePurchases/);
});

test("promo codes work on both platforms and the annual saving uses months", async () => {
  const page = await read("app/choose-plan.tsx");
  assert.doesNotMatch(page, /Platform\.OS === "web" && billingEnabled \? <View style=\{styles\.promoContainer\}>/, "promo codes must be available on Android too");
  assert.match(page, /\{billingEnabled \? <View style=\{styles\.promoContainer\}>/);
  assert.match(page, /getAnnualSavings\(PLAN_PRICES\.base\.monthlyPrice, PLAN_PRICES\.base\.yearlyPrice\)\?\.monthsFree/);
  assert.match(page, /months free|meses gratis/);
  assert.match(page, /Settings → Plan & credits/);
});
