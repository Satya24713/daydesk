// Shared thinking request configuration across providers:
// - Gemini 2.5 uses thinkingBudget (0 disables, capped at 2048 when on).
// - Gemini 3.x / 4.x / *-latest reject thinkingBudget and use thinkingLevel ("MINIMAL" when off, "MEDIUM" when on).
// - OpenAI-compatible hosts differ: vLLM/SGLang/Together/Fireworks use chat_template_kwargs;
//   api.openai.com uses reasoning_effort; OpenRouter uses reasoning.enabled.

export const GEMINI_THINKING_BUDGET_ON = 2048;

export type GeminiThinkingConfig = {
  includeThoughts: boolean;
  thinkingBudget?: number;
  thinkingLevel?: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
};

export function geminiThinkingConfig(
  modelId: string,
  enabled: boolean,
): GeminiThinkingConfig {
  const lower = (modelId || "").toLowerCase();
  if (lower.startsWith("gemini-2.5")) {
    return {
      includeThoughts: enabled,
      thinkingBudget: enabled ? GEMINI_THINKING_BUDGET_ON : 0,
    };
  }
  return {
    includeThoughts: enabled,
    thinkingLevel: enabled ? "MEDIUM" : "MINIMAL",
  };
}

export function openAiThinkingKwargs(enabled: boolean) {
  return {
    enable_thinking: enabled,
    thinking: enabled,
  };
}

export function openAiThinkingPayload(
  baseUrl: string,
  modelId: string,
  enabled: boolean,
  supportsThinking = true,
): Record<string, unknown> {
  const host = (baseUrl || "").toLowerCase();
  const id = (modelId || "").toLowerCase();
  if (host.includes("api.openai.com")) {
    if (!supportsThinking) return {};
    if (
      id.startsWith("o1") ||
      id.startsWith("o3") ||
      id.startsWith("o4") ||
      id.startsWith("gpt-5")
    ) {
      return { reasoning_effort: enabled ? "medium" : "low" };
    }
    return {};
  }
  if (host.includes("openrouter.ai")) {
    if (!supportsThinking) return {};
    return { reasoning: { enabled } };
  }
  if (
    host.includes("vllm") ||
    host.includes("sglang") ||
    host.includes("together.xyz") ||
    host.includes("fireworks.ai")
  ) {
    return { chat_template_kwargs: openAiThinkingKwargs(enabled) };
  }
  return {};
}
