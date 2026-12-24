import { useCallback, useEffect, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { format } from "date-fns";
import { useNavigate } from "react-router";
import { useDialog } from "../../providers/dialog";
import { useKeyboardLayer } from "../../providers/keyboard-layer";
import { apiClient } from "../../lib/api-client";
import { getErrorMessage } from "../../lib/http-errors";
import { getWorkspaceId } from "../../lib/workspace-env";
import { useToast } from "../../providers/toast";
import { RenameSessionDialogContent } from "./rename-session-dialog";
import { DialogSearchList } from "../dialog-search-list";
import type { InferResponseType } from "hono/client";

type Session = InferResponseType<(typeof apiClient.sessions)["$get"], 200>[number];
type Page = { items: Session[]; next: string | null };

async function fetchPage(q: string, cursor: string | undefined, signal: AbortSignal): Promise<Page> {
  const response = await apiClient.sessions.$get(
    { query: { q, workspace: getWorkspaceId(), ...(cursor && { cursor }) } },
    { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) } },
  );
  if (!response.ok) throw new Error(await getErrorMessage(response));
  return { items: await response.json(), next: response.headers.get("X-Next-Cursor") };
}

export function SessionsDialogContent({ load = fetchPage }: { load?: typeof fetchPage }) {
  const [page, setPage] = useState<Page | null>(null);
  const [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [highlighted, setHighlighted] = useState<Session | null>(null);
  const { close, open } = useDialog();
  const { show } = useToast();
  const { isTopLayer } = useKeyboardLayer();
  const { width } = useTerminalDimensions();
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const result = await load(query, cursors.at(-1), signal);
        if (!signal.aborted) setPage(result);
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : "Failed to load sessions");
      }
    }, query && !cursors.length ? 180 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, cursors, load]);

  const changePage = useCallback((history: string[]) => {
    setPage(null);
    setError("");
    setCursors(history);
  }, []);

  const search = useCallback((text: string) => {
    setQuery(text);
    changePage([]);
  }, [changePage]);

  const next = page?.next;
  const activeSession = highlighted ?? page?.items[0] ?? null;

  const deleteSession = useCallback(async (session: Session) => {
    try {
      const res = await apiClient.sessions[":id"].$delete({ param: { id: session.id } });
      if (!res.ok) throw new Error(await getErrorMessage(res));
      show({ variant: "success", message: `Deleted "${session.title}"` });
      setHighlighted(null);
      changePage([...cursors]);
    } catch (err) {
      show({ variant: "error", message: err instanceof Error ? err.message : "Failed to delete session" });
    }
  }, [changePage, cursors, show]);

  useKeyboard((key) => {
    if (!isTopLayer("dialog")) return;
    if (key.name === "f2" && cursors.length) {
      key.preventDefault();
      changePage(cursors.slice(0, -1));
    } else if (key.name === "f3" && next) {
      key.preventDefault();
      changePage([...cursors, next]);
    } else if (key.name === "f4" && activeSession) {
      key.preventDefault();
      open({
        title: "Rename Session",
        children: (
          <RenameSessionDialogContent
            sessionId={activeSession.id}
            initialTitle={activeSession.title}
          />
        ),
      });
    } else if (key.ctrl && key.name === "d" && activeSession) {
      key.preventDefault();
      void deleteSession(activeSession);
    } else if (error && (key.name === "enter" || key.name === "return")) {
      key.preventDefault();
      changePage([...cursors]);
    }
  });

  return (
    <box flexDirection="column">
      <DialogSearchList
        items={page?.items ?? []}
        onSelect={(session) => {
          close();
          navigate(`/sessions/${session.id}`);
        }}
        onHighlight={setHighlighted}
        onQueryChange={search}
        filterFn={() => true}
        renderItem={(session, isSelected) => (
          <>
            <box flexGrow={1} flexShrink={1} overflow="hidden">
              <text selectable={false} fg={isSelected ? "black" : "white"}>
                {session.title.replace(/\s+/g, " ")}
              </text>
            </box>
            {width >= 50 && (
              <text selectable={false} fg={isSelected ? "black" : undefined} attributes={TextAttributes.DIM}>
                {format(new Date(session.createdAt), "MMM d, HH:mm")}
              </text>
            )}
          </>
        )}
        getKey={(s) => s.id}
        placeholder="Search workspace sessions"
        emptyText={error ? `${error} · Enter to retry` : !page ? "Loading sessions..." :
          query ? "No matching sessions" : "No sessions yet"}
      />
      <box flexDirection="row" gap={2} flexWrap="wrap">
        {cursors.length > 0 && <text onMouseDown={() => changePage(cursors.slice(0, -1))}>F2 Newer</text>}
        {next && <text onMouseDown={() => changePage([...cursors, next])}>F3 Older</text>}
        {activeSession && <text attributes={TextAttributes.DIM}>F4 Rename · Ctrl+D Delete</text>}
      </box>
    </box>
  );
}
