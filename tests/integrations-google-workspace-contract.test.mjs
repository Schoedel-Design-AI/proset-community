// Contract: Settings → Integrations exposes Google Workspace when configured on
// the server, and the recording conversion screen offers confirmed delivery for
// all 6 Google Workspace destinations (Docs, Notes, Calendar, Tasks, Slides, Sheets).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(repoRoot, rel), "utf8");

const integrations = read("app/settings/integrations.tsx");
const recordingDetail = read("app/recording/[id].tsx");
const googleSection = read("components/GoogleWorkspaceSection.tsx");
const googleModal = read("components/GoogleDeliverModal.tsx");
const routes = read("server/routes.ts");

test("Settings → Integrations gates the Google tab behind server availability", () => {
  assert.match(integrations, /const showGoogleTab = Boolean\(user && googleStatus\?\.integration\?\.available\);/);
  assert.match(integrations, /\{activeTab === "google" && showGoogleTab && \(/);
  assert.match(integrations, /<GoogleWorkspaceSection/);
});

test("GoogleWorkspaceSection exposes all 6 Google Workspace surfaces", () => {
  for (const key of ["docs", "notes", "calendar", "tasks", "slides", "sheets"]) {
    assert.match(googleSection, new RegExp(`key: "${key}"`), `missing ${key} chip in GoogleWorkspaceSection`);
    assert.match(googleModal, new RegExp(`key: "${key}"`), `missing ${key} option in GoogleDeliverModal`);
  }
});

test("Recording conversion screen wires GoogleDeliverModal with explicit confirmation", () => {
  assert.match(recordingDetail, /<GoogleDeliverModal/);
  assert.match(googleModal, /confirmed:\s*true/);
  assert.match(routes, /app\.post\("\/api\/google\/deliver"/);
  assert.match(routes, /req\.body\?\.confirmed !== true/);
});

test("Calendar and Tasks sensitive scopes stay gated until Google verification clears", () => {
  assert.match(routes, /isGoogleSensitiveScopesEnabled/);
  assert.match(googleSection, /sensitiveScopesEnabled/);
  assert.match(googleModal, /sensitiveScopesEnabled/);
});

test("GET /api/google/calendars falls back to primary when optional calendarListReadonly scope is absent", () => {
  assert.match(routes, /calendarListReadonly/);
  assert.match(routes, /fallbackPrimary/);
});

test("Privacy policy discloses Google User Data and Limited Use in EN and ES", () => {
  const privacy = read("app/privacy.tsx");
  const i18n = read("lib/i18n.tsx");
  assert.match(privacy, /privacy\.googleTitle/);
  assert.match(privacy, /privacy\.googleBody/);
  const titleCount = (i18n.match(/"privacy\.googleTitle":/g) || []).length;
  const bodyCount = (i18n.match(/"privacy\.googleBody":/g) || []).length;
  assert.equal(titleCount, 2, "privacy.googleTitle must exist in EN and ES");
  assert.equal(bodyCount, 2, "privacy.googleBody must exist in EN and ES");
  assert.match(i18n, /Google API Services User Data Policy/);
  assert.match(i18n, /Limited Use/);
});
