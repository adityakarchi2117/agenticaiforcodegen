import { existsSync } from "node:fs";
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

const MAX_OUTPUT = 20_000;
const IMAGE = "ubuntu:24.04";
const WINDOWS = process.platform === "win32";

export function resolveBashExecutable(): string {
  if (WINDOWS) {
    for (const dir of ["C:\\Program Files", "C:\\Program Files (x86)"]) {
      // Git's bin/bash.exe is a launcher. Keep the actual shell as our child.
      const path = join(dir, "Git", "usr", "bin", "bash.exe");
      if (existsSync(path)) return path;
    }
    throw new Error("Install Git Bash to enable trusted local commands");
  }
  return "/bin/bash";
}

function dockerExecutable() {
  const paths = WINDOWS
    ? ["C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe"]
    : ["/usr/bin/docker", "/usr/local/bin/docker", "/opt/homebrew/bin/docker"];
  const executable = paths.find(existsSync);
  if (!executable) throw new Error("Docker is unavailable. Shell command blocked.");
  return executable;
}

// Source-only snapshot. No host directories, Docker socket or environment files
// are mounted in the container. Arbitrary source text can still be sensitive.
const SOURCE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|c|cpp|h|hpp|java|kt|css|html|md|sh|vue|svelte|prisma|sql|json|toml|yaml|yml)$/i;
const PRIVATE = /(?:secrets?|credentials?|tokens?|passwords?|passwd|private[-_]?key|service[-_]?account|id_rsa|^env\.)/i;
const SECRET_TEXT = /-----BEGIN [\w ]{0,32}PRIVATE KEY-----|(?:api[_-]?key|password|secret|token|database_url|private_key)["']?\s*[:=]\s*\S+|:\/\/[^\s/:]+:[^\s/]+@/i;

export async function workspaceSnapshot(root: string, signal?: AbortSignal) {
  const files: Record<string, Uint8Array<ArrayBuffer>> = Object.create(null);
  let bytes = 0;
  let visited = 0;
  async function visit(dir: string) {
    signal?.throwIfAborted();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (++visited > 20_000) throw new Error("Workspace exceeds sandbox entry limit");
      const name = entry.name;
      if (name.startsWith(".") || PRIVATE.test(name) || entry.isSymbolicLink()) continue;
      if (["node_modules", "vendor", "dist", "build", "target", "coverage"].includes(name)) continue;
      const path = join(dir, name);
      if (entry.isDirectory()) {
        await visit(path);
        continue;
      }
      if (!entry.isFile() || !SOURCE.test(name)) continue;
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1 || info.size > 1_000_000) continue;
      const data = await Bun.file(path).slice(0, 1_000_001).bytes();
      if (data.length > 1_000_000 || data.includes(0) || SECRET_TEXT.test(new TextDecoder().decode(data))) continue;
      bytes += data.length;
      if (bytes > 16 * 1024 * 1024) throw new Error("Workspace exceeds sandbox snapshot limit (16 MiB)");
      files[relative(root, path).split(sep).join("/")] = data;
    }
  }
  await visit(root);
  return new Bun.Archive(files).blob();
}

export function containerArgs(name: string, command: string, timeout: number) {
  return [
    "run", "--rm", "--interactive", "--name", name, "--pull=never",
    "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--user=65534:65534", "--cpus=1", "--memory=256m", "--memory-swap=256m",
    "--pids-limit=64", "--log-driver=none",
    "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777",
    "--tmpfs=/workspace:rw,nosuid,nodev,size=64m,mode=1777", "--workdir=/workspace",
    "--entrypoint=/bin/bash", IMAGE, "--noprofile", "--norc", "-c",
    'tar --no-same-owner -xf - && exec timeout -k 1 "$1" /bin/bash --noprofile --norc -c "$2" </dev/null',
    "nightcode", String(Math.ceil(timeout / 1000)), command,
  ];
}

// Drain both pipes after reaching the preview limit so writers don't block.
async function readOutput(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let preview = "";
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      const chunk = decoder.decode(value, { stream: !done });
      total += chunk.length;
      if (preview.length < MAX_OUTPUT) preview += chunk.slice(0, MAX_OUTPUT - preview.length);
      if (done) break;
    }
    return total > MAX_OUTPUT ? `${preview}\n... (truncated, ${total} total chars)` : preview;
  } finally {
    reader.releaseLock();
  }
}

export function localShellAllowed() {
  return process.env.NODE_ENV !== "production" && process.argv.slice(2).includes("--trust-local-bash");
}

export async function runShell(command: string, timeout = 30_000, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const local = localShellAllowed();
  const executable = local ? resolveBashExecutable() : dockerExecutable();
  const env = WINDOWS
    ? { TERM: "dumb", SystemRoot: "C:\\Windows", PATH: dirname(executable) + ";C:\\Windows\\System32;C:\\Windows" }
    : { TERM: "dumb", PATH: "/usr/local/bin:/usr/bin:/bin" };
  const name = "nightcode-" + crypto.randomUUID();
  const limit = Math.min(timeout, 120_000);
  const deadline = AbortSignal.timeout(limit);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const snapshot = local ? undefined : await workspaceSnapshot(process.cwd(), stop);
  const config = local ? undefined : await mkdtemp(join(tmpdir(), "nightcode-docker-"));
  const docker = [executable, "--config", config ?? "", "--host",
    WINDOWS ? "npipe:////./pipe/docker_engine" : "unix:///var/run/docker.sock"];
  try {
    stop.throwIfAborted();
    const args = local ? [executable, "--noprofile", "--norc", "-c", command]
      : [...docker, ...containerArgs(name, command, limit)];
    const proc = Bun.spawn(args, {
      cwd: config ?? process.cwd(), env, stdin: snapshot ?? "ignore", stdout: "pipe", stderr: "pipe",
      detached: local && !WINDOWS,
    });
    const cancellation = Promise.withResolvers<never>();
    const cancel = () => {
      if (proc.exitCode === null) {
        if (local && WINDOWS) {
          // Include children holding stdout/stderr open after their parent exits.
          Bun.spawnSync(["C:\\Windows\\System32\\taskkill.exe", "/PID", String(proc.pid), "/T", "/F"], {
            env, timeout: 2000, stdout: "ignore", stderr: "ignore",
          });
        } else if (local) {
          try { process.kill(-proc.pid, "SIGKILL"); } catch { /* Group already exited. */ }
        }
        proc.kill("SIGKILL");
      }
      cancellation.reject(signal?.aborted ? signal.reason : new Error(`Command timed out after ${limit} ms`));
    };
    stop.addEventListener("abort", cancel, { once: true });
    try {
      const [stdout, stderr, exitCode] = await Promise.race([
        Promise.all([readOutput(proc.stdout), readOutput(proc.stderr), proc.exited]),
        cancellation.promise,
      ]);
      if (!local && exitCode === 125) throw new Error(`Docker sandbox failed. Check the local engine and preloaded ${IMAGE} image.`);
      return { stdout, stderr, exitCode, sandboxed: !local };
    } catch (error) {
      if (!local) {
        const cleanup = Bun.spawn([...docker, "rm", "--force", name], {
          env, cwd: config, timeout: 3000, stdout: "ignore", stderr: "ignore",
        });
        await cleanup.exited;
      }
      throw error;
    } finally {
      stop.removeEventListener("abort", cancel);
    }
  } finally {
    if (config) await rm(config, { recursive: true, force: true });
  }
}
