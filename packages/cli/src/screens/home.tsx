import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { InferResponseType } from "hono/client";
import { Mode, SUPPORTED_CHAT_MODELS } from "@nightcode/shared";
import { Header } from "../components/header";
import { InputBar } from "../components/input-bar";
import { AgentsDialogContent, ModelsDialogContent } from "../components/dialogs";
import { ShortcutsDialogContent } from "../components/workspace";
import { useDialog } from "../providers/dialog";
import { useKeyboardLayer } from "../providers/keyboard-layer";
import { usePromptConfig } from "../providers/prompt-config";
import { useTheme } from "../providers/theme";
import { apiClient } from "../lib/api-client";
import { getWorkspaceId } from "../lib/workspace-env";

type SessionSummary = InferResponseType<(typeof apiClient.sessions)["$get"], 200>[number];

const EXAMPLE_PROMPTS = [
  { label: "Create file", prompt: "Create a Python file for DFS" },
  { label: "Fix bug", prompt: "Fix the error in hello.py" },
  { label: "Explain code", prompt: "Explain how this repository is structured" },
];

export function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const dialog = useDialog();
  const { isTopLayer } = useKeyboardLayer();
  const { mode, model, setMode, setModel } = usePromptConfig();
  const { colors } = useTheme();
  const [recentSessions, setRecentSessions] = useState<SessionSummary[]>([]);

  useEffect(() => {
    setRecentSessions([]);
    let ignore = false;
    const load = async () => {
      try {
        const res = await apiClient.sessions.$get({
          query: { limit: "5", workspace: getWorkspaceId() },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!ignore) setRecentSessions(data);
      } catch {
        // Leave recent sessions empty if offline or unauthenticated.
      }
    };
    void load();
    return () => {
      ignore = true;
    };
  }, [location.key]);

  const handleSubmit = useCallback(
    (text: string) => {
      navigate("/sessions/new", { state: { message: text, mode, model } });
    },
    [navigate, mode, model],
  );

  useKeyboard((key) => {
    if (!isTopLayer("base")) return;
    if ((key.ctrl && (key.name === "/" || key.name === "_")) || key.name === "f1") {
      key.preventDefault();
      dialog.open({
        title: "Keyboard Shortcuts",
        children: <ShortcutsDialogContent />,
      });
    }
  });

  const openModels = () => {
    dialog.open({
      title: "Select Model",
      children: (
        <ModelsDialogContent
          models={SUPPORTED_CHAT_MODELS.map((m) => m.id)}
          onSelectModel={setModel}
        />
      ),
    });
  };

  const openAgents = () => {
    dialog.open({
      title: "Select Agent",
      children: <AgentsDialogContent currentMode={mode} onSelectMode={setMode} />,
    });
  };

  return (
    <box
      alignItems="center"
      justifyContent="center"
      flexGrow={1}
      gap={1}
      position="relative"
      width="100%"
      height="100%"
      paddingX={2}
    >
      <Header />
      <text attributes={TextAttributes.DIM}>
        Local terminal coding workspace for planning, editing, and debugging.
      </text>

      <box width="100%" maxWidth={82} flexDirection="column" gap={1} paddingTop={1}>
        <InputBar onSubmit={handleSubmit} />

        <box flexDirection="row" justifyContent="space-between" width="100%" paddingX={1}>
          <box flexDirection="row" gap={2}>
            <box flexDirection="row" gap={1} onMouseDown={openAgents}>
              <text attributes={TextAttributes.BOLD} fg={mode === Mode.PLAN ? colors.planMode : colors.primary}>
                {mode}
              </text>
              <text attributes={TextAttributes.DIM}>(Tab)</text>
            </box>
            <box flexDirection="row" gap={1} onMouseDown={openModels}>
              <text fg={colors.info}>{model}</text>
              <text attributes={TextAttributes.DIM}>(/models)</text>
            </box>
          </box>
          <text attributes={TextAttributes.DIM}>Ctrl+/ shortcuts</text>
        </box>

        <box flexDirection="row" gap={1} flexWrap="wrap" paddingTop={1}>
          {EXAMPLE_PROMPTS.map((item) => (
            <box
              key={item.label}
              flexDirection="row"
              border={["top", "right", "bottom", "left"]}
              borderColor={colors.thinkingBorder}
              backgroundColor={colors.dialogSurface}
              paddingX={1}
              onMouseDown={() => handleSubmit(item.prompt)}
            >
              <text fg={colors.primary}>{`${item.label}: `}</text>
              <text attributes={TextAttributes.DIM}>{item.prompt}</text>
            </box>
          ))}
        </box>

        {recentSessions.length > 0 ? (
          <box
            flexDirection="column"
            width="100%"
            border={["top"]}
            borderColor={colors.thinkingBorder}
            paddingTop={1}
            gap={0}
          >
            <text attributes={TextAttributes.BOLD} fg={colors.info}>
              Recent sessions
            </text>
            {recentSessions.map((session) => (
              <box
                key={session.id}
                paddingX={1}
                height={1}
                overflow="hidden"
                onMouseDown={() => navigate(`/sessions/${session.id}`)}
              >
                <text attributes={TextAttributes.DIM}>{`› ${session.title}`}</text>
              </box>
            ))}
          </box>
        ) : null}
      </box>
    </box>
  );
}
