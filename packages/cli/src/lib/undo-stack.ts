import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const MAX_UNDO_ENTRIES = 25;
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;

export type FileSnapshot = {
  path: string;
  absolutePath: string;
  toolName: "writeFile" | "editFile";
  existed: boolean;
  previousContent: Buffer | null;
  timestamp: number;
};

const stacks = new Map<string, FileSnapshot[]>();

function isPrivateName(name: string): boolean {
  return (
    (/^\.env(?:\.|$)/i.test(name) && name.toLowerCase() !== ".env.example") ||
    /^(?:\.nightcode|\.git|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json)$|\.(?:pem|key|p12|pfx)$/i.test(
      name,
    )
  );
}

async function resolveSafePath(targetPath: string, cwd: string = process.cwd()) {
  const resolved = resolve(cwd, targetPath);
  const rel = relative(cwd, resolved);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) {
    throw new Error("Path is outside the project directory");
  }
  const segments = rel.split(sep).filter(Boolean);
  let current = cwd;
  for (const segment of segments) {
    if (isPrivateName(segment)) {
      throw new Error("Cannot snapshot or undo private file");
    }
    current = join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new Error("Symbolic links are not supported");
      }
      if (!info.isFile() && !info.isDirectory()) {
        throw new Error("Unsupported file type");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { absolutePath: resolved, relativePath: rel, exists: false as const };
      }
      throw error;
    }
  }
  const finalInfo = await lstat(resolved);
  return {
    absolutePath: resolved,
    relativePath: rel,
    exists: true as const,
    info: finalInfo,
  };
}

export async function recordUndoSnapshot(
  sessionId: string,
  toolName: "writeFile" | "editFile",
  targetPath: string,
  cwd: string = process.cwd(),
): Promise<boolean> {
  if (!sessionId || !targetPath) return false;
  let safe;
  try {
    safe = await resolveSafePath(targetPath, cwd);
  } catch {
    return false;
  }

  let existed = false;
  let previousContent: Buffer | null = null;
  if (safe.exists) {
    if (!safe.info.isFile() || safe.info.nlink > 1 || safe.info.size > MAX_SNAPSHOT_BYTES) {
      return false;
    }
    existed = true;
    previousContent = await readFile(safe.absolutePath);
  }

  const stack = stacks.get(sessionId) ?? [];
  stack.push({
    path: safe.relativePath,
    absolutePath: safe.absolutePath,
    toolName,
    existed,
    previousContent,
    timestamp: Date.now(),
  });
  if (stack.length > MAX_UNDO_ENTRIES) {
    stack.shift();
  }
  stacks.set(sessionId, stack);
  return true;
}

export function peekUndoCount(sessionId: string): number {
  return stacks.get(sessionId)?.length ?? 0;
}

export type UndoResult =
  | { undone: false; reason: string }
  | { undone: true; path: string; action: "restored" | "deleted" };

export async function undoLastEdit(
  sessionId: string,
  cwd: string = process.cwd(),
): Promise<UndoResult> {
  const stack = stacks.get(sessionId);
  const snapshot = stack?.pop();
  if (!snapshot) {
    return { undone: false, reason: "Nothing to undo in this session." };
  }

  const safe = await resolveSafePath(snapshot.absolutePath, cwd);
  if (snapshot.existed) {
    if (safe.exists && (!safe.info.isFile() || safe.info.nlink > 1)) {
      throw new Error(`Cannot safely restore ${snapshot.path}`);
    }
    await mkdir(dirname(safe.absolutePath), { recursive: true });
    await writeFile(safe.absolutePath, snapshot.previousContent ?? Buffer.alloc(0));
    return { undone: true, path: snapshot.path, action: "restored" };
  }

  if (safe.exists) {
    if (!safe.info.isFile() || safe.info.nlink > 1) {
      throw new Error(`Cannot safely remove ${snapshot.path}`);
    }
    await unlink(safe.absolutePath);
  }
  return { undone: true, path: snapshot.path, action: "deleted" };
}

export function clearUndoStack(sessionId: string) {
  stacks.delete(sessionId);
}
