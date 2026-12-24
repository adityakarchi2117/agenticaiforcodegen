import prettyMs from "pretty-ms";
import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import { formatToolOutputPreview, formatToolTarget } from "../../lib/workspace-state";

type Props = {
  toolCallId: string;
  toolName: string;
  input: unknown;
  output?: unknown;
  state: string;
  errorText?: string;
  durationMs?: number;
  expanded: boolean;
  onToggle: () => void;
};

function formatToolLabel(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

export function ToolCard({
  toolName,
  input,
  output,
  state,
  errorText,
  durationMs,
  expanded,
  onToggle,
}: Props) {
  const { colors } = useTheme();
  const isDone = state === "output-available";
  const isDenied = state === "output-denied";
  const bashFailed =
    toolName === "bash" &&
    isDone &&
    typeof (output as { exitCode?: unknown } | undefined)?.exitCode === "number" &&
    (output as { exitCode: number }).exitCode !== 0;
  const isError = state === "output-error" || isDenied || bashFailed;
  const isRunning = !isDone && !isError;
  const target = formatToolTarget(toolName, input);

  const preview = isDone
    ? formatToolOutputPreview(toolName, output, expanded ? 40 : 2)
    : { lines: [], truncatedCount: 0 };

  const statusIcon = isError ? "✗" : isDone ? "✓" : "●";
  const statusColor = isError ? colors.error : isDone ? colors.success : colors.primary;

  return (
    <box
      flexDirection="column"
      width="100%"
      border={["top", "right", "bottom", "left"]}
      borderColor={isError ? colors.error : colors.thinkingBorder}
      backgroundColor={colors.dialogSurface}
      paddingX={1}
      overflow="hidden"
    >
      <box
        flexDirection="row"
        justifyContent="space-between"
        width="100%"
        onMouseDown={onToggle}
      >
        <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
          <text fg={statusColor}>{statusIcon}</text>
          <text attributes={TextAttributes.BOLD} fg={colors.info}>
            {formatToolLabel(toolName)}
          </text>
          {target ? <text attributes={TextAttributes.DIM}>{target}</text> : null}
        </box>
        <box flexDirection="row" gap={1} flexShrink={0}>
          {durationMs != null ? (
            <text attributes={TextAttributes.DIM}>
              {prettyMs(durationMs, { compact: true })}
            </text>
          ) : isRunning ? (
            <text attributes={TextAttributes.DIM}>running…</text>
          ) : null}
          <text attributes={TextAttributes.DIM}>{expanded ? "▾" : "▸"}</text>
        </box>
      </box>

      {isError && (errorText || isDenied) ? (
        <box paddingLeft={2} paddingTop={0}>
          <text fg={colors.error}>{errorText ?? "Action denied"}</text>
        </box>
      ) : null}

      {isDone && (expanded || preview.lines.length > 0) ? (
        <box flexDirection="column" paddingLeft={2} overflow="hidden">
          {preview.lines.map((line, index) => (
            <text key={`out-${index}`} attributes={TextAttributes.DIM}>
              {line}
            </text>
          ))}
          {preview.truncatedCount > 0 ? (
            <text attributes={TextAttributes.DIM}>
              {`… ${preview.truncatedCount} more lines`}
            </text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}
