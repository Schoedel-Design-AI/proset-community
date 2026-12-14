import assert from "node:assert/strict";
import test from "node:test";
import { createCustomerConversation, freescoutConfigured } from "../../server/freescout-sync";

const ENVS = { FREESCOUT_URL: "https://support.example", FREESCOUT_API_KEY: "k" } as NodeJS.ProcessEnv;

test("not configured -> explicit skip, no network", async () => {
  let called = 0;
  const result = await createCustomerConversation(
    { subject: "s", customerEmail: "u@x.co", bodyHtml: "<p>h</p>", bodyText: "h" },
    { fetchImpl: (async () => { called++; return new Response("{}"); }) as unknown as typeof fetch, env: {} as Partial<NodeJS.ProcessEnv> },
  );
  assert.deepEqual(result, { created: false, reason: "not_configured" });
  assert.equal(called, 0);
});

test("freescoutConfigured tracks env presence", () => {
  assert.equal(freescoutConfigured({}), false);
  assert.equal(freescoutConfigured({ FREESCOUT_URL: "https://x", FREESCOUT_API_KEY: "k" }), true);
});

test("configured -> POST customer-owned conversation with the user's email", async () => {
  let captured: { url: string; init: RequestInit } | null = null;
  const fetchImpl = (async (url: unknown, init: RequestInit) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({ id: 1 }), { status: 201 });
  }) as unknown as typeof fetch;
  const result = await createCustomerConversation(
    { subject: "s", customerEmail: "u@x.co", customerName: "U", bodyHtml: "<p>h</p>", bodyText: "h" },
    { fetchImpl, env: ENVS },
  );
  assert.equal(result.created, true);
  assert.equal(captured!.url, "https://support.example/api/conversations.json");
  const body = JSON.parse(String(captured!.init.body));
  assert.equal(body.customer.email, "u@x.co");
  assert.equal(body.customer.firstName, "U");
  assert.equal(body.threads[0].type, "customer");
  assert.equal(body.threads[0].from, "u@x.co");
});

test("API error propagates (callers fail-open with warn)", async () => {
  await assert.rejects(
    () => createCustomerConversation(
      { subject: "s", customerEmail: "u@x.co", bodyHtml: "", bodyText: "" },
      { fetchImpl: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch, env: ENVS },
    ),
    /FreeScout API 500/,
  );
});
