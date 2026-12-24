import type { ModelMessage } from "ai";

const CHARS_PER_TOKEN = 3.5;
const RESPONSE_RESERVE_RATIO = 0.25;
const MIN_RESPONSE_RESERVE_TOKENS = 2048;

export function estimateTokens(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function getToolCallIds(message: ModelMessage): string[] {
  if (message.role !== "assistant" || !Array.isArray(message.content)) {
    return [];
  }

  return message.content
    .filter((part) => part.type === "tool-call")
    .map((part) => part.toolCallId);
}

function getToolResultIds(message: ModelMessage): string[] {
  if (message.role !== "tool" || !Array.isArray(message.content)) {
    return [];
  }

  return message.content
    .filter((part) => part.type === "tool-result")
    .map((part) => part.toolCallId);
}

/**
 * Checks that every tool-call in kept assistant messages has a matching
 * tool-result and no orphan tool-result exists without its tool-call.
 */
function hasBalancedToolPairs(messages: ModelMessage[]): boolean {
  const calledIds = new Set<string>();
  const resolvedIds = new Set<string>();

  for (const message of messages) {
    for (const id of getToolCallIds(message)) {
      calledIds.add(id);
    }
    for (const id of getToolResultIds(message)) {
      if (!calledIds.has(id)) {
        return false;
      }
      resolvedIds.add(id);
    }
  }

  for (const id of calledIds) {
    if (!resolvedIds.has(id)) {
      return false;
    }
  }

  return true;
}

/**
 * Groups model messages into complete user-led turns so assistant tool calls
 * always remain attached to their corresponding tool result messages.
 */
function splitIntoTurns(messages: ModelMessage[]): {
  leadingSystem: ModelMessage[];
  turns: ModelMessage[][];
} {
  const leadingSystem: ModelMessage[] = [];
  const turns: ModelMessage[][] = [];

  for (const message of messages) {
    if (message.role === "system" && turns.length === 0) {
      leadingSystem.push(message);
      continue;
    }

    if (message.role === "user") {
      turns.push([message]);
      continue;
    }

    if (turns.length === 0) {
      // Messages before the first user turn (e.g. legacy orphan assistant/tool)
      // form an initial removable turn.
      turns.push([message]);
      continue;
    }

    turns[turns.length - 1]!.push(message);
  }

  return { leadingSystem, turns };
}

export type TrimMessagesParams = {
  messages: ModelMessage[];
  systemPrompt: string;
  contextWindow: number;
  reserveTokens?: number;
};

// Keep the low-level trimmer lossless for the latest turn. At the provider
// boundary reject an oversized turn instead of cutting through a tool pair.
export function fitModelContext(params: TrimMessagesParams & { reserveTokens: number }) {
  const kept = trimMessagesForContext(params);
  let remaining = params.contextWindow - params.reserveTokens - estimateTokens(params.systemPrompt);
  for (const message of kept) {
    remaining -= estimateTokens(message);
    if (remaining < 0) return null;
  }
  return kept;
}

/**
 * Trims oldest complete turns to fit within `contextWindow` while always
 * preserving the system prompt, the latest user turn, and intact tool
 * call/result pairs. Returns the original array unchanged if it already fits.
 */
export function trimMessagesForContext({
  messages,
  systemPrompt,
  contextWindow,
  reserveTokens = Math.max(
    MIN_RESPONSE_RESERVE_TOKENS,
    Math.floor(contextWindow * RESPONSE_RESERVE_RATIO),
  ),
}: TrimMessagesParams): ModelMessage[] {
  const budget = Math.max(0, contextWindow - reserveTokens - estimateTokens(systemPrompt));
  const { leadingSystem, turns } = splitIntoTurns(messages);
  if (turns.length <= 1) {
    return messages;
  }

  const leadingTokens = leadingSystem.reduce((sum, message) => sum + estimateTokens(message), 0);
  const turnTokens = (turn: ModelMessage[]) =>
    turn.reduce((sum, message) => sum + estimateTokens(message), 0);

  // Always keep the latest turn (index turns.length - 1), even if alone it exceeds budget.
  let startIndex = turns.length - 1;
  let usedTokens = leadingTokens + turnTokens(turns[startIndex]!);

  while (startIndex > 0) {
    const candidateTurn = turns[startIndex - 1]!;
    const candidateTokens = turnTokens(candidateTurn);

    if (usedTokens + candidateTokens > budget) {
      break;
    }

    // Never re-add a leading orphan turn whose first message isn't a user message.
    if (startIndex - 1 === 0 && candidateTurn[0]?.role !== "user") {
      break;
    }

    startIndex -= 1;
    usedTokens += candidateTokens;
  }

  if (startIndex === 0) return messages;
  const kept = [...leadingSystem, ...turns.slice(startIndex).flat()];

  // If the trimmed slice somehow had unbalanced tool pairs (e.g. a malformed
  // history splitting a call across turns), fail safe by keeping the original.
  if (!hasBalancedToolPairs(kept)) {
    return messages;
  }

  return kept;
}
