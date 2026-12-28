import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
const hasCe = existsSync(join(process.cwd(), "scripts/ce-export/overrides/app/choose-plan.tsx"));
const login = read("app/login.tsx");
const verify = read("app/verify-email.tsx");
const choose = read("app/choose-plan.tsx");
const ceChoose = hasCe ? read("scripts/ce-export/overrides/app/choose-plan.tsx") : "";
const combine = read("app/combine.tsx");
const ceCombine = hasCe ? read("scripts/ce-export/overrides/app/combine.tsx") : "";
const prefs = read("app/settings/preferences.tsx");
const account = read("app/settings/account.tsx");
const sub = read("app/settings/_subscription-panel.tsx");
const files = read("app/files.tsx");
const i18n = read("lib/i18n.tsx");
const server = read("server/index.ts");
const landing = read("server/templates/landing-page.html");
const landingCss = read("server/templates/landing-page.css");
const navWeb = read("lib/navigation.web.tsx");
const navNative = read("lib/navigation.tsx");
const navWebCe = hasCe ? read("scripts/ce-export/overrides/lib/navigation.web.tsx") : "";
const navNativeCe = hasCe ? read("scripts/ce-export/overrides/lib/navigation.tsx") : "";

test("login validation and forgot-password errors are localized (PR-003/004)", () => {
  assert.match(login, /getEmailValidationErrorKey\(emailValidation\)/);
  assert.match(login, /getEmailValidationErrorKey\(resetValidation\)/);
  assert.match(login, /validateEmailAddress\(cleanEmail\)/);
  assert.match(i18n, /"login\.emailInvalid": "Please enter a valid email address\."/);
  assert.match(i18n, /"login\.emailInvalid": "Escribe un correo válido\."/);
});

test("login inputs have a visible focus indicator and eye labels (PR-005/016)", () => {
  assert.match(login, /onFocus=\{\(\) => setFocusedField\("email"\)\}/);
  assert.match(login, /onFocus=\{\(\) => setFocusedField\("password"\)\}/);
  assert.match(login, /inputContainerFocused:\s*\{[\s\S]*?borderColor: Colors\.primary/);
  assert.doesNotMatch(login, /outlineStyle: "none"/);
  const fcp = read("app/force-change-password.tsx");
  const reset = read("app/reset-password.tsx");
  assert.equal((fcp.match(/a11y\.(hidePassword|showPassword)/g) || []).length, 6);
  assert.equal((reset.match(/a11y\.(hidePassword|showPassword)/g) || []).length, 4);
});

test("verify-email handles already-verified users (PR-006/012)", () => {
  assert.match(verify, /already-verified/);
  assert.match(verify, /user\?\.emailVerified \? "already-verified"/);
  assert.match(verify, /verify-email-already-verified/);
  assert.match(verify, /testID="verify-email-continue"/);
  assert.match(verify, /verify-email-back-to-login/);
  assert.match(i18n, /"verifyEmail\.alreadyVerifiedTitle"/);
});

test("choose-plan has legal links, retryable load failure, ARIA state, and mobile fixes (PR-007/015/017/024)", () => {
  for (const src of [choose, ...(hasCe ? [ceChoose] : [])]) {
    assert.match(src, /testID="choose-plan-legal-links"/);
    assert.match(src, /testID="choose-plan-terms-link"/);
    assert.match(src, /testID="choose-plan-refund-link"/);
    assert.match(src, /testID="choose-plan-privacy-link"/);
    assert.match(src, /testID="retry-billing-status"/);
    assert.match(src, /billingStatusFailed/);
    assert.match(src, /aria-pressed=\{isActive\}/);
    assert.match(src, /minHeight:\s*44/);
    assert.match(src, /minWidth:\s*0/);
  }
});

test("tokens wording is replaced with AI Credits outside internal identifiers (PR-008)", () => {
  assert.doesNotMatch(i18n, /"combine\.tokens": "~\{count\} tokens"/);
  assert.doesNotMatch(i18n, /"detail\.localFallbackDesc[^"]*": "[^"]*plan tokens/);
  assert.doesNotMatch(i18n, /tokens de tu plan/);
  assert.match(i18n, /"detail\.localFallbackDesc": "[^"]*plan AI Credits/);
  assert.match(i18n, /Créditos de IA de tu plan/);
});

test("legal, accessibility, and files surfaces are reachable and labeled (PR-014/018/020)", () => {
  for (const path of ["lib/navigation.web.tsx", "lib/navigation.tsx", "scripts/ce-export/overrides/lib/navigation.web.tsx", "scripts/ce-export/overrides/lib/navigation.tsx"]) {
    if (path.includes("scripts/ce-export") && !hasCe) continue;
    const src = read(path);
    assert.match(src, /app\/accessibility/);
    assert.match(src, /\/accessibility/);
  }
  assert.match(navWeb, /Route path="\/accessibility"/);
  assert.match(navNative, /name="accessibility"/);
  if (hasCe) {
    assert.match(navWebCe, /Route path="\/accessibility"/);
    assert.match(navNativeCe, /name="accessibility"/);
  }
  assert.match(landing, /href="\/accessibility"/);
  assert.match(landing, /data-i18n="footer-accessibility"/);
  for (const path of ["app/privacy.tsx", "app/terms.tsx", "app/refund.tsx", "app/accessibility.tsx"]) {
    assert.match(read(path), /accessibilityLabel=\{t\("a11y\.goBack"\)\}/, path);
  }
  assert.match(files, /t\("files\.emptyHint" as any\)/);
  assert.match(i18n, /"files\.emptyHint": "Toca el micrófono para grabar tu primera nota de voz\."/);
});

test("subscription actions expose role, name, and state (PR-019)", () => {
  assert.match(sub, /testID="restore-purchases"/);
  assert.match(sub, /testID=\{`buy-pack-\$\{packId\}`\}/);
  assert.match(sub, /testID=\{`add-storage-\$\{addonId\}`\}/);
  assert.match(sub, /accessibilityState=\{\{ disabled: addonLoading !== null, busy: loading \}\}/);
  assert.match(sub, /accessibilityState=\{\{ disabled: addonLoading !== null \|\| storageBilledByOtherChannel, busy: loading \}\}/);
  assert.match(sub, /infoButton:\s*\{ width: 44, height: 44/);
});

test("segmented controls expose ARIA state and mobile touch targets (PR-017/022/023)", () => {
  assert.equal((prefs.match(/aria-pressed=/g) || []).length >= 4, true);
  assert.match(prefs, /aria-pressed=\{clarifyMode === o\.key\}/);
  assert.match(account, /aria-selected=\{activeTab === tab\.key\}/);
  assert.match(prefs, /minHeight:\s*44/);
  assert.doesNotMatch(prefs, /clarifyMode === o\.key && aStyles\.langPillTextActive\}\][\s\S]{0,120}numberOfLines=\{1\}/);
  assert.match(files, /backBtn:\s*\{[\s\S]*?width: 44/);
  assert.match(files, /actionBtn:\s*\{[\s\S]*?width: 44/);
  assert.match(landingCss, /\.lang-btn\s*\{[\s\S]*?min-width: 44px;[\s\S]*?min-height: 44px;/);
  assert.match(landingCss, /\.android-btn\s*\{[\s\S]*?min-height: 44px;/);
});

test("landing footer icons have names and large targets (PR-021/022)", () => {
  assert.match(landing, /aria-label="Schoedel Design website" data-i18n-aria-label="aria-schoedeldesign"/);
  assert.match(landing, /aria-label="Proset Notes on GitHub" data-i18n-aria-label="aria-github"/);
  assert.match(landing, /aria-hidden="true" focusable="false"/);
  assert.match(landingCss, /header-btn-outline[\s\S]*?min-height: 44px/);
});

test("combine direct-load back falls back to recordings on web (PR-013)", () => {
  for (const src of [combine, ...(hasCe ? [ceCombine] : [])]) {
    assert.match(src, /window\.history\.state as \{ idx\?: number \} \| null/);
    assert.match(src, /historyState\.idx > 0/);
    assert.match(src, /router\.replace\("\/recordings"\)/);
  }
});

test("server docs route redirects and CSP allows Cloudflare beacon (PR-002/011)", () => {
  assert.match(server, /res\.redirect\(302, "https:\/\/proset\.ai\/documentation\/"\)/);
  assert.match(server, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(server, /https:\/\/cloudflareinsights\.com/);
});
