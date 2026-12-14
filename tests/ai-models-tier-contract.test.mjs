// Contract: the "More models" tier gate is wired end-to-end where pure unit
// tests cannot reach — the /api/ai/models payload shape, the PUT rejection
// backstop, and the client picker affordances.
//
// Source-read contract (node:test over the plain files): every regex below is
// anchored to a real affordance. The runtime gate logic itself lives under
// node:test isolation in tests/server/model-option-tier-gate.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(repoRoot, rel), "utf8");

const MODELS_ROUTER = "server/modules/ai-customization/router.ts";
const PICKER = "app/settings/ai-config.tsx";
const ROUTING = "server/conversion-model-routing.ts";
const I18N = "lib/i18n.tsx";
const DOCS_EN = "docs-site/docs/reference/plans-and-limits.md";
const DOCS_ES = "docs-site/i18n/es/docusaurus-plugin-content-docs/current/reference/plans-and-limits.md";

test("every selectable model carries a Spanish description, and the picker uses it", () => {
  // Partial translation harms comprehension even when tasks still complete
  // (Guerberof-Arenas 2021); the picker's most prominent text on every row is
  // the model description, so the definitions MUST carry ES and the client
  // MUST prefer it in Spanish. The server's 403 error string is English-only
  // BY DESIGN — the client renders its own localized message and discards it.
  const routing = read(ROUTING);
  const defs = routing.slice(routing.indexOf("const MODEL_DEFINITIONS"));
  const descs = [...defs.matchAll(/descriptionEs:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(descs.length >= 5, `all five selectable models need descriptionEs (found ${descs.length})`);
  for (const es of descs) {
    assert.ok(/[\u00C0-\u017F\u00E1\u00E9\u00ED\u00F3\u00FA\u00F1]/.test(es), "the ES description must be actual Spanish prose");
    assert.ok(!/\b(the|and|for)\b/.test(es), "the ES description must not be the English string pasted");
  }
  assert.ok(descs.length === [...routing.matchAll(/\n    description:\s*"/g)].length, "every model definition must have descriptionEs, not just some");
  const picker = read(PICKER);
  assert.match(picker, /language === "es" \? option\.descriptionEs \|\| option\.description : option\.description/, "the picker must prefer descriptionEs in Spanish (both render sites share this expression)");
});

test("/api/ai/models slices the catalog by the effective feature tier", () => {
  const router = read(MODELS_ROUTER);
  const get = router.slice(router.indexOf('router.get("/ai/models"'), router.indexOf("router.put(\"/ai/model-preferences\""));
  assert.match(get, /getEffectiveFeatureTier\(userId\)/, "the tier comes from the feature ladder, not the real tier");
  assert.match(get, /getConversionModelClassOptionsForFeatureTier/, "per-class payload is tier-sliced");
  assert.match(get, /lockedByTier/, "the payload names the locked two");
  assert.match(get, /featureTier,/);
});

test("the PUT validation rejects tier-locked picks with 403 naming 'More models'", () => {
  const router = read(MODELS_ROUTER);
  assert.match(router, /more_models_locked/, "stable code so the client can branch");
  assert.match(router, /More models" unlocks with the \$100 or \$200 AI Credit pack/, "message names the perk");
  assert.match(router, /resolvePreferencesForFeatureTier\(nextPrefs, featureTier\)/, "KEPT locked picks resolve to the class default");
});

test("the picker renders the locked two disabled with the upsell, never hides them", () => {
  const picker = read(PICKER);
  assert.match(picker, /lockedByTier/, "the picker consumes the locked payload");
  assert.match(picker, /modelOptionCardLocked/, "locked rows render greyed-out");
  assert.doesNotMatch(picker, /Alert\.alert\(\s*[^)]*Más modelos/, "no modal dialog for the lock — inline detail only");
  assert.match(picker, /"Más modelos" : "More models"/, "badge names the perk in both languages");
  assert.match(picker, /Cualquier paquete de \$50, \$100 o \$200: Más modelos \+ transcripción sin conexión/, "ES unlock line");
  assert.match(picker, /Any \$50, \$100, or \$200 pack: More models \+ offline transcription/, "EN unlock line");
});

test("the locked detail shows the catalog price line and ONE primary purchase CTA", () => {
  const picker = read(PICKER);
  assert.match(picker, /TOKEN_PACK_CATALOG/, "price line comes from the shared pack catalog");
  assert.match(picker, /router\.push\("\/settings\/account"/, "CTA routes to the credit-pack purchase surface");
  assert.match(picker, /modelLockedCta/, "one styled primary CTA exists");
  assert.equal(
    (picker.match(/model_locked_upsell_tap/g) || []).length,
    1,
    "exactly one upsell CTA — no secondaries, no repeat prompts",
  );
});

test("the picker renders the number set per row: rating, rate, estimate, $/1M prices, and burn sample", () => {
  const picker = read(PICKER);
  // Rate figure is N× (multiplier first); the $ key is NOT inline in the row:
  assert.match(picker, /\{rateStr\}× · ≈/, "row leads with the N× rate figure");
  assert.ok(!/\{rating\} ·/.test(picker), "rating is not inline in the metrics line");
  // The $ key lives in its own space, anchored bottom-right of each card:
  assert.match(picker, /modelOptionRating\b/, "$ badge styles exist");
  assert.match(picker, /position: "absolute",\s*\n\s*right: 14,\s*\n\s*bottom: 12/, "$ badge anchored bottom-right");
  assert.match(picker, /<Text style=\{styles\.modelOptionRating\}/, "$ badge renders on every card");
  // Rate and tier key: one legend line, both languages. Since bd51bd8
  // (2026-11-27) the legend renders on the subscription balance card, not the
  // picker itself.
  const i18nAll = read(I18N);
  assert.match(i18nAll, /model-tier-key-note/, "tier key legend lives in i18n");
  assert.match(i18nAll, /\$ = least · \$\$ = mid-range · \$\$\$ = most/, "EN legend (key only)");
  assert.match(i18nAll, /\$ = el más bajo · \$\$ = rango medio · \$\$\$ = el más alto/, "ES legend (key only)");
  assert.match(read("app/settings/_subscription-panel.tsx"), /t\("model-tier-key-note"\)/, "legend renders once, on the balance card");
  // The retired ×N / xN writing is banned in picker and docs (canon: N×):
  for (const bad of [PICKER, DOCS_EN, DOCS_ES]) {
    const src = read(bad);
    assert.ok(!/×[0-9]/.test(src), `${bad} must not write rates as ×N`);
    assert.ok(!/\bx[0-9]/.test(src), `${bad} must not write rates as xN`);
  }
  // Docs carry the same legend sentence:
  assert.match(read(DOCS_EN), /\$ = least, \$\$ = mid-range, \$\$\$ = most/, "docs EN legend");
  assert.match(read(DOCS_ES), /\$ = el más bajo, \$\$ = rango medio, \$\$\$ = el más alto/, "docs ES legend");

  // Rate rides the payload with the legacy local fallback:
  assert.match(picker, /option\.rate \?\? getModelCreditMultiplier\(option\.id\)/, "rate from payload + fallback");
  // Estimate uses the shared typical-artifact helper, every row (not just primary):
  assert.match(picker, /getTypicalConversionCredits\(klass, option\.id\)/, "estimate uses the shared typical-artifact helper");
  assert.match(picker, /≈\{formatCreditsEstimate/, "estimate framing stays ≈-labeled");
  assert.match(picker, /créditos/, "ES labels the estimate in credits");
  // Proset units only: no Ollama prices, no token jargon in the picker:
  assert.ok(!/priceInPer1M|priceOutPer1M|measuredBurnTokens|model-stats-burn/.test(picker), "picker renders no Ollama prices or burn sample");
  assert.ok(!/per 1M|\/ 1M|output tokens|\{tokens\}/.test(picker), "picker uses no token jargon");
  // Context stays, labeled in the UI language (1M context / contexto 1M):
  assert.match(picker, /contexto" : " context"\}/, "context label localizes");
  // Burn and price data are retired from the client and live server-side:
  assert.ok(!read(I18N).match(/model-stats-burn/), "burn copy removed from i18n");
});

test("upsell conversion and choice distribution are measurable from day one", () => {
  const plausible = read("lib/plausible.ts");
  assert.match(plausible, /"model_locked_upsell_tap"/);
  assert.match(plausible, /"model_selected"/);
  const picker = read(PICKER);
  assert.match(
    picker,
    /trackPlausibleEvent\("model_locked_upsell_tap", \{\s*props: \{ class: klass, model: option\.id \}/,
    "upsell tap carries class + model id",
  );
  assert.match(
    picker,
    /trackPlausibleEvent\("model_selected", \{\s*props: \{ class: klass, model: modelId \?\? "" \}/,
    "selection carries class + model id",
  );
});
