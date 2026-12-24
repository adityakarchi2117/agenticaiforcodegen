import { describe, expect, test } from "bun:test";
import {
  APP_TITLE,
  buildDiffLines,
  deriveChangedFiles,
  deriveTurnActivity,
  formatToolOutputPreview,
  getLastContextUsage,
  getLayoutMode,
  requiresBuildApproval,
  truncateWithEllipsis,
} from "./workspace-state";

describe("APP_TITLE and truncateWithEllipsis", () => {
  test("uses exact required product title and truncates with ellipsis only when needed", () => {
    expect(APP_TITLE).toBe("Agentic AI for Code Generation and Bug Fixing");
    expect(truncateWithEllipsis(APP_TITLE, 80)).toBe(APP_TITLE);
    expect(truncateWithEllipsis(APP_TITLE, 18)).toBe("Agentic AI for Co…");
    expect(truncateWithEllipsis(APP_TITLE, 1)).toBe("…");
  });
});

describe("getLayoutMode", () => {
  test("selects wide, medium, and narrow breakpoints accurately", () => {
    expect(getLayoutMode(180, 45)).toBe("wide");
    expect(getLayoutMode(160, 28)).toBe("wide");
    expect(getLayoutMode(120, 35)).toBe("medium");
    expect(getLayoutMode(110, 28)).toBe("medium");
    expect(getLayoutMode(109, 35)).toBe("narrow");
    expect(getLayoutMode(80, 24)).toBe("narrow");
    expect(getLayoutMode(180, 27)).toBe("narrow");
  });
});

describe("deriveChangedFiles", () => {
  test("counts only completed writes and distinguishes overwrites", () => {
    const input = { path: "example.txt", content: "hello" };
    const part = { type: "tool-writeFile", input };
    const files = deriveChangedFiles([{ role: "assistant", parts: [
      { ...part, state: "input-available" } as never,
      { ...part, state: "output-denied" } as never,
      { ...part, state: "output-available", output: { created: false } } as never,
    ] }]);
    expect(files).toEqual([{ path: "example.txt", added: 1, removed: 0, status: "M" }]);
  });

  test("derives A/M status and line counts from real writeFile/editFile parts", () => {
    const files = deriveChangedFiles([
      {
        role: "assistant",
        parts: [
          {
            type: "tool-writeFile",
            toolCallId: "t1",
            state: "output-available",
            input: { path: "dfs.py", content: "a\nb\nc" },
          } as never,
          {
            type: "tool-editFile",
            toolCallId: "t2",
            state: "output-available",
            input: { path: "main.py", oldString: "old1\nold2", newString: "new1\nnew2\nnew3" },
          } as never,
          {
            type: "tool-writeFile",
            toolCallId: "t3",
            state: "output-error",
            input: { path: "rejected.py", content: "nope" },
          } as never,
        ],
      },
    ]);

    expect(files).toEqual([
      { path: "dfs.py", status: "A", added: 3, removed: 0 },
      { path: "main.py", status: "M", added: 3, removed: 2 },
    ]);
  });
});

describe("deriveTurnActivity", () => {
  test("extracts real tool steps from the latest assistant turn", () => {
    const steps = deriveTurnActivity([
      {
        role: "assistant",
        parts: [
          {
            type: "tool-readFile",
            toolCallId: "r1",
            state: "output-available",
            input: { path: "src/app.ts" },
          } as never,
          {
            type: "tool-bash",
            toolCallId: "b1",
            state: "input-available",
            input: { command: "python dfs.py" },
          } as never,
        ],
      },
    ]);

    expect(steps).toEqual([
      { toolCallId: "r1", toolName: "readFile", target: "src/app.ts", status: "done" },
      { toolCallId: "b1", toolName: "bash", target: "python dfs.py", status: "active" },
    ]);
  });
});

describe("getLastContextUsage", () => {
  test("returns null when no real usage metadata exists", () => {
    expect(getLastContextUsage([{ role: "assistant", metadata: {} }])).toBeNull();
  });

  test("returns real usage from latest assistant message metadata", () => {
    expect(
      getLastContextUsage([
        {
          role: "assistant",
          metadata: {
            usage: { inputTokens: 200, outputTokens: 50, totalTokens: 250 } as never,
          },
        },
      ]),
    ).toEqual({ inputTokens: 200, outputTokens: 50, totalTokens: 250 });
  });
});

describe("buildDiffLines", () => {
  test("builds colored diff lines and caps height", () => {
    const diff = buildDiffLines(
      "editFile",
      { oldString: "line1\nline2", newString: "a\nb\nc" },
      4,
    );
    expect(diff.lines).toEqual([
      { kind: "remove", text: "- line1" },
      { kind: "remove", text: "- line2" },
      { kind: "add", text: "+ a" },
      { kind: "add", text: "+ b" },
    ]);
    expect(diff.truncatedCount).toBe(1);
  });
});

describe("formatToolOutputPreview", () => {
  test("formats bash output without raw JSON and truncates long output", () => {
    const preview = formatToolOutputPreview(
      "bash",
      { stdout: "1\n2\n3\n4\n5", stderr: "", exitCode: 0 },
      3,
    );
    expect(preview.lines).toEqual(["1", "2", "3"]);
    expect(preview.truncatedCount).toBe(2);
  });

  test("requires approval only for write/edit/bash in BUILD mode", () => {
    expect(requiresBuildApproval("writeFile", "BUILD")).toBe(true);
    expect(requiresBuildApproval("editFile", "BUILD")).toBe(true);
    expect(requiresBuildApproval("bash", "BUILD")).toBe(true);
    expect(requiresBuildApproval("readFile", "BUILD")).toBe(false);
    expect(requiresBuildApproval("writeFile", "PLAN")).toBe(false);
  });
});
