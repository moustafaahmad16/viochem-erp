import Anthropic from "@anthropic-ai/sdk";
import { UserError } from "@/lib/services/errors";
import { toolResultText, type AiProvider, type ChatRequest, type ChatResult, type Tier, type Usage } from "./adapter";

/** Which Claude model does each kind of job, and how hard it thinks. */
export const CLAUDE_MODELS: Record<Tier, { model: string; effort: "low" | "medium" | "high"; maxTokens: number }> = {
  // The daily briefing: short notes from figures the app has already worked out.
  fast: { model: "claude-haiku-5-5", effort: "low", maxTokens: 8000 },
  // Chat with the four advisors.
  main: { model: "claude-sonnet-5-5", effort: "medium", maxTokens: 16000 },
  // The monthly strategic review.
  deep: { model: "claude-opus-5-5", effort: "high", maxTokens: 32000 },
};

// On the rare question a model declines for safety reasons, the API answers it with another model in the same call.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const hasServerFallback = (model: string) => model !== "claude-haiku-5-5";

const usageOf = (m: Anthropic.Beta.BetaMessage): Usage => ({
  model: m.model,
  inputTokens: m.usage.input_tokens,
  outputTokens: m.usage.output_tokens,
  cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
  cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
});

export class ClaudeProvider implements AiProvider {
  name = "Anthropic (Claude)";
  private client: Anthropic;

  /** `fetch` is only given by tests, to answer in place of the real service. */
  constructor(apiKey = process.env.ANTHROPIC_API_KEY, fetch?: typeof globalThis.fetch) {
    if (!apiKey) throw new UserError("Ask Vio isn't set up yet: add ANTHROPIC_API_KEY to the server's settings.");
    this.client = new Anthropic({ apiKey, ...(fetch ? { fetch, maxRetries: 0 } : {}) });
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const { model, effort, maxTokens } = CLAUDE_MODELS[req.tier];
    // The tools and the advisor's instructions never change within a conversation, so they are cached:
    // after the first question they cost a tenth as much.
    const tools: Anthropic.Beta.BetaToolUnion[] = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input }));
    const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }];
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      ...req.history.map((h) => ({ role: h.author, content: h.text }) as Anthropic.Beta.BetaMessageParam),
      { role: "user", content: req.message },
    ];
    const usage: Usage[] = [];
    const toolsUsed: string[] = [];
    const maxSteps = req.maxSteps ?? 8;

    for (let step = 0; ; step++) {
      const lastStep = step >= maxSteps;
      const response = await this.client.beta.messages.create({
        model,
        max_tokens: maxTokens,
        system,
        messages,
        // On the last step, no more looking things up: answer with what is known.
        ...(tools.length && !lastStep ? { tools } : {}),
        output_config: { effort, ...(req.json ? { format: { type: "json_schema", schema: req.json } } : {}) },
        ...(hasServerFallback(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
      });
      usage.push(usageOf(response));
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();

      if (response.stop_reason === "refusal") return { text, toolsUsed, usage, stopped: "refusal" };
      if (response.stop_reason === "max_tokens") return { text, toolsUsed, usage, stopped: "max_tokens" };
      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || !calls.length) return { text, toolsUsed, usage, ...(lastStep && !text ? { stopped: "max_steps" as const } : {}) };

      messages.push({ role: "assistant", content: response.content });
      // Look everything up at once, and answer every call in one message.
      const results = await Promise.all(
        calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          toolsUsed.push(call.name);
          const tool = req.tools.find((t) => t.name === call.name);
          if (!tool) return { type: "tool_result", tool_use_id: call.id, content: `There is no tool called ${call.name}.`, is_error: true };
          try {
            const input = call.input && typeof call.input === "object" ? (call.input as Record<string, unknown>) : {};
            return { type: "tool_result", tool_use_id: call.id, content: toolResultText(await tool.run(input)) };
          } catch (e) {
            return { type: "tool_result", tool_use_id: call.id, content: e instanceof Error ? e.message : String(e), is_error: true };
          }
        }),
      );
      messages.push({ role: "user", content: results });
    }
  }
}
