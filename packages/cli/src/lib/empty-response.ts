import type { UIMessage } from "ai";

export const EMPTY_RESPONSE_RETRY_PROMPT =
  "Continue and give the final answer or the next tool call.";

export const EMPTY_RESPONSE_ERROR_MESSAGE =
  "Model returned an empty response after retrying once. Try again or switch models.";

type MessageLike = Pick<UIMessage, "id" | "role" | "parts">;

export function isEmptyAssistantMessage(message: MessageLike): boolean {
  if (message.role !== "assistant") {
    return false;
  }

  let hasText = false;
  let hasToolCall = false;

  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim().length > 0) {
      hasText = true;
      break;
    }

    if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
      hasToolCall = true;
      break;
    }
  }

  return !hasText && !hasToolCall;
}

export type EmptyResponseFinishEvent = {
  message: MessageLike;
  isAbort: boolean;
  isDisconnect: boolean;
  isError: boolean;
};

export type EmptyResponseDecision =
  | { action: "none" }
  | { action: "retry"; prompt: string }
  | { action: "error"; message: string };

export type EmptyResponseRetryGuard = {
  handleFinish: (event: EmptyResponseFinishEvent) => EmptyResponseDecision;
  reset: () => void;
};

export function createEmptyResponseRetryGuard(): EmptyResponseRetryGuard {
  let hasRetried = false;
  let lastHandledMessageId: string | null = null;

  return {
    handleFinish(event) {
      if (event.isAbort || event.isDisconnect || event.isError) {
        return { action: "none" };
      }

      if (!isEmptyAssistantMessage(event.message)) {
        return { action: "none" };
      }

      if (lastHandledMessageId === event.message.id) {
        return { action: "none" };
      }

      lastHandledMessageId = event.message.id;

      if (!hasRetried) {
        hasRetried = true;
        return { action: "retry", prompt: EMPTY_RESPONSE_RETRY_PROMPT };
      }

      return { action: "error", message: EMPTY_RESPONSE_ERROR_MESSAGE };
    },
    reset() {
      hasRetried = false;
      lastHandledMessageId = null;
    },
  };
}
