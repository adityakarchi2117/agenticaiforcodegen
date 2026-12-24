import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { AuthenticatedEnv } from "./middleware/require-auth";

// Dedicated process only. Never fall back to the developer's DATABASE_URL.
const target = process.env.NIGHTCODE_TEST_DATABASE_URL;
test.skipIf(!target)("Postgres session ownership, validation and streamed history", async () => {
  const url = new URL(target!);
  if (process.env.DATABASE_URL !== target || url.hostname !== "127.0.0.1" || !url.pathname.endsWith("_test")) {
    throw new Error("Set DATABASE_URL and NIGHTCODE_TEST_DATABASE_URL to the same isolated 127.0.0.1 database ending in _test");
  }
  const { db } = await import("@nightcode/database/client");
  const { default: sessions } = await import("./routes/sessions");
  const { default: chat } = await import("./routes/chat");
  const owner = crypto.randomUUID();
  const app = new Hono<AuthenticatedEnv>()
    .use("*", async (c, next) => {
      c.set("userId", c.req.header("X-Test-User") ?? owner);
      await next();
    })
    .route("/sessions", sessions)
    .route("/chat", chat);
  const post = (path: string, body: unknown) => app.request(path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  try {
    for (const title of ["  ", "x".repeat(257)]) {
      expect((await post("/sessions", { title })).status).toBe(400);
    }
    const created = await post("/sessions", { title: " First ", userId: "other" });
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };
    const list = await (await app.request("/sessions")).json();
    expect(list).toMatchObject([{ id, title: "First" }]);
    const foreign = await app.request("/sessions/" + id, { headers: { "X-Test-User": "other" } });
    expect(foreign.status).toBe(404);
    const body = {
      id, mode: "PLAN", model: "qwen3.5:9b",
      messages: [{ id: "test", role: "user", parts: [{ type: "text", text: "" }] }],
    };
    const response = await post("/chat", body);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("text-delta");
    const saved = await (await app.request("/sessions/" + id)).json();
    expect(saved).toMatchObject({ userId: owner, messages: [{ role: "user" }, { role: "assistant" }] });
    expect((await post("/chat", body)).status).toBe(409);
    await db.session.update({ where: { id, userId: owner }, data: { messages: { malformed: true } } });
    expect((await app.request("/sessions/" + id)).status).toBe(409);
  } finally {
    await db.session.deleteMany({ where: { userId: owner } });
    await db.$disconnect();
  }
});
