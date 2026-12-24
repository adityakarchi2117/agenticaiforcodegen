import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat as useAiChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  type InferUITools,
  lastAssistantMessageIsCompleteWithToolCalls,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";
import { type ModeType, type SupportedChatModelId, type ToolContracts } from "@nightcode/shared";
import { apiClient, authenticatedFetch } from "../lib/api-client";
import { executeLocalTool } from "../lib/local-tools";
import { createEmptyResponseRetryGuard } from "../lib/empty-response";
import { requiresBuildApproval } from "../lib/workspace-state";
import type { PendingApproval } from "../components/workspace";

export type ChatMessageMetadata = {
  mode?: ModeType;
  model?: SupportedChatModelId | string;
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type ChatTools = {
  [Name in keyof InferUITools<ToolContracts>]: {
    input: InferUITools<ToolContracts>[Name]["input"];
    output: unknown;
  };
};

export type Message = UIMessage<ChatMessageMetadata, never, ChatTools>;

type QueuedApproval = PendingApproval & {
  mode: ModeType;
};

export function useChat(sessionId: string, initialMessages: Message[]) {
  const [emptyResponseError, setEmptyResponseError] = useState<Error | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<QueuedApproval[]>([]);
  const [toolDurations, setToolDurations] = useState<Record<string, number>>({});
  const [elapsedMs, setElapsedMs] = useState(0);
  const [runningTools, setRunningTools] = useState(0);

  const retryGuardRef = useRef(createEmptyResponseRetryGuard());
  const toolController = useRef(new AbortController());
  const abortedRef = useRef(false);
  const allowedToolsForSessionRef = useRef<Set<string>>(new Set());
  const runStartRef = useRef<number | null>(null);
  const lastSubmitConfigRef = useRef<{ mode: ModeType; model: SupportedChatModelId } | null>(null);
  const sendMessageRef = useRef<
    | ((message: {
        text: string;
        metadata: { mode: ModeType; model: SupportedChatModelId | string };
      }) => Promise<void>)
    | null
  >(null);
  const addToolOutputRef = useRef<typeof chat.addToolOutput | null>(null);
  const pendingApprovalsRef = useRef<QueuedApproval[]>([]);

  const transport = useMemo(() => {
    return new DefaultChatTransport<Message>({
      api: apiClient.chat.$url().toString(),
      fetch: authenticatedFetch,
      prepareSendMessagesRequest({ messages }) {
        const message = messages[messages.length - 1];
        if (!message) throw new Error("No message to send");

        // Keep follow-ups bound to the local selection, including after a tool call.
        const config = lastSubmitConfigRef.current;
        if (!config || abortedRef.current) throw new Error("No active request");
        const previousMessage = messages[messages.length - 2];
        const requestMessages =
          message.role === "assistant" && previousMessage?.role === "user"
            ? [previousMessage, message]
            : [message];

        return {
          body: {
            id: sessionId,
            messages: requestMessages,
            ...config,
          },
        };
      },
    });
  }, [sessionId]);

  const runTool = useCallback(
    (toolCallId: string, toolName: string, input: unknown, mode: ModeType) => {
      const startedAt = Date.now();
      setRunningTools((count) => count + 1);

      void executeLocalTool(toolName, input, mode, toolController.current.signal, sessionId)
        .then((output) => {
          setToolDurations((prev) => ({ ...prev, [toolCallId]: Date.now() - startedAt }));
          return addToolOutputRef.current?.({
            tool: toolName as keyof ChatTools,
            toolCallId,
            output,
          });
        })
        .catch((error) => {
          setToolDurations((prev) => ({ ...prev, [toolCallId]: Date.now() - startedAt }));
          return addToolOutputRef.current?.({
            tool: toolName as keyof ChatTools,
            toolCallId,
            state: "output-error",
            errorText: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => setRunningTools((count) => count - 1));
    },
    [sessionId],
  );

  const chat = useAiChat<Message>({
    id: sessionId,
    messages: initialMessages,
    transport,
    onToolCall({ toolCall }) {
      if (abortedRef.current) return;
      const mode = lastSubmitConfigRef.current?.mode ?? "PLAN";

      if (
        requiresBuildApproval(toolCall.toolName, mode) &&
        !allowedToolsForSessionRef.current.has(toolCall.toolName)
      ) {
        pendingApprovalsRef.current = [
          ...pendingApprovalsRef.current,
          {
            toolCallId: toolCall.toolCallId,
            toolName: toolCall.toolName,
            input: toolCall.input,
            mode,
          },
        ];
        setPendingApprovals(pendingApprovalsRef.current);
        return;
      }

      runTool(toolCall.toolCallId, toolCall.toolName, toolCall.input, mode);
    },
    onFinish({ message, isAbort, isDisconnect, isError }) {
      const decision = retryGuardRef.current.handleFinish({
        message,
        isAbort: isAbort || abortedRef.current,
        isDisconnect,
        isError,
      });

      if (decision.action === "retry") {
        const config = lastSubmitConfigRef.current;
        if (!config) {
          setEmptyResponseError(
            new Error("Model returned an empty response and could not determine retry config."),
          );
          return;
        }

        queueMicrotask(() => {
          if (abortedRef.current || lastSubmitConfigRef.current !== config) return;
          void sendMessageRef.current?.({
            text: decision.prompt,
            metadata: config,
          });
        });
        return;
      }

      if (decision.action === "error") {
        setEmptyResponseError(new Error(decision.message));
      }
    },
    sendAutomaticallyWhen: (event) =>
      !abortedRef.current && lastAssistantMessageIsCompleteWithToolCalls(event),
  });

  sendMessageRef.current = chat.sendMessage;
  addToolOutputRef.current = chat.addToolOutput;

  // Live elapsed timer while a request is submitted/streaming or awaiting approval.
  const isActive =
    chat.status === "submitted" ||
    chat.status === "streaming" ||
    runningTools > 0 ||
    pendingApprovals.length > 0;

  useEffect(() => {
    if (!isActive) {
      if (runStartRef.current !== null) {
        setElapsedMs(Date.now() - runStartRef.current);
        runStartRef.current = null;
      }
      return;
    }

    if (runStartRef.current === null) {
      runStartRef.current = Date.now();
      setElapsedMs(0);
    }

    const timer = setInterval(() => {
      if (runStartRef.current !== null) {
        setElapsedMs(Date.now() - runStartRef.current);
      }
    }, 250);

    return () => clearInterval(timer);
  }, [isActive]);

  const resolveCurrentApproval = useCallback(
    (action: "allow_once" | "allow_session" | "reject") => {
      const current = pendingApprovalsRef.current[0];
      // Only act on the card that is currently displayed, once per render.
      if (!current || current !== pendingApprovals[0] || abortedRef.current) return;
      pendingApprovalsRef.current = pendingApprovalsRef.current.slice(1);
      setPendingApprovals(pendingApprovalsRef.current);

      if (action === "reject") {
        void addToolOutputRef.current?.({
          tool: current.toolName as keyof ChatTools,
          toolCallId: current.toolCallId,
          state: "output-error",
          errorText: "User rejected this action",
        });
        return;
      }

      if (action === "allow_session") {
        allowedToolsForSessionRef.current.add(current.toolName);
      }

      runTool(current.toolCallId, current.toolName, current.input, current.mode);
    },
    [runTool, pendingApprovals],
  );

  const approveOnce = useCallback(
    () => resolveCurrentApproval("allow_once"),
    [resolveCurrentApproval],
  );
  const approveForSession = useCallback(
    () => resolveCurrentApproval("allow_session"),
    [resolveCurrentApproval],
  );
  const rejectApproval = useCallback(
    () => resolveCurrentApproval("reject"),
    [resolveCurrentApproval],
  );

  const stop = useCallback(() => {
    abortedRef.current = true;
    toolController.current.abort();
    const queued = pendingApprovalsRef.current;
    if (queued.length > 0) {
      pendingApprovalsRef.current = [];
      setPendingApprovals([]);
      for (const item of queued) {
        void addToolOutputRef.current?.({
          tool: item.toolName as keyof ChatTools,
          toolCallId: item.toolCallId,
          state: "output-error",
          errorText: "User rejected this action",
        });
      }
    }
    return chat.stop();
  }, [chat.stop]);

  const submit = useCallback(
    (params: { userText: string; mode: ModeType; model: SupportedChatModelId }) => {
      toolController.current = new AbortController();
      abortedRef.current = false;
      retryGuardRef.current.reset();
      lastSubmitConfigRef.current = { mode: params.mode, model: params.model };
      runStartRef.current = Date.now();
      setElapsedMs(0);
      setEmptyResponseError(null);

      return chat.sendMessage({
        text: params.userText,
        metadata: {
          mode: params.mode,
          model: params.model,
        },
      });
    },
    [chat.sendMessage],
  );

  const pendingApproval: PendingApproval | null = pendingApprovals[0]
    ? {
        toolCallId: pendingApprovals[0].toolCallId,
        toolName: pendingApprovals[0].toolName,
        input: pendingApprovals[0].input,
      }
    : null;

  return {
    messages: chat.messages,
    status: chat.status,
    isBusy: isActive,
    hasRunningTool: runningTools > 0,
    error: chat.error ?? emptyResponseError,
    elapsedMs,
    toolDurations,
    pendingApproval,
    approveOnce,
    approveForSession,
    rejectApproval,
    submit,
    abort: stop,
    interrupt: stop,
  };
}
