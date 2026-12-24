import prettyMs from "pretty-ms";
import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/theme";
import { usePromptConfig } from "../providers/prompt-config";
import { Mode } from "@nightcode/shared";

type Props = {
  loading?: boolean;
  elapsedMs?: number;
  interruptible?: boolean;
};

export function StatusBar({ loading = false, elapsedMs = 0, interruptible = false }: Props) {
  const { mode, model } = usePromptConfig();
  const { colors } = useTheme();
  const modeColor = mode === Mode.PLAN ? colors.planMode : colors.primary;

  return (
    <box flexDirection="row" justifyContent="space-between" width="100%" gap={2}>
      <box flexDirection="row" gap={1}>
        <text attributes={TextAttributes.BOLD} fg={modeColor}>
          {mode}
        </text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ▸
        </text>
        <text attributes={TextAttributes.DIM}>{model}</text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ·
        </text>
        <text attributes={TextAttributes.DIM}>Tab mode</text>
      </box>

      {loading ? (
        <box flexDirection="row" gap={1} flexShrink={0}>
          {elapsedMs > 0 ? (
            <text fg={modeColor}>{prettyMs(elapsedMs, { compact: true })}</text>
          ) : null}
          {interruptible ? (
            <text attributes={TextAttributes.DIM}>Esc to stop</text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}
