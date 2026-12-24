import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { db } from "@nightcode/database/client";
import { requireAuth, type Authenticate, type AuthenticatedEnv } from "./middleware/require-auth";
import { rateLimit } from "./middleware/rate-limit";
import sessions from "./routes/sessions";
import chat from "./routes/chat";
import auth from "./routes/auth";

function limitBody(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: c => c.json({ error: "Request body too large" }, 413),
  });
}

export function createApp(authenticate: Authenticate) {
  const app = new Hono<AuthenticatedEnv>();
  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return c.json({ error: error.message || "Request failed" }, error.status);
    }
    console.error("Unhandled server error", error instanceof Error ? error.name : typeof error);
    return c.json({ error: "Internal server error" }, 500);
  });

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Request-Id", crypto.randomUUID());
    await next();
  });
  const protect = requireAuth(authenticate);
  app.use("/sessions/*", protect, rateLimit(120), limitBody(16 * 1024));
  app.use("/chat/*", protect, rateLimit(30), limitBody(1024 * 1024));

  return app
    .get("/health", c => c.json({ status: "ok" }))
    .get("/ready", async c => {
      try {
        // Probe the expected schema including an actual database round trip.
        await db.session.findFirst({ select: { id: true } });
        return c.json({ status: "ready" });
      } catch {
        return c.json({ status: "unavailable" }, 503);
      }
    })
    .route("/auth", auth)
    .route("/sessions", sessions)
    .route("/chat", chat);
}
