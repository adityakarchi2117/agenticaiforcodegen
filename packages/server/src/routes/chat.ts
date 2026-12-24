import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  validateUIMessages,
  type InferUITools,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";
import { db } from "@nightcode/database/client";
import type { Prisma } from "@nightcode/database";
import { 
  getToolContracts, 
  modeSchema, 
  type ModeType, 
  type ToolContracts
} from "@nightcode/shared";
import { buildSystemPrompt } from "../system-prompt";
import type { AuthenticatedEnv } from "../middleware/require-auth";
import { formatOllamaError, isSupportedChatModel, resolveChatModel } from "../lib/models";
import { trimMessagesForContext } from "../lib/context-trim";
import { evaluateScopeGuard } from "../scope-guard";

type ChatMessageMetadata = {
  mode?: ModeType;
  model?: string;
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type NightcodeUIMessage = UIMessage<ChatMessageMetadata, never, InferUITools<ToolContracts>>;

const submitSchema = z.object({
  id: z.string(),
  messages: z
    .array(
      z.custom<NightcodeUIMessage>((value) => {
        return value != null && typeof value === "object" && "id" in value && "parts" in value;
      }),
    )
    .min(1),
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

const app = new Hono<AuthenticatedEnv>()
  .post(
    "/",
    submitValidator,
    async (c) => {
      const userId = c.get("userId");
      const { id, messages, mode, model } = c.req.valid("json");

      const session = await db.session.findUnique({
        where: { id, userId },
      });

      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }

      const startTime = Date.now();
      const tools = getToolContracts(mode);
      const resolvedModel = resolveChatModel(model);
      const previousMessages = Array.isArray(session.messages)
        ? (session.messages as unknown as NightcodeUIMessage[])
        : [];
      const mergedMessages = [...previousMessages];
      
      for (const message of messages) {
        const incomingMessage = {
          ...message,
          metadata: { ...message.metadata, mode, model },
        } satisfies NightcodeUIMessage;

        const existingMessageIndex = mergedMessages.findIndex((m) => m.id === incomingMessage.id);

        if (existingMessageIndex === -1) {
          mergedMessages.push(incomingMessage);
        } else {
          mergedMessages[existingMessageIndex] = incomingMessage;
        }
      }

      const nextMessages = await validateUIMessages<NightcodeUIMessage>({
        messages: mergedMessages,
        tools,
      });

      const lastMessage = nextMessages.at(-1);
      const scopeDecision =
        lastMessage?.role === "assistant"
          ? { category: "project_task" as const, reason: "tool continuation", source: "fast_path" as const }
          : await evaluateScopeGuard({
              messages: nextMessages,
              modelId: model,
            });

      console.info("Scope guard decision", {
        sessionId: id,
        model,
        mode,
        category: scopeDecision.category,
        source: scopeDecision.source,
        reason: scopeDecision.reason,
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
          async onFinish(event) {
            if (event.isAborted) return;

            await db.session.update({
              where: { id, userId },
              data: {
                messages: event.messages as unknown as Prisma.InputJsonValue,
              },
            });
          },
        });

        return createUIMessageStreamResponse({ stream });
      }

      const isTechQuestion = scopeDecision.category === "tech_question";
      const systemPrompt = buildSystemPrompt({
        mode,
        scope: isTechQuestion ? "tech_question" : "project_task",
      });
      const rawModelMessages = await convertToModelMessages(nextMessages, { tools });
      const modelMessages = resolvedModel.contextWindow
        ? trimMessagesForContext({
            messages: rawModelMessages,
            systemPrompt,
            contextWindow: resolvedModel.contextWindow,
          })
        : rawModelMessages;

      if (modelMessages.length < rawModelMessages.length) {
        console.info("Trimmed chat history for context window", {
          sessionId: id,
          model,
          contextWindow: resolvedModel.contextWindow,
          originalCount: rawModelMessages.length,
          trimmedCount: modelMessages.length,
        });
      }

      let completedUsage: LanguageModelUsage | null = null;

      const result = streamText({
        model: resolvedModel.model,
        system: systemPrompt,
        messages: modelMessages,
        // Real tool enforcement: tech questions receive NO tools even in BUILD mode.
        ...(isTechQuestion ? {} : { tools }),
        onFinish(event) {
          completedUsage = event.totalUsage;
          console.info("Chat stream finished", {
            sessionId: id,
            model,
            mode,
            scope: scopeDecision.category,
            finishReason: event.finishReason,
            usage: event.totalUsage,
          });
        },
      });

      return result.toUIMessageStreamResponse<NightcodeUIMessage>({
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
        async onFinish(event) {
          if (event.isAborted) return;

          if (hasPendingToolCalls(event.responseMessage)) return;

          await db.session.update({
            where: { id, userId },
            data: {
              messages: event.messages as unknown as Prisma.InputJsonValue,
            },
          });
        },
        onError(error) {
          const message =
            resolvedModel.provider === "ollama"
              ? formatOllamaError(error, resolvedModel.modelId)
              : error instanceof Error
                ? error.message
                : String(error);

          console.error("Chat stream error", {
            sessionId: id,
            model,
            mode,
            error: message,
          });

          return message;
        },
      });
    },
  );

export default app;
