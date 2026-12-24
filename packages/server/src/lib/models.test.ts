import { describe, expect, test } from "bun:test";
import {
  formatOllamaError,
  getOllamaModelSettings,
  resolveChatModel,
} from "./models";

describe("server ollama model config", () => {
  test("qwen3.5:9b disables thinking, sets keep_alive, and caps context window at 16384", () => {
    const settings = getOllamaModelSettings("qwen3.5:9b", false);
    expect(settings).toEqual({
      think: false,
      keep_alive: "30m",
      options: {
        num_ctx: 16384,
        temperature: 0.1,
        num_batch: 512,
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
    expect(formatOllamaError(new Error("unexpected"), "qwen3.5:9b")).toBe(
      "unexpected",
    );
  });

  test("public errors omit credentials, query parameters and private diagnostics", () => {
    const endpoint = "http://user:password@localhost:11434/path?token=private";
    expect(formatOllamaError("fetch failed", "m", endpoint)).toBe(
      "Cannot reach Ollama at http://localhost:11434 — is it running?",
    );
    expect(formatOllamaError("private diagnostic", "m", endpoint, "Model failed")).toBe("Model failed");
  });
});

test("CPU override keeps context settings and gives a recovery message", () => {
  expect(getOllamaModelSettings("qwen3.5:9b", true)?.options).toMatchObject({ num_gpu: 0, num_ctx: 16384 });
  expect(formatOllamaError(new Error("CUDA error"), "qwen3.5:9b")).toContain("OLLAMA_NUM_GPU=0");
});
