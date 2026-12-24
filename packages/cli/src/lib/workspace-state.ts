import { Mode, type ModeType } from "@nightcode/shared";
import type { Message } from "../hooks/use-chat";

export const APP_TITLE = "Agentic AI for Code Generation and Bug Fixing";

export function truncateWithEllipsis(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  if (maxLength === 1) return "…";
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

export type LayoutMode = "wide" | "medium" | "narrow";

export function getLayoutMode(width: number, height: number): LayoutMode {
  if (width < 110 || height < 28) {
    return "narrow";
  }
  if (width >= 160) {
    return "wide";
  }
  return "medium";
}

export type ChangedFileEntry = {
  path: string;
  status: "A" | "M";
  added: number;
  removed: number;
};

type ToolPartLike = {
  type: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

function getToolName(part: ToolPartLike): string | null {
  if (part.type === "dynamic-tool" && typeof part.toolName === "string") {
    return part.toolName;
  }
  if (part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return null;
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  return text.split(/\r?\n/).length;
}

export function deriveChangedFiles(
  messages: Pick<Message, "role" | "parts">[],
): ChangedFileEntry[] {
  const byPath = new Map<string, ChangedFileEntry>();

  for (const message of messages) {
    if (message.role !== "assistant") continue;

    for (const rawPart of message.parts) {
      const part = rawPart as ToolPartLike;
      if (part.state !== "output-available") continue;
      const result = part.output as { success?: boolean; created?: boolean; path?: string } | undefined;
      if (result?.success === false) continue;
      const toolName = getToolName(part);
      if (toolName !== "writeFile" && toolName !== "editFile") continue;

      const input = part.input as {
        path?: unknown;
        content?: unknown;
        oldString?: unknown;
        newString?: unknown;
      } | null;
      if (!input || typeof input.path !== "string" || input.path.length === 0) {
        continue;
      }

      const path = typeof result?.path === "string" ? result.path : input.path;
      const existing = byPath.get(path);
      if (toolName === "writeFile") {
        const added = typeof input.content === "string" ? countLines(input.content) : 0;
        byPath.set(path, {
          path,
          status: existing?.status ?? (result?.created === false ? "M" : "A"),
          added: (existing?.added ?? 0) + added,
          removed: existing?.removed ?? 0,
        });
      } else {
        const added = typeof input.newString === "string" ? countLines(input.newString) : 0;
        const removed = typeof input.oldString === "string" ? countLines(input.oldString) : 0;
        byPath.set(path, {
          path,
          status: existing?.status ?? "M",
          added: (existing?.added ?? 0) + added,
          removed: (existing?.removed ?? 0) + removed,
        });
      }
    }
  }

  return Array.from(byPath.values());
}

export type ActivityStep = {
  toolCallId: string;
  toolName: string;
  target: string;
  status: "active" | "done" | "error";
};

export function formatToolTarget(toolName: string, input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const record = input as Record<string, unknown>;

  if (typeof record.path === "string" && record.path.length > 0) {
    return record.path;
  }
  if (typeof record.command === "string" && record.command.length > 0) {
    return record.command.replace(/\s+/g, " ").trim();
  }
  if (typeof record.pattern === "string" && record.pattern.length > 0) {
    return record.pattern;
  }

  return "";
}

export function deriveTurnActivity(
  messages: Pick<Message, "role" | "parts">[],
): ActivityStep[] {
  const lastAssistant = messages.at(-1);
  if (lastAssistant?.role !== "assistant") return [];

  const steps: ActivityStep[] = [];
  for (const rawPart of lastAssistant.parts) {
    const part = rawPart as ToolPartLike;
    const toolName = getToolName(part);
    if (!toolName) continue;

    const status: ActivityStep["status"] =
      part.state === "output-error" || part.state === "output-denied" ||
      (toolName === "bash" && !!(part.output as { exitCode?: number })?.exitCode)
        ? "error"
        : part.state === "output-available"
          ? "done"
          : "active";

    steps.push({
      toolCallId: part.toolCallId ?? `${toolName}-${steps.length}`,
      toolName,
      target: formatToolTarget(toolName, part.input),
      status,
    });
  }

  return steps;
}

export function getLastContextUsage(messages: Pick<Message, "role" | "metadata">[]): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant") continue;
    const usage = msg.metadata?.usage;
    if (!usage) continue;

    const inputTokens = usage.inputTokens;
    const outputTokens = usage.outputTokens;
    if (typeof inputTokens === "number" && typeof outputTokens === "number") {
      return {
        inputTokens,
        outputTokens,
        totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
      };
    }
  }

  return null;
}

export type DiffLine = {
  kind: "add" | "remove" | "context";
  text: string;
};

export function buildDiffLines(
  toolName: string,
  input: unknown,
  maxLines = 12,
): { lines: DiffLine[]; truncatedCount: number } {
  const all: DiffLine[] = [];

  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;

    if (toolName === "editFile") {
      if (typeof record.oldString === "string") {
        for (const line of record.oldString.split(/\r?\n/)) {
          all.push({ kind: "remove", text: `- ${line}` });
        }
      }
      if (typeof record.newString === "string") {
        for (const line of record.newString.split(/\r?\n/)) {
          all.push({ kind: "add", text: `+ ${line}` });
        }
      }
    } else if (toolName === "writeFile") {
      if (typeof record.content === "string") {
        for (const line of record.content.split(/\r?\n/)) {
          all.push({ kind: "add", text: `+ ${line}` });
        }
      }
    } else if (toolName === "bash") {
      if (typeof record.command === "string") {
        for (const line of record.command.split(/\r?\n/)) {
          all.push({ kind: "context", text: `$ ${line}` });
        }
      }
    }
  }

  if (all.length <= maxLines) {
    return { lines: all, truncatedCount: 0 };
  }

  return {
    lines: all.slice(0, maxLines),
    truncatedCount: all.length - maxLines,
  };
}

export function formatToolOutputPreview(
  toolName: string,
  output: unknown,
  maxLines = 10,
): { lines: string[]; truncatedCount: number } {
  if (output == null) {
    return { lines: [], truncatedCount: 0 };
  }

  let all: string[] = [];

  if (typeof output === "string") {
    all = output.split(/\r?\n/);
  } else if (typeof output === "object") {
    const record = output as Record<string, unknown>;

    if (toolName === "bash") {
      const stdout = typeof record.stdout === "string" ? record.stdout.trimEnd() : "";
      const stderr = typeof record.stderr === "string" ? record.stderr.trimEnd() : "";
      if (stdout) all.push(...stdout.split(/\r?\n/));
      if (stderr) all.push(...stderr.split(/\r?\n/).map((line) => `stderr: ${line}`));
      if (typeof record.exitCode === "number" && (record.exitCode !== 0 || all.length === 0)) {
        all.push(`exit code: ${record.exitCode}`);
      }
    } else if (toolName === "writeFile") {
      const bytes = typeof record.bytesWritten === "number" ? record.bytesWritten : undefined;
      const path = typeof record.path === "string" ? record.path : "file";
      all = [bytes !== undefined ? `Wrote ${path} (${bytes} bytes)` : `Wrote ${path}`];
    } else if (toolName === "editFile") {
      const path = typeof record.path === "string" ? record.path : "file";
      all = [`Updated ${path}`];
    } else if (toolName === "readFile" && typeof record.content === "string") {
      all = record.content.split(/\r?\n/);
      if (record.truncated) {
        const size = typeof record.totalLength === "number"
          ? `${record.totalLength} chars` : `${record.totalBytes} bytes`;
        all.push(`(truncated, ${size} total)`);
      }
    } else if (toolName === "listDirectory" && Array.isArray(record.entries)) {
      all = record.entries.map((entry) => {
        const e = entry as { name?: string; type?: string };
        return e.type === "directory" ? `${e.name ?? ""}/` : `${e.name ?? ""}`;
      });
    } else if (toolName === "glob" && Array.isArray(record.files)) {
      all = record.files.map(String);
    } else if (toolName === "grep" && Array.isArray(record.matches)) {
      if (record.matches.length === 0) {
        all = ["No matches found"];
      } else {
        all = record.matches.map((m) => {
          const match = m as { file?: string; line?: number; content?: string };
          return `${match.file ?? ""}:${match.line ?? ""}: ${match.content ?? ""}`;
        });
      }
    }
  }

  if (all.length <= maxLines) {
    return { lines: all, truncatedCount: 0 };
  }

  return {
    lines: all.slice(0, maxLines),
    truncatedCount: all.length - maxLines,
  };
}

export function requiresBuildApproval(toolName: string, mode: ModeType): boolean {
  if (mode !== Mode.BUILD) return false;
  return toolName === "writeFile" || toolName === "editFile" || toolName === "bash";
}
