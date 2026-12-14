import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

// Public brand contract: every customer-facing surface shows "Proset Notes".
// Allowlisted continuations keep legal/technical meanings (see plan allowlist):
// Proset CE | Proset Base/Pro/Music (plan tiers) | Proset AI (legal mark).
const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// A name inside a code span is a literal (for example the `Proset` backup
// folder a reader has to find in their drive), not the product name.
const STRAY = /(?<!`)\bProset\b(?!`| (?:Notes|CE|Base|Pro|Music|AI))/;

// Every file the rename touches: the converted string must be present.
const EXPECTED_STRINGS = [
  ["app.json", '"displayName": "Proset Notes"'],
  ["android/app/src/main/res/values/strings.xml", "<string name=\"app_name\">Proset Notes</string>"],
  ["ios/BarryAI/Info.plist", "<string>Proset Notes</string>"],
  ["public/manifest.json", '"name": "Proset Notes"'],
  ["components/NavigationDrawer.tsx", "Proset Notes"],
  ["app/_layout.tsx", '<Text style={authLoadingStyles.brandName}>Proset Notes</Text>'],
  ["app/login.tsx", "Proset Notes"],
  ["app/privacy.tsx", '`${t("privacy.title")} | Proset Notes`;'],
  ["app/discord/link.tsx", "Proset Notes + Discord"],
  ["lib/i18n.tsx", '"app.name": "Proset Notes"'],
  ["lib/i18n.tsx", "Proset AI is the company mark"],
  ["index.html", "Proset Notes — AI Voice Note Recorder"],
  ["public/index.html", "Proset Notes — AI Voice Note Recorder"],
  ["public/index-es.html", "Proset Notes — Grabadora de Notas de Voz IA"],
  ["public/metrics.html", "Proset Notes open metrics"],
  ["server/index.ts", 'const appName = getAppName();'],
  ["server/email-service.ts", 'const FROM_NAME = "Proset Notes";'],
  ["docs-site/docusaurus.config.ts", "title: 'Proset Notes',"],
  ["app/settings/integrations.tsx", 'Save a copy outside Proset Notes.'],
];

// Customer-facing content: zero bare "Proset" left after the rename.
const SCANNED = [
  "index.html",
  "public/index.html",
  "public/index-es.html",
  "public/manifest.json",
  "public/metrics.html",
  "server/index.ts",
  "server/email-service.ts",
  "server/templates/support-form.html",
  "server/templates/support-thanks.html",
  "server/templates/forum-offline.html",
  "server/templates/nuc-offline-template.html",
  "server/templates/landing-page.html",
  "server/templates/llms.txt",
  "server/templates/llms-full.txt",
  "lib/i18n.tsx",
  "lib/auth-context.tsx",
  "lib/audio.ts",
  "lib/purchases.ts",
  "lib/recording-foreground-service.ts",
  "lib/auth-env-label.ts",
  "lib/print/print-font-css.ts",
  "components/NavigationDrawer.tsx",
  "app/_layout.tsx",
  "app/login.tsx",
  "app/privacy.tsx",
  "app/discord/link.tsx",
  "app/choose-plan.tsx",
  "app/settings/_subscription-panel.tsx",
  "app/index.tsx",
  "app/recordings.tsx",
  "docs-site/docusaurus.config.ts",
  "docs-site/i18n/es/docusaurus-theme-classic/navbar.json",
  "docs-site/i18n/es/docusaurus-theme-classic/footer.json",
];

// Note on `app/settings/integrations.tsx`: its ES line 1386 intentionally keeps
// "Proset" (it names the existing Drive backup folder), so it is NOT in SCANNED.
// Task 4 asserts its EN side via a hand edit; nothing to add here.

// Whole-directory scans (customer-facing docs, EN + MX-ES).
const SCANNED_DIRS = [
  "docs-site/docs",
  "docs-site/i18n/es/docusaurus-plugin-content-docs",
  "docs-site/i18n/es/docusaurus-theme-classic",
];

for (const [file, expected] of EXPECTED_STRINGS) {
  test(`public name in ${file}`, (t) => {
    // The ios/ directory is not stored in Git (see .gitignore), so a checkout
    // made from GitHub has no Info.plist to read. The name is checked wherever
    // that directory exists, which is the workstation that builds for iOS.
    if (file.startsWith("ios/") && !fs.existsSync(path.join(ROOT, file))) {
      t.skip("ios/ is not part of this checkout");
      return;
    }
    const content = read(file);
    assert.ok(content.includes(expected), `${file} is missing: ${expected}`);
  });
}

test("no stray bare Proset in customer-facing surfaces", () => {
  const offenders = [];
  for (const rel of SCANNED) {
    const lines = read(rel).split("\n");
    lines.forEach((line, i) => {
      if (STRAY.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!entry.name.endsWith(".md") && !entry.name.endsWith(".json") && !entry.name.endsWith(".ts")) continue;
      const lines = read(rel).split("\n");
      lines.forEach((line, i) => {
        if (STRAY.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
  };
  for (const dir of SCANNED_DIRS) walk(dir);
  assert.deepEqual(offenders, []);
});
