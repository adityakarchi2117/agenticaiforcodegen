import { createMiddleware } from "hono/factory";

export type AuthenticatedEnv = {
  Variables: { userId: string };
};

export type Authenticate = (request: Request) => Promise<{ userId: string } | null>;

export function requireAuth(authenticate: Authenticate) {
  return createMiddleware<AuthenticatedEnv>(async (c, next) => {
    const denied = () => c.json({ error: "Unauthorized. Run /login to continue." }, 401);
    if (!c.req.header("Authorization")?.match(/^Bearer \S+$/i)) return denied();

    let auth;
    try {
      auth = await authenticate(c.req.raw);
    } catch {
      return c.json({ error: "Authentication service unavailable. Try again." }, 503);
    }
    if (!auth?.userId) return denied();
    c.set("userId", auth.userId);
    await next();
  });
}
