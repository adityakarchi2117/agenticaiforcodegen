import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";

type Props = {
  message: string;
};

export function ErrorMessage({ message }: Props) {
  const { colors } = useTheme();

  return (
    <box width="100%" paddingX={1}>
      <box
        flexDirection="column"
        border={["top", "right", "bottom", "left"]}
        borderColor={colors.error}
        width="100%"
        paddingX={2}
        paddingY={1}
        backgroundColor={colors.surface}
        gap={0}
      >
        <text attributes={TextAttributes.BOLD} fg={colors.error}>
          ✗ Error
        </text>
        <text>{message}</text>
      </box>
    </box>
  );
}
