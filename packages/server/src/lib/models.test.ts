import { describe, expect, test } from "bun:test";
import {
  formatOllamaError,
  getOllamaModelSettings,
  resolveChatModel,
} from "./models";

describe("server ollama model config", () => {
  test("qwen3.5:9b disables thinking and caps context window at 16384", () => {
    const settings = getOllamaModelSettings("qwen3.5:9b");
    expect(settings).toEqual({
      think: false,
      options: {
        num_ctx: 16384,
        temperature: 0.1,
      },
    });

    const resolved = resolveChatModel("qwen3.5:9b");
    expect(resolved.provider).toBe("ollama");
    expect(resolved.modelId).toBe("qwen3.5:9b");
    expect(resolved.contextWindow).toBe(16384);
  });

  test("formatOllamaError returns actionable pull command when model is missing", () => {
    const err404 = Object.assign(new Error("model 'qwen3.5:9b' not found, try pulling it first"), {
      status_code: 404,
    });
    expect(formatOllamaError(err404, "qwen3.5:9b", "http://localhost:11434")).toBe(
      "Model qwen3.5:9b not found. Run: ollama pull qwen3.5:9b",
    );

    const wrapped = new Error("Ollama request failed", {
      cause: new Error("model 'qwen3.5:9b' not found"),
    });
    expect(formatOllamaError(wrapped, "qwen3.5:9b", "http://localhost:11434")).toBe(
      "Model qwen3.5:9b not found. Run: ollama pull qwen3.5:9b",
    );
  });

  test("formatOllamaError returns actionable message when Ollama is unreachable", () => {
    const fetchErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), {
        code: "ECONNREFUSED",
      }),
    });
    expect(formatOllamaError(fetchErr, "qwen3.5:9b", "http://localhost:11434")).toBe(
      "Cannot reach Ollama at http://localhost:11434 — is it running?",
    );
  });

  test("formatOllamaError preserves unrecognized error messages", () => {
    expect(formatOllamaError(new Error("CUDA out of memory"), "qwen3.5:9b")).toBe(
      "CUDA out of memory",
    );
  });
});
