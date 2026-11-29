import OpenAI from "openai";

export type AIClientProvider = "default" | "qwen" | "deepseek" | "groq" | "fireworks" | "anthropic" | "ollama";

const clientCache = new Map<AIClientProvider, OpenAI>();

function getFirstEnvValue(names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

function getDefaultOpenAIApiKey(): string | undefined {
  // PROSET_OPENAI_API_KEY is the dedicated, funded Proset OpenAI key (2026-08).
  // It wins over the older integration/Hermes-shared keys so all Proset OpenAI
  // requirements (conversion fallback chains, transcription, direct calls) use
  // the funded account.
  return getFirstEnvValue(["PROSET_OPENAI_API_KEY", "AI_INTEGRATIONS_OPENAI_API_KEY", "OPENAI_API_KEY"]);
}

function getDefaultOpenAIBaseUrl(): string | undefined {
  return getFirstEnvValue(["AI_INTEGRATIONS_OPENAI_BASE_URL", "OPENAI_BASE_URL"]);
}

function getDedicatedProviderBaseUrl(provider: Exclude<AIClientProvider, "default">): string | undefined {
  switch (provider) {
    case "qwen":
      return getFirstEnvValue(["AI_QWEN_BASE_URL", "QWEN_BASE_URL"]);
    case "deepseek":
      return getFirstEnvValue(["AI_DEEPSEEK_BASE_URL", "DEEPSEEK_BASE_URL"]);
    case "groq":
      return getFirstEnvValue(["GROQ_BASE_URL"]) || "https://api.groq.com/openai/v1";
    case "fireworks":
      return getFirstEnvValue(["AI_FIREWORKS_BASE_URL", "FIREWORKS_BASE_URL"]) || "https://api.fireworks.ai/inference/v1";
    case "anthropic":
      // Anthropic's OpenAI-compatible endpoint (chat/completions surface); an
      // explicit AI_ANTHROPIC_BASE_URL override wins.
      return process.env.AI_ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com/v1/";
    case "ollama":
      // Ollama Cloud serves an OpenAI-compatible surface at https://ollama.com/v1;
      // an explicit AI_OLLAMA_BASE_URL override wins.
      return getFirstEnvValue(["AI_OLLAMA_BASE_URL"]) || "https://ollama.com/v1";
  }
}

function getDedicatedProviderApiKey(provider: Exclude<AIClientProvider, "default">): string | undefined {
  switch (provider) {
    case "qwen":
      return getFirstEnvValue(["AI_QWEN_API_KEY", "QWEN_API_KEY"]);
    case "deepseek":
      return getFirstEnvValue(["AI_DEEPSEEK_API_KEY", "DEEPSEEK_API_KEY"]);
    case "groq":
      return getFirstEnvValue(["GROQ_API_KEY"]);
    case "fireworks":
      return getFirstEnvValue(["AI_FIREWORKS_API_KEY", "FIREWORKS_API_KEY"]);
    case "anthropic":
      return getFirstEnvValue(["AI_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"]);
    case "ollama":
      // Dedicated Ollama Cloud key only. The OLLAMA_API_KEY fallback name is
      // the standard Ollama SDK naming (docs.ollama.com/cloud).
      return getFirstEnvValue(["AI_OLLAMA_API_KEY", "OLLAMA_API_KEY"]);
  }
}

export function getOpenAIApiKey(provider: AIClientProvider = "default"): string | undefined {
  switch (provider) {
    case "qwen":
      return getDedicatedProviderApiKey("qwen") || getDefaultOpenAIApiKey();
    case "deepseek":
      return getDedicatedProviderApiKey("deepseek") || getDefaultOpenAIApiKey();
    case "groq":
      return getDedicatedProviderApiKey("groq");
    case "fireworks":
      // No OpenAI-key fallback: sending the OpenAI key to Fireworks' endpoint
      // would 401 on every call. If the Fireworks key is unset, the provider
      // is treated as unconfigured and omitted from the catalog (graceful
      // degradation to DeepSeek/Groq/OpenAI).
      return getDedicatedProviderApiKey("fireworks");
    case "anthropic":
      // Dedicated key only (same rule as Fireworks): an OpenAI key would 401
      // against Anthropic's endpoint on every call.
      return getDedicatedProviderApiKey("anthropic");
    case "ollama":
      // Dedicated key only (same rule as Anthropic/Fireworks): an OpenAI key
      // would 401 against Ollama Cloud on every call.
      return getDedicatedProviderApiKey("ollama");
    default:
      return getDefaultOpenAIApiKey();
  }
}

export function getOpenAIBaseUrl(provider: AIClientProvider = "default"): string | undefined {
  switch (provider) {
    case "qwen":
      return getDedicatedProviderBaseUrl("qwen") || getDefaultOpenAIBaseUrl();
    case "deepseek":
      return getDedicatedProviderBaseUrl("deepseek") || getDefaultOpenAIBaseUrl();
    case "groq":
      return getDedicatedProviderBaseUrl("groq") || getDefaultOpenAIBaseUrl();
    case "fireworks":
      return getDedicatedProviderBaseUrl("fireworks") || getDefaultOpenAIBaseUrl();
    case "anthropic":
      // Dedicated base URL only — it already carries the OpenAI-compat default;
      // the OpenAI base URL would point at the wrong provider.
      return getDedicatedProviderBaseUrl("anthropic");
    case "ollama":
      // Dedicated base URL only — it already carries the OpenAI-compat default;
      // the OpenAI base URL would point at the wrong provider.
      return getDedicatedProviderBaseUrl("ollama");
    default:
      return getDefaultOpenAIBaseUrl();
  }
}

export function hasDedicatedAIBaseUrl(provider: Exclude<AIClientProvider, "default">): boolean {
  return !!getDedicatedProviderBaseUrl(provider);
}

export function hasDedicatedAIProviderConfig(provider: Exclude<AIClientProvider, "default">): boolean {
  return hasDedicatedAIBaseUrl(provider) && !!getDedicatedProviderApiKey(provider);
}

export function getAIModel(provider: AIClientProvider): string {
  switch (provider) {
    case "qwen":
      return getFirstEnvValue(["AI_QWEN_MODEL", "QWEN_MODEL"]) || "Qwen/Qwen3.5-14B-Instruct";
    case "deepseek":
      return getFirstEnvValue(["AI_DEEPSEEK_MODEL", "DEEPSEEK_MODEL"]) || "deepseek-flash";
    case "groq":
      return getFirstEnvValue(["GROQ_MODEL"]) || "qwen/qwen3.8-27b";
    case "fireworks":
      return getFirstEnvValue(["AI_FIREWORKS_MODEL", "FIREWORKS_MODEL"]) || "accounts/fireworks/models/deepseek-v4p1-flash";
    case "anthropic":
      return getFirstEnvValue(["AI_ANTHROPIC_MODEL"]) || "claude-sonnet-5-5";
    case "ollama":
      return getFirstEnvValue(["AI_OLLAMA_MODEL"]) || "gemma4:cloud";
    default:
      return "gpt-5.4-mini";
  }
}

export function hasOpenAIConfig(provider: AIClientProvider = "default"): boolean {
  return !!getOpenAIApiKey(provider);
}

export function getChatCompletionTokenOptions(provider: AIClientProvider, maxTokens: number): { max_tokens: number } | { max_completion_tokens: number } {
  if (provider === "default") {
    return { max_completion_tokens: maxTokens };
  }
  // RunPod/vLLM-style OpenAI-compatible servers generally expect max_tokens.
  return { max_tokens: maxTokens };
}

export function createOpenAIClient(provider: AIClientProvider = "default"): OpenAI {
  const cached = clientCache.get(provider);
  if (cached) return cached;

  const apiKey = getOpenAIApiKey(provider) || "missing-openai-api-key";
  const baseURL = getOpenAIBaseUrl(provider);

  const client = new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
  });

  clientCache.set(provider, client);
  return client;
}

export function createCustomOpenAIClient(apiKey: string, baseURL?: string): OpenAI {
  return new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
  });
}

export interface AIClientFunctionResolution {
  client: OpenAI;
  model: string;
  provider: string;
  apiKey?: string;
  baseUrl?: string;
  temperature?: number;
  tokenOptions: { max_tokens: number } | { max_completion_tokens: number };
}

/**
 * Creates or resolves an AI client for any specific function configured in Mathesar CMS.
 * Checks proset_cms (ai_functions) first for model and key overrides.
 * Falls back seamlessly to environment variables if unconfigured or blank.
 */
export function createAIClientForFunction(
  functionKey: string,
  fallbackOptions?: {
    defaultProvider?: AIClientProvider;
    defaultModel?: string;
    maxTokens?: number;
    temperature?: number;
  },
): AIClientFunctionResolution {
  // Dynamically import / require cmsService to avoid circular dependency
  let cmsConfig: any = undefined;
  try {
    const { cmsService } = require("./modules/ai-customization/cms-service");
    cmsConfig = cmsService.getEffectiveAiConfig(functionKey);
  } catch {
    // If cmsService cannot be loaded, continue with fallback
  }

  const maxTokens = cmsConfig?.maxTokens || fallbackOptions?.maxTokens || 4096;

  if (cmsConfig) {
    const providerKey = (cmsConfig.provider === "openai" ? "default" : cmsConfig.provider) as AIClientProvider;
    const apiKey = cmsConfig.apiKey || getOpenAIApiKey(providerKey) || "missing-openai-api-key";
    const baseURL = cmsConfig.baseUrl || getOpenAIBaseUrl(providerKey);

    const client = new OpenAI({
      apiKey,
      ...(baseURL ? { baseURL } : {}),
    });

    return {
      client,
      model: cmsConfig.model,
      provider: cmsConfig.provider,
      apiKey: cmsConfig.apiKey,
      baseUrl: cmsConfig.baseUrl,
      temperature: cmsConfig.temperature ?? fallbackOptions?.temperature,
      tokenOptions: getChatCompletionTokenOptions(providerKey, maxTokens),
    };
  }

  const provider = fallbackOptions?.defaultProvider || "default";
  const model = fallbackOptions?.defaultModel || getAIModel(provider);
  const client = createOpenAIClient(provider);

  return {
    client,
    model,
    provider,
    apiKey: getOpenAIApiKey(provider),
    baseUrl: getOpenAIBaseUrl(provider),
    temperature: fallbackOptions?.temperature,
    tokenOptions: getChatCompletionTokenOptions(provider, maxTokens),
  };
}
