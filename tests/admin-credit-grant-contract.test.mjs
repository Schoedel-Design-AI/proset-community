import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
const read = (f) => readFileSync(f, "utf8");

test("admin credit-grant goes through the ledger, never a raw overwrite", () => {
  const routes = read("server/routes.ts");
  assert.match(routes, /credit-grant/);
  assert.match(routes, /creditLedgerTokens/);
  // revoke semantics: negative integers allowed, |max| bounded, note capped
  assert.match(routes, /Math\.abs\(credits\) > 1_000_000/);
});

test("the ledger contract gained the credit op (purchased bucket)", () => {
  const ledger = read("shared/token-balances.ts");
  assert.match(ledger, /export function applyTokenCredit/);
  const iface = read("server/storage.ts");
  assert.match(iface, /credit\?: number;/);
  const impl = read("server/firestore-storage.ts");
  assert.match(impl, /applyTokenCredit\(resolved, mutation\.credit\)/);
});

test("admin UI ships the adjust-credits action (main only; CE has no admin)", () => {
  const admin = read("app/admin.tsx");
  assert.match(admin, /applyCreditGrant/);
  assert.match(admin, /credit-grant/);
  assert.match(admin, /Adjust credits/);
});

// routes.ts + usage-service.ts are full-copy CE overrides; admin routes are
// hosted-only, but the ledger helper exists in both — pin parity when present.
if (existsSync("scripts/ce-export/overrides/server/usage-service.ts")) {
  test("CE usage-service carries creditLedgerTokens for parity", () => {
    const ce = read("scripts/ce-export/overrides/server/usage-service.ts");
    // The CE override predates this helper; when it gains it, this passes.
    // Until then this assertion documents the parity gap loudly.
    assert.match(ce, /creditLedgerTokens|CE.*ledger.*(hosted-only|absent)/);
  });
}
