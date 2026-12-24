import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeLocalTool, resolveBashExecutable } from "./local-tools";
import { containerArgs, localShellAllowed, workspaceSnapshot } from "./shell-sandbox";

async function trustedShell<T>(run: () => Promise<T>) {
  const previous = process.env.NODE_ENV;
  process.argv.push("--trust-local-bash");
  process.env.NODE_ENV = "development";
  try {
    return await run();
  } finally {
    process.argv.pop();
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

async function withFixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(process.cwd(), ".nightcode-test-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("direct and recursive tools skip linked directories and private environment files", () =>
  withFixture(async (root) => {
    const target = join(root, "private");
    const dir = join(root, "project");
    await mkdir(target);
    await mkdir(dir);
    await writeFile(join(target, "sample.txt"), "fixture");
    await symlink(target, join(dir, "linked"), "junction");
    const path = join(dir, "linked", "sample.txt");
    await expect(executeLocalTool("readFile", { path }, "PLAN")).rejects.toThrow("Symbolic");
    await expect(executeLocalTool("writeFile", { path, content: "bad" }, "BUILD")).rejects.toThrow("Symbolic");
    await expect(executeLocalTool("readFile", { path: join(dir, ".env.local") }, "PLAN")).rejects.toThrow("private");
    expect(await executeLocalTool("glob", { path: dir, pattern: "**/*" }, "PLAN")).toEqual({ files: [] });
    expect(await executeLocalTool("grep", { path: dir, pattern: "fixture" }, "PLAN")).toMatchObject({ matches: [] });
    expect(await readFile(join(target, "sample.txt"), "utf-8")).toBe("fixture");
  }));

test("edits are literal, unique even for overlapping matches, and preserve UTF-8 BOM", () =>
  withFixture(async (root) => {
    const path = join(root, "nested", "sample.txt");
    const content = "\uFEFFaaa marker";
    expect(await executeLocalTool("writeFile", { path, content }, "BUILD")).toMatchObject({ created: true });
    expect(await executeLocalTool("writeFile", { path, content }, "BUILD")).toMatchObject({ created: false });
    const newString = "$& $$ $' $1";
    for (const oldString of ["", "aa"]) {
      await expect(executeLocalTool("editFile", { path, oldString, newString }, "BUILD")).rejects.toThrow();
    }
    await executeLocalTool("editFile", { path, oldString: "marker", newString }, "BUILD");
    expect(await readFile(path, "utf-8")).toBe("\uFEFFaaa " + newString);
  }));

test("large files return bounded previews", () => withFixture(async (root) => {
  const path = join(root, "sample.txt");
  await writeFile(path, "x".repeat(80_000));
  expect(await executeLocalTool("readFile", { path }, "PLAN")).toEqual({
    content: "x".repeat(10_000), truncated: true, totalBytes: 80_000,
  });
}));

test("concurrent edits preserve both changes", () => withFixture(async (root) => {
  const path = join(root, "sample.txt");
  await writeFile(path, "first second");
  await Promise.all(["first", "second"].map((oldString) =>
    executeLocalTool("editFile", { path, oldString, newString: oldString.toUpperCase() }, "BUILD"),
  ));
  expect(await readFile(path, "utf-8")).toBe("FIRST SECOND");
}));

test("sandbox snapshot includes source and omits secrets, hidden files, links and dependencies", () =>
  withFixture(async (root) => {
    await mkdir(join(root, "src"));
    await mkdir(join(root, "node_modules"));
    await writeFile(join(root, "src", "main.ts"), "export const value = 1");
    await writeFile(join(root, "node_modules", "dep.js"), "ignored");
    await writeFile(join(root, ".env.local"), "fixture");
    await writeFile(join(root, "credentials.json"), "{}");
    await writeFile(join(root, "config.ts"), 'const apiKey = "fixture"');
    await writeFile(join(root, "settings.yaml"), "password: fixture");
    await writeFile(join(root, "key.pem"), "fixture");
    await symlink(join(root, "src"), join(root, "link"), "junction");
    const archive = new Bun.Archive(await workspaceSnapshot(root));
    expect(Array.from((await archive.files()).keys())).toEqual(["src/main.ts"]);
  }));

test("Docker arguments never mount the host or pull images and isolate the approved command", () => {
  const command = 'echo "hello"';
  const args = containerArgs("nightcode-test", command, 3000);
  expect(args.at(-1)).toBe(command);
  for (const flag of ["--network=none", "--pull=never", "--read-only", "--pids-limit=64",
    "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=256m", "--cpus=1", "--user=65534:65534"]) {
    expect(args).toContain(flag);
  }
  expect(args.some(a => /^(-v|--volume|--mount|--env)/.test(a))).toBe(false);
});

test("trusted shell requires an explicit flag and is disabled in production", async () => {
  expect(localShellAllowed()).toBe(false);
  await trustedShell(async () => {
    expect(localShellAllowed()).toBe(true);
    process.env.NODE_ENV = "production";
    expect(localShellAllowed()).toBe(false);
  });
});

test("trusted shell does not inherit arbitrary host variables", async () => {
  process.env.NIGHTCODE_TEST_SENTINEL = "fixture";
  try {
    const output = await trustedShell(() => executeLocalTool("bash", { command: 'echo "$NIGHTCODE_TEST_SENTINEL"' }, "BUILD"));
    expect(output).toMatchObject({ stdout: "\n", exitCode: 0, sandboxed: false });
  } finally {
    delete process.env.NIGHTCODE_TEST_SENTINEL;
  }
});

test("trusted shell reports an explicit deadline failure", async () => {
  await trustedShell(async () => {
    await expect(executeLocalTool("bash", { command: "exec sleep 1", timeout: 100 }, "BUILD"))
      .rejects.toThrow("timed out");
  });
});

test("grep rejects invalid or oversized expressions and supports cancellation", async () => {
  for (const pattern of ["(", "a".repeat(513)]) {
    await expect(executeLocalTool("grep", { pattern }, "PLAN")).rejects.toThrow(/grep regex/i);
  }
  const controller = new AbortController();
  const result = executeLocalTool("grep", { pattern: "anything" }, "PLAN", controller.signal);
  controller.abort(new Error("Search cancelled"));
  await expect(result).rejects.toThrow("Search cancelled");
});

describe("local tools on Windows", () => {
  test("bash drains large output while limiting returned characters", async () => {
    const result = await trustedShell(() => executeLocalTool("bash", { command: "printf '%080000d' 0" }, "BUILD"));
    expect(result).toMatchObject({ stdout: "0".repeat(20_000) + "\n... (truncated, 80000 total chars)", exitCode: 0 });
  });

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
    const result = (await trustedShell(() => executeLocalTool(
      "bash",
      { command: "echo windows-bash-ok" },
      "BUILD",
    ))) as { stdout: string; stderr: string; exitCode: number };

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

test("file tools exclude credentials and repository metadata and bound edit sizes", () =>
  withFixture(async root => {
    for (const name of [".nightcode/auth.json", ".git/config", ".npmrc", "identity.pem", "credentials.json"]) {
      await expect(executeLocalTool("readFile", { path: join(root, name) }, "PLAN")).rejects.toThrow("private");
    }
    await writeFile(join(root, "credentials.json"), "private content");
    expect(await executeLocalTool("grep", { path: root, pattern: "private" }, "PLAN")).toMatchObject({ matches: [] });
    const path = join(root, "large.ts");
    await writeFile(path, "x".repeat(4 * 1024 * 1024 + 1));
    await expect(executeLocalTool("editFile", { path, oldString: "x", newString: "y" }, "BUILD")).rejects.toThrow("edit limit");
  }));
