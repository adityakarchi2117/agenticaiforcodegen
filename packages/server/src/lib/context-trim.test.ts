import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { trimMessagesForContext } from "./context-trim";

function makeToolTurn(id: string, payload: string): ModelMessage[] {
  return [
    { role: "user", content: `run ${id}` },
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: `call-${id}`,
          toolName: "readFile",
          input: { path: `${id}.ts` },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: `call-${id}`,
          toolName: "readFile",
          output: { type: "text", value: payload },
        },
      ],
    },
    { role: "assistant", content: `done ${id}` },
  ];
}

describe("trimMessagesForContext", () => {
  test("returns original messages unchanged when within budget", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ];
    const trimmed = trimMessagesForContext({
      messages,
      systemPrompt: "sys",
      contextWindow: 16384,
    });
    expect(trimmed).toBe(messages);
  });

  test("drops oldest complete turns while keeping tool call/result pairs intact", () => {
    const messages: ModelMessage[] = [
      ...makeToolTurn("1", "a".repeat(4000)),
      ...makeToolTurn("2", "b".repeat(4000)),
      ...makeToolTurn("3", "c".repeat(1000)),
    ];

    const trimmed = trimMessagesForContext({
      messages,
      systemPrompt: "system prompt",
      contextWindow: 3000,
      reserveTokens: 1000,
    });

    // Oldest turn ("run 1") dropped; turns 2 and 3 fit together and stay complete.
    expect(trimmed[0]).toEqual({ role: "user", content: "run 2" });
    expect(trimmed).toHaveLength(8);

    // Tool call and tool result IDs remain balanced for both kept turns.
    for (const offset of [0, 4]) {
      const assistant = trimmed[offset + 1] as Extract<ModelMessage, { role: "assistant" }>;
      const tool = trimmed[offset + 2] as Extract<ModelMessage, { role: "tool" }>;
      expect(Array.isArray(assistant.content) && assistant.content[0]?.type).toBe("tool-call");
      expect(Array.isArray(tool.content) && tool.content[0]?.type).toBe("tool-result");
    }
  });

  test("always keeps the latest turn even when it exceeds budget on its own", () => {
    const messages: ModelMessage[] = [
      ...makeToolTurn("1", "a".repeat(1000)),
      ...makeToolTurn("2", "b".repeat(20000)),
    ];

    const trimmed = trimMessagesForContext({
      messages,
      systemPrompt: "system prompt",
      contextWindow: 2048,
      reserveTokens: 1024,
    });

    expect(trimmed[0]).toEqual({ role: "user", content: "run 2" });
    expect(trimmed).toHaveLength(4);
  });

  test("accounts for system prompt length in budget", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "old " + "x".repeat(500) },
      { role: "assistant", content: "old reply" },
      { role: "user", content: "latest" },
    ];

    const trimmed = trimMessagesForContext({
      messages,
      systemPrompt: "s".repeat(5000),
      contextWindow: 2000,
      reserveTokens: 500,
    });

    expect(trimmed).toEqual([{ role: "user", content: "latest" }]);
  });
});
