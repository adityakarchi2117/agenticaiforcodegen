import { describe, expect, test } from "bun:test";
import {
  EMPTY_RESPONSE_ERROR_MESSAGE,
  EMPTY_RESPONSE_RETRY_PROMPT,
  createEmptyResponseRetryGuard,
  isEmptyAssistantMessage,
} from "./empty-response";

describe("isEmptyAssistantMessage", () => {
  test("treats assistant message with no text and no tool calls as empty", () => {
    expect(isEmptyAssistantMessage({ id: "a1", role: "assistant", parts: [] })).toBe(true);
    expect(
      isEmptyAssistantMessage({
        id: "a2",
        role: "assistant",
        parts: [{ type: "step-start" }],
      }),
    ).toBe(true);
    expect(
      isEmptyAssistantMessage({
        id: "a3",
        role: "assistant",
        parts: [{ type: "text", text: "   \n " }],
      }),
    ).toBe(true);
    expect(
      isEmptyAssistantMessage({
        id: "a4",
        role: "assistant",
        parts: [{ type: "reasoning", text: "thinking only" }],
      }),
    ).toBe(true);
  });

  test("treats non-empty text, tool calls, and non-assistant messages as non-empty", () => {
    expect(
      isEmptyAssistantMessage({
        id: "a5",
        role: "assistant",
        parts: [{ type: "text", text: "hello" }],
      }),
    ).toBe(false);
    expect(
      isEmptyAssistantMessage({
        id: "a6",
        role: "assistant",
        parts: [
          {
            type: "tool-readFile",
            toolCallId: "tc1",
            state: "input-available",
            input: { path: "a.ts" },
          } as never,
        ],
      }),
    ).toBe(false);
    expect(isEmptyAssistantMessage({ id: "u1", role: "user", parts: [] })).toBe(false);
  });
});

describe("createEmptyResponseRetryGuard", () => {
  test("retries once on empty response, then returns an error and never loops", () => {
    const guard = createEmptyResponseRetryGuard();

    const first = guard.handleFinish({
      message: { id: "m1", role: "assistant", parts: [] },
      isAbort: false,
      isDisconnect: false,
      isError: false,
    });
    expect(first).toEqual({ action: "retry", prompt: EMPTY_RESPONSE_RETRY_PROMPT });

    // Same message ID repeated (e.g. StrictMode / duplicate callback) is ignored.
    const duplicate = guard.handleFinish({
      message: { id: "m1", role: "assistant", parts: [] },
      isAbort: false,
      isDisconnect: false,
      isError: false,
    });
    expect(duplicate).toEqual({ action: "none" });

    // Second empty assistant message fails visibly instead of retrying again.
    const second = guard.handleFinish({
      message: { id: "m2", role: "assistant", parts: [{ type: "step-start" }] },
      isAbort: false,
      isDisconnect: false,
      isError: false,
    });
    expect(second).toEqual({ action: "error", message: EMPTY_RESPONSE_ERROR_MESSAGE });

    // Third empty message never retries either.
    const third = guard.handleFinish({
      message: { id: "m3", role: "assistant", parts: [] },
      isAbort: false,
      isDisconnect: false,
      isError: false,
    });
    expect(third).toEqual({ action: "error", message: EMPTY_RESPONSE_ERROR_MESSAGE });

    // Reset on next explicit user submit allows one retry again.
    guard.reset();
    const afterReset = guard.handleFinish({
      message: { id: "m4", role: "assistant", parts: [] },
      isAbort: false,
      isDisconnect: false,
      isError: false,
    });
    expect(afterReset).toEqual({ action: "retry", prompt: EMPTY_RESPONSE_RETRY_PROMPT });
  });

  test("does not retry on abort, disconnect, or error", () => {
    const guard = createEmptyResponseRetryGuard();

    expect(
      guard.handleFinish({
        message: { id: "m1", role: "assistant", parts: [] },
        isAbort: true,
        isDisconnect: false,
        isError: false,
      }),
    ).toEqual({ action: "none" });

    expect(
      guard.handleFinish({
        message: { id: "m2", role: "assistant", parts: [] },
        isAbort: false,
        isDisconnect: true,
        isError: false,
      }),
    ).toEqual({ action: "none" });

    expect(
      guard.handleFinish({
        message: { id: "m3", role: "assistant", parts: [] },
        isAbort: false,
        isDisconnect: false,
        isError: true,
      }),
    ).toEqual({ action: "none" });
  });
});
