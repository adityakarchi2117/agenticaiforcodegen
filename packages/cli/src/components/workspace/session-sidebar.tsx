import { useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useNavigate } from "react-router";
import type { InferResponseType } from "hono/client";
import { apiClient } from "../../lib/api-client";
import { useTheme } from "../../providers/theme";
import type { ChangedFileEntry } from "../../lib/workspace-state";
import { getWorkspaceId } from "../../lib/workspace-env";

type SessionSummary = InferResponseType<(typeof apiClient.sessions)["$get"], 200>[number];

type Props = {
  currentSessionId: string;
  changedFiles: ChangedFileEntry[];
  width?: number | "100%";
  overlay?: boolean;
  onSelectSession?: (sessionId: string) => void;
};

export function SessionSidebar({
  currentSessionId,
  changedFiles,
  width = 28,
  overlay = false,
  onSelectSession,
}: Props) {
  const { colors } = useTheme();
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let ignore = false;

    const load = async () => {
      try {
        const res = await apiClient.sessions.$get({
          query: { limit: "12", workspace: getWorkspaceId() },
        });
        if (!res.ok) {
          throw new Error("Failed to load sessions");
        }
        const data = await res.json();
        if (!ignore) {
          setSessions(data);
          setLoadFailed(false);
          setLoading(false);
        }
      } catch {
        if (!ignore) {
          setLoadFailed(true);
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      ignore = true;
    };
  }, [currentSessionId]);

  const handleOpen = (sessionId: string) => {
    if (onSelectSession) {
      onSelectSession(sessionId);
    }
    if (sessionId !== currentSessionId) {
      navigate(`/sessions/${sessionId}`);
    }
  };

  return (
    <box
      flexDirection="column"
      width={width}
      height={overlay ? 16 : undefined}
      flexShrink={0}
      backgroundColor={colors.dialogSurface}
      border={overlay ? undefined : ["right"]}
      borderColor={colors.thinkingBorder}
      paddingX={1}
      paddingY={overlay ? 0 : 1}
      gap={1}
      overflow="hidden"
    >
      <box flexDirection="column" flexGrow={1} overflow="hidden">
        <text attributes={TextAttributes.BOLD} fg={colors.info}>
          Recent · /sessions
        </text>
        <box height={1} />
        <scrollbox flexGrow={1}>
          {loading ? (
            <text attributes={TextAttributes.DIM}>Loading…</text>
          ) : loadFailed ? (
            <text fg={colors.error}>Unavailable</text>
          ) : sessions.length === 0 ? (
            <text attributes={TextAttributes.DIM}>No sessions yet</text>
          ) : (
            sessions.map((session) => {
              const isCurrent = session.id === currentSessionId;
              return (
                <box
                  key={session.id}
                  flexDirection="row"
                  paddingX={1}
                  height={1}
                  overflow="hidden"
                  backgroundColor={isCurrent ? colors.surface : undefined}
                  onMouseDown={() => handleOpen(session.id)}
                >
                  <text
                    selectable={false}
                    fg={isCurrent ? colors.primary : undefined}
                    attributes={isCurrent ? TextAttributes.BOLD : TextAttributes.DIM}
                  >
                    {isCurrent ? "› " : "  "}
                    {session.title}
                  </text>
                </box>
              );
            })
          )}
        </scrollbox>
      </box>

      <box
        flexDirection="column"
        border={["top"]}
        borderColor={colors.thinkingBorder}
        paddingTop={1}
        flexShrink={0}
        overflow="hidden"
      >
        <text attributes={TextAttributes.BOLD} fg={colors.info}>
          Changed files
        </text>
        <box height={1} />
        {changedFiles.length === 0 ? (
          <text attributes={TextAttributes.DIM}>None yet</text>
        ) : (
          changedFiles.slice(0, 8).map((file) => (
            <box key={file.path} flexDirection="row" gap={1} height={1} overflow="hidden">
              <text fg={file.status === "A" ? colors.success : colors.primary}>
                {file.status}
              </text>
              <text attributes={TextAttributes.DIM}>{file.path}</text>
            </box>
          ))
        )}
      </box>
    </box>
  );
}
