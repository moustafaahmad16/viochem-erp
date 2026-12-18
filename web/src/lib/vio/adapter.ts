/**
 * Ask Vio talks to the AI through this one small interface, so the rest of the app never depends on
 * one provider. Today the only provider is Anthropic (Claude); another (Gemini, ChatGPT) is added by
 * writing one more `AiProvider` and choosing it in `provider.ts`.
 */

/** How much thinking a job needs. Each provider maps these to its own models. */
export type Tier = "fast" | "main" | "deep";

/** A JSON schema for a tool's input or a structured answer. */
export type JsonSchema = { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };

/** Something Vio can look up. Every tool only reads; none of them can change anything. */
export type VioTool = {
  name: string;
  description: string;
  input: JsonSchema;
  run: (input: Record<string, unknown>) => Promise<unknown>;
};

/** An earlier turn of the conversation, as text. */
export type Turn = { author: "user" | "assistant"; text: string };

export type Usage = { model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };

export type ChatRequest = {
  tier: Tier;
  /** Stays the same for a whole conversation, so the provider can cache it. */
  system: string;
  history: Turn[];
  message: string;
  tools: VioTool[];
  /** At most this many rounds of looking things up before answering. */
  maxSteps?: number;
  /** Ask for the answer as JSON matching this schema, instead of prose. */
  json?: JsonSchema;
};

export type ChatResult = {
  text: string;
  /** The tools used, in order, for the log. */
  toolsUsed: string[];
  /** One entry for each call to the AI. A turn that looked things up makes several. */
  usage: Usage[];
  /** Why the answer is not a normal one, when it isn't. */
  stopped?: "refusal" | "max_steps" | "max_tokens";
};

export interface AiProvider {
  name: string;
  chat(request: ChatRequest): Promise<ChatResult>;
}

/** Turns a tool's result into text for the AI, short enough not to run up the bill. */
export function toolResultText(result: unknown, limit = 24_000): string {
  const text = JSON.stringify(result, (_, v) => (v === undefined ? null : v));
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)} … [cut off here: ask for fewer rows or a narrower question]`;
}
