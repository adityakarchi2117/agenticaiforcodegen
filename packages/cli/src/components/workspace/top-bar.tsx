import { TextAttributes } from "@opentui/core";
import { Mode, type ModeType } from "@nightcode/shared";
import { useTheme } from "../../providers/theme";
import type { OllamaStatus } from "../../lib/workspace-env";
import {
  APP_TITLE,
  truncateWithEllipsis,
  type LayoutMode,
} from "../../lib/workspace-state";

type Props = {
  projectDir: string;
  gitBranch: string | null;
  model: string;
  mode: ModeType;
  ollamaStatus: OllamaStatus;
  layoutMode: LayoutMode;
  terminalWidth: number;
};

export function TopBar({
  projectDir,
  gitBranch,
  model,
  mode,
  ollamaStatus,
  layoutMode,
  terminalWidth,
}: Props) {
  const { colors } = useTheme();
  const modeColor = mode === Mode.PLAN ? colors.planMode : colors.primary;
  const dotColor =
    ollamaStatus === "online"
      ? colors.success
      : ollamaStatus === "offline"
        ? colors.error
        : colors.dimSeparator;

  if (layoutMode === "medium") {
    return (
      <box
        flexDirection="column"
        width="100%"
        paddingX={1}
        backgroundColor={colors.surface}
        border={["bottom"]}
        borderColor={colors.thinkingBorder}
        flexShrink={0}
      >
        <box width="100%" overflow="hidden">
          <text attributes={TextAttributes.BOLD} fg={colors.primary}>
            {APP_TITLE}
          </text>
        </box>
        <box
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          width="100%"
          height={1}
          overflow="hidden"
        >
          <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
            <text attributes={TextAttributes.DIM}>{projectDir}</text>
            {gitBranch ? (
              <>
                <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
                  ─
                </text>
                <text fg={colors.info}>{`git:${gitBranch}`}</text>
              </>
            ) : null}
          </box>

          <box flexDirection="row" gap={1} flexShrink={0}>
            <text attributes={TextAttributes.DIM}>{model}</text>
            <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
              ─
            </text>
            <text attributes={TextAttributes.BOLD} fg={modeColor}>
              {mode}
            </text>
            <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
              ─
            </text>
            <box flexDirection="row" gap={1}>
              <text attributes={TextAttributes.DIM}>Ollama</text>
              <text fg={dotColor}>●</text>
            </box>
          </box>
        </box>
      </box>
    );
  }

  if (layoutMode === "narrow") {
    // Reserve space for padding (2), separator (3), mode (5), separator (3), dot (1) + slack.
    const reserved = mode.length + 14;
    const maxTitleLen = Math.max(12, terminalWidth - reserved);
    const shortTitle = truncateWithEllipsis(APP_TITLE, maxTitleLen);

    return (
      <box
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        width="100%"
        height={1}
        paddingX={1}
        backgroundColor={colors.surface}
        overflow="hidden"
        flexShrink={0}
      >
        <box flexShrink={1} overflow="hidden">
          <text attributes={TextAttributes.BOLD} fg={colors.primary}>
            {shortTitle}
          </text>
        </box>
        <box flexDirection="row" gap={1} flexShrink={0}>
          <text attributes={TextAttributes.BOLD} fg={modeColor}>
            {mode}
          </text>
          <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
            ─
          </text>
          <text fg={dotColor}>●</text>
        </box>
      </box>
    );
  }

  // Wide layout: full title + metadata on a single line.
  return (
    <box
      flexDirection="row"
      alignItems="center"
      justifyContent="space-between"
      width="100%"
      height={1}
      paddingX={1}
      backgroundColor={colors.surface}
      overflow="hidden"
      flexShrink={0}
    >
      <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
        <text attributes={TextAttributes.BOLD} fg={colors.primary}>
          {APP_TITLE}
        </text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ─
        </text>
        <text attributes={TextAttributes.DIM}>{projectDir}</text>
        {gitBranch ? (
          <>
            <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
              ─
            </text>
            <text fg={colors.info}>{`git:${gitBranch}`}</text>
          </>
        ) : null}
      </box>

      <box flexDirection="row" gap={1} flexShrink={0}>
        <text attributes={TextAttributes.DIM}>{model}</text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ─
        </text>
        <text attributes={TextAttributes.BOLD} fg={modeColor}>
          {mode}
        </text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ─
        </text>
        <box flexDirection="row" gap={1}>
          <text attributes={TextAttributes.DIM}>Ollama</text>
          <text fg={dotColor}>●</text>
        </box>
      </box>
    </box>
  );
}
