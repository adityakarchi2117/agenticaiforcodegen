import { createApp } from "./app";
import { authenticateOAuthRequest } from "./lib/auth";

const app = createApp(authenticateOAuthRequest);
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}
export type AppType = typeof app;

export default {
  hostname: process.env.NIGHTCODE_HOST || "127.0.0.1",
  port,
  fetch: app.fetch,
  maxRequestBodySize: 1024 * 1024,
  idleTimeout: 255,
};
