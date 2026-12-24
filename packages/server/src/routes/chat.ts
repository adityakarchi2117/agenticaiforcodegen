import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  safeValidateUIMessages,
  type InferUITools,
  type LanguageModelUsage,
  type UIMessage,
  type UIMessageChunk,
  type UIMessageStreamOnFinishCallback,
} from "ai";
import type { Prisma, Session } from "@nightcode/database";
import { 
  getToolContracts, 
  modeSchema, 
  type ModeType, 
  type ToolContracts
} from "@nightcode/shared";
import { buildSystemPrompt } from "../system-prompt";
import type { AuthenticatedEnv } from "../middleware/require-auth";
import { formatOllamaError, isSupportedChatModel, resolveChatModel } from "../lib/models";
import { fitModelContext } from "../lib/context-trim";
import { evaluateScopeGuard } from "../scope-guard";

type ChatMessageMetadata = {
  mode?: ModeType;
  model?: string;
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type NightcodeUIMessage = UIMessage<ChatMessageMetadata, never, InferUITools<ToolContracts>>;

const MAX_SESSION_MESSAGES = 1_000;
const MAX_SESSION_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_TOKENS = 4096;
const SESSION_FULL = "Session limit reached. Start a new session to continue.";

function sessionFull(messages: unknown[], extraMessages = 0) {
  return messages.length + extraMessages > MAX_SESSION_MESSAGES ||
    Buffer.byteLength(JSON.stringify(messages)) > MAX_SESSION_BYTES;
}

const submitSchema = z.object({
  id: z.string().trim().min(1).max(128),
  messages: z
    .array(
      z.custom<NightcodeUIMessage>((value) => {
        return value != null && typeof value === "object" &&
          "id" in value && typeof value.id === "string" && value.id.trim().length > 0 &&
          "role" in value && (value.role === "user" || value.role === "assistant") &&
          "parts" in value && Array.isArray(value.parts);
      }),
    )
    .min(1).max(MAX_SESSION_MESSAGES),
  mode: modeSchema,
  model: z.string().refine(isSupportedChatModel, "Unsupported model"),
});

const submitValidator = zValidator("json", submitSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: "Invalid request body" }, 400);
  }
});

function hasPendingToolCalls(message: NightcodeUIMessage) {
  return message.parts.some((part) => {
    if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
      const state = (part as { state?: string }).state;
      return state !== "output-available" && state !== "output-error";
    }

    return false;
  });
};

type SessionKey = Pick<Session, "id" | "userId">;
type ChatStore = {
  load(key: SessionKey): Promise<Pick<Session, "messages" | "updatedAt"> | null>;
  save(key: SessionKey & { updatedAt: Date }, messages: Prisma.InputJsonValue, updatedAt: Date): Promise<boolean>;
};

export function createChatRoute(
  store: ChatStore,
  resolveModel = resolveChatModel,
  checkScope = evaluateScopeGuard,
) {
  return new Hono<AuthenticatedEnv>().post(
    "/",
    submitValidator,
    async (c) => {
      const userId = c.get("userId");
      const { id, messages, mode, model } = c.req.valid("json");

      const session = await store.load({ id, userId });

      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }
      if (Array.isArray(session.messages) && sessionFull(session.messages, messages.length)) {
        return c.json({ error: SESSION_FULL }, 413);
      }

      const startTime = Date.now();
      const tools = getToolContracts(mode);
      const incoming = await safeValidateUIMessages<NightcodeUIMessage>({ messages, tools });
      if (!incoming.success || new Set(messages.map(m => m.id)).size !== messages.length) {
        return c.json({ error: "Invalid chat messages" }, 400);
      }

      // Only completed tool results may continue a user request. The SDK accepts
      // historical results for unavailable tools, so check new results separately.
      for (const message of incoming.data) {
        if (message.role === "user") {
          if (message.parts.some(part => part.type !== "text")) {
            return c.json({ error: "Expected a text request" }, 400);
          }
        } else if (hasPendingToolCalls(message) ||
          !message.parts.some(part => part.type.startsWith("tool-")) ||
          message.parts.some(part => part.type === "dynamic-tool" || part.type === "file" ||
            (part.type.startsWith("tool-") && !Object.hasOwn(tools, part.type.slice(5))))) {
          return c.json({ error: "Invalid tool continuation" }, 400);
        }
      }

      // Earlier turns can contain tools from another mode or an older schema.
      let previous: NightcodeUIMessage[] = [];
      if (!Array.isArray(session.messages) || session.messages.length) {
        const history = await safeValidateUIMessages<NightcodeUIMessage>({ messages: session.messages });
        if (!history.success) {
          return c.json({ error: "Invalid saved history. Start a new session." }, 409);
        }
        previous = history.data;
      }
      if (incoming.data[0]?.role === "assistant" && previous.at(-1)?.role !== "user") {
        return c.json({ error: "Missing user request for tool continuation" }, 400);
      }
      const ids = new Set(previous.map(message => message.id));
      if (incoming.data.some(message => ids.has(message.id))) {
        return c.json({ error: "Message already saved. Reload the session." }, 409);
      }
      const nextMessages = [...previous, ...incoming.data.map(message => ({
        ...message, metadata: { ...message.metadata, mode, model },
      }))];
      if (sessionFull(nextMessages, nextMessages.at(-1)?.role === "user" ? 1 : 0)) {
        return c.json({ error: SESSION_FULL }, 413);
      }
      const resolvedModel = resolveModel(model);
      // Budget against the longer project prompt before even the local classifier runs.
      const projectPrompt = buildSystemPrompt({ mode });
      const rawModelMessages = await convertToModelMessages(nextMessages, { tools });
      const contextWindow = resolvedModel.contextWindow ?? 16384;
      const modelMessages = fitModelContext({
        messages: rawModelMessages,
        systemPrompt: projectPrompt,
        contextWindow,
        reserveTokens: MAX_OUTPUT_TOKENS + 1024, // tool definitions and message framing
      });
      if (!modelMessages) {
        return c.json({ error: "Latest turn exceeds the model context. Shorten the request or reduce tool output." }, 413);
      }
      let scopeDecision: Awaited<ReturnType<typeof checkScope>>;
      try {
        scopeDecision = await checkScope({
          messages: nextMessages, modelId: model, signal: c.req.raw.signal,
        });
      } catch (error) {
        if (c.req.raw.signal.aborted) {
          return new Response(null, { status: 499 });
        }
        throw error;
      }

      let streamFailed = false;
      let persistenceError: string | undefined;
      // The SDK calls onFinish while closing its stream. Hold only the terminal
      // event until the database confirms the write, leaving token delivery live.
      function respond(stream: ReadableStream<UIMessageChunk>) {
        let finish: UIMessageChunk | undefined;
        return createUIMessageStreamResponse({
          stream: stream.pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
            transform(chunk, controller) {
              if (chunk.type === "finish") finish = chunk;
              else controller.enqueue(chunk);
            },
            flush(controller) {
              if (persistenceError) controller.enqueue({ type: "error", errorText: persistenceError });
              else if (finish) controller.enqueue(finish);
            },
          })),
        });
      }
      const saveResponse: UIMessageStreamOnFinishCallback<NightcodeUIMessage> = async event => {
        if (event.isAborted || c.req.raw.signal.aborted || streamFailed ||
          !event.finishReason || event.finishReason === "error" ||
          hasPendingToolCalls(event.responseMessage)) return;

        // A part-less response cannot pass SDK validation on the next request.
        const saved = event.responseMessage.parts.length ? event.messages : nextMessages;
        if (sessionFull(saved)) {
          persistenceError = "Reply was not saved. " + SESSION_FULL;
          return;
        }
        try {
          const updated = await store.save(
            { id, userId, updatedAt: session.updatedAt },
            saved as unknown as Prisma.InputJsonValue,
            new Date(Math.max(Date.now(), session.updatedAt.getTime() + 1)),
          );
          if (!updated) persistenceError = "Session changed. Reply was not saved. Reload the session.";
        } catch {
          console.error("Chat persistence failed", { sessionId: id });
          persistenceError = "Could not confirm the save. Reload the session before retrying.";
        }
      };

      console.info("Scope guard decision", {
        sessionId: id,
        model,
        mode,
        category: scopeDecision.category,
        source: scopeDecision.source,
      });

      if (scopeDecision.category === "out_of_scope" || scopeDecision.category === "ambiguous") {
        const replyText = scopeDecision.replyText ?? "";
        const stream = createUIMessageStream<NightcodeUIMessage>({
          originalMessages: nextMessages,
          execute({ writer }) {
            const textId = crypto.randomUUID();
            writer.write({ type: "start", messageMetadata: { mode, model } });
            writer.write({ type: "start-step" });
            writer.write({ type: "text-start", id: textId });
            writer.write({ type: "text-delta", id: textId, delta: replyText });
            writer.write({ type: "text-end", id: textId });
            writer.write({ type: "finish-step" });
            writer.write({
              type: "finish",
              finishReason: "stop",
              messageMetadata: {
                mode,
                model,
                durationMs: Date.now() - startTime,
              },
            });
          },
          onFinish: saveResponse,
        });

        return respond(stream);
      }

      const isTechQuestion = scopeDecision.category === "tech_question";
      const systemPrompt = isTechQuestion ? buildSystemPrompt({ mode, scope: "tech_question" }) : projectPrompt;

      if (modelMessages.length < rawModelMessages.length) {
        console.info("Trimmed chat history for context window", {
          sessionId: id,
          model,
          contextWindow,
          originalCount: rawModelMessages.length,
          trimmedCount: modelMessages.length,
        });
      }

      let completedUsage: LanguageModelUsage | null = null;

      const result = streamText({
        abortSignal: c.req.raw.signal,
        timeout: { chunkMs: 240_000, totalMs: 600_000 },
        maxRetries: 1,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        model: resolvedModel.model,
        system: systemPrompt,
        messages: modelMessages,
        // Real tool enforcement: tech questions receive NO tools even in BUILD mode.
        ...(isTechQuestion ? {} : { tools }),
        // Override the SDK default which logs the full provider error.
        onError() {
          streamFailed = true;
          console.error("Chat stream error", { sessionId: id, model, mode, provider: resolvedModel.provider });
        },
        onFinish(event) {
          completedUsage = event.totalUsage;
          console.info("Chat stream finished", {
            sessionId: id,
            model,
            mode,
            scope: scopeDecision.category,
            finishReason: event.finishReason,
            tokens: event.totalUsage.totalTokens,
          });
        },
      });

      return respond(result.toUIMessageStream<NightcodeUIMessage>({
        generateMessageId: () => crypto.randomUUID(),
        originalMessages: nextMessages,
        messageMetadata({ part }) {
          if (part.type === "start") {
            return { mode, model };
          }

          if (part.type !== "finish") return undefined;

          return {
            mode,
            model,
            durationMs: Date.now() - startTime,
            ...(completedUsage ? { usage: completedUsage } : {}),
          };
        },
        onFinish: saveResponse,
        onError(error) {
          streamFailed = true;
          return resolvedModel.provider === "ollama"
            ? formatOllamaError(error, resolvedModel.modelId, undefined, "Ollama request failed. Check the model and server logs.")
            : "Model request failed. Check provider credentials and availability.";
        },
      }));
    },
  );
}

export default createChatRoute({
  async load(where) {
    const { db } = await import("@nightcode/database/client");
    return db.session.findUnique({ where, select: { messages: true, updatedAt: true } });
  },
  async save(where, messages, updatedAt) {
    const { db } = await import("@nightcode/database/client");
    // A concurrent request must not replace a more recent history snapshot.
    const result = await db.session.updateMany({ where, data: { messages, updatedAt } });
    return result.count === 1;
  },
});
