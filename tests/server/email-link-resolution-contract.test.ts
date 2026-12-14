// CE variant of tests/server/email-link-resolution-contract.test.ts.
//
// Differences from main, and why:
//   - DROPPED: "PUBLIC_APP_URL stays off redirect-alias hostnames in every env
//     definition" — it reads scripts/deploy.sh, which is scrubbed (the CE is
//     self-hosted and has no hosted deploy script).
//   - DROPPED: "the Android app claims https://proset.ai via Android App Links"
//     — that claim is hosted-domain-only and must NOT reach the CE: the
//     assetlinks.json verification is against the hosted signing certificates,
//     and a self-hosted install can never own the domain. Both the app.json
//     intent filter and the /assetlinks route are scrubbed by design.
// The two tests kept here are real CE surface: email templates must never point
// at the Play Store alias, and Firebase action links must be rewritten onto the
// app's own /verify-email handler.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("no email template links to the Play Store alias subdomain", () => {
  const emailService = read("server/email-service.ts");
  assert.doesNotMatch(emailService, /https:\/\/app\.proset\.ai/,
    "email templates must not use app.proset.ai (edge 301 → Play Store)");
});

test("email action links are rewritten onto our own handler URL, not Firebase-hosted", () => {
  const auth = read("server/auth.ts");
  // The Firebase-generated link is reduced to mode + oobCode and re-hosted on
  // the app's own /verify-email page — the "custom handler" pattern.
  assert.match(auth, /rewriteFirebaseActionLink\(\s*generatedLink,\s*`\$\{baseUrl\}\/verify-email`/);
  // The Firebase ActionCodeSettings continueUrl is the apex login, never a store.
  assert.match(auth, /url: `\$\{baseUrl\}\/login\?verified=true`/);
});
