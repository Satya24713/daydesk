import test from "node:test";
import assert from "node:assert/strict";
import { geminiThinkingConfig, openAiThinkingKwargs, GEMINI_THINKING_BUDGET_ON } from "../lib/thinking-config.ts";
import { safeMessages, safeAssistantResult, hasUnbackedMutationClaim } from "../lib/assistant-contract.ts";

test("geminiThinkingConfig uses thinkingBudget for 2.5 and thinkingLevel for 3.x / flash-latest", () => {
  // Gemini 2.5: budget form
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-flash", false), {
    includeThoughts: false,
    thinkingBudget: 0,
  });
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-flash", true), {
    includeThoughts: true,
    thinkingBudget: GEMINI_THINKING_BUDGET_ON,
  });

  // Gemini flash-latest / 3.x: level form, NEVER thinkingBudget (prevents INVALID_ARGUMENT)
  const latestOff = geminiThinkingConfig("gemini-flash-latest", false);
  assert.equal(latestOff.includeThoughts, false);
  assert.equal(latestOff.thinkingLevel, "LOW");
  assert.equal("thinkingBudget" in latestOff, false);

  const latestOn = geminiThinkingConfig("gemini-flash-latest", true);
  assert.equal(latestOn.includeThoughts, true);
  assert.equal(latestOn.thinkingLevel, "MEDIUM");
  assert.equal("thinkingBudget" in latestOn, false);
});

test("openAiThinkingKwargs sets both enable_thinking and thinking for NVIDIA/vLLM compatibility", () => {
  assert.deepEqual(openAiThinkingKwargs(false), {
    enable_thinking: false,
    thinking: false,
  });
  assert.deepEqual(openAiThinkingKwargs(true), {
    enable_thinking: true,
    thinking: true,
  });
});

test("safeMessages and safeAssistantResult preserve persisted thinking across reload", () => {
  const msgs = safeMessages([
    {
      id: "m1",
      role: "assistant",
      content: "Hello!",
      thinking: "Greeting the user briefly.",
      proposal: [],
      applied: 0,
      created_at: "2026-12-22T00:00:00.000Z",
    },
    {
      id: "m2",
      role: "assistant",
      content: "No thinking",
      thinking: "   ",
      proposal: [],
      applied: 0,
      created_at: "2026-12-22T00:00:01.000Z",
    },
  ]);
  assert.equal(msgs[0].thinking, "Greeting the user briefly.");
  assert.equal(msgs[1].thinking, undefined);

  const live = safeAssistantResult({
    id: "m3",
    reply: "Hi!",
    thinking: "Step 1: say hi.",
    actions: [],
  });
  assert.equal(live.thinking, "Step 1: say hi.");
});

test("hasUnbackedMutationClaim flags past-tense mutation claims when actions are empty", () => {
  assert.equal(hasUnbackedMutationClaim("I've unscheduled your meeting.", []), true);
  assert.equal(hasUnbackedMutationClaim("I have updated the task to tomorrow.", []), true);
  assert.equal(hasUnbackedMutationClaim("I've deleted that tracker entry.", undefined), true);
  assert.equal(hasUnbackedMutationClaim("I've added Buy milk to Today.", [{ type: "task", title: "Buy milk" }]), false);
  assert.equal(hasUnbackedMutationClaim("Here are your tasks for today.", []), false);
});
