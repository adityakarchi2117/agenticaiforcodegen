import prettyMs from "pretty-ms";
import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import type { ActivityStep, ChangedFileEntry } from "../../lib/workspace-state";

type Props = {
  statusLabel: string;
  elapsedMs: number;
  steps: ActivityStep[];
  changedFiles: ChangedFileEntry[];
  contextUsage: { inputTokens: number; outputTokens: number; totalTokens: number } | null;
  width?: number | "100%";
  overlay?: boolean;
};

export function ActivityPanel({
  statusLabel,
  elapsedMs,
  steps,
  changedFiles,
  contextUsage,
  width = 30,
  overlay = false,
}: Props) {
  const { colors } = useTheme();

  return (
    <box
      flexDirection="column"
      width={width}
      flexShrink={0}
      backgroundColor={colors.dialogSurface}
      border={overlay ? undefined : ["left"]}
      borderColor={colors.thinkingBorder}
      paddingX={1}
      paddingY={overlay ? 0 : 1}
      gap={1}
      overflow="hidden"
    >
      <box flexDirection="column" overflow="hidden">
        <text attributes={TextAttributes.BOLD} fg={colors.info}>
          Agent Activity
        </text>
        <box flexDirection="row" justifyContent="space-between" width="100%">
          <text fg={statusLabel === "Error" ? colors.error : colors.primary}>
            {statusLabel}
          </text>
          {elapsedMs > 0 ? (
            <text attributes={TextAttributes.DIM}>
              {prettyMs(elapsedMs, { compact: true })}
            </text>
          ) : null}
        </box>
        <box height={1} />
        {steps.length === 0 ? (
          <text attributes={TextAttributes.DIM}>No tool steps yet</text>
        ) : (
          steps.slice(-10).map((step) => {
            const icon =
              step.status === "done" ? "✓" : step.status === "error" ? "✗" : "●";
            const iconColor =
              step.status === "done"
                ? colors.success
                : step.status === "error"
                  ? colors.error
                  : colors.primary;
            return (
              <box key={step.toolCallId} flexDirection="row" gap={1} height={1} overflow="hidden">
                <text fg={iconColor}>{icon}</text>
                <text attributes={step.status === "active" ? TextAttributes.BOLD : TextAttributes.DIM}>
                  {step.toolName}
                  {step.target ? ` ${step.target}` : ""}
                </text>
              </box>
            );
          })
        )}
      </box>

      <box
        flexDirection="column"
        border={["top"]}
        borderColor={colors.thinkingBorder}
        paddingTop={1}
        overflow="hidden"
      >
        <text attributes={TextAttributes.BOLD} fg={colors.info}>
          Files changed
        </text>
        <box height={1} />
        {changedFiles.length === 0 ? (
          <text attributes={TextAttributes.DIM}>No edits in session</text>
        ) : (
          changedFiles.slice(0, 8).map((file) => (
            <box
              key={file.path}
              flexDirection="row"
              justifyContent="space-between"
              width="100%"
              height={1}
              overflow="hidden"
            >
              <text attributes={TextAttributes.DIM}>{file.path}</text>
              <box flexDirection="row" gap={1} flexShrink={0}>
                <text fg={colors.success}>{`+${file.added}`}</text>
                <text fg={colors.error}>{`-${file.removed}`}</text>
              </box>
            </box>
          ))
        )}
      </box>

      {contextUsage ? (
        <box
          flexDirection="column"
          border={["top"]}
          borderColor={colors.thinkingBorder}
          paddingTop={1}
          flexShrink={0}
        >
          <text attributes={TextAttributes.BOLD} fg={colors.info}>
            Last turn tokens
          </text>
          <text attributes={TextAttributes.DIM}>
            {`${contextUsage.inputTokens} in · ${contextUsage.outputTokens} out`}
          </text>
        </box>
      ) : null}
    </box>
  );
}
