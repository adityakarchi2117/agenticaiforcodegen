// Dedicated process only. Isolate CLI credentials, workspace and all provider traffic.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { RouterProvider } from "react-router";
import { testRender } from "@opentui/react/test-utils";

const target = process.env.NIGHTCODE_TEST_DATABASE_URL;
assert(target && target === process.env.DATABASE_URL);
const url = new URL(target);
assert(url.hostname === "127.0.0.1" && url.pathname.endsWith("_test"));
const root = process.env.NIGHTCODE_E2E_ROOT ?? mkdtempSync(join(tmpdir(), "nightcode-e2e-"));
if (homedir() !== root) {
  if (process.env.NIGHTCODE_E2E_ROOT) {
    throw new Error(`Expected homedir() (${homedir()}) to match ${root}`);
  }
  const proc = Bun.spawn([process.execPath, ...process.argv.slice(1)], {
    env: { ...process.env, HOME: root, USERPROFILE: root, NIGHTCODE_E2E_ROOT: root },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  rmSync(root, { recursive: true, force: true });
  process.exit(code);
}
const cwd = process.cwd();
assert.equal(homedir(), root);
process.chdir(root);
const owner = crypto.randomUUID();
const real = process.argv.includes("--ollama");
let token = crypto.randomUUID();
let challenge = "";
let offline = false;
let write = false;
const provider = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/oauth/authorize") {
      challenge = url.searchParams.get("code_challenge")!;
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", url.searchParams.get("state")!);
      callback.searchParams.set("code", "synthetic");
      return Response.redirect(callback.href);
    }
    if (url.pathname === "/oauth/token") {
      const body = new URLSearchParams(await req.text());
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.get("code_verifier")!));
      if (body.get("code") !== "synthetic" || Buffer.from(digest).toString("base64url") !== challenge) {
        return new Response(null, { status: 400 });
      }
      challenge = "";
      return Response.json({ access_token: token });
    }
    if (url.pathname === "/api/tags") return Response.json({ models: [] });
    if (url.pathname === "/api/chat") {
      const payload = await req.json() as { tools?: { function: { name: string } }[] };
      const build = payload.tools?.some(tool => tool.function.name === "writeFile");
      if (write && !build) return new Response("BUILD tool missing", { status: 400 });
      const message = write
        ? { role: "assistant", content: "", tool_calls: [{ function: {
            name: "writeFile", arguments: { path: "result.txt", content: "verified" },
          } }] }
        : { role: "assistant", content: build ? "Build complete" : "Plan complete" };
      write = false;
      const common = { model: "qwen3.5:9b", created_at: new Date().toISOString() };
      const chunks = [
        { ...common, message, done: false },
        { ...common, message: { role: "assistant", content: "" }, done: true, done_reason: "stop", eval_count: 3, prompt_eval_count: 10 },
      ];
      return new Response(chunks.map(c => JSON.stringify(c) + "\n").join(""), {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    return new Response(null, { status: 404 });
  },
});
process.env.CLERK_FRONTEND_API = provider.url.origin;
process.env.CLERK_OAUTH_CLIENT_ID = "local-test";
process.env.OLLAMA_BASE_URL = real ? "http://127.0.0.1:11434" : provider.url.origin;
process.env.GROQ_API_KEY = process.env.GEMINI_API_KEY = "local-test";
const { createApp } = await import("../../server/src/app");
const { db } = await import("../../database/src/client");
const app = createApp(async req => {
  if (offline) throw new Error("offline");
  return req.headers.get("Authorization") === "Bearer " + token ? { userId: owner } : null;
});
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch, idleTimeout: 255 });
process.env.API_URL = server.url.origin;
const { createRouter } = await import("./router");
const { performLogin } = await import("./lib/oauth");
const { getAuth } = await import("./lib/auth");
const { apiClient } = await import("./lib/api-client");
const router = createRouter();
const login = () => performLogin(async url => { assert.equal((await fetch(url)).status, 200); });
try {
  assert.equal((await fetch(server.url.origin + "/ready")).status, 200);
  assert.equal((await apiClient.sessions.$get({ query: {} })).status, 401);
  await login();
  offline = true;
  assert.equal((await apiClient.sessions.$get({ query: {} })).status, 503);
  assert(getAuth());
  offline = false;
  token = crypto.randomUUID();
  assert.equal((await apiClient.sessions.$get({ query: {} })).status, 401);
  assert.equal(getAuth(), null);
  await login();
  assert.equal((await apiClient.sessions.$get({ query: {} })).status, 200);
  const large = await fetch(server.url.origin + "/sessions", {
    method: "POST", body: "x".repeat(17000), headers: { Authorization: "Bearer " + token },
  });
  assert.equal(large.status, 413);
  console.log("PASS login, outage, expiry, renewed login and body limit");

  const ui = await testRender(<RouterProvider router={router} />, { width: 135, height: 46 });
  const waitFor = async (description: string, ready: () => boolean | Promise<boolean>) => {
    const deadline = Date.now() + (real ? 180000 : 8000);
    do {
      let done = false;
      await act(async () => {
        await Bun.sleep(real ? 150 : 50);
        await ui.renderOnce();
        done = await ready();
      });
      if (done) return;
    } while (Date.now() < deadline);
    throw new Error(description + " timed out\n" + ui.captureCharFrame());
  };
  const visible = (text: string) => waitFor(text, () => ui.captureCharFrame().includes(text));
  const send = async (text: string) => {
    await act(async () => ui.mockInput.typeText(text));
    await act(async () => ui.mockInput.pressEnter());
  };
  const loaded = async (count: number) => {
    const row = await db.session.findFirst({ where: { userId: owner } });
    return Array.isArray(row?.messages) && row.messages.length === count;
  };
  try {
    await visible("BUILD");
    await act(async () => ui.mockInput.pressTab());
    await visible("PLAN");
    await send("Write a TypeScript function add(a,b) in one line. Do not use tools.");
    await waitFor("PLAN stream and persistence", () => loaded(2));
    const path = router.state.location.pathname;
    assert.match(path, /^\/sessions\/[^/]+$/);
    const row = await db.session.findFirstOrThrow({ where: { userId: owner } });
    const messages = row.messages as unknown as { id: string; parts: { text?: string }[] }[];
    const answer = messages[1]!.parts.find(part => part.text?.trim())?.text;
    assert(answer && messages[1]!.id);
    const marker = real ? (answer.match(/\b(?:return|function|number|const|add)\b/)?.[0] ?? answer.trim().slice(0, 6)) : "Plan complete";
    await visible(marker);
    await act(async () => { await router.navigate("/"); });
    await visible("Local terminal");
    await act(async () => { await router.navigate(path); });
    await visible(marker);
    console.log("PASS terminal PLAN, stream, stored assistant ID and session reload");
    if (!real) {
      await act(async () => ui.mockInput.pressTab());
      await visible("BUILD");
      for (const allow of [false, true]) {
        write = true;
        await send("Create result.txt in this project");
        await visible("Approval required");
        assert(!existsSync("result.txt"));
        await act(async () => ui.mockInput.pressKey(allow ? "y" : "n"));
        await waitFor("completed tool turn", () => loaded(allow ? 6 : 4));
        assert.equal(existsSync("result.txt"), allow);
      }
      assert.equal(readFileSync("result.txt", "utf8"), "verified");
      console.log("PASS BUILD rejection, approval, actual file write and tool continuation");
    }
    await send("/logout");
    await waitFor("logout", () => !getAuth());
    assert.equal((await apiClient.sessions.$get({ query: {} })).status, 401);
    console.log("PASS logout and denied access");
  } finally {
    await act(async () => ui.renderer.destroy());
  }
} finally {
  router.dispose();
  await server.stop(true);
  await provider.stop(true);
  await db.session.deleteMany({ where: { userId: owner } });
  await db.$disconnect();
  process.chdir(cwd);
  if (!process.env.NIGHTCODE_E2E_ROOT) {
    rmSync(root, { recursive: true, force: true });
  }
}
