import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearUndoStack, peekUndoCount, recordUndoSnapshot, undoLastEdit } from "./undo-stack";

describe("undo stack", () => {
  test("restores edited file bytes and deletes newly created files in LIFO order", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nightcode-undo-"));
    const sessionId = "sess-" + crypto.randomUUID();

    try {
      const existing = join(dir, "app.ts");
      await writeFile(existing, "const v = 1;\n", "utf-8");

      // Edit existing file
      expect(await recordUndoSnapshot(sessionId, "editFile", "app.ts", dir)).toBe(true);
      await writeFile(existing, "const v = 2;\n", "utf-8");

      // Create brand-new file
      const created = join(dir, "new.ts");
      expect(await recordUndoSnapshot(sessionId, "writeFile", "new.ts", dir)).toBe(true);
      await writeFile(created, "export const x = 1;\n", "utf-8");
      expect(peekUndoCount(sessionId)).toBe(2);

      // First undo removes newly created file
      const first = await undoLastEdit(sessionId, dir);
      expect(first).toEqual({ undone: true, path: "new.ts", action: "deleted" });
      expect(existsSync(created)).toBe(false);

      // Second undo restores original content
      const second = await undoLastEdit(sessionId, dir);
      expect(second).toEqual({ undone: true, path: "app.ts", action: "restored" });
      expect(await readFile(existing, "utf-8")).toBe("const v = 1;\n");

      // Empty stack reports cleanly
      expect(await undoLastEdit(sessionId, dir)).toEqual({
        undone: false,
        reason: "Nothing to undo in this session.",
      });
    } finally {
      clearUndoStack(sessionId);
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("refuses snapshots outside workspace or for private files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nightcode-undo-sec-"));
    const sessionId = "sess-" + crypto.randomUUID();
    try {
      expect(await recordUndoSnapshot(sessionId, "writeFile", "../escape.txt", dir)).toBe(false);
      expect(await recordUndoSnapshot(sessionId, "writeFile", ".env", dir)).toBe(false);
      expect(peekUndoCount(sessionId)).toBe(0);
    } finally {
      clearUndoStack(sessionId);
      await rm(dir, { recursive: true, force: true });
    }
  });
});
