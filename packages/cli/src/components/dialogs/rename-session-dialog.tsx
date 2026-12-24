import { useCallback, useRef, useState } from "react";
import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useDialog } from "../../providers/dialog";
import { useToast } from "../../providers/toast";
import { useTheme } from "../../providers/theme";
import { apiClient } from "../../lib/api-client";
import { getErrorMessage } from "../../lib/http-errors";

type Props = {
  sessionId: string;
  initialTitle?: string;
  onRenamed?: (newTitle: string) => void;
};

export function RenameSessionDialogContent({
  sessionId,
  initialTitle = "",
  onRenamed,
}: Props) {
  const inputRef = useRef<InputRenderable>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const { close } = useDialog();
  const { show } = useToast();
  const { colors } = useTheme();

  const handleSubmit = useCallback(async () => {
    const title = (inputRef.current?.value ?? "").trim();
    if (!title || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await apiClient.sessions[":id"].$patch({
        param: { id: sessionId },
        json: { title },
      });
      if (!res.ok) {
        throw new Error(await getErrorMessage(res));
      }
      show({ variant: "success", message: `Renamed session to "${title}"` });
      onRenamed?.(title);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename session");
      setSubmitting(false);
    }
  }, [sessionId, submitting, show, onRenamed, close]);

  return (
    <box flexDirection="column" gap={1}>
      <input
        ref={inputRef}
        value={initialTitle}
        placeholder="Enter new session title"
        focused={!submitting}
        onSubmit={() => {
          void handleSubmit();
        }}
      />
      {error ? <text fg={colors.error}>{error}</text> : null}
      <text attributes={TextAttributes.DIM}>
        {submitting ? "Saving…" : "Enter to save · Esc to cancel"}
      </text>
    </box>
  );
}
