import { basename, resolve } from "node:path";

export function getProjectDirName(cwd: string = process.cwd()): string {
  return basename(cwd) || cwd;
}

export function getWorkspaceId(cwd: string = process.cwd()): string {
  const full = resolve(cwd);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

export async function readGitBranch(cwd: string = process.cwd()): Promise<string | null> {
  try {
    const proc = Bun.spawn(["git", "rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      stdout: "pipe",
      stderr: "ignore",
    });
    const timer = setTimeout(() => {
      if (proc.exitCode === null) proc.kill();
    }, 2000);
    try {
      const stdout = (await new Response(proc.stdout).text()).trim();
      const exitCode = await proc.exited;
      if (exitCode !== 0 || stdout.length === 0) {
        return null;
      }
      return stdout;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export type OllamaStatus = "checking" | "online" | "offline";

export async function probeOllamaStatus(
  baseUrl: string = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
): Promise<"online" | "offline"> {
  try {
    const normalized = baseUrl.replace(/\/+$/, "");
    const response = await fetch(`${normalized}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    return response.ok ? "online" : "offline";
  } catch {
    return "offline";
  }
}
