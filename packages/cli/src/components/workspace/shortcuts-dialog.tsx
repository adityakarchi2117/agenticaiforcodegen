import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import { APP_TITLE } from "../../lib/workspace-state";

const SHORTCUTS: { keys: string; description: string }[] = [
  { keys: "Enter", description: "Send message / select item" },
  { keys: "Shift+Enter", description: "Insert newline" },
  { keys: "Tab", description: "Switch PLAN / BUILD mode" },
  { keys: "Esc", description: "Close overlay, reject approval, or stop" },
  { keys: "Ctrl+B", description: "Toggle Sessions & Changed files sidebar" },
  { keys: "Ctrl+R", description: "Toggle Agent Activity panel" },
  { keys: "Ctrl+O", description: "Expand / collapse tool outputs" },
  { keys: "Ctrl+/ or F1", description: "Open this shortcuts dialog" },
  { keys: "Y / Enter", description: "Allow tool call once (approval)" },
  { keys: "A", description: "Allow tool for this session (approval)" },
  { keys: "N / Esc", description: "Reject tool call (approval)" },
  { keys: "@", description: "Mention a project file" },
  { keys: "/", description: "Open command palette" },
  { keys: "Ctrl+C", description: "Clear input / close / exit" },
];

export function ShortcutsDialogContent() {
  const { colors } = useTheme();

  return (
    <box flexDirection="column" gap={1}>
      <text attributes={TextAttributes.BOLD} fg={colors.primary}>
        {APP_TITLE}
      </text>
      <box flexDirection="column" gap={0}>
        {SHORTCUTS.map((item) => (
          <box key={item.keys} flexDirection="row" height={1} gap={2}>
            <box width={16} flexShrink={0}>
              <text fg={colors.primary}>{item.keys}</text>
            </box>
            <text attributes={TextAttributes.DIM}>{item.description}</text>
          </box>
        ))}
      </box>
    </box>
  );
}
