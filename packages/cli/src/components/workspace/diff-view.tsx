import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import type { DiffLine } from "../../lib/workspace-state";

type Props = {
  lines: DiffLine[];
  truncatedCount: number;
};

export function DiffView({ lines, truncatedCount }: Props) {
  const { colors } = useTheme();

  if (lines.length === 0) {
    return null;
  }

  return (
    <box
      flexDirection="column"
      width="100%"
      paddingX={1}
      paddingY={0}
      backgroundColor={colors.dialogSurface}
      overflow="hidden"
    >
      {lines.map((line, index) => (
        <text
          key={`diff-${index}`}
          fg={
            line.kind === "add"
              ? colors.success
              : line.kind === "remove"
                ? colors.error
                : undefined
          }
        >
          {line.text}
        </text>
      ))}
      {truncatedCount > 0 ? (
        <text attributes={TextAttributes.DIM}>{`… ${truncatedCount} more lines`}</text>
      ) : null}
    </box>
  );
}
