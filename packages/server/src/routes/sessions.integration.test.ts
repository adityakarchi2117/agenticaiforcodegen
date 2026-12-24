import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { AuthenticatedEnv } from "../middleware/require-auth";

const target = process.env.NIGHTCODE_TEST_DATABASE_URL;
test.skipIf(!target)("session pages preserve timestamp ties and scope search and cursors by owner", async () => {
  const url = new URL(target!);
  if (process.env.DATABASE_URL !== target || url.hostname !== "127.0.0.1" || !url.pathname.endsWith("_test")) {
    throw new Error("Use matching loopback DATABASE_URL and NIGHTCODE_TEST_DATABASE_URL ending in _test");
  }
  const { db } = await import("@nightcode/database/client");
  const { default: sessions } = await import("./sessions");
  const userId = crypto.randomUUID();
  const app = new Hono<AuthenticatedEnv>()
    .use("*", async (c, next) => {
      c.set("userId", userId);
      await next();
    })
    .route("/sessions", sessions);
  const createdAt = new Date();
  const other = crypto.randomUUID();
  try {
    await db.session.createMany({ data: [
      { userId, createdAt, id: userId + "a", title: "First budget 20%" },
      { userId, createdAt, id: userId + "b", title: "Second budget 200" },
      { userId, createdAt, id: userId + "c", title: "Third budget 20%" },
      { userId: other, createdAt, id: other, title: "Private budget 20%" },
    ] });
    for (const invalid of ["limit=0", "limit=101", "limit=2.5", "cursor=", "cursor=" + other]) {
      expect((await app.request("/sessions?" + invalid)).status).toBe(400);
    }
    const first = await app.request("/sessions?limit=2");
    expect(await first.json()).toMatchObject([{ id: userId + "c" }, { id: userId + "b" }]);
    const cursor = first.headers.get("X-Next-Cursor");
    expect(cursor).toBe(userId + "b");
    const last = await app.request("/sessions?limit=2&cursor=" + cursor);
    expect(await last.json()).toMatchObject([{ id: userId + "a" }]);
    expect(last.headers.has("X-Next-Cursor")).toBe(false);
    const search = await app.request("/sessions?q=BUDGET%2020%25");
    expect(await search.json()).toMatchObject([{ id: userId + "c" }, { id: userId + "a" }]);
  } finally {
    await db.session.deleteMany({ where: { userId: { in: [userId, other] } } });
    await db.$disconnect();
  }
});
