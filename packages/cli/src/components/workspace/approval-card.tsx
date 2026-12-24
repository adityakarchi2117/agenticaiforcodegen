import { localShellAllowed } from "../../lib/shell-sandbox";
import { TextAttributes } from "@opentui/core";
import { useState } from "react";
import { useKeyboard } from "@opentui/react";
import { useTheme } from "../../providers/theme";
import { useKeyboardLayer } from "../../providers/keyboard-layer";
import { buildDiffLines, formatToolTarget } from "../../lib/workspace-state";
import { DiffView } from "./diff-view";

export type PendingApproval = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

type Props = {
  approval: PendingApproval;
  onAllowOnce: () => void;
  onAllowSession: () => void;
  onReject: () => void;
};

export function ApprovalCard({
  approval,
  onAllowOnce,
  onAllowSession,
  onReject,
}: Props) {
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();
  const [expanded, setExpanded] = useState(false);

  useKeyboard((key) => {
    if (!isTopLayer("approval") || key.ctrl || key.meta || key.super || key.option || key.hyper || key.repeated) return;

    if (key.name === "v") {
      key.preventDefault();
      setExpanded((value) => !value);
    } else if (key.name === "return" || key.name === "enter" || key.name === "y") {
      key.preventDefault();
      onAllowOnce();
    } else if (key.name === "a") {
      key.preventDefault();
      onAllowSession();
    } else if (key.name === "n" || key.name === "escape") {
      key.preventDefault();
      onReject();
    }
  });

  const target = formatToolTarget(approval.toolName, approval.input);
  const diff = buildDiffLines(approval.toolName, approval.input, expanded ? Infinity : 10);

  return (
    <box
      flexDirection="column"
      width="100%"
      border={["top", "right", "bottom", "left"]}
      borderColor={colors.primary}
      backgroundColor={colors.surface}
      paddingX={2}
      paddingY={1}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <box flexDirection="row" gap={1}>
          <text attributes={TextAttributes.BOLD} fg={colors.primary}>
            Approval required
          </text>
          <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
            ·
          </text>
          <text fg={colors.info}>{approval.toolName}</text>
        </box>
      </box>

      {target && approval.toolName !== "bash" ? <text>{target}</text> : null}
      {approval.toolName === "bash" ? (
        <text fg={colors.error}>{localShellAllowed() ? "Trusted local shell runs with your account permissions." : "Docker runs a filtered copy offline. Shell changes are discarded."}</text>
      ) : null}
      <DiffView lines={diff.lines} truncatedCount={diff.truncatedCount} />
      {expanded || diff.truncatedCount > 0 ? (
        <text fg={colors.info} onMouseDown={() => setExpanded(!expanded)}>
          {expanded ? "[V] Collapse preview" : "[V] View full action"}
        </text>
      ) : null}

      <box flexDirection="row" gap={2} flexWrap="wrap">
        <box flexDirection="row" gap={1} onMouseDown={onAllowOnce}>
          <text attributes={TextAttributes.BOLD} fg={colors.success}>
            [Enter/Y]
          </text>
          <text attributes={TextAttributes.DIM}>Allow once</text>
        </box>
        <box flexDirection="row" gap={1} onMouseDown={onAllowSession}>
          <text attributes={TextAttributes.BOLD} fg={colors.info}>
            [A]
          </text>
          <text attributes={TextAttributes.DIM}>Allow all {approval.toolName} calls this session</text>
        </box>
        <box flexDirection="row" gap={1} onMouseDown={onReject}>
          <text attributes={TextAttributes.BOLD} fg={colors.error}>
            [N/Esc]
          </text>
          <text attributes={TextAttributes.DIM}>Reject</text>
        </box>
      </box>
    </box>
  );
}
