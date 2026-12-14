// CE variant of tests/server/batch1-security-hardening.test.ts.
//
// Difference from main, and why:
//   - The two impersonation tests (isPathBlockedWhileImpersonating, the
//     firebaseAuthMiddleware impersonator tracking) are DROPPED: the CE has no
//     impersonation surface at all, no `isPathBlockedWhileImpersonating` export
//     to call, and no impersonating branch for the middleware to guard.
//   - The scripts/deploy.sh defaults test is DROPPED: deploy.sh is not shipped
//     to the CE (scripts/ce-export/scrub-list.txt), so reading it fails here.
// Everything else is main's test verbatim and must keep passing in both trees —
// the convert-audio ownership check, the /api/kb/export guard, the support-email
// validation regex, the Turnstile reset hooks, the .dockerignore secret list and
// the Android backup flag are all real CE security surface.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFile(resolve(process.cwd(), path), "utf8");

test("POST /api/convert-audio enforces bucket ownership before reading object storage", async () => {
  const src = await read("server/routes.ts");
  const start = src.indexOf('app.post("/api/convert-audio"');
  assert.ok(start > 0, "convert-audio route must exist");
  const slice = src.slice(start, start + 1800);
  assert.match(slice, /isBucketKeyOwnedByUser\(bucketKey,\s*req\.userId\)/);
  assert.match(slice, /status\(403\)/);
});

test("GET /api/kb/export requires authentication and admin role", async () => {
  const src = await read("server/kb-routes.ts");
  assert.match(src, /app\.get\("\/api\/kb\/export",\s*authMiddleware,\s*requireAdmin,/);
  assert.match(src, /if\s*\(req\.isImpersonating\)/);
});

test("POST /api/support email regex accepts normal emails (including ones with 's') and rejects invalid ones", async () => {
  const src = await read("server/index.ts");
  const match = src.match(/if\s*\(!(\/\^[^\n]+\$\/)\.test\(rawEmail\)\)/);
  assert.ok(match, "support email validation regex must exist in server/index.ts");
  // Parse the literal regex pattern from source to ensure no accidental double-escaping
  const literal = match[1];
  assert.doesNotMatch(literal, /\\\\s/, "email regex must not double-escape \\s");
  assert.doesNotMatch(literal, /\\\\\./, "email regex must not double-escape \\.");
  const regex = new RegExp(literal.slice(1, -1));
  assert.equal(regex.test("support@proset.ai"), true);
  assert.equal(regex.test("barry.schoedel@gmail.com"), true);
  assert.equal(regex.test("not-an-email"), false);
  assert.equal(regex.test("bad email@proset.ai"), false);
});

test("support-form.html resets Turnstile on error and applies Spanish placeholders", async () => {
  const html = await read("server/templates/support-form.html");
  assert.match(html, /window\.turnstile\.reset\(\)/);
  assert.match(html, /querySelectorAll\("\[data-i18n-placeholder\]"\)/);
});

test(".dockerignore excludes workstation secrets and git history from Docker build context", async () => {
  const dockerignore = await read(".dockerignore");
  for (const entry of [
    "Secrets.md",
    "*firebase*.json",
    "firebase-credentials.json",
    "*.keystore",
    "*.pem",
    "*.key",
    ".git",
    "freescout*.html",
  ]) {
    assert.ok(
      dockerignore.split("\n").some((line) => line.trim() === entry),
      `.dockerignore must exclude ${entry}`,
    );
  }
});

test("AndroidManifest.xml disables unencrypted app backup", async () => {
  const manifest = await read("android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android:allowBackup="false"/);
});
