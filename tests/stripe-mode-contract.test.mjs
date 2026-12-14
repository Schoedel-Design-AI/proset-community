import { test } from "node:test";
import assert from "node:assert/strict";
import { getExpectedStripeMode } from "../server/stripe-client.ts";

test("stripe expected mode resolves three-way by environment (audit F-002 tail)", () => {
  const orig = process.env.PUBLIC_APP_URL;
  const origMode = process.env.STRIPE_MODE;
  try {
    process.env.PUBLIC_APP_URL = "https://proset.ai";
    process.env.STRIPE_MODE = undefined;
    const live = getExpectedStripeMode();
    // assert via a reopening for each scenario by setting env and re-calling:
    process.env.PUBLIC_APP_URL = "https://stage.proset.ai";
    const staging = getExpectedStripeMode();
    process.env.PUBLIC_APP_URL = "http://unknown.test";
    const other = getExpectedStripeMode();
    assert.equal(other, null);
    assert.equal(staging, "disabled");
    assert.equal(live, "live");
  } finally {
    process.env.PUBLIC_APP_URL = orig;
    process.env.STRIPE_MODE = origMode;
  }
});
