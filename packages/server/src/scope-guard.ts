import { Output, generateText, type LanguageModel, type UIMessage } from "ai";
import { z } from "zod";
import { resolveOllamaClassifierModel } from "./lib/models";

export const SCOPE_CATEGORIES = [
  "project_task",
  "tech_question",
  "out_of_scope",
  "ambiguous",
] as const;

export type ScopeCategory = (typeof SCOPE_CATEGORIES)[number];

export const OUT_OF_SCOPE_MESSAGE =
  "This request is outside NightCode's scope. I can help with software development, code generation, debugging, IT/CS topics, and this project. Please ask a tech or project-related question.";

export const DEFAULT_CLARIFICATION_MESSAGE =
  "Could you clarify what you'd like me to do? For example, are you asking a general tech question or requesting a change to this project?";

export const CLASSIFIER_TIMEOUT_MS = 15_000;
export const CLASSIFIER_MAX_OUTPUT_TOKENS = 64;
const MAX_CONTEXT_MESSAGES = 2;
const MAX_CONTEXT_CHARS = 200;

export const scopeClassificationSchema = z.object({
  category: z.enum(SCOPE_CATEGORIES),
  reason: z.string().max(40),
  clarification: z.string().max(160).optional(),
});

export type ScopeClassification = z.infer<typeof scopeClassificationSchema>;

export type ScopeContextMessage = {
  role: "user" | "assistant";
  text: string;
};

export type ScopeDecision = {
  category: ScopeCategory;
  reason: string;
  source: "fast_path" | "classifier" | "fallback";
  replyText?: string;
};

const CODE_FENCE_PATTERN = /```[\s\S]*?```|```/;

// Matches explicit file paths or source/config filenames like `src/main.py`,
// `./app.ts`, `hello.py`, `package.json`, `Dockerfile`, `Makefile`.
const FILE_PATH_PATTERN =
  /(?:^|[\s"'`(])(?:\.?\.?\/)?(?:[\w.-]+\/)*[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|rs|c|cpp|cc|h|hpp|cs|rb|php|swift|scala|sh|bash|zsh|bat|ps1|sql|html|css|scss|json|yaml|yml|toml|xml|md|prisma|env|txt|csv)\b|\b(?:Dockerfile|Makefile|CMakeLists\.txt|package\.json|tsconfig\.json)\b/i;

// Bare runtime/framework names like "Node.js" or "Next.js" without a path prefix
// are common in general tech questions and should go to the classifier.
const FRAMEWORK_NAME_PATTERN =
  /^(?:node|next|nuxt|vue|react|express|nest|svelte|three|d3|chart|p5|bun|deno|angular|ember|backbone|alpine|solid|astro)\.js$/i;

function hasProjectFilePath(text: string): boolean {
  const globalPattern = new RegExp(FILE_PATH_PATTERN.source, "gi");
  for (const match of text.matchAll(globalPattern)) {
    const token = match[0].trim().replace(/^["'`(]+/, "");
    if (!FRAMEWORK_NAME_PATTERN.test(token)) {
      return true;
    }
  }
  return false;
}

// Matches common stack traces / compiler / runtime error signatures.
const ERROR_SIGNAL_PATTERN =
  /\b(?:TypeError|SyntaxError|ReferenceError|RangeError|ValueError|KeyError|AttributeError|ImportError|ModuleNotFoundError|IndentationError|NullPointerException|Segfault|Traceback \(most recent call last\)|ERR_[A-Z_]+|ENOENT|EACCES|EADDRINUSE|ECONNREFUSED|exit (?:code|status)\s+\d+)\b/;

const QUESTION_PREFIX_PATTERN =
  /^(?:what\s+(?:is|are|does|was|were)|how\s+(?:does|do|is|are)|why\s+(?:does|do|is|are)|explain|difference\s+between|compare|define)\b/i;

// Explicit project-artifact verbs paired with code/file/project nouns so prose
// like "Write a poem about rain" never triggers the fast path.
const ACTION_VERB_PATTERN =
  /\b(?:create|write|edit|modify|update|fix|debug|refactor|implement|generate|add|remove|delete|rename|run|execute|compile|patch)\b/i;

const CODE_ARTIFACT_PATTERN =
  /\b(?:file|files|script|program|code|function|method|class|module|component|hook|route|endpoint|middleware|schema|migration|test|tests|unit test|bug|error|exception|crash|stack trace|repo|repository|project|codebase|app|server|cli|dockerfile|makefile|package\.json|python|javascript|typescript|java|rust|golang|ruby|php|sql|bash|shell)\b|c\+\+|c#/i;

const PROGRAM_REQUEST_PATTERN =
  /(?:\b(?:python|javascript|typescript|java|rust|golang|ruby|php|sql|html|css|bash|shell)\b|c\+\+|c#)\s+(?:file|script|program|code|function|class|app|api|server|cli|bot)\b/i;

const RETRY_NUDGE_PATTERN =
  /^continue and give the final answer or the next tool call\.?$/i;

const CLI_PROJECT_COMMAND_PATTERN =
  /^(?:git|bun|npm|pnpm|yarn|pytest|python3?|node|tsc|eslint|docker)\s+\S+/i;

export function matchesProjectTaskFastPath(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || QUESTION_PREFIX_PATTERN.test(trimmed)) return null;

  if (CODE_FENCE_PATTERN.test(trimmed)) {
    return "contains code block";
  }

  if (ERROR_SIGNAL_PATTERN.test(trimmed)) {
    return "contains error or stack trace";
  }

  if (hasProjectFilePath(trimmed)) {
    return "references project file path";
  }

  if (CLI_PROJECT_COMMAND_PATTERN.test(trimmed)) {
    return "explicit CLI command request";
  }

  if (PROGRAM_REQUEST_PATTERN.test(trimmed)) {
    return "explicit language artifact request";
  }

  if (ACTION_VERB_PATTERN.test(trimmed) && CODE_ARTIFACT_PATTERN.test(trimmed)) {
    return "explicit code/project action request";
  }

  return null;
}

export function extractMessageText(message: Pick<UIMessage, "parts">): string {
  const chunks: string[] = [];

  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim().length > 0) {
      chunks.push(part.text.trim());
    } else if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
      const toolName =
        part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
      chunks.push(`[used tool: ${toolName}]`);
    }
  }

  return chunks.join(" ").trim();
}

export function buildClassifierInput(messages: Pick<UIMessage, "role" | "parts">[]): {
  latestUserMessage: string;
  recentContext: ScopeContextMessage[];
} {
  let latestUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user") {
      latestUserIndex = i;
      break;
    }
  }

  const latestUserMessage =
    latestUserIndex >= 0 ? extractMessageText(messages[latestUserIndex]!) : "";

  const priorMessages =
    latestUserIndex > 0
      ? messages.slice(Math.max(0, latestUserIndex - MAX_CONTEXT_MESSAGES), latestUserIndex)
      : [];

  const recentContext: ScopeContextMessage[] = [];
  for (const message of priorMessages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const raw = extractMessageText(message);
    if (!raw) continue;
    const text = raw.length > MAX_CONTEXT_CHARS ? `${raw.slice(0, MAX_CONTEXT_CHARS)}...` : raw;
    recentContext.push({ role: message.role, text });
  }

  return { latestUserMessage, recentContext };
}

const CLASSIFIER_SYSTEM_PROMPT = `You are a strict request classifier for NightCode, a terminal AI coding assistant.
Classify the LATEST user request into EXACTLY ONE category using the recent conversation context:

- "project_task": creating, editing, debugging, running, testing, or explaining code/files in the current project, OR a follow-up referring to code/files/errors from recent context (e.g. "Why is it failing?" after code discussion, "Continue and give the final answer or the next tool call." after a coding task).
- "tech_question": general IT, computer science, programming, software engineering, networking, database, cloud, hardware, or AI/ML question NOT asking to create/modify project files (e.g. "What is an API?", "Explain binary search", "Difference between SQL and NoSQL", "How does Tesla Autopilot work?").
- "out_of_scope": NOT related to technology, IT, or this project (e.g. celebrities, birthdays, sports, cricket/IPL, politics, movies, poems, recipes, personal advice, general trivia, or follow-ups like "When was he born?" after discussing a celebrity). Judge ambiguous words like "apple" or "java" by context, not keyword.
- "ambiguous": too short or unclear to determine scope or intent (e.g. "java" alone, "apple", "help", or a vague follow-up without enough context). When category is "ambiguous", include one short clarifying question in "clarification".

Respond ONLY with compact JSON: {"category":"...","reason":"2-5 word reason","clarification":"short question only if ambiguous"}.`;

function formatClassifierPrompt(
  latestUserMessage: string,
  recentContext: ScopeContextMessage[],
): string {
  const sections: string[] = [];

  if (recentContext.length > 0) {
    const contextLines = recentContext.map(
      (msg) => `${msg.role.toUpperCase()}: ${msg.text}`,
    );
    sections.push(`Recent conversation:\n${contextLines.join("\n")}`);
  }

  sections.push(`Latest user request:\n${latestUserMessage}`);
  return sections.join("\n\n");
}

export type ClassifierFn = (params: {
  signal?: AbortSignal;
  latestUserMessage: string;
  recentContext: ScopeContextMessage[];
  modelId: string;
  timeoutMs: number;
}) => Promise<ScopeClassification>;

export async function classifyWithOllama({
  signal,
  latestUserMessage,
  recentContext,
  modelId,
  timeoutMs,
  modelOverride,
}: {
  latestUserMessage: string;
  recentContext: ScopeContextMessage[];
  modelId: string;
  timeoutMs: number;
  modelOverride?: LanguageModel;
  signal?: AbortSignal;
}): Promise<ScopeClassification> {
  const model = modelOverride ?? resolveOllamaClassifierModel(modelId);

  const result = await generateText({
    model,
    system: CLASSIFIER_SYSTEM_PROMPT,
    prompt: formatClassifierPrompt(latestUserMessage, recentContext),
    output: Output.object({ schema: scopeClassificationSchema }),
    temperature: 0,
    maxOutputTokens: CLASSIFIER_MAX_OUTPUT_TOKENS,
    maxRetries: 0,
    abortSignal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });

  return result.output;
}

export function classificationToDecision(
  classification: ScopeClassification,
  source: "classifier" | "fallback" = "classifier",
): ScopeDecision {
  switch (classification.category) {
    case "project_task":
      return {
        category: "project_task",
        reason: classification.reason,
        source,
      };
    case "tech_question":
      return {
        category: "tech_question",
        reason: classification.reason,
        source,
      };
    case "out_of_scope":
      return {
        category: "out_of_scope",
        reason: classification.reason,
        source,
        replyText: OUT_OF_SCOPE_MESSAGE,
      };
    case "ambiguous": {
      const clarification = classification.clarification?.trim();
      return {
        category: "ambiguous",
        reason: classification.reason,
        source,
        replyText: clarification && clarification.length > 0
          ? clarification
          : DEFAULT_CLARIFICATION_MESSAGE,
      };
    }
  }
}

export async function evaluateScopeGuard({
  signal,
  messages,
  modelId,
  classifier = classifyWithOllama,
  timeoutMs = CLASSIFIER_TIMEOUT_MS,
}: {
  messages: Pick<UIMessage, "role" | "parts">[];
  modelId: string;
  classifier?: ClassifierFn;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ScopeDecision> {
  const { latestUserMessage, recentContext } = buildClassifierInput(messages);

  if (!latestUserMessage.trim()) {
    return {
      category: "ambiguous",
      reason: "empty user message",
      source: "fast_path",
      replyText: DEFAULT_CLARIFICATION_MESSAGE,
    };
  }

  const fastPathReason = matchesProjectTaskFastPath(latestUserMessage);
  if (fastPathReason) {
    return {
      category: "project_task",
      reason: fastPathReason,
      source: "fast_path",
    };
  }

  // Empty-response retry nudges inherit the preceding tool/project context
  // instead of paying a redundant classifier call.
  if (
    RETRY_NUDGE_PATTERN.test(latestUserMessage.trim()) &&
    recentContext.some((msg) => msg.text.includes("[used tool:"))
  ) {
    return {
      category: "project_task",
      reason: "continuation after tool turn",
      source: "fast_path",
    };
  }

  try {
    const classification = await classifier({
      signal,
      latestUserMessage,
      recentContext,
      modelId,
      timeoutMs,
    });

    const parsed = scopeClassificationSchema.safeParse(classification);
    if (!parsed.success) {
      throw new Error(`Invalid scope classification payload: ${parsed.error.message}`);
    }

    return classificationToDecision(parsed.data, "classifier");
  } catch {
    signal?.throwIfAborted();
    console.warn("Scope guard classification failed; falling back to clarification", {
      modelId,
    });

    return {
      category: "ambiguous",
      reason: "classifier failed or timed out",
      source: "fallback",
      replyText: DEFAULT_CLARIFICATION_MESSAGE,
    };
  }
}
