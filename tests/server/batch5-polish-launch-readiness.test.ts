// CE variant of tests/server/batch5-polish-launch-readiness.test.ts.
//
// Differences from main, and why:
//   - DROPPED: the AdminDashboard client-side guard test — app/admin.tsx is
//     scrubbed (the CE has no hosted admin screen).
//   - DROPPED: the /delete-data single-hop redirect test — it asserts the
//     Cloudflare Pages edge worker (pages/_worker.js, scrubbed) and the hosted
//     documentation path, neither of which exists in the CE.
//   - TRIMMED: the structured-logs test keeps the server/index.ts Cloud Logging
//     severity assertion (real CE server behavior) and drops scripts/health-check.sh
//     (an internal ops script that is scrubbed).
//   - DROPPED: the bilingual docs test — docs-site/ is scrubbed from the CE.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFile(resolve(process.cwd(), path), "utf8");

test("Transactional email templates contain no raw HTML in plain-text body or duplicated phrases", async () => {
  const src = await read("server/email-service.ts");
  assert.doesNotMatch(src, /text:.*<a href=/);
  assert.doesNotMatch(src, /use the feedback modal in the app or use the feedback form in the app/);
});

test("Design philosophy cleanups: no decorative tagline in _layout, dark-theme conversionErrorCard, and Credits subtitle", async () => {
  const [layout, detail, settingsIndex] = await Promise.all([
    read("app/_layout.tsx"),
    read("app/recording/[id].tsx"),
    read("app/settings/index.tsx"),
  ]);
  assert.doesNotMatch(layout, /Voice to everything/);
  assert.doesNotMatch(detail, /backgroundColor:\s*"#FEF2F2"/);
  assert.doesNotMatch(settingsIndex, /Profile and subscription/);
  assert.match(settingsIndex, /Profile and credits/);
});

test("Structured logs emit Cloud Logging severity", async () => {
  const serverIndex = await read("server/index.ts");
  assert.match(serverIndex, /severity:\s*CLOUD_LOGGING_SEVERITY\[level\]/);
});
