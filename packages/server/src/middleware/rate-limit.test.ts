import { expect, test } from "bun:test";
import { Hono } from "hono";
import { requireAuth, type AuthenticatedEnv } from "./require-auth";
import { rateLimit } from "./rate-limit";

test("authentication failures, per-user budgets and retry window", async () => {
  let time = 0;
  const app = new Hono<AuthenticatedEnv>()
    .use("*", requireAuth(async request => {
      const id = request.headers.get("Authorization")!.slice(7);
      if (id === "offline") throw new Error("Provider failed");
      return id === "expired" ? null : { userId: id };
    }), rateLimit(1, () => time))
    .get("/", c => c.text(c.get("userId")));
  const get = (token: string) => app.request("/", { headers: { Authorization: "Bearer " + token } });
  expect((await get("offline")).status).toBe(503);
  expect((await get("expired")).status).toBe(401);
  expect(await (await get("one")).text()).toBe("one");
  const limited = await get("one");
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("60");
  expect((await get("two")).status).toBe(200);
  time += 60_000;
  expect((await get("one")).status).toBe(200);
});
