import { db } from "@nightcode/database/client";
import options from "./index";

const server = Bun.serve(options);
console.info("NightCode listening", { port: server.port, hostname: server.hostname });
let draining = false;
async function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => { void server.stop(true); }, 30_000);
  try {
    await server.stop(false);
  } finally {
    clearTimeout(deadline);
    await db.$disconnect();
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
