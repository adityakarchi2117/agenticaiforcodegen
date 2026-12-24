import { describe, expect, mock, test } from "bun:test";
import type { UIMessage } from "ai";
import {
  DEFAULT_CLARIFICATION_MESSAGE,
  OUT_OF_SCOPE_MESSAGE,
  buildClassifierInput,
  evaluateScopeGuard,
  matchesProjectTaskFastPath,
  type ClassifierFn,
} from "./scope-guard";
import { buildSystemPrompt } from "./system-prompt";

function userMsg(text: string): Pick<UIMessage, "role" | "parts"> {
  return {
    role: "user",
    parts: [{ type: "text", text }],
  };
}

function assistantMsg(text: string): Pick<UIMessage, "role" | "parts"> {
  return {
    role: "assistant",
    parts: [{ type: "text", text }],
  };
}

describe("matchesProjectTaskFastPath", () => {
  test("matches explicit project/code requests without a model call", () => {
    expect(matchesProjectTaskFastPath("Create a Python file for DFS")).toBeTruthy();
    expect(matchesProjectTaskFastPath("Fix the error in src/main.py")).toBeTruthy();
    expect(matchesProjectTaskFastPath("Java program for sorting")).toBeTruthy();
    expect(matchesProjectTaskFastPath("```ts\nconst x = 1;\n```")).toBeTruthy();
    expect(matchesProjectTaskFastPath("TypeError: Cannot read properties of undefined")).toBeTruthy();
  });

  test("does not falsely match general tech questions, prose, or ambiguous terms", () => {
    expect(matchesProjectTaskFastPath("What is an API?")).toBeNull();
    expect(matchesProjectTaskFastPath("What is a unit test?")).toBeNull();
    expect(matchesProjectTaskFastPath("Explain binary search with an example")).toBeNull();
    expect(matchesProjectTaskFastPath("How does Tesla Autopilot work?")).toBeNull();
    expect(matchesProjectTaskFastPath("How does Java run code?")).toBeNull();
    expect(matchesProjectTaskFastPath("When is Elon Musk's birthday?")).toBeNull();
    expect(matchesProjectTaskFastPath("Who won the IPL final?")).toBeNull();
    expect(matchesProjectTaskFastPath("Write a poem about rain")).toBeNull();
    expect(matchesProjectTaskFastPath("java")).toBeNull();
    expect(matchesProjectTaskFastPath("Node.js vs Deno")).toBeNull();
    expect(matchesProjectTaskFastPath("Next.js routing")).toBeNull();
    expect(matchesProjectTaskFastPath("Vue.js interview questions")).toBeNull();
    expect(matchesProjectTaskFastPath("./node.js")).toBeTruthy();
    expect(matchesProjectTaskFastPath("Fix src/next.js")).toBeTruthy();
  });
});

describe("buildClassifierInput", () => {
  test("includes only the latest user message and at most 2 prior messages", () => {
    const input = buildClassifierInput([
      userMsg("m1"),
      assistantMsg("m2"),
      userMsg("m3"),
      assistantMsg("m4"),
      userMsg("m5"),
      userMsg("latest"),
    ]);

    expect(input.latestUserMessage).toBe("latest");
    expect(input.recentContext).toEqual([
      { role: "assistant", text: "m4" },
      { role: "user", text: "m5" },
    ]);
  });
});

describe("evaluateScopeGuard", () => {
  test("fast-paths project tasks without invoking the classifier", async () => {
    const classifier = mock<ClassifierFn>(async () => ({
      category: "out_of_scope",
      reason: "should not be called",
    }));

    const dfs = await evaluateScopeGuard({
      messages: [userMsg("Create a Python file for DFS")],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(dfs.category).toBe("project_task");
    expect(dfs.source).toBe("fast_path");

    const fix = await evaluateScopeGuard({
      messages: [userMsg("Fix the error in src/main.py")],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(fix.category).toBe("project_task");
    expect(fix.source).toBe("fast_path");

    const javaSort = await evaluateScopeGuard({
      messages: [userMsg("Java program for sorting")],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(javaSort.category).toBe("project_task");
    expect(javaSort.source).toBe("fast_path");

    const cliCmd = await evaluateScopeGuard({
      messages: [userMsg("bun test packages/server")],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(cliCmd.category).toBe("project_task");
    expect(cliCmd.source).toBe("fast_path");

    const retryNudge = await evaluateScopeGuard({
      messages: [
        {
          role: "assistant",
          parts: [
            {
              type: "tool-readFile",
              toolCallId: "r1",
              state: "output-available",
              input: { path: "src/main.ts" },
              output: "code",
            } as never,
          ],
        },
        userMsg("Continue and give the final answer or the next tool call."),
      ],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(retryNudge.category).toBe("project_task");
    expect(retryNudge.source).toBe("fast_path");

    expect(classifier).not.toHaveBeenCalled();
  });

  test("returns exact refusal message for out_of_scope requests", async () => {
    const classifier = mock<ClassifierFn>(async () => ({
      category: "out_of_scope",
      reason: "celebrity trivia",
    }));

    const elon = await evaluateScopeGuard({
      messages: [userMsg("When is Elon Musk's birthday?")],
      modelId: "qwen3.5:9b",
      classifier,
    });
    expect(elon).toEqual({
      category: "out_of_scope",
      reason: "celebrity trivia",
      source: "classifier",
      replyText: OUT_OF_SCOPE_MESSAGE,
    });

    const ipl = await evaluateScopeGuard({
      messages: [userMsg("Who won the IPL final?")],
      modelId: "qwen3.5:9b",
      classifier: async () => ({ category: "out_of_scope", reason: "sports trivia" }),
    });
    expect(ipl.category).toBe("out_of_scope");
    expect(ipl.replyText).toBe(OUT_OF_SCOPE_MESSAGE);
  });

  test("classifies general tech questions as tech_question with no refusal text", async () => {
    const api = await evaluateScopeGuard({
      messages: [userMsg("What is an API?")],
      modelId: "qwen3.5:9b",
      classifier: async () => ({ category: "tech_question", reason: "general CS concept" }),
    });
    expect(api.category).toBe("tech_question");
    expect(api.replyText).toBeUndefined();

    const binarySearch = await evaluateScopeGuard({
      messages: [userMsg("Explain binary search with an example")],
      modelId: "qwen3.5:9b",
      classifier: async () => ({ category: "tech_question", reason: "algorithm explanation" }),
    });
    expect(binarySearch.category).toBe("tech_question");
    expect(binarySearch.replyText).toBeUndefined();
  });

  test("returns a clarifying question for ambiguous requests like 'java' alone", async () => {
    const result = await evaluateScopeGuard({
      messages: [userMsg("java")],
      modelId: "qwen3.5:9b",
      classifier: async () => ({
        category: "ambiguous",
        reason: "single keyword without intent",
        clarification: "Do you want an explanation of Java or Java code in this project?",
      }),
    });

    expect(result).toEqual({
      category: "ambiguous",
      reason: "single keyword without intent",
      source: "classifier",
      replyText: "Do you want an explanation of Java or Java code in this project?",
    });
  });

  test("passes recent context to the classifier for context-dependent follow-ups", async () => {
    let seenContext: unknown;
    const classifier: ClassifierFn = async ({ recentContext }) => {
      seenContext = recentContext;
      return { category: "out_of_scope", reason: "follow-up about celebrity" };
    };

    const result = await evaluateScopeGuard({
      messages: [
        userMsg("Tell me about Elon Musk"),
        assistantMsg(OUT_OF_SCOPE_MESSAGE),
        userMsg("When was he born?"),
      ],
      modelId: "qwen3.5:9b",
      classifier,
    });

    expect(result.category).toBe("out_of_scope");
    expect(seenContext).toEqual([
      { role: "user", text: "Tell me about Elon Musk" },
      { role: "assistant", text: OUT_OF_SCOPE_MESSAGE },
    ]);
  });

  test("falls back to ambiguous clarifying question when classifier throws or times out", async () => {
    const warnSpy = mock(() => {});
    const originalWarn = console.warn;
    console.warn = warnSpy;

    try {
      const thrown = await evaluateScopeGuard({
        messages: [userMsg("What is Docker?")],
        modelId: "qwen3.5:9b",
        classifier: async () => {
          throw new Error("Ollama timeout");
        },
      });

      expect(thrown).toEqual({
        category: "ambiguous",
        reason: "classifier failed or timed out",
        source: "fallback",
        replyText: DEFAULT_CLARIFICATION_MESSAGE,
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      console.warn = originalWarn;
    }
  });
});

describe("buildSystemPrompt scope layer", () => {
  test("instructs text-only answers for tech_question even in BUILD mode", () => {
    const prompt = buildSystemPrompt({ mode: "BUILD", scope: "tech_question" });
    expect(prompt).toContain("Do NOT create, edit, or run any files or commands");
    expect(prompt).not.toContain("## Tool Usage");
  });

  test("keeps BUILD tool prompt for project_task", () => {
    const prompt = buildSystemPrompt({ mode: "BUILD", scope: "project_task" });
    expect(prompt).toContain("## Tool Usage");
    expect(prompt).toContain("writeFile");
  });
});
