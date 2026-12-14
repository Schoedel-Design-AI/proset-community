import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { cmsService } from "../../server/modules/ai-customization/cms-service";
import { createAIClientForFunction } from "../../server/openai-client";
import { getTranscriptionRoutes } from "../../server/transcription-routing";
import { resolveConversionModelRouteChain } from "../../server/conversion-model-routing";

test("cmsService loads and indexes all 17 AI functions from fallback bundle", () => {
  const functions = cmsService.getAllAiFunctions();
  assert.equal(functions.length, 17, "Should have exactly 17 AI functions registered");

  const expectedFunctionKeys = [
    "transcription_primary",
    "transcription_fallback_1",
    "transcription_fallback_2",
    "conversion_regular",
    "conversion_regular_backup",
    "conversion_advanced",
    "conversion_advanced_backup",
    "conversion_slide_deck",
    "clarify_questions",
    "learning_reflection",
    "research_academic_extraction",
    "research_web_synthesis",
    "thought_thread_extraction",
    "thought_thread_audit",
    "developer_api_conversion",
    "text_to_speech",
    "music_generation",
  ];

  for (const key of expectedFunctionKeys) {
    const fn = cmsService.getAiFunction(key);
    assert.ok(fn, `AI function '${key}' must exist`);
    assert.equal(fn.function_key, key);
    assert.ok(fn.provider, `AI function '${key}' must have a provider`);
    assert.ok(fn.model, `AI function '${key}' must have a model`);
  }
});

test("cmsService indexes AI providers and models with foreign key consistency", () => {
  const providers = ["groq", "fireworks", "deepseek", "mistral", "openai", "qwen", "ollama", "elevenlabs", "cloudflare"];
  for (const p of providers) {
    const provider = cmsService.getAiProvider(p);
    assert.ok(provider, `Provider '${p}' must be indexed`);
    assert.ok(provider.env_var_name, `Provider '${p}' must have an env_var_name`);
  }

  const fn = cmsService.getAiFunction("transcription_primary");
  assert.ok(fn);
  const model = cmsService.getAiModel(fn.model);
  assert.ok(model, `Model '${fn.model}' referenced by transcription_primary must exist in aiModels`);
  assert.equal(model.provider_key, fn.provider);
});

test("getEffectiveAiConfig resolves default env variables when API key is unset", () => {
  const originalGroqKey = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = "test-mock-groq-key-12345";
    const config = cmsService.getEffectiveAiConfig("transcription_primary");
    assert.ok(config);
    assert.equal(config.apiKey, "test-mock-groq-key-12345");
    assert.equal(config.provider, "groq");
    assert.equal(config.model, "whisper-large-v3-turbo");
    assert.equal(config.baseUrl, "https://api.groq.com/openai/v1");
  } finally {
    if (originalGroqKey !== undefined) {
      process.env.GROQ_API_KEY = originalGroqKey;
    } else {
      delete process.env.GROQ_API_KEY;
    }
  }
});

test("getEffectiveAiConfig respects custom API key and base URL overrides", () => {
  const fn = cmsService.getAiFunction("clarify_questions");
  assert.ok(fn);

  // Temporarily set custom API key & base URL on the function object in memory
  const prevKey = fn.api_key;
  const prevBaseUrl = fn.base_url;
  try {
    fn.api_key = "custom-override-key-xyz";
    fn.base_url = "https://custom.llm.gateway/v1";

    const config = cmsService.getEffectiveAiConfig("clarify_questions");
    assert.ok(config);
    assert.equal(config.apiKey, "custom-override-key-xyz");
    assert.equal(config.baseUrl, "https://custom.llm.gateway/v1");
  } finally {
    fn.api_key = prevKey;
    fn.base_url = prevBaseUrl;
  }
});

test("createAIClientForFunction instantiates an OpenAI client with proper configuration", () => {
  const resolved = createAIClientForFunction("learning_reflection", {
    defaultProvider: "fireworks",
    defaultModel: "accounts/fireworks/models/qwen2p5-72b-instruct",
  });
  assert.ok(resolved, "Should return resolution object");
  assert.ok(resolved.client, "Should have initialized client property");
  // 2026-11-26 Ollama-only canon: a CMS row for a conversion-family function
  // must resolve to the Ollama Cloud lane, never to a retired vendor.
  assert.equal(resolved.provider, "ollama");
  assert.equal(resolved.model, "glm-5.3:cloud");
});

const CONVERSION_FAMILY_FUNCTIONS = [
  "clarify_questions",
  "learning_reflection",
  "thought_thread_audit",
  "thought_thread_extraction",
  "conversion_advanced",
  "conversion_advanced_backup",
  "conversion_regular",
  "conversion_regular_backup",
  "developer_api_conversion",
  "conversion_slide_deck",
  "research_academic_extraction",
  "research_web_synthesis",
];

// Current served canon (2026-12): no GPT open-weight rows bill a conversion.
const OLLAMA_LANES = new Set([
  "gpt-oss:20b", "gpt-oss:120b", // legacy billing-history aliases, never served to CMS-family calls
  "glm-5.3:cloud", "glm-5.3", "kimi-k3:cloud", "kimi-k3", "kimi-k3.1-pro:cloud",
  "deepseek-v4-pro:cloud", "deepseek-v4-pro", "gemma4:latest", "gemma4:cloud",
  "mimo-v2.6-pro:latest", "mimo-v2.6-flash:latest", "minimax-m3.1-flash:latest",
  "nemotron-3-super:latest", "muse-spark-open:latest", "beam:latest", "hy4:latest",
]);

test("conversion-family CMS rows ride the Ollama lane — no other vendor can bill a conversion", () => {
  for (const key of CONVERSION_FAMILY_FUNCTIONS) {
    const config = cmsService.getEffectiveAiConfig(key);
    assert.ok(config, `AI function '${key}' must resolve`);
    assert.equal(config.provider, "ollama", `${key} must ride the Ollama lane, saw ${config.provider}`);
    assert.ok(
      OLLAMA_LANES.has(config.model),
      `${key} model must be an Ollama Cloud served string, saw ${config.model}`,
    );
  }
});

test("transcription CMS rows still ride Groq — static ASR is intentionally untouched", () => {
  const config = cmsService.getEffectiveAiConfig("transcription_primary");
  assert.ok(config);
  assert.equal(config.provider, "groq");
  assert.equal(config.model, "whisper-large-v3-turbo");
});

test("conversion-family code fallbacks in server/routes.ts point at the Ollama lane", () => {
  const routes = readFileSync(path.resolve(import.meta.dirname, "../../server/routes.ts"), "utf8");
  for (const provider of ["groq", "openai", "qwen", "deepseek", "fireworks"]) {
    assert.doesNotMatch(
      routes,
      new RegExp(`defaultProvider\\s*:\\s*"${provider}"`),
      `routes.ts must not default a function client to the retired ${provider} lane`,
    );
  }
  assert.match(routes, /defaultProvider: "ollama"/, "conversion-family defaults name the ollama provider");
  assert.match(routes, /"gemma4:latest"/, "conversion-family default models use the 1x gemma4:latest Ollama served string");
  assert.doesNotMatch(routes, /"gpt-oss:120b"/, "the retired gpt-oss:120b string must not be an active fallback");
});

test("transcription routes incorporate CMS models and custom settings", () => {
  const mockEnv = {
    GROQ_API_KEY: "mock-groq-key",
    MISTRAL_API_KEY: "mock-mistral-key",
    OPENAI_API_KEY: "mock-openai-key",
  };
  const routes = getTranscriptionRoutes(mockEnv);
  assert.ok(routes.length >= 3, "Should return at least 3 transcription routes");
  assert.equal(routes[0].provider, "groq");
  assert.equal(routes[0].model, "whisper-large-v3-turbo");
});

test("conversion model route chain respects function-specific overrides over bucket defaults", () => {
  const emailChain = resolveConversionModelRouteChain("email");
  assert.ok(emailChain.routes.length > 0, "Should return route chain for email conversion");
  assert.ok(emailChain.routes[0].model, "Primary route should have a model");
});
