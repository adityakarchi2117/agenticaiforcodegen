import { withGrepWorker } from "./grep-worker";
import { runShell } from "./shell-sandbox";
import { recordUndoSnapshot } from "./undo-stack";
export { resolveBashExecutable } from "./shell-sandbox";
import { lstat, mkdir, readFile, readdir, writeFile } from "fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "path";
import { toolInputSchemas, Mode, type ModeType } from "@nightcode/shared";

const MAX_EDIT_BYTES = 4 * 1024 * 1024;
const MAX_FILE_SIZE = 10_000;
const MAX_RESULTS = 200;
const MAX_MATCHES = 50;
const MAX_GREP_FILE_BYTES = 1_000_000;

// Match against paths from our own traversal. A model-supplied glob must never
// choose the traversal root, even when it contains absolute paths or "..".
async function* matchingFiles(root: string, pattern: string, signal?: AbortSignal) {
  const glob = new Bun.Glob(pattern.replace(/^\.\//, ""));
  async function* visit(dir: string): AsyncGenerator<string> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.isSymbolicLink() || privateFile(entry.name)) continue;
      const file = join(dir, entry.name);
      const name = relative(root, file).split(sep).join("/");
      if (entry.isDirectory() && (pattern.includes("/") || pattern === "**")) yield* visit(file);
      if (entry.isFile() && glob.match(name)) yield file;
    }
  }
  yield* visit(root);
}

async function runGrep(
  pattern: string,
  cwd: string,
  resolved: string,
  include?: string,
  signal?: AbortSignal,
) {
  return withGrepWorker(pattern, signal, async (scan, stop) => {
    const candidateFiles = (await lstat(resolved)).isFile()
      ? [resolved]
      : matchingFiles(resolved, include ?? "**/*", stop);

    const matches: { file: string; line: number; content: string }[] = [];
    let totalMatches = 0;
    let truncated = false;

    for await (const filePath of candidateFiles) {
      let info;
      try {
        info = await lstat(filePath);
      } catch {
        continue;
      }
      if (!info.isFile() || info.size > MAX_GREP_FILE_BYTES) continue;

      let content: string;
      try {
        content = await readFile(filePath, "utf-8");
      } catch {
        continue;
      }

      // Skip likely binary files containing NUL bytes.
      if (content.includes("\0")) continue;

      const { hits, count } = await scan(content, MAX_MATCHES - matches.length);
      for (const hit of hits) matches.push({ file: relative(cwd, filePath), ...hit });
      totalMatches += count;
      truncated = totalMatches > matches.length;
    }

    if (matches.length === 0) {
      return { matches: [], message: "No matches found" };
    }

    return { matches, ...(truncated ? { truncated: true, totalMatches } : {}) };
  });
}

function privateFile(name: string) {
  return (/^\.env(?:\.|$)/i.test(name) && name.toLowerCase() !== ".env.example") ||
    /^(?:\.nightcode|\.git|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json)$|\.(?:pem|key|p12|pfx)$/i.test(name);
}

async function resolveInsideCwd(path: string) {
  const cwd = process.cwd();
  const resolved = resolve(cwd, path);
  const rel = relative(cwd, resolved);

  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error("Path is outside the project directory");
  }

  const segments = rel.split(sep).filter(Boolean);
  for (const segment of segments) {
    if (process.platform === "win32" && /:|[. ]$/.test(segment)) {
      throw new Error("Invalid Windows file name");
    }
    if (privateFile(segment)) {
      throw new Error("Credential and repository metadata files are private");
    }
  }
  let current = cwd;
  let info = await lstat(cwd);
  for (const segment of segments) {
    current = join(current, segment);
    try {
      info = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { cwd, resolved, info: undefined };
      }
      throw error;
    }
    if (info.isSymbolicLink()) throw new Error("Symbolic links are not supported");
    if (!info.isFile() && !info.isDirectory()) throw new Error("Unsupported file type");
  }
  return { cwd, resolved, info };
}

// The SDK can deliver multiple edits in one turn. Serialize read-modify-write
// operations so two approved edits cannot both start from the same old content.
let fileMutation = Promise.resolve();

export async function executeLocalTool(
  toolName: string,
  input: unknown,
  mode: ModeType,
  signal?: AbortSignal,
  sessionId?: string,
) {
  signal?.throwIfAborted();
  if (mode !== Mode.BUILD && !["readFile", "listDirectory", "glob", "grep"].includes(toolName)) {
    throw new Error(`Tool ${toolName} is not available in PLAN mode`);
  }
  if (toolName === "writeFile" || toolName === "editFile") {
    const result = fileMutation.then(() => runTool(toolName, input, signal, sessionId));
    // Return the original rejection to the caller while keeping the queue usable.
    fileMutation = result.then(() => undefined, () => undefined);
    return result;
  }
  return runTool(toolName, input, signal, sessionId);
}

async function runTool(toolName: string, input: unknown, signal?: AbortSignal, sessionId?: string) {
  signal?.throwIfAborted();
  switch (toolName) {
    case "readFile": {
      const { path } = toolInputSchemas.readFile.parse(input);
      const { resolved, info } = await resolveInsideCwd(path);
      if (!info?.isFile()) throw new Error("Expected an existing file");
      const content = await Bun.file(resolved).slice(0, MAX_FILE_SIZE * 4).text();
      if (info.size > MAX_FILE_SIZE * 4) {
        return { content: content.slice(0, MAX_FILE_SIZE), truncated: true, totalBytes: info.size };
      }
      return content.length > MAX_FILE_SIZE
        ? { content: content.slice(0, MAX_FILE_SIZE), truncated: true, totalLength: content.length }
        : { content };
    }
    case "listDirectory": {
      const { path } = toolInputSchemas.listDirectory.parse(input);
      const { cwd, resolved } = await resolveInsideCwd(path);
      const entries = await readdir(resolved, { withFileTypes: true });
      const results: { name: string; type: "file" | "directory" }[] = [];

      for (const entry of entries) {
        if (entry.name.startsWith(".") || entry.name === "node_modules" || privateFile(entry.name)) continue;
        if (!entry.isFile() && !entry.isDirectory()) continue;
        results.push({ name: entry.name, type: entry.isDirectory() ? "directory" : "file" });
      }

      results.sort((a, b) =>
        a.type !== b.type ? (a.type === "directory" ? -1 : 1) : a.name.localeCompare(b.name),
      );
      return { path: relative(cwd, resolved) || ".", entries: results.slice(0, MAX_RESULTS), truncated: results.length > MAX_RESULTS };
    }
    case "glob": {
      const { pattern, path } = toolInputSchemas.glob.parse(input);
      const { cwd, resolved } = await resolveInsideCwd(path);
      const files: string[] = [];
      let truncated = false;

      for await (const match of matchingFiles(resolved, pattern, signal)) {
        if (files.length >= MAX_RESULTS) {
          truncated = true;
          break;
        }
        files.push(relative(cwd, match));
      }

      files.sort();
      return { files, ...(truncated ? { truncated: true } : {}) };
    }
    case "grep": {
      const { pattern, path, include } = toolInputSchemas.grep.parse(input);
      const { cwd, resolved } = await resolveInsideCwd(path);
      return await runGrep(pattern, cwd, resolved, include, signal);
    }
    case "writeFile": {
      const { path, content } = toolInputSchemas.writeFile.parse(input);
      const { cwd, resolved, info } = await resolveInsideCwd(path);
      if (info && (!info.isFile() || info.nlink > 1)) throw new Error("Expected a regular file without hard links");
      if (sessionId) await recordUndoSnapshot(sessionId, "writeFile", path, cwd);
      await mkdir(dirname(resolved), { recursive: true });
      await writeFile(resolved, content, "utf-8");
      return {
        success: true as const,
        created: !info,
        path: relative(cwd, resolved),
        bytesWritten: Buffer.byteLength(content, "utf-8"),
      };
    }
    case "editFile": {
      const { path, oldString, newString } = toolInputSchemas.editFile.parse(input);
      const { cwd, resolved, info } = await resolveInsideCwd(path);
      if (!info?.isFile() || info.nlink > 1) throw new Error("Expected an existing file without hard links");
      if (info.size > MAX_EDIT_BYTES) throw new Error("File exceeds the 4 MiB edit limit");
      const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(resolved));
      if (content.includes("\0")) throw new Error("Cannot edit binary files");
      const index = content.indexOf(oldString);

      if (index === -1) throw new Error("oldString not found in file");
      if (content.indexOf(oldString, index + 1) !== -1) throw new Error("oldString is ambiguous");

      if (sessionId) await recordUndoSnapshot(sessionId, "editFile", path, cwd);
      await writeFile(resolved, content.replace(oldString, () => newString), "utf-8");
      return { success: true as const, path: relative(cwd, resolved) };
    }
    case "bash": {
      const { command, timeout } = toolInputSchemas.bash.parse(input);
      return runShell(command, timeout, signal);
    }
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
};
