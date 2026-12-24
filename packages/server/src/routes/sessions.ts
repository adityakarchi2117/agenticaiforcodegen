import { safeValidateUIMessages } from "ai";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { db } from "@nightcode/database/client";

import type { AuthenticatedEnv } from "../middleware/require-auth";

const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(256),
  workspace: z.string().trim().min(1).max(512).optional(),
});

const renameSessionSchema = z.object({
  title: z.string().trim().min(1).max(256),
});

const createSessionValidator = zValidator(
  "json", createSessionSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: "Invalid request body" }, 400);
  }
});

const renameSessionValidator = zValidator(
  "json", renameSessionSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: "Invalid request body" }, 400);
  }
});

const listValidator = zValidator("query", z.object({
  limit: z.string().regex(/^(?:[1-9]\d?|100)$/).optional(),
  cursor: z.string().trim().min(1).max(128).optional(),
  q: z.string().trim().max(256).optional(),
  workspace: z.string().trim().min(1).max(512).optional(),
}), (result, c) => {
  if (!result.success) return c.json({ error: "Invalid session list parameters" }, 400);
});

const app = new Hono<AuthenticatedEnv>()
  .get("/", listValidator, async (c) => {
    const userId = c.get("userId");
    const { cursor, limit, q, workspace } = c.req.valid("query");
    const pageSize = Number(limit ?? 50);
    const anchor = cursor ? await db.session.findUnique({
      where: { id: cursor, userId },
      select: { createdAt: true, id: true },
    }) : null;
    if (cursor && !anchor) return c.json({ error: "Invalid session cursor" }, 400);

    // Match both ordering columns so sessions created in the same millisecond are retained.
    const sessions = await db.session.findMany({
      where: {
        userId,
        ...(workspace && { workspace }),
        ...(anchor && { OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ] }),
        ...(q && { title: { contains: q.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } }),
      },
      take: pageSize + 1,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        title: true,
        workspace: true,
        createdAt: true,
      },
    });

    if (sessions.length > pageSize) {
      sessions.pop();
      c.header("X-Next-Cursor", sessions[pageSize - 1]!.id);
    }
    return c.json(sessions);
  })
  .get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!id.trim() || id.length > 128) {
      return c.json({ error: "Invalid session id" }, 400);
    }
    const userId = c.get("userId");

    const session = await db.session.findUnique({
      where: { id, userId },
    });

    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }

    const history = session.messages;
    if (!Array.isArray(history) ||
        (history.length && !(await safeValidateUIMessages({ messages: history })).success)) {
      return c.json({ error: "Invalid saved history. Start a new session." }, 409);
    }

    return c.json(session);
  })
  .post("/", createSessionValidator, async (c) => {
    const userId = c.get("userId");
    const data = c.req.valid("json");

    const session = await db.session.create({
      data: {
        ...data,
        userId,
      },
    });

    return c.json(session, 201);
  })
  .patch("/:id", renameSessionValidator, async (c) => {
    const id = c.req.param("id");
    if (!id.trim() || id.length > 128) {
      return c.json({ error: "Invalid session id" }, 400);
    }
    const userId = c.get("userId");
    const { title } = c.req.valid("json");

    const updated = await db.session.updateMany({
      where: { id, userId },
      data: { title },
    });

    if (updated.count === 0) {
      return c.json({ error: "Session not found" }, 404);
    }

    return c.json({ id, title });
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (!id.trim() || id.length > 128) {
      return c.json({ error: "Invalid session id" }, 400);
    }
    const userId = c.get("userId");

    const deleted = await db.session.deleteMany({
      where: { id, userId },
    });

    if (deleted.count === 0) {
      return c.json({ error: "Session not found" }, 404);
    }

    return c.json({ id, deleted: true });
  });

export default app;
