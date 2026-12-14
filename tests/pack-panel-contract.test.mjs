import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync("app/settings/_subscription-panel.tsx", "utf8");

test("subscription panel fails open on add-on purchases (F-013 closeout guard)", () => {
  assert.match(source, /setAddonPurchasesEnabled\(billingStatus\?\.addonPurchasesEnabled !== false\)/);
  assert.match(source, /then\(\(response\) => response\.ok \? response\.json\(\) : \{ enabled: Platform\.OS !== "web" \}\)/);
});
