// FreeScout thread syncing (2026-12-03 audit: support replies were one-way
// because FreeScout attributes conversations by the From header, which is our
// noreply mailbox. Creating the conversation by API with customer=<user> makes
// a support agent's reply land in the customer's inbox instead of ours).
// Fail-open semantics: when FREESCOUT_URL / FREESCOUT_API_KEY are unset the
// helper reports skipped and the SendGrid ticket path remains the whole flow.

export interface FreeScoutTicketInput {
  subject: string;
  customerEmail: string;
  customerName?: string | null;
  bodyHtml: string;
  bodyText: string;
}

export type FreeScoutEnv = Partial<Pick<NodeJS.ProcessEnv, "FREESCOUT_URL" | "FREESCOUT_API_KEY">>;

export function freescoutConfigured(env: FreeScoutEnv = process.env): boolean {
  return Boolean(env.FREESCOUT_URL && env.FREESCOUT_API_KEY);
}

export async function createCustomerConversation(
  input: FreeScoutTicketInput,
  deps: { fetchImpl?: typeof fetch; env?: FreeScoutEnv } = {},
): Promise<{ created: boolean; reason?: string }> {
  const env = deps.env ?? process.env;
  if (!freescoutConfigured(env)) return { created: false, reason: "not_configured" };
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = String(env.FREESCOUT_URL).replace(/\/$/, "");
  const res = await fetchImpl(`${base}/api/conversations.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-FreeScout-Api-Key": String(env.FREESCOUT_API_KEY),
    },
    body: JSON.stringify({
      type: "email",
      subject: input.subject,
      customer: {
        email: input.customerEmail,
        ...(input.customerName ? { firstName: input.customerName } : {}),
      },
      status: "active",
      threads: [
        {
          type: "customer",
          from: input.customerEmail,
          to: "support@proset.ai",
          body: input.bodyText,
          bodyHtml: input.bodyHtml,
          attachments: [],
        },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`FreeScout API ${res.status}`);
  }
  return { created: true };
}
