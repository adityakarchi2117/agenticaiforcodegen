import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useTheme } from "../providers/theme";
import { APP_TITLE } from "../lib/workspace-state";

export function Header() {
  const { colors } = useTheme();
  const { width } = useTerminalDimensions();
  const useAscii = width >= 54;

  return (
    <box
      width="100%"
      maxWidth={86}
      paddingX={1}
      flexDirection="column"
      justifyContent="center"
      alignItems="center"
      gap={0}
    >
      {useAscii ? (
        <>
          <ascii-font font="tiny" text="Agentic AI" color={colors.primary} />
          <text attributes={TextAttributes.BOLD} fg={colors.primary}>
            for Code Generation and Bug Fixing
          </text>
        </>
      ) : (
        <text attributes={TextAttributes.BOLD} fg={colors.primary}>
          {APP_TITLE}
        </text>
      )}
    </box>
  );
}
