import { Mistral } from "@mistralai/mistralai";
import { toFile } from "openai";

import {
  createOpenAIClient,
  createCustomOpenAIClient,
  getOpenAIApiKey,
  getOpenAIBaseUrl,
} from "./openai-client";
import { cmsService } from "./modules/ai-customization/cms-service";

export type TranscriptionProvider = "groq" | "mistral" | "openai";

export interface TranscriptionRoute {
  provider: TranscriptionProvider;
  model: string;
  timeoutMs: number;
  /**
   * Start the next configured provider after this many milliseconds even when
   * this request is still pending. A failure starts the next provider
   * immediately.
   */
  hedgeAfterMs: number;
  customApiKey?: string;
  customBaseUrl?: string;
}

export interface TranscriptionInput {
  fileBuffer: Buffer;
  fileName: string;
  language?: string;
  prompt?: string;
  /**
   * Optional audio duration in seconds. Passed to the log emitter so aggregate
   * long-audio vs short-audio hedge analysis is possible without re-decoding.
   * Omit when the caller does not know it — the byte size is still logged.
   */
  durationSec?: number;
}

export interface TranscriptionResult {
  text: string;
  provider: TranscriptionProvider;
  model: string;
  elapsedMs: number;
}

type RouteRunner = (
  route: TranscriptionRoute,
  signal: AbortSignal,
) => Promise<string>;

const DEFAULT_GROQ_TIMEOUT_MS = 15_000;
const DEFAULT_MISTRAL_TIMEOUT_MS = 30_000;
const DEFAULT_OPENAI_TIMEOUT_MS = 45_000;
const DEFAULT_PRIMARY_HEDGE_MS = 3_000;
const DEFAULT_SECONDARY_HEDGE_MS = 15_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000;

/**
 * Speculative hedging is a SHORT-audio latency play: at a fixed 3 s it launches
 * the fallback while the primary is still healthy, which double-bills every
 * request the primary would have finished inside the hedge window. Groq latency
 * scales with audio length (measured 2026-10-24 on prod: ~8 s for a 600 s
 * segment, 0.6-4 s for short notes, Mistral ~6-8 s — so the hedge bought no
 * extra latency on long audio, it only doubled spend). Above this duration the
 * hedge is disabled and failover relies on the primary's own route timeout:
 * runHedgedTranscription still launches the next route on any failure or abort,
 * so reliability is unchanged while the heavy stopped being double-billed.
 */
const LONG_TRANSCRIPTION_HEDGE_THRESHOLD_SECONDS = 60;

let mistralClient: Mistral | null = null;

function getPositiveInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getMistralApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.MISTRAL_API_KEY?.trim();
  return value || undefined;
}

function getGroqApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.GROQ_API_KEY?.trim();
  return value || undefined;
}

function getDefaultOpenAIApiKey(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const value =
    env.AI_INTEGRATIONS_OPENAI_API_KEY?.trim() ||
    env.OPENAI_API_KEY?.trim();
  return value || undefined;
}

function getMistralClient(apiKey: string): Mistral {
  if (!mistralClient) {
    mistralClient = new Mistral({ apiKey });
  }
  return mistralClient;
}

/**
 * Latency-first route order. Missing credentials remove a provider instead of
 * making the request fail at that slot.
 */
export function getTranscriptionRoutes(
  env: NodeJS.ProcessEnv = process.env,
): TranscriptionRoute[] {
  const routes: TranscriptionRoute[] = [];

  const primaryConfig = cmsService.getEffectiveAiConfig("transcription_primary");
  const fallback1Config = cmsService.getEffectiveAiConfig("transcription_fallback_1");
  const fallback2Config = cmsService.getEffectiveAiConfig("transcription_fallback_2");

  // 1. Primary Route (Default: Groq Whisper)
  const primaryApiKey = primaryConfig?.apiKey || getGroqApiKey(env);
  if (primaryApiKey) {
    routes.push({
      provider: (primaryConfig?.provider as TranscriptionProvider) || "groq",
      model: primaryConfig?.model || env.GROQ_TRANSCRIPTION_MODEL || "whisper-large-v3-turbo",
      timeoutMs: primaryConfig?.timeoutMs || getPositiveInteger(
        env,
        "TRANSCRIPTION_GROQ_TIMEOUT_MS",
        DEFAULT_GROQ_TIMEOUT_MS,
      ),
      hedgeAfterMs: getPositiveInteger(
        env,
        "TRANSCRIPTION_PRIMARY_HEDGE_MS",
        DEFAULT_PRIMARY_HEDGE_MS,
      ),
      customApiKey: primaryConfig?.apiKey,
      customBaseUrl: primaryConfig?.baseUrl,
    });
  }

  // 2. First Fallback (Default: Mistral Voxtral)
  const fallback1ApiKey = fallback1Config?.apiKey || getMistralApiKey(env);
  if (fallback1ApiKey) {
    routes.push({
      provider: (fallback1Config?.provider as TranscriptionProvider) || "mistral",
      model: fallback1Config?.model || env.MISTRAL_TRANSCRIPTION_MODEL || "voxtral-mini-2602",
      timeoutMs: fallback1Config?.timeoutMs || getPositiveInteger(
        env,
        "TRANSCRIPTION_MISTRAL_TIMEOUT_MS",
        DEFAULT_MISTRAL_TIMEOUT_MS,
      ),
      hedgeAfterMs: getPositiveInteger(
        env,
        "TRANSCRIPTION_SECONDARY_HEDGE_MS",
        DEFAULT_SECONDARY_HEDGE_MS,
      ),
      customApiKey: fallback1Config?.apiKey,
      customBaseUrl: fallback1Config?.baseUrl,
    });
  }

  // 3. Second Fallback (Default: OpenAI Whisper)
  const fallback2ApiKey = fallback2Config?.apiKey || getDefaultOpenAIApiKey(env);
  if (fallback2ApiKey) {
    routes.push({
      provider: (fallback2Config?.provider as TranscriptionProvider) || "openai",
      model: fallback2Config?.model || env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-transcribe",
      timeoutMs: fallback2Config?.timeoutMs || getPositiveInteger(
        env,
        "TRANSCRIPTION_OPENAI_TIMEOUT_MS",
        DEFAULT_OPENAI_TIMEOUT_MS,
      ),
      hedgeAfterMs: DEFAULT_SECONDARY_HEDGE_MS,
      customApiKey: fallback2Config?.apiKey,
      customBaseUrl: fallback2Config?.baseUrl,
    });
  }

  return routes;
}

export function getTranscriptionTotalTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return getPositiveInteger(
    env,
    "TRANSCRIPTION_TOTAL_TIMEOUT_MS",
    DEFAULT_TOTAL_TIMEOUT_MS,
  );
}

/**
 * Long audio keeps the fallback chain for RELIABILITY (route timeouts and
 * provider failures still fail over) but drops the SPECULATIVE hedge: at a
 * fixed 3 s the hedge double-bills every long request, because Groq needs
 * longer than 3 s to transcribe a 600 s segment and Mistral finishes at about
 * the same time anyway. Callers that do not know the duration keep the
 * short-audio hedge (conservative default, short calls are cheap).
 */
export function applyDurationAwareHedge(
  routes: TranscriptionRoute[],
  durationSec?: number,
): TranscriptionRoute[] {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec)) {
    return routes;
  }
  if (durationSec < LONG_TRANSCRIPTION_HEDGE_THRESHOLD_SECONDS) {
    return routes;
  }
  return routes.map((route) =>
    route.hedgeAfterMs > 0 ? { ...route, hedgeAfterMs: 0 } : route,
  );
}

// Languages Voxtral documents as covered (Mistral, 2026). When the caller
// pins an explicit language outside this set (the picker ships Arabic first),
// Voxtral would race Whisper for a transcription it renders worse — so the
// hedge drops it instead of spending the language's accuracy on latency.
export const VOXTRAL_COVERED_LANGUAGES = new Set([
  "en", "es", "fr", "pt", "hi", "it", "de", "nl", "vi", "id", "ta",
]);

/** Drop providers that do not cover an explicitly pinned language. */
export function filterRoutesByLanguageCoverage(
  routes: TranscriptionRoute[],
  language?: string,
): TranscriptionRoute[] {
  const pinned = language?.trim().toLowerCase();
  if (!pinned || VOXTRAL_COVERED_LANGUAGES.has(pinned)) {
    return routes;
  }
  const covered = routes.filter((route) => route.provider !== "mistral");
  // Never strand the run on an empty chain just to enforce coverage.
  return covered.length > 0 ? covered : routes;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Launches the next provider when the current one fails or crosses its hedge
 * threshold. The first successful transcript wins and all slower requests are
 * aborted. There are no same-provider retries.
 */
export async function runHedgedTranscription(
  routes: TranscriptionRoute[],
  runRoute: RouteRunner,
  totalTimeoutMs: number,
): Promise<TranscriptionResult> {
  if (routes.length === 0) {
    throw new Error("No transcription providers are configured");
  }

  const startedAt = Date.now();
  const controllers = new Map<number, AbortController>();
  const hedgeTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const errors: Array<{ route: TranscriptionRoute; error: unknown }> = [];
  const launched = new Set<number>();

  return new Promise<TranscriptionResult>((resolve, reject) => {
    let settled = false;
    let activeCount = 0;

    const finish = (
      action: () => void,
      winningIndex?: number,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(totalTimer);
      for (const timer of hedgeTimers.values()) clearTimeout(timer);
      for (const [index, controller] of controllers) {
        if (index !== winningIndex) controller.abort();
      }
      action();
    };

    const rejectWhenExhausted = () => {
      if (settled || activeCount > 0 || launched.size < routes.length) return;
      const details = errors
        .map(({ route, error }) => `${route.provider}: ${errorMessage(error)}`)
        .join("; ");
      finish(() =>
        reject(new Error(`All transcription providers failed${details ? ` (${details})` : ""}`)),
      );
    };

    const launch = (index: number) => {
      if (settled || index >= routes.length || launched.has(index)) return;
      launched.add(index);
      activeCount += 1;

      const route = routes[index];
      const controller = new AbortController();
      controllers.set(index, controller);

      // hedgeAfterMs of 0 means "no speculative hedge" (duration-aware long
      // audio): the hedge timer must not exist, or a 0 ms timeout would launch
      // the fallback instantly on every call. Failure-based failover below is
      // unaffected.
      if (index + 1 < routes.length && route.hedgeAfterMs > 0) {
        const hedgeTimer = setTimeout(() => launch(index + 1), route.hedgeAfterMs);
        hedgeTimers.set(index, hedgeTimer);
      }

      const routeTimer = setTimeout(() => {
        controller.abort(new Error(`${route.provider} exceeded ${route.timeoutMs}ms`));
      }, route.timeoutMs);

      void runRoute(route, controller.signal)
        .then((text) => {
          if (!text.trim()) {
            throw new Error("Provider returned an empty transcript");
          }
          finish(
            () =>
              resolve({
                text,
                provider: route.provider,
                model: route.model,
                elapsedMs: Date.now() - startedAt,
              }),
            index,
          );
        })
        .catch((error: unknown) => {
          if (settled) return;
          errors.push({ route, error });
          activeCount -= 1;
          const hedgeTimer = hedgeTimers.get(index);
          if (hedgeTimer) clearTimeout(hedgeTimer);
          launch(index + 1);
          rejectWhenExhausted();
        })
        .finally(() => {
          clearTimeout(routeTimer);
        });
    };

    const totalTimer = setTimeout(() => {
      finish(() =>
        reject(
          new Error(
            `Transcription exceeded the ${totalTimeoutMs}ms latency budget`,
          ),
        ),
      );
    }, totalTimeoutMs);

    launch(0);
  });
}

async function transcribeMistral(
  route: TranscriptionRoute,
  input: TranscriptionInput,
  signal: AbortSignal,
): Promise<string> {
  const apiKey = route.customApiKey || getMistralApiKey();
  if (!apiKey) throw new Error("MISTRAL_API_KEY is not configured");

  const client = route.customApiKey ? new Mistral({ apiKey }) : getMistralClient(apiKey);
  const contextBias = input.prompt?.trim() ? [input.prompt.trim()] : undefined;
  const result = await client.audio.transcriptions.complete(
    {
      model: route.model,
      file: {
        fileName: input.fileName,
        content: new Uint8Array(input.fileBuffer),
      },
      language: input.language,
      contextBias,
      stream: false,
    },
    {
      signal,
      retries: { strategy: "none" },
      timeoutMs: route.timeoutMs,
    },
  );
  return result.text;
}

async function transcribeOpenAICompatible(
  route: TranscriptionRoute,
  input: TranscriptionInput,
  signal: AbortSignal,
): Promise<string> {
  const provider = route.provider === "groq" ? "groq" : "default";
  const client = (route.customApiKey || route.customBaseUrl)
    ? createCustomOpenAIClient(route.customApiKey || getOpenAIApiKey(provider)!, route.customBaseUrl || getOpenAIBaseUrl(provider))
    : createOpenAIClient(provider);
  const file = await toFile(input.fileBuffer, input.fileName);
  const result = await client.audio.transcriptions.create(
    {
      file,
      model: route.model,
      language: input.language,
      prompt: input.prompt,
    },
    {
      signal,
      maxRetries: 0,
    },
  );
  return result.text;
}

export async function transcribeAudioLatencyFirst(
  input: TranscriptionInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TranscriptionResult> {
  const routes = getTranscriptionRoutes(env);
  const totalTimeoutMs = getTranscriptionTotalTimeoutMs(env);

  return runHedgedTranscription(
    filterRoutesByLanguageCoverage(applyDurationAwareHedge(routes, input.durationSec), input.language),
    async (route, signal) => {
      const providerStartedAt = Date.now();
      // Size + duration-hint is what makes the aggregate provider-mix analysis
      // possible after the fact (long-audio hedge vs short-audio wins). Duration
      // has to come from the caller because we do not decode audio here; the
      // buffer size is a coarse fallback that at least sorts calls by scale.
      const bytesKB = Math.round(input.fileBuffer.byteLength / 1024);
      const durationHint =
        typeof input.durationSec === "number" && Number.isFinite(input.durationSec)
          ? ` durationSec=${input.durationSec.toFixed(1)}`
          : "";
      console.log(
        `[transcribe] Starting ${route.provider} (model: ${route.model}, deadline: ${route.timeoutMs}ms) bytesKB=${bytesKB}${durationHint}`,
      );
      try {
        const text =
          route.provider === "mistral"
            ? await transcribeMistral(route, input, signal)
            : await transcribeOpenAICompatible(route, input, signal);
        console.log(
          `[transcribe] ${route.provider} completed in ${Date.now() - providerStartedAt}ms bytesKB=${bytesKB}${durationHint}`,
        );
        return text;
      } catch (error) {
        console.warn(
          `[transcribe] ${route.provider} stopped after ${Date.now() - providerStartedAt}ms bytesKB=${bytesKB}${durationHint}: ${errorMessage(error)}`,
        );
        throw error;
      }
    },
    totalTimeoutMs,
  );
}
