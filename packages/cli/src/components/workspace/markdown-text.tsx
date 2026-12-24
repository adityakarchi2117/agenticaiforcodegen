import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";

type Segment =
  | { type: "text"; content: string }
  | { type: "code"; lang: string; content: string };

function splitCodeBlocks(input: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([A-Za-z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;

  for (const match of input.matchAll(regex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      const text = input.slice(lastIndex, start).trim();
      if (text) segments.push({ type: "text", content: text });
    }
    segments.push({
      type: "code",
      lang: match[1] ?? "",
      content: (match[2] ?? "").replace(/\n$/, ""),
    });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < input.length) {
    const trailing = input.slice(lastIndex).trim();
    if (trailing) segments.push({ type: "text", content: trailing });
  }

  return segments.length > 0 ? segments : [{ type: "text", content: input }];
}

export function MarkdownText({ text }: { text: string }) {
  const { colors } = useTheme();
  const segments = splitCodeBlocks(text);

  return (
    <box flexDirection="column" width="100%" gap={1}>
      {segments.map((segment, index) => {
        if (segment.type === "code") {
          return (
            <box
              key={`code-${index}`}
              flexDirection="column"
              width="100%"
              border={["top", "right", "bottom", "left"]}
              borderColor={colors.thinkingBorder}
              backgroundColor={colors.dialogSurface}
              paddingX={1}
              overflow="hidden"
            >
              {segment.lang ? (
                <text attributes={TextAttributes.DIM} fg={colors.info}>
                  {segment.lang}
                </text>
              ) : null}
              <text fg={colors.primary}>{segment.content}</text>
            </box>
          );
        }

        return <text key={`txt-${index}`}>{segment.content}</text>;
      })}
    </box>
  );
}
