import { createGroq } from "@ai-sdk/groq";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOllama, type OllamaChatSettings } from "ai-sdk-ollama";
import {
  findSupportedChatModel,
  type SupportedChatModel,
  type SupportedChatModelId,
  type SupportedProvider,
} from "@nightcode/shared";
import type { LanguageModel } from "ai";

type OllamaModelId = Extract<SupportedChatModel, { provider: "ollama" }>["id"];
type GroqModelId = Extract<SupportedChatModel, { provider: "groq" }>["id"];
type GoogleModelId = Extract<SupportedChatModel, { provider: "google" }>["id"];

export type ResolvedModel = {
  model: LanguageModel;
  provider: SupportedProvider;
  modelId: SupportedChatModelId;
  contextWindow?: number;
};

export const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(
  /\/+$/,
  "",
);

const ollama = createOllama({
  baseURL: OLLAMA_BASE_URL,
});

const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY,
});

const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY,
});

// Verified against ai-sdk-ollama@3.8.6: `think` and `options` are accepted on
// OllamaChatSettings (2nd arg to ollama()), not in providerOptions schema.
const OLLAMA_MODEL_SETTINGS: Partial<Record<OllamaModelId, OllamaChatSettings>> = {
  "qwen3.5:9b": {
    think: false,
    options: {
      num_ctx: 16384,
      temperature: 0.1,
    },
  },
};

export function getOllamaModelSettings(modelId: OllamaModelId): OllamaChatSettings | undefined {
  return OLLAMA_MODEL_SETTINGS[modelId];
}

function assertUnsupportedProvider(provider: never): never {
  throw new Error(`Unsupported provider: ${provider}`);
}

function resolveOllamaModel(modelId: OllamaModelId): ResolvedModel {
  const settings = getOllamaModelSettings(modelId);

  return {
    model: ollama(modelId, settings),
    provider: "ollama",
    modelId,
    contextWindow: settings?.options?.num_ctx,
  };
}

export function resolveOllamaClassifierModel(modelId: string): LanguageModel {
  const supported = findSupportedChatModel(modelId);
  const ollamaModelId: OllamaModelId =
    supported?.provider === "ollama" ? supported.id : "qwen3.5:9b";
  const baseSettings = getOllamaModelSettings(ollamaModelId);

  return ollama(ollamaModelId, {
    think: false,
    structuredOutputs: true,
    options: {
      ...baseSettings?.options,
      // Keep the same num_ctx as the main chat model so Ollama reuses the
      // already-loaded weights instead of unloading/reloading them.
      num_ctx: baseSettings?.options?.num_ctx ?? 16384,
      temperature: 0,
      num_predict: 96,
    },
  });
}

function resolveGroqModel(modelId: GroqModelId): ResolvedModel {
  return {
    model: groq(modelId),
    provider: "groq",
    modelId,
  };
}

function resolveGoogleModel(modelId: GoogleModelId): ResolvedModel {
  return {
    model: google(modelId),
    provider: "google",
    modelId,
  };
}

function resolveSupportedChatModel(model: SupportedChatModel): ResolvedModel {
  const provider = model.provider;

  switch (provider) {
    case "ollama":
      return resolveOllamaModel(model.id);
    case "groq":
      return resolveGroqModel(model.id);
    case "google":
      return resolveGoogleModel(model.id);
    default:
      return assertUnsupportedProvider(provider);
  }
}

export function isSupportedChatModel(modelId: string): modelId is SupportedChatModelId {
  return findSupportedChatModel(modelId) != null;
}

export function resolveChatModel(modelId: string): ResolvedModel {
  const model = findSupportedChatModel(modelId);
  if (!model) {
    throw new Error(`Unsupported model: ${modelId}`);
  }

  return resolveSupportedChatModel(model);
}

function collectErrorSignals(error: unknown) {
  const messages: string[] = [];
  const codes: string[] = [];
  const statusCodes: number[] = [];
  const queue: unknown[] = [error];
  const seen = new Set<unknown>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (current == null || seen.has(current)) continue;
    seen.add(current);

    if (typeof current === "string") {
      messages.push(current);
      continue;
    }

    if (typeof current !== "object") continue;

    const record = current as {
      message?: unknown;
      error?: unknown;
      code?: unknown;
      status_code?: unknown;
      statusCode?: unknown;
      cause?: unknown;
      errors?: unknown;
    };

    if (typeof record.message === "string" && record.message.length > 0) {
      messages.push(record.message);
    }
    if (typeof record.error === "string" && record.error.length > 0) {
      messages.push(record.error);
    }
    if (typeof record.code === "string" && record.code.length > 0) {
      codes.push(record.code);
    }
    if (typeof record.status_code === "number") {
      statusCodes.push(record.status_code);
    }
    if (typeof record.statusCode === "number") {
      statusCodes.push(record.statusCode);
    }
    if (record.cause !== undefined) {
      queue.push(record.cause);
    }
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) {
        queue.push(nested);
      }
    }
  }

  return { messages, codes, statusCodes };
}

export function formatOllamaError(
  error: unknown,
  modelId: string,
  baseURL: string = OLLAMA_BASE_URL,
): string {
  const { messages, codes, statusCodes } = collectErrorSignals(error);
  const combined = messages.join(" ");

  if (
    statusCodes.includes(404) ||
    /model\s+.+\s+not found/i.test(combined) ||
    /try pulling/i.test(combined)
  ) {
    return `Model ${modelId} not found. Run: ollama pull ${modelId}`;
  }

  const unreachableCodes = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EHOSTUNREACH",
    "ECONNRESET",
    "ETIMEDOUT",
  ]);

  if (
    codes.some((code) => unreachableCodes.has(code)) ||
    /econnrefused|fetch failed|failed to connect|unable to connect|connection refused/i.test(
      combined,
    )
  ) {
    return `Cannot reach Ollama at ${baseURL} — is it running?`;
  }

  return messages[0] ?? String(error);
}
