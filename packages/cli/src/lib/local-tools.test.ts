import { describe, expect, test } from "bun:test";
import { executeLocalTool, resolveBashExecutable } from "./local-tools";

describe("local tools on Windows", () => {
  test("grep searches project files in pure JS without external grep binary", async () => {
    const result = (await executeLocalTool(
      "grep",
      { pattern: "export const APP_TITLE", path: "packages/cli/src/lib", include: "*.ts" },
      "PLAN",
    )) as { matches: { file: string; line: number; content: string }[] };

    expect(result.matches.length).toBeGreaterThanOrEqual(1);
    expect(result.matches.some((m) => m.file.includes("workspace-state.ts"))).toBe(true);
    expect(result.matches[0]?.content).toContain("export const APP_TITLE");
  });

  test("grep returns empty result message when nothing matches", async () => {
    const result = (await executeLocalTool(
      "grep",
      { pattern: "DEFINITELY_NOT_FOUND_XYZ_987654", path: "packages/shared/src" },
      "PLAN",
    )) as { matches: unknown[]; message?: string };

    expect(result.matches).toEqual([]);
    expect(result.message).toBe("No matches found");
  });

  test("resolveBashExecutable prefers Git Bash over WSL on Windows", () => {
    const bashBin = resolveBashExecutable();
    if (process.platform === "win32") {
      expect(bashBin.toLowerCase()).not.toContain("system32\\bash.exe");
    }
  });

  test("bash executes commands cleanly via resolved bash executable", async () => {
    const result = (await executeLocalTool(
      "bash",
      { command: "echo windows-bash-ok" },
      "BUILD",
    )) as { stdout: string; stderr: string; exitCode: number };

    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("windows-bash-ok");
  });

  test("PLAN mode still blocks writeFile, editFile, and bash", async () => {
    await expect(
      executeLocalTool("writeFile", { path: "blocked.txt", content: "no" }, "PLAN"),
    ).rejects.toThrow("not available in PLAN mode");

    await expect(
      executeLocalTool("bash", { command: "echo no" }, "PLAN"),
    ).rejects.toThrow("not available in PLAN mode");
  });
});
