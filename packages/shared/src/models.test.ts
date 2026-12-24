import { describe, expect, test } from "bun:test";
import {
  DEFAULT_CHAT_MODEL_ID,
  SUPPORTED_CHAT_MODELS,
  findSupportedChatModel,
} from "./models";

describe("shared models", () => {
  test("qwen3.5:9b is supported via ollama and is the default model", () => {
    expect(DEFAULT_CHAT_MODEL_ID).toBe("qwen3.5:9b");

    const qwen = findSupportedChatModel("qwen3.5:9b");
    expect(qwen).toBeDefined();
    expect(qwen?.provider).toBe("ollama");
    expect(qwen?.pricing).toEqual({
      inputUsdPerMillionTokens: 0,
      outputUsdPerMillionTokens: 0,
    });
  });

  test("existing fallback models remain available", () => {
    const providers = new Set(SUPPORTED_CHAT_MODELS.map((model) => model.provider));
    expect(providers.has("ollama")).toBe(true);
    expect(providers.has("groq")).toBe(true);
    expect(providers.has("google")).toBe(true);
    expect(findSupportedChatModel("openai/gpt-oss-120b")).toBeDefined();
    expect(findSupportedChatModel("qwen/qwen3.8-27b")).toBeDefined();
    expect(findSupportedChatModel("gemini-3.5-flash-lite")).toBeDefined();
    expect(findSupportedChatModel("gemini-3.1-flash-lite")).toBeDefined();
  });
});
