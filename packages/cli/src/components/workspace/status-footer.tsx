import { TextAttributes } from "@opentui/core";
import { Mode, type ModeType } from "@nightcode/shared";
import { useTheme } from "../../providers/theme";

type Props = {
  statusLabel: string;
  mode: ModeType;
  model: string;
  narrow?: boolean;
  hasError?: boolean;
  isBusy?: boolean;
};

export function StatusFooter({
  statusLabel,
  mode,
  model,
  narrow = false,
  hasError = false,
  isBusy = false,
}: Props) {
  const { colors } = useTheme();
  const modeColor = mode === Mode.PLAN ? colors.planMode : colors.primary;

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      width="100%"
      height={1}
      paddingX={1}
      flexShrink={0}
      overflow="hidden"
      gap={2}
    >
      <box flexDirection="row" gap={1} flexShrink={0}>
        <text fg={hasError ? colors.error : isBusy ? colors.primary : colors.success}>
          {statusLabel}
        </text>
        <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
          ·
        </text>
        <text fg={modeColor}>{mode}</text>
        {!narrow ? (
          <>
            <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
              ·
            </text>
            <text attributes={TextAttributes.DIM}>{model}</text>
          </>
        ) : null}
      </box>

      <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
        <text attributes={TextAttributes.DIM}>
          {narrow
            ? "Esc stop · Tab mode · Ctrl+/ help"
            : "Esc stop · Tab mode · Ctrl+B files · Ctrl+R activity · Ctrl+O tools · Ctrl+/ help"}
        </text>
      </box>
    </box>
  );
}
