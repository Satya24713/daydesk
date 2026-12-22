// Shared thinking request configuration matching Agora's provider conventions:
// - Gemini 2.5 uses thinkingBudget (0 disables, -1 dynamic).
// - Gemini 3.x / 4.x / *-latest reject thinkingBudget and use thinkingLevel ("LOW" / "MEDIUM").
// - OpenAI-compatible / NVIDIA NIM templates honor both enable_thinking and thinking flags.

export type GeminiThinkingConfig = {
  includeThoughts: boolean;
  thinkingBudget?: number;
  thinkingLevel?: "LOW" | "MEDIUM" | "HIGH";
};

export function geminiThinkingConfig(
  modelId: string,
  enabled: boolean,
): GeminiThinkingConfig {
  const lower = (modelId || "").toLowerCase();
  if (lower.startsWith("gemini-2.5")) {
    return {
      includeThoughts: enabled,
      thinkingBudget: enabled ? -1 : 0,
    };
  }
  return {
    includeThoughts: enabled,
    thinkingLevel: enabled ? "MEDIUM" : "LOW",
  };
}

export function openAiThinkingKwargs(enabled: boolean) {
  return {
    enable_thinking: enabled,
    thinking: enabled,
  };
}
