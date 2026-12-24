import test from "node:test";
import assert from "node:assert/strict";
import {
  geminiThinkingConfig,
  openAiThinkingKwargs,
  openAiThinkingPayload,
  GEMINI_THINKING_BUDGET_ON,
} from "../lib/thinking-config.ts";
import { safeMessages, safeAssistantResult, hasUnbackedMutationClaim, readProposal } from "../lib/assistant-contract.ts";
import { streamAssistant } from "../lib/client.ts";

test("geminiThinkingConfig uses thinkingBudget for 2.5 and MINIMAL/MEDIUM thinkingLevel for 3.x / flash-latest", () => {
  // Gemini 2.5: budget form
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-flash", false), {
    includeThoughts: false,
    thinkingBudget: 0,
  });
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-flash", true), {
    includeThoughts: true,
    thinkingBudget: GEMINI_THINKING_BUDGET_ON,
  });

  // Gemini flash-latest / 3.x: level form, MINIMAL when off, MEDIUM when on
  const latestOff = geminiThinkingConfig("gemini-flash-latest", false);
  assert.equal(latestOff.includeThoughts, false);
  assert.equal(latestOff.thinkingLevel, "MINIMAL");
  assert.equal("thinkingBudget" in latestOff, false);

  const latestOn = geminiThinkingConfig("gemini-flash-latest", true);
  assert.equal(latestOn.includeThoughts, true);
  assert.equal(latestOn.thinkingLevel, "MEDIUM");
  assert.equal("thinkingBudget" in latestOn, false);
});

test("openAiThinkingKwargs and openAiThinkingPayload adapt per provider host", () => {
  assert.deepEqual(openAiThinkingKwargs(false), {
    enable_thinking: false,
    thinking: false,
  });
  assert.deepEqual(openAiThinkingKwargs(true), {
    enable_thinking: true,
    thinking: true,
  });

  // vLLM / SGLang: uses chat_template_kwargs
  assert.deepEqual(
    openAiThinkingPayload("https://vllm.example.com/v1", "qwen/qwen3-32b", true),
    { chat_template_kwargs: { enable_thinking: true, thinking: true } },
  );

  // Strict OpenAI endpoint: never sends chat_template_kwargs, uses reasoning_effort for reasoning models
  assert.deepEqual(
    openAiThinkingPayload("https://api.openai.com/v1", "o3-mini", true, true),
    { reasoning_effort: "medium" },
  );
  assert.deepEqual(
    openAiThinkingPayload("https://api.openai.com/v1", "gpt-4o", true, false),
    {},
  );

  // OpenRouter: uses reasoning.enabled
  assert.deepEqual(
    openAiThinkingPayload("https://openrouter.ai/api/v1", "deepseek/deepseek-r1", false, true),
    { reasoning: { enabled: false } },
  );

  // Unknown host: omits provider-specific kwargs to avoid HTTP 400
  assert.deepEqual(
    openAiThinkingPayload("https://api.example-proxy.com/v1", "custom-model", true, true),
    {},
  );
});

test("time_interval metric_entry accepts omitted value when end_at is present, and rejects omitted value without end_at", () => {
  const validInterval = readProposal([
    {
      type: "metric_entry",
      metric_id: "m-sleep",
      recorded_at: "2026-12-23T23:30:00+05:30",
      end_at: "2026-12-24T07:00:00+05:30",
    },
  ]);
  assert.equal(validInterval.error, undefined);
  assert.equal(validInterval.actions.length, 1);

  const missingValueNoInterval = readProposal([
    {
      type: "metric_entry",
      metric_id: "m-water",
      recorded_at: "2026-12-24T09:00:00+05:30",
    },
  ]);
  assert.ok(missingValueNoInterval.error);
});

test("streamAssistant resets reply parser on reset_stream so Round 2 after recall streams live", async () => {
  const prevWindow = globalThis.window;
  const streamedTexts = [];
  try {
    globalThis.window = {
      AndroidBridge: {
        handleApiAsync(requestId) {
          setTimeout(() => {
            // Round 1: memory recall with empty reply
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "chunk",
              text: '{"reply":"","actions":[],"recall":["mem-1"]}',
            });
            // Round 2 starts: reset_stream clears finished parser
            globalThis.window.onAndroidApiEvent(requestId, { type: "reset_stream" });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "chunk",
              text: '{"reply":"Found your ',
            });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "chunk",
              text: 'study notes.","actions":[],"recall":[]}',
            });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "done",
              result: {
                id: "msg-2",
                reply: "Found your study notes.",
                actions: [],
              },
            });
          }, 0);
        },
        handleApi() {
          return "{}";
        },
      },
    };

    const result = await streamAssistant("Check my notes", (text) => {
      streamedTexts.push(text);
    });
    assert.equal(result.reply, "Found your study notes.");
    assert.ok(streamedTexts.includes("Found your "));
    assert.ok(streamedTexts.includes("Found your study notes."));
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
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

test("AndroidBridge ThinkTagRouter supports multi-tag, channel markers, code-fence safety, and implicit close", async () => {
  const { readFile } = await import("node:fs/promises");
  const javaSrc = await readFile(
    new URL("../android/app/src/main/java/dev/satya/secondbrain/AndroidBridge.java", import.meta.url),
    "utf8",
  );
  for (const marker of [
    '"<think>"',
    '"<thinking>"',
    '"<reasoning>"',
    '"<thought>"',
    '"<analysis>"',
    '"<|channel|>thought<|message|>"',
    'IMPLICIT_CLOSE_MARKERS',
    'fenceChar',
    'inlineTicks',
    'AI_POST_FINISH_GRACE_MS',
  ]) {
    assert.ok(javaSrc.includes(marker), `Expected AndroidBridge.java to include ${marker}`);
  }
});

test("streamAssistant forwards retrying and reset_stream bridge events", async () => {
  const prevWindow = globalThis.window;
  const streamedTexts = [];
  const retryEvents = [];
  let resetCount = 0;
  try {
    globalThis.window = {
      AndroidBridge: {
        handleApiAsync(requestId) {
          setTimeout(() => {
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "chunk",
              text: "Partial",
            });
            globalThis.window.onAndroidApiEvent(requestId, { type: "reset_stream" });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "retrying",
              attempt: 2,
              maxAttempts: 3,
              reason: "HTTP 503",
            });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "chunk",
              text: "Recovered reply.",
            });
            globalThis.window.onAndroidApiEvent(requestId, {
              type: "done",
              result: {
                id: "msg-retry",
                reply: "Recovered reply.",
                actions: [],
              },
            });
          }, 0);
        },
        handleApi() {
          return "{}";
        },
      },
    };

    const result = await streamAssistant(
      "Hello",
      (text) => streamedTexts.push(text),
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      (info) => retryEvents.push(info),
      () => {
        resetCount += 1;
      },
    );
    assert.equal(result.reply, "Recovered reply.");
    assert.equal(resetCount, 1);
    assert.deepEqual(retryEvents, [{ attempt: 2, maxAttempts: 3, reason: "HTTP 503" }]);
    assert.ok(streamedTexts.includes("Recovered reply."));
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
