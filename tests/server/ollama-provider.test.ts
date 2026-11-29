import assert from "node:assert/strict";
import test from "node:test";

import { getAIModel, getOpenAIApiKey, getOpenAIBaseUrl, hasOpenAIConfig } from "../../server/openai-client";

const OLLAMA_ENV = [
  "AI_OLLAMA_API_KEY",
  "OLLAMA_API_KEY",
  "AI_OLLAMA_BASE_URL",
  "AI_OLLAMA_MODEL",
  "OPENAI_API_KEY",
  "PROSET_OPENAI_API_KEY",
  "AI_INTEGRATIONS_OPENAI_API_KEY",
];

function withOllamaEnv(env: Record<string, string | undefined>, run: () => void) {
  const previous = Object.fromEntries(OLLAMA_ENV.map((key) => [key, process.env[key]]));
  try {
    for (const key of OLLAMA_ENV) delete process.env[key];
    for (const [key, value] of Object.entries(env)) {
      if (value !== undefined) process.env[key] = value;
    }
    run();
  } finally {
    for (const key of OLLAMA_ENV) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("ollama provider resolves key and OpenAI-compatible base URL", () => {
  withOllamaEnv({ AI_OLLAMA_API_KEY: "test-key-ollama" }, () => {
    assert.equal(getOpenAIApiKey("ollama"), "test-key-ollama");
    assert.equal(hasOpenAIConfig("ollama"), true);
    assert.equal(getOpenAIBaseUrl("ollama"), "https://ollama.com/v1");
  });
});

test("ollama provider accepts the OLLAMA_API_KEY fallback name", () => {
  withOllamaEnv({ OLLAMA_API_KEY: "test-key-fallback" }, () => {
    assert.equal(getOpenAIApiKey("ollama"), "test-key-fallback");
    assert.equal(hasOpenAIConfig("ollama"), true);
  });
});

test("ollama base URL honors an explicit AI_OLLAMA_BASE_URL override", () => {
  withOllamaEnv(
    { AI_OLLAMA_API_KEY: "test-key-ollama", AI_OLLAMA_BASE_URL: "https://ollama-proxy.internal/v1" },
    () => {
      assert.equal(getOpenAIBaseUrl("ollama"), "https://ollama-proxy.internal/v1");
    },
  );
});

test("ollama provider has a built-in base URL default even without env (groq rule)", () => {
  withOllamaEnv({ AI_OLLAMA_API_KEY: "test-key-ollama" }, () => {
    assert.equal(getOpenAIBaseUrl("ollama"), "https://ollama.com/v1");
  });
});

test("ollama provider never falls back to the OpenAI key", () => {
  withOllamaEnv(
    { OPENAI_API_KEY: "test-openai-key", PROSET_OPENAI_API_KEY: "test-proset-openai-key" },
    () => {
      // Sending the funded OpenAI key to Ollama Cloud's endpoint would 401 on
      // every call — the provider must stay unconfigured without its own key.
      assert.equal(getOpenAIApiKey("ollama"), undefined);
      assert.equal(hasOpenAIConfig("ollama"), false);
    },
  );
});

test("ollama lane defaults to the cheapest served model string", () => {
  withOllamaEnv({}, () => {
    assert.equal(getAIModel("ollama"), "gemma4:cloud");
  });
});

test("ollama lane model honors an explicit AI_OLLAMA_MODEL override", () => {
  withOllamaEnv({ AI_OLLAMA_MODEL: "glm-5.3" }, () => {
    assert.equal(getAIModel("ollama"), "glm-5.3");
  });
});

test("ollama key resolution is dedicated-key-only even with every vendor key funded", () => {
  withOllamaEnv(
    {
      OPENAI_API_KEY: "test-openai-key",
      PROSET_OPENAI_API_KEY: "test-proset-openai-key",
      AI_INTEGRATIONS_OPENAI_API_KEY: "test-integration-key",
      // Not a real vendor shape — proves no cross-vendor borrow happens.
      GROQ_API_KEY: "test-groq-key",
    },
    () => {
      assert.equal(getOpenAIApiKey("ollama"), undefined);
      assert.equal(hasOpenAIConfig("ollama"), false);
    },
  );
});
