// CE variant of tests/server/batch3-privacy-legal-landing.test.ts.
//
// Differences from main, and why:
//   - DROPPED from the account-deletion test: the /api/admin/users/:id block.
//     The CE has no admin user-management surface (admin screens are scrubbed),
//     so that route does not exist in the CE routes override. The storage-layer
//     sweep assertions (bucket prefix, slideDecks, preferences, verifications,
//     billing anonymization) are real CE surface and stay.
//   - REWRITTEN: the landing-page assertions. The CE ships its own landing
//     template (scripts/ce-export/overrides/server/templates/landing-page.html)
//     with its own offer shape, so main's hosted pricing JSON-LD assertion
//     cannot hold. The CE variant asserts what the CE landing must keep true:
//     valid JSON-LD, the CE repo link, no retired brand string, and the login
//     ?pack= handoff.
//   - DROPPED: the Cloudflare Pages edge-worker test — pages/_worker.js is
//     scrubbed (the CE is self-hosted and ships no hosted edge worker).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFile(resolve(process.cwd(), path), "utf8");

test("account deletion sweeps user bucket prefix, deletes slideDecks/preferences/verifications, and anonymizes billing ledgers", async () => {
  const [objStorage, firestore] = await Promise.all([
    read("server/object-storage.ts"),
    read("server/firestore-storage.ts"),
  ]);

  assert.match(objStorage, /const userPrefix = `users\/\$\{userId\}\/`;[\s\S]*?listFiles\(userPrefix\)/);
  assert.match(firestore, /deleteByQuery\("slideDecks",\s*"userId",\s*userId\)/);
  assert.match(firestore, /getCol\("userAiModelPreferences"\)/);
  assert.match(firestore, /anonymizeUserField\("billing_redemptions"\)/);
  assert.match(firestore, /anonymizeUserField\("revenuecat_webhook_events"\)/);
  assert.match(firestore, /deleteByQuery\("verifications",\s*"value",\s*user\.email\)/);
});

test("Terms, Refund, and Privacy policies name Schoedel Systems Design LLC, Texas USA, prepaid packs, and active sub-processors in EN & ES", async () => {
  const i18n = await read("lib/i18n.tsx");
  // Entity & Texas governing law in both EN and ES
  assert.ok(i18n.includes("Schoedel Systems Design LLC"), "legal copy must name Schoedel Systems Design LLC");
  assert.ok(i18n.includes("State of Texas, USA"), "EN Terms must specify Texas, USA");
  assert.ok(i18n.includes("Estado de Texas, EE. UU."), "ES Terms must specify Texas, EE. UU.");
  assert.ok(i18n.includes("Apache License 2.0"), "EN Terms must carve out Apache-2.0 Proset CE");
  assert.ok(i18n.includes("Licencia Apache 2.0"), "ES Terms must carve out Apache-2.0 Proset CE");
  // No retired iOS App Store claim in Terms
  assert.doesNotMatch(i18n, /Apple App Store/);
  assert.doesNotMatch(i18n, /App Store de Apple/);
  // Active sub-processors and models disclosed
  for (const token of [
    "FreeScout",
    "Cloudflare Turnstile",
    "Google Workspace",
    "Reflection AI Beam",
    "MiniMax M3.1 Flash",
    "Zhipu GLM-5.3",
    "Muse Spark Open",
    "no asuma que un proveedor tiene retención cero",
    "almacenamiento exclusivo en el dispositivo",
  ]) {
    assert.ok(i18n.includes(token), `Privacy Policy missing required disclosure: ${token}`);
  }
});

test("English model descriptions contain zero Spanish phrases", async () => {
  const routing = await read("server/conversion-model-routing.ts");
  for (const line of routing.split("\n")) {
    if (line.trim().startsWith("description:")) {
      assert.doesNotMatch(line, /la tarifa base/i, `Spanish leaked into English description: ${line}`);
    }
  }
});

test("FeedbackModal translates category chips and parses JSON error bodies cleanly", async () => {
  const modal = await read("components/FeedbackModal.tsx");
  assert.match(modal, /const label = t\(cat\.labelKey as any\)/);
  assert.match(modal, /JSON\.parse\(text\)/);
});

test("CE landing page JSON-LD is valid, links the CE repo, and the login ?pack= handoff is accurate", async () => {
  const [landing, login] = await Promise.all([
    read("server/templates/landing-page.html"),
    read("app/login.tsx"),
  ]);
  // Every ld+json block must parse as JSON.
  const blocks = [...landing.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length > 0, "landing page must carry JSON-LD blocks");
  for (const [, body] of blocks) {
    assert.doesNotThrow(() => JSON.parse(body), "landing page JSON-LD must parse");
  }
  assert.match(landing, /github\.com\/Schoedel-Design-AI\/proset-community/);
  assert.doesNotMatch(landing, /Proset Notes\.ai/);
  assert.match(login, /proset-pack-intent/);
  assert.match(login, /resolvePostLoginRoute\(effectiveReturnTo\)/);
});
