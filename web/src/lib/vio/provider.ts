import type { AiProvider } from "./adapter";
import { ClaudeProvider } from "./anthropic";

let override: AiProvider | null = null;

/** The AI that answers. Tests put a stand-in here so they never call a real one. */
export function aiProvider(): AiProvider {
  return override ?? new ClaudeProvider();
}

export function setProviderForTests(p: AiProvider | null) {
  override = p;
}
