import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Every express-rate-limit instance must declare an explicit keyGenerator so
// keys are IPv6-coarsened (express-rate-limit v8 otherwise logs the
// ERR_ERL_KEY_GEN_IPV6 ERROR on each request and allows /64 rotation attacks).
const files = ["server/index.ts", "server/auth.ts", "server/rate-limits.ts", "server/modules/developer-api/router.ts"];

test("every rateLimit instance declares an explicit keyGenerator", () => {
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const instances = (src.match(/rateLimit\(\{/g) || []).length;
    const keys = (src.match(/keyGenerator:/g) || []).length;
    assert.ok(keys >= instances, `${f}: expected >=${instances} keyGenerator declarations, found ${keys}`);
  }
});

test("the shared ipv6-safe key helper exists and is wired into index.ts", () => {
  const src = readFileSync("server/index.ts", "utf8");
  assert.match(src, /const ipv6SafeLimiterKey/);
  assert.match(src, /keyGenerator: ipv6SafeLimiterKey/);
});
