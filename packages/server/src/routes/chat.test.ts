import { expect, test } from "bun:test";
import { Hono } from "hono";
import { MockLanguageModelV3 } from "ai/test";
import type { Prisma } from "@nightcode/database";
import type { AuthenticatedEnv } from "../middleware/require-auth";
import { DEFAULT_CLARIFICATION_MESSAGE, evaluateScopeGuard } from "../scope-guard";
import { createChatRoute } from "./chat";

const user = { id: "u", role: "user", parts: [{ type: "text", text: "Read src/main.ts" }] };
const result = {
  id: "a", role: "assistant",
  parts: [{
    type: "tool-readFile", toolCallId: "call1", state: "output-available",
    input: { path: "src/main.ts" }, output: "content",
  }],
};

function setup(history: Prisma.JsonValue = [], fail = false, saveMode: "ok" | "error" | "race" = "ok") {
  const saved: Prisma.InputJsonValue[] = [];
  const updatedAt = new Date("2099-01-01"); // exercise clock skew
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          if (fail) {
            controller.enqueue({ type: "error", error: new Error("private provider details") });
          } else {
            controller.enqueue({ type: "text-start", id: "1" });
            controller.enqueue({ type: "text-delta", id: "1", delta: "reply" });
            controller.enqueue({ type: "text-end", id: "1" });
            controller.enqueue({
              type: "finish", finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            });
          }
          controller.close();
        },
      }),
    }),
  });
  const chat = createChatRoute({
    async load(key) {
      expect(key).toEqual({ id: "s", userId: "owner" });
      return { messages: history, updatedAt };
    },
    async save(key, messages, nextVersion) {
      expect(nextVersion.getTime()).toBe(updatedAt.getTime() + 1);
      if (saveMode === "error") throw new Error("private database details");
      if (saveMode === "race" && saved.length) return false;
      expect(key).toEqual({ id: "s", userId: "owner", updatedAt });
      saved.push(messages);
      return true;
    },
  }, () => ({ model, provider: "groq", modelId: "openai/gpt-oss-120b" }),
  params => evaluateScopeGuard({
    ...params, classifier: async () => ({ category: "tech_question", reason: "general" }),
  }));
  const app = new Hono<AuthenticatedEnv>()
    .use("*", async (c, next) => { c.set("userId", "owner"); await next(); })
    .route("/chat", chat);
  const send = (messages: unknown[], mode = "PLAN") => app.request("/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "s", mode, model: "openai/gpt-oss-120b", messages }),
  });
  return { send, saved, model };
}

test("malformed messages, duplicate IDs and invalid continuations cannot start a stream", async () => {
  const { send, saved, model } = setup();
  for (const messages of [
    [{ ...user, role: "system" }],
    [{ ...user, parts: [{ type: "text", text: 5 }] }],
    [user, user],
    [result],
    [user, { ...result, parts: [{ ...result.parts[0], type: "tool-bash" }] }],
    [user, { ...result, parts: [{ ...result.parts[0], state: "input-available", output: undefined }] }],
  ]) {
    expect((await send(messages)).status).toBe(400);
  }
  expect(saved).toHaveLength(0);
  expect(model.doStreamCalls).toHaveLength(0);
});

test("saved message IDs cannot be overwritten and malformed history is preserved", async () => {
  for (const history of [[user], { invalid: true }]) {
    const { send, saved } = setup(history);
    expect((await send([user])).status).toBe(409);
    expect(saved).toHaveLength(0);
  }
});

test("empty user text streams and persists a clarification without model calls", async () => {
  const { send, saved, model } = setup();
  const response = await send([{ ...user, parts: [{ type: "text", text: "" }] }]);
  expect(await response.text()).toContain(DEFAULT_CLARIFICATION_MESSAGE);
  expect(saved[0]).toHaveLength(2);
  expect(model.doStreamCalls).toHaveLength(0);
});

test("PLAN tool continuation preserves one turn and only offers read tools", async () => {
  const { send, saved, model } = setup();
  expect(await (await send([user, result])).text()).toContain("reply");
  const tools = model.doStreamCalls[0]?.tools?.map(tool => tool.name);
  expect(tools).toContain("readFile");
  expect(tools).not.toContain("bash");
  expect(saved[0]).toHaveLength(2);
});

test("continuations recheck general question scope in BUILD mode", async () => {
  const { send, model } = setup();
  const question = { ...user, parts: [{ type: "text", text: "What is package.json?" }] };
  expect(await (await send([question, result], "BUILD")).text()).toContain("reply");
  expect(model.doStreamCalls[0]?.tools ?? []).toHaveLength(0);
});

test("provider error is sanitized and does not persist partial history", async () => {
  const { send, saved } = setup([], true);
  const output = await (await send([user])).text();
  expect(output).toContain("Model request failed");
  expect(output).not.toContain("private provider details");
  expect(saved).toHaveLength(0);
});

test("fresh assistant responses persist distinct nonempty IDs", async () => {
  const { send, saved } = setup();
  for (const id of ["first", "second"]) {
    expect(await (await send([{ ...user, id }])).text()).toContain("reply");
  }
  const ids = saved.map(turn => (turn as { id: string }[])[1]?.id);
  expect(ids.every(id => !!id)).toBe(true);
  expect(new Set(ids).size).toBe(2);
});

test("concurrent requests sharing a snapshot report one conflict over SSE", async () => {
  const { send, saved } = setup([], false, "race");
  const streams = await Promise.all(["one", "two"].map(async id => (await send([{ ...user, id }])).text()));
  expect(saved).toHaveLength(1);
  expect(streams.filter(s => s.includes('"type":"finish"'))).toHaveLength(1);
  const conflict = streams.find(s => s.includes('"type":"error"'));
  expect(conflict).toContain("Session changed");
  expect(conflict).not.toContain('"type":"finish"');
  expect(conflict).toContain("[DONE]");
});

test("failed saves return safe stream errors for generated replies and clarifications", async () => {
  const { send } = setup([], false, "error");
  for (const text of ["", "Read src/main.ts"]) {
    const stream = await (await send([{ ...user, parts: [{ type: "text", text }] }])).text();
    expect(stream).toContain("Could not confirm the save");
    expect(stream).not.toContain("private database details");
    expect(stream).not.toContain('"type":"finish"');
  }
});

test("oversized text, tool outputs and full sessions require no generation or save", async () => {
  const large = "x".repeat(70_000);
  const { send, saved, model } = setup();
  expect((await send([{ ...user, parts: [{ type: "text", text: large }] }])).status).toBe(413);
  expect((await send([user, { ...result, parts: [{ ...result.parts[0], output: large }] }])).status).toBe(413);
  expect(model.doStreamCalls).toHaveLength(0);
  expect(saved).toHaveLength(0);
  for (const history of [Array.from({length: 999}, (_, i) => ({ ...user, id: String(i) })),
    [{ ...user, id: "big", parts: [{ type: "text", text: "界".repeat(1_500_000) }] }]]) {
    const full = setup(history);
    expect((await full.send([user])).status).toBe(413);
    expect(full.saved).toHaveLength(0);
  }
});

test("long history is trimmed only for inference and output tokens are capped", async () => {
  const old = { ...user, id: "old", parts: [{ type: "text", text: "x".repeat(70_000) }] };
  const { send, saved, model } = setup([old]);
  expect(await (await send([user])).text()).toContain("reply");
  expect(model.doStreamCalls[0]?.maxOutputTokens).toBe(4096);
  expect(model.doStreamCalls[0]?.prompt.filter(m => m.role === "user")).toHaveLength(1);
  expect(saved[0]).toHaveLength(3);
});

test("rejects oversized session ids and returns 499 on abort during scope check", async () => {
  const { model } = setup();
  const abortController = new AbortController();
  const chat = createChatRoute(
    {
      async load() { return { messages: [], updatedAt: new Date() }; },
      async save() { return true; },
    },
    () => ({ model, provider: "groq", modelId: "openai/gpt-oss-120b" }),
    async ({ signal }) => {
      abortController.abort();
      signal?.throwIfAborted();
      return { category: "project_task", reason: "unreachable", source: "fallback" };
    },
  );
  const app = new Hono<AuthenticatedEnv>()
    .use("*", async (c, next) => { c.set("userId", "owner"); await next(); })
    .route("/chat", chat);

  const tooLongId = await app.request("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "s".repeat(129), mode: "PLAN", model: "openai/gpt-oss-120b", messages: [user] }),
  });
  expect(tooLongId.status).toBe(400);

  const aborted = await app.request("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: abortController.signal,
    body: JSON.stringify({ id: "s", mode: "PLAN", model: "openai/gpt-oss-120b", messages: [user] }),
  });
  expect(aborted.status).toBe(499);
});
