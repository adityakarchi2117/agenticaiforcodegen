import { createMiddleware } from "hono/factory";
import type { AuthenticatedEnv } from "./require-auth";

// A process-local budget. Keep the number of tracked principals bounded, even
// during bursts. Reverse proxies should also limit requests before authentication.
export function rateLimit(limit: number, now = Date.now) {
  const counts = new Map<string, number>();
  let reset = 0;
  return createMiddleware<AuthenticatedEnv>(async (c, next) => {
    const time = now();
    if (time >= reset) {
      counts.clear();
      reset = time + 60_000;
    }
    const key = c.get("userId");
    const count = counts.get(key) ?? 0;
    if (count >= limit || (!count && counts.size >= 10_000)) {
      c.header("Retry-After", String(Math.max(1, Math.ceil((reset - time) / 1000))));
      return c.json({ error: "Request limit reached. Try again shortly." }, 429);
    }
    counts.set(key, count + 1);
    await next();
  });
}
