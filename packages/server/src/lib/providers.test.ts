import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { Prisma } from "@nightcode/database";
import { createCloudProviders, resolveChatModel } from "./models";
import { createChatRoute } from "../routes/chat";
import type { AuthenticatedEnv } from "../middleware/require-auth";

const fixtures = [
  {
    provider: "groq",
    id: "openai/gpt-oss-120b",
    path: "/chat/completions",
    header: "authorization",
    value: "Bearer fake-groq",
    chunks: [
      { choices: [{ index: 0, delta: { content: "First " }, finish_reason: null }] },
      { choices: [{ index: 0, delta: { content: "second" }, finish_reason: "stop" }] },
    ],
  },
  {
    provider: "google",
    id: "gemini-3.5-flash-lite",
    path: "/models/gemini-3.5-flash-lite:streamGenerateContent",
    header: "x-goog-api-key",
    value: "fake-gemini",
    chunks: [
      { candidates: [{ content: { role: "model", parts: [{ text: "First " }] } }] },
      { candidates: [{ content: { role: "model", parts: [{ text: "second" }] }, finishReason: "STOP" }] },
    ],
  },
];

for (const fixture of fixtures) {
  for (const status of [200, 401]) {
    test(`${fixture.provider} SDK handles HTTP ${status} through the chat stream`, async () => {
      const requests: Request[] = [];
      const saved: Prisma.InputJsonValue[] = [];
      // Only the HTTP boundary is simulated. No global fetch or environment mutation.
      const providers = createCloudProviders({
        groqKey: "fake-groq",
        geminiKey: "fake-gemini",
        fetch: Object.assign(async (url: string | URL | Request, init?: RequestInit) => {
          requests.push(new Request(url instanceof Request ? url.url : String(url), init));
          if (status === 401) {
            return Response.json({
              error: { message: "private provider error", type: "invalid_request_error", code: 401 },
            }, { status });
          }
          const data = fixture.chunks.map(chunk => "data: " + JSON.stringify(chunk) + "\n\n");
          if (fixture.provider === "groq") data.push("data: [DONE]\n\n");
          return new Response(data.join(""), { headers: { "Content-Type": "text/event-stream" } });
        }, { preconnect() {} }),
      });
      const route = createChatRoute({
        async load() { return { messages: [], updatedAt: new Date() }; },
        async save(_, messages) { saved.push(messages); return true; },
      }, id => resolveChatModel(id, providers), async () => ({
        category: "tech_question", source: "classifier", reason: "test",
      }));
      const app = new Hono<AuthenticatedEnv>()
        .use("*", async (c, next) => { c.set("userId", "test"); await next(); })
        .route("/chat", route);
      const response = await app.request("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "session", model: fixture.id, mode: "PLAN",
          messages: [{ id: "user", role: "user", parts: [{ type: "text", text: "What is a tree?" }] }],
        }),
      });
      const output = await response.text();
      expect(requests).toHaveLength(1);
      const request = requests[0]!;
      expect(request.url).toContain(fixture.path);
      expect(request.headers.get(fixture.header)).toBe(fixture.value);
      expect(await request.text()).toContain("What is a tree?");
      expect(output).not.toContain(fixture.value);
      if (status === 401) {
        expect(output).toContain("Model request failed");
        expect(output).not.toContain("private provider error");
        expect(saved).toHaveLength(0);
      } else {
        expect(output).toContain('"finishReason":"stop"');
        expect(saved).toHaveLength(1);
        expect(JSON.stringify(saved)).toContain("First second");
      }
    });
  }
}

