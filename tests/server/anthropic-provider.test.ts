import assert from "node:assert/strict";
import test from "node:test";

import { getOpenAIApiKey, hasOpenAIConfig, getOpenAIBaseUrl } from "../../server/openai-client";

const ANTHROPIC_ENV = [
  "AI_ANTHROPIC_API_KEY",
  "ANTHROPIC_API_KEY",
  "AI_ANTHROPIC_BASE_URL",
  "OPENAI_API_KEY",
  "PROSET_OPENAI_API_KEY",
  "AI_INTEGRATIONS_OPENAI_API_KEY",
];

function withAnthropicEnv(env: Record<string, string | undefined>, run: () => void) {
  const previous = Object.fromEntries(ANTHROPIC_ENV.map((key) => [key, process.env[key]]));
  try {
    for (const key of ANTHROPIC_ENV) delete process.env[key];
    for (const [key, value] of Object.entries(env)) {
      if (value !== undefined) process.env[key] = value;
    }
    run();
  } finally {
    for (const key of ANTHROPIC_ENV) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("anthropic provider resolves key and OpenAI-compatible base URL", () => {
  withAnthropicEnv({ AI_ANTHROPIC_API_KEY: "test-key-anthropic" }, () => {
    assert.equal(getOpenAIApiKey("anthropic"), "test-key-anthropic");
    assert.equal(hasOpenAIConfig("anthropic"), true);
    assert.equal(getOpenAIBaseUrl("anthropic"), "https://api.anthropic.com/v1/");
  });
});

test("anthropic provider accepts the ANTHROPIC_API_KEY fallback name", () => {
  withAnthropicEnv({ ANTHROPIC_API_KEY: "test-key-fallback" }, () => {
    assert.equal(getOpenAIApiKey("anthropic"), "test-key-fallback");
    assert.equal(hasOpenAIConfig("anthropic"), true);
  });
});

test("anthropic base URL honors an explicit AI_ANTHROPIC_BASE_URL override", () => {
  withAnthropicEnv(
    { AI_ANTHROPIC_API_KEY: "test-key-anthropic", AI_ANTHROPIC_BASE_URL: "https://proxy.internal/v1/" },
    () => {
      assert.equal(getOpenAIBaseUrl("anthropic"), "https://proxy.internal/v1/");
    },
  );
});

test("anthropic provider never falls back to the OpenAI key", () => {
  withAnthropicEnv(
    { OPENAI_API_KEY: "test-openai-key", PROSET_OPENAI_API_KEY: "test-proset-openai-key" },
    () => {
      // Sending the funded OpenAI key to Anthropic's endpoint would 401 on
      // every call — the provider must stay unconfigured without its own key.
      assert.equal(getOpenAIApiKey("anthropic"), undefined);
      assert.equal(hasOpenAIConfig("anthropic"), false);
    },
  );
});
