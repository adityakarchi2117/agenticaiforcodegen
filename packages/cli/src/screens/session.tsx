import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { type ModeType, type SupportedChatModelId } from "@nightcode/shared";
import type { InferResponseType } from "hono/client";
import { SessionShell } from "../components/session-shell";
import { InputBar } from "../components/input-bar";
import {
  UserMessage,
  BotMessage,
  ErrorMessage,
} from "../components/messages";
import {
  ActivityPanel,
  ApprovalCard,
  SessionSidebar,
  ShortcutsDialogContent,
  StatusFooter,
  TopBar,
} from "../components/workspace";
import { useToast } from "../providers/toast";
import { useDialog } from "../providers/dialog";
import { useChat } from "../hooks/use-chat";
import { usePromptConfig } from "../providers/prompt-config";
import type { Message } from "../hooks/use-chat";
import { apiClient } from "../lib/api-client";
import { getErrorMessage } from "../lib/http-errors";
import { useKeyboardLayer } from "../providers/keyboard-layer";
import {
  deriveChangedFiles,
  deriveTurnActivity,
  getLastContextUsage,
  getLayoutMode,
} from "../lib/workspace-state";
import {
  getProjectDirName,
  probeOllamaStatus,
  readGitBranch,
  type OllamaStatus,
} from "../lib/workspace-env";

type SessionData = InferResponseType<(typeof apiClient.sessions)[":id"]["$get"], 200>;

const sessionLocationSchema = z.object({
  session: z.custom<SessionData>((val) => val != null && typeof val === "object" && "id" in val),
  initialPrompt: z
    .object({
      message: z.string(),
      mode: z.custom<ModeType>(),
      model: z.custom<SupportedChatModelId>(),
    })
    .optional(),
});

function ChatMessage({
  msg,
  toolDurations,
  expandedToolIds,
  onToggleTool,
}: {
  msg: Message;
  toolDurations: Record<string, number>;
  expandedToolIds: Set<string>;
  onToggleTool: (toolCallId: string) => void;
}) {
  if (msg.role === "user") {
    const text = msg.parts
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");

    return <UserMessage message={text} mode={msg.metadata?.mode ?? "BUILD"} />;
  }

  return (
    <BotMessage
      parts={msg.parts}
      model={msg.metadata?.model ?? "unknown"}
      mode={msg.metadata?.mode ?? "BUILD"}
      durationMs={msg.metadata?.durationMs}
      streaming={false}
      toolDurations={toolDurations}
      expandedToolIds={expandedToolIds}
      onToggleTool={onToggleTool}
    />
  );
}

function SessionChat({
  session,
  initialPrompt,
}: {
  session: SessionData;
  initialPrompt?: { message: string; mode: ModeType; model: SupportedChatModelId };
}) {
  const [initialMessages] = useState(() =>
    (session.messages as unknown as Message[]).map((message, index) =>
      message.id ? message : { ...message, id: `legacy-${index}` },
    ),
  );
  const { mode, model } = usePromptConfig();
  const { isTopLayer, push, pop } = useKeyboardLayer();
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
  const layoutMode = getLayoutMode(dimensions.width, dimensions.height);

  const {
    messages,
    status,
    isBusy,
    hasRunningTool,
    submit,
    abort,
    interrupt,
    error,
    elapsedMs,
    toolDurations,
    pendingApproval,
    approveOnce,
    approveForSession,
    rejectApproval,
  } = useChat(session.id, initialMessages);

  const hasSubmittedInitialPromptRef = useRef(false);
  const [gitBranch, setGitBranch] = useState<string | null>(null);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus>("checking");
  const [leftOpenOverride, setLeftOpenOverride] = useState<boolean | null>(null);
  const [rightOpenOverride, setRightOpenOverride] = useState<boolean | null>(null);
  const [expandedToolIds, setExpandedToolIds] = useState<Set<string>>(() => new Set());
  const projectDir = useMemo(() => getProjectDirName(), []);

  const showLeftSidebar =
    layoutMode !== "narrow" && (leftOpenOverride ?? true);
  const showRightPanel =
    layoutMode !== "narrow" &&
    (rightOpenOverride ?? layoutMode === "wide");

  const changedFiles = useMemo(() => deriveChangedFiles(messages), [messages]);
  const turnSteps = useMemo(() => deriveTurnActivity(messages), [messages]);
  const contextUsage = useMemo(() => getLastContextUsage(messages), [messages]);

  const statusLabel = pendingApproval
    ? "Awaiting approval"
    : hasRunningTool
      ? "Running tool"
      : status === "submitted" || status === "streaming"
        ? "Thinking"
        : error
          ? "Error"
          : "Ready";

  const toggleTool = useCallback((toolCallId: string) => {
    setExpandedToolIds((prev) => {
      const next = new Set(prev);
      if (next.has(toolCallId)) {
        next.delete(toolCallId);
      } else {
        next.add(toolCallId);
      }
      return next;
    });
  }, []);

  const toggleAllTools = useCallback(() => {
    const allIds: string[] = [];
    for (const msg of messages) {
      if (msg.role !== "assistant") continue;
      for (const part of msg.parts) {
        if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
          allIds.push((part as { toolCallId: string }).toolCallId);
        }
      }
    }
    if (allIds.length === 0) return;

    setExpandedToolIds((prev) => {
      const allExpanded = allIds.every((id) => prev.has(id));
      return allExpanded ? new Set() : new Set(allIds);
    });
  }, [messages]);

  // Read real git branch once on mount.
  useEffect(() => {
    let ignore = false;
    void readGitBranch().then((branch) => {
      if (!ignore) setGitBranch(branch);
    });
    return () => {
      ignore = true;
    };
  }, []);

  // Poll Ollama health status periodically.
  useEffect(() => {
    let ignore = false;
    const check = async () => {
      const result = await probeOllamaStatus();
      if (!ignore) setOllamaStatus(result);
    };

    void check();
    const timer = setInterval(() => {
      void check();
    }, 15_000);

    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, []);

  // Push/pop approval keyboard layer so Y/A/N/Esc target ApprovalCard before base.
  const hasPendingApproval = pendingApproval != null;
  useEffect(() => {
    if (!hasPendingApproval) {
      pop("approval");
      return;
    }

    push("approval", () => {
      rejectApproval();
      return true;
    });

    return () => pop("approval");
  }, [hasPendingApproval, push, pop, rejectApproval]);

  // Stop the pending reply when the user leaves this session.
  useEffect(() => {
    return () => {
      void abort();
    };
  }, [abort]);

  useKeyboard((key) => {
    if (
      key.name === "escape" &&
      isTopLayer("base") &&
      (hasRunningTool || status === "submitted" || status === "streaming")
    ) {
      key.preventDefault();
      interrupt();
      return;
    }

    if (!isTopLayer("base")) return;

    if (key.ctrl && key.name === "b") {
      key.preventDefault();
      if (layoutMode === "narrow") {
        dialog.open({
          title: "Sessions & Files",
          children: (
            <SessionSidebar
              currentSessionId={session.id}
              changedFiles={changedFiles}
              width="100%"
              overlay
              onSelectSession={() => dialog.close()}
            />
          ),
        });
      } else {
        setLeftOpenOverride((prev) => !(prev ?? true));
      }
      return;
    }

    if (key.ctrl && key.name === "r") {
      key.preventDefault();
      if (layoutMode === "narrow") {
        dialog.open({
          title: "Agent Activity",
          children: (
            <ActivityPanel
              statusLabel={statusLabel}
              elapsedMs={elapsedMs}
              steps={turnSteps}
              changedFiles={changedFiles}
              contextUsage={contextUsage}
              width="100%"
              overlay
            />
          ),
        });
      } else {
        setRightOpenOverride((prev) => !(prev ?? layoutMode === "wide"));
      }
      return;
    }

    if (key.ctrl && key.name === "o") {
      key.preventDefault();
      toggleAllTools();
      return;
    }

    if ((key.ctrl && (key.name === "/" || key.name === "_")) || key.name === "f1") {
      key.preventDefault();
      dialog.open({
        title: "Keyboard Shortcuts",
        children: <ShortcutsDialogContent />,
      });
    }
  });

  useEffect(() => {
    if (!initialPrompt || hasSubmittedInitialPromptRef.current) return;
    hasSubmittedInitialPromptRef.current = true;
    void submit({
      userText: initialPrompt.message,
      mode: initialPrompt.mode,
      model: initialPrompt.model,
    });
  }, [initialPrompt, submit]);

  return (
    <box flexDirection="column" width="100%" height="100%" overflow="hidden">
      <TopBar
        projectDir={projectDir}
        gitBranch={gitBranch}
        model={model}
        mode={mode}
        ollamaStatus={ollamaStatus}
        layoutMode={layoutMode}
        terminalWidth={dimensions.width}
      />

      <box flexDirection="row" flexGrow={1} width="100%" overflow="hidden">
        {showLeftSidebar ? (
          <SessionSidebar
            currentSessionId={session.id}
            changedFiles={changedFiles}
            width={layoutMode === "wide" ? 28 : 24}
          />
        ) : null}

        <box
          flexDirection="column"
          flexGrow={1}
          flexShrink={1}
          height="100%"
          paddingX={1}
          paddingTop={1}
          gap={1}
          overflow="hidden"
        >
          <scrollbox flexGrow={1} width="100%" stickyScroll stickyStart="bottom">
            <box flexDirection="column" gap={1} width="100%">
              {messages.map((msg) => (
                <ChatMessage
                  key={msg.id}
                  msg={msg}
                  toolDurations={toolDurations}
                  expandedToolIds={expandedToolIds}
                  onToggleTool={toggleTool}
                />
              ))}
              {pendingApproval ? (
                <box paddingX={1} width="100%">
                  <ApprovalCard
                    key={pendingApproval.toolCallId}
                    approval={pendingApproval}
                    onAllowOnce={approveOnce}
                    onAllowSession={approveForSession}
                    onReject={rejectApproval}
                  />
                </box>
              ) : null}
              {error ? <ErrorMessage message={error.message} /> : null}
            </box>
          </scrollbox>

          <box flexShrink={0} width="100%">
            <InputBar
              onSubmit={(text) => submit({ userText: text, mode, model })}
              disabled={isBusy}
              loading={isBusy}
              elapsedMs={elapsedMs}
              interruptible={hasRunningTool || status === "submitted" || status === "streaming"}
              sessionId={session.id}
            />
          </box>
        </box>

        {showRightPanel ? (
          <ActivityPanel
            statusLabel={statusLabel}
            elapsedMs={elapsedMs}
            steps={turnSteps}
            changedFiles={changedFiles}
            contextUsage={contextUsage}
            width={layoutMode === "wide" ? 30 : 26}
          />
        ) : null}
      </box>

      <StatusFooter
        statusLabel={statusLabel}
        mode={mode}
        model={model}
        narrow={layoutMode === "narrow"}
        hasError={error != null}
        isBusy={isBusy}
      />
    </box>
  );
}

export function Session() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const prefetched = useMemo(() => {
    const parsed = sessionLocationSchema.safeParse(location.state);
    return parsed.success && parsed.data.session.id === id ? parsed.data : null;
  }, [location.state, id]);

  const [session, setSession] = useState<SessionData | null>(prefetched?.session ?? null);

  useEffect(() => {
    // Skip fetch if session was passed via location state
    if (prefetched?.session) return;

    setSession(null);

    if (!id) return;

    let ignore = false;
    const fetchSession = async () => {
      try {
        const res = await apiClient.sessions[":id"].$get({
          param: { id },
        });
        if (ignore) return;
        if (!res.ok) throw new Error(await getErrorMessage(res));
        const resolved = await res.json();
        if (!ignore) setSession(resolved);
      } catch (err) {
        if (ignore) return;
        toast.show({
          variant: "error",
          message: err instanceof Error ? err.message : "Failed to load session",
        });
        navigate("/", { replace: true });
      }
    };

    fetchSession();
    return () => {
      ignore = true;
    };
  }, [id, prefetched, toast, navigate]);

  const activeSession = prefetched?.session ?? session;
  if (!activeSession || activeSession.id !== id) {
    return <SessionShell onSubmit={() => {}} inputDisabled loading />;
  }

  return (
    <SessionChat
      key={activeSession.id}
      session={activeSession}
      initialPrompt={prefetched?.initialPrompt}
    />
  );
}
