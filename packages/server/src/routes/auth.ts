import { Hono } from "hono";

const app = new Hono().get("/callback", (c) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  const { code, state, error } = c.req.query();
  if (!state || (!code && !error)) {
    return c.text("Missing authorization result or state", 400);
  }
  if (state.length > 2048 || (code !== undefined && code.length > 2048)) {
    return c.text("Invalid authentication state", 400);
  }

  try {
    const payload = JSON.parse(Buffer.from(state, "base64url").toString());
    const { port, nonce } = payload;
    if (!Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof nonce !== "string" || !nonce.trim() || nonce.length > 256) {
      return c.text("Invalid authentication state", 400);
    }
    const query = new URLSearchParams({ state });
    if (error) query.set("error", "access_denied");
    else query.set("code", code!);
    return c.redirect(`http://127.0.0.1:${port}/callback?${query}`);
  } catch {
    return c.text("Invalid authentication state", 400);
  }
});

export default app;
