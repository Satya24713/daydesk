import test from "node:test";
import assert from "node:assert/strict";
import {
  StreamChannel,
  findTrailingEmptyStoppedTurn,
  isToolActivityPillExpandable,
  smoothRevealIndex,
} from "../lib/stream-channel.ts";

test("StreamChannel notifies subscribers for thinking and reply updates without leaking stale state", () => {
  const channel = new StreamChannel();
  let calls = 0;
  const unsub = channel.subscribe(() => {
    calls++;
  });

  channel.start();
  channel.appendThinking("Checking schedule...");
  channel.appendThinking(" looks clear.");
  channel.setReply("Today looks light.");

  const snap = channel.getSnapshot();
  assert.equal(snap.active, true);
  assert.equal(snap.thinking, "Checking schedule... looks clear.");
  assert.equal(snap.reply, "Today looks light.");
  assert.equal(snap.hasProgress, true);
  assert.equal(calls, 4);

  channel.finish();
  assert.equal(channel.getSnapshot().active, false);
  assert.equal(channel.getSnapshot().reply, "");
  assert.equal(channel.getSnapshot().thinking, "");
  unsub();
});

test("smoothRevealIndex paces around 100 chars/sec, catches up on bursts, and never splits emojis", () => {
  const text = "Hello 😀 world!".repeat(20);
  const step = smoothRevealIndex(0, text.length, 16, text, 100);
  assert.ok(step >= 1 && step <= 25);

  // Surrogate pair boundary check: index 6 is high surrogate of 😀.
  const emojiText = "Hello 😀 world";
  const afterEmoji = smoothRevealIndex(5.9, emojiText.length, 10, emojiText, 100);
  assert.notEqual(Math.floor(afterEmoji), 7); // lands cleanly past pair or before it
});

test("StreamChannel tracks phase transitions (thinking -> tool_running -> answering) and tool events", () => {
  const channel = new StreamChannel();
  channel.start();
  assert.equal(channel.getSnapshot().phase, null);
  assert.deepEqual(channel.getSnapshot().toolEvents, []);

  channel.appendThinking("Let me check your tasks.");
  assert.equal(channel.getSnapshot().phase, "thinking");

  channel.upsertToolEvent({ id: "t1", name: "tasks_query", label: "Checking tasks…", status: "running" });
  assert.equal(channel.getSnapshot().phase, "tool_running");
  assert.equal(channel.getSnapshot().toolEvents.length, 1);
  assert.equal(channel.getSnapshot().toolEvents[0].status, "running");

  channel.upsertToolEvent({ id: "t1", name: "tasks_query", label: "Checked tasks", status: "done", detail: "4 tasks" });
  assert.equal(channel.getSnapshot().toolEvents.length, 1);
  assert.equal(channel.getSnapshot().toolEvents[0].status, "done");
  assert.equal(channel.getSnapshot().toolEvents[0].detail, "4 tasks");

  channel.setReply("Here are your 4 tasks.");
  assert.equal(channel.getSnapshot().phase, "answering");
  assert.equal(channel.getSnapshot().reply, "Here are your 4 tasks.");

  channel.finish();
  assert.equal(channel.getSnapshot().phase, null);
  assert.deepEqual(channel.getSnapshot().toolEvents, []);
});

test("StreamChannel handles retrying status and resetStream cleanly", () => {
  const channel = new StreamChannel();
  channel.start();
  channel.appendThinking("Partial thought");
  const initialStartedAt = channel.getSnapshot().thinkingStartedAt;
  assert.equal(typeof initialStartedAt, "number");
  channel.setReply("Partial answer");

  channel.resetStream();
  assert.equal(channel.getSnapshot().active, true);
  assert.equal(channel.getSnapshot().reply, "");
  assert.equal(channel.getSnapshot().thinking, "");
  assert.equal(channel.getSnapshot().thinkingStartedAt, initialStartedAt);
  assert.equal(channel.getSnapshot().thinkingEndedAt, null);
  assert.equal(channel.getSnapshot().phase, null);

  channel.setRetrying({ attempt: 2, maxAttempts: 3, reason: "HTTP 503" });
  assert.deepEqual(channel.getSnapshot().retrying, {
    attempt: 2,
    maxAttempts: 3,
    reason: "HTTP 503",
  });
  assert.equal(channel.getSnapshot().hasProgress, true);

  // Receiving fresh output clears retrying status
  channel.setReply("Recovered answer.");
  assert.equal(channel.getSnapshot().retrying, null);
  assert.equal(channel.getSnapshot().reply, "Recovered answer.");
  assert.equal(channel.getSnapshot().phase, "answering");

  channel.finish();
  assert.equal(channel.getSnapshot().retrying, null);
});

test("StreamChannel preserves retrying indicator across resetStream and setPhase until tokens arrive", () => {
  const channel = new StreamChannel();
  channel.start();
  channel.setRetrying({ attempt: 2, maxAttempts: 3, reason: "HTTP 503" });

  channel.resetStream();
  assert.deepEqual(channel.getSnapshot().retrying, {
    attempt: 2,
    maxAttempts: 3,
    reason: "HTTP 503",
  });

  channel.setPhase("thinking");
  assert.deepEqual(channel.getSnapshot().retrying, {
    attempt: 2,
    maxAttempts: 3,
    reason: "HTTP 503",
  });

  channel.markProgress();
  assert.deepEqual(channel.getSnapshot().retrying, {
    attempt: 2,
    maxAttempts: 3,
    reason: "HTTP 503",
  });

  // Actual thinking delta clears retrying
  channel.appendThinking("Now reasoning...");
  assert.equal(channel.getSnapshot().retrying, null);
  channel.finish();
});

test("StreamChannel deduplicates identical tool events by id and by (name, status, detail)", () => {
  const channel = new StreamChannel();
  channel.start();

  channel.upsertToolEvent({ id: "call_1", name: "memory_read", label: "Reading memory…", status: "running" });
  channel.upsertToolEvent({ id: "call_1", name: "memory_read", label: "Read memory", status: "done", detail: "1 memory" });
  // Duplicate completion with a different id but identical (name, status, detail) must not stack twice
  channel.upsertToolEvent({ id: "call_2", name: "memory_read", label: "Read memory", status: "done", detail: "1 memory" });

  assert.equal(channel.getSnapshot().toolEvents.length, 1);
  assert.equal(channel.getSnapshot().toolEvents[0].label, "Read memory");
  assert.equal(channel.getSnapshot().toolEvents[0].detail, "1 memory");

  // Distinct tool event with different name or detail is still added
  channel.upsertToolEvent({ id: "call_3", name: "tasks_query", label: "Checked tasks", status: "done", detail: "3 tasks" });
  assert.equal(channel.getSnapshot().toolEvents.length, 2);
  channel.finish();
});

test("StreamChannel transitions from thinking to tool_running when drafting tool args and collapses consecutive validation-retry error pills", () => {
  const channel = new StreamChannel();
  channel.start();

  channel.appendThinking("Analyzing timetable...");
  assert.equal(channel.getSnapshot().phase, "thinking");

  // First delta.tool_calls transitions immediately out of thinking
  channel.setPhase("tool_running");
  channel.upsertToolEvent({
    id: "call_plan_1",
    name: "propose_workspace_changes",
    label: "Drafting workspace changes…",
    status: "running",
  });
  assert.equal(channel.getSnapshot().phase, "tool_running");
  assert.equal(channel.getSnapshot().toolEvents.length, 1);

  // Repeated validation failures across retries collapse into a single error row
  channel.upsertToolEvent({
    id: "call_plan_1",
    name: "propose_workspace_changes",
    label: "Retrying plan…",
    status: "error",
    detail: "Invalid due_at",
  });
  channel.upsertToolEvent({
    id: "call_plan_2",
    name: "propose_workspace_changes",
    label: "Drafting workspace changes…",
    status: "running",
  });
  channel.upsertToolEvent({
    id: "call_plan_2",
    name: "propose_workspace_changes",
    label: "Plan validation failed",
    status: "error",
    detail: "Missing title",
  });
  channel.upsertToolEvent({
    id: "call_plan_3",
    name: "propose_workspace_changes",
    label: "Retrying plan…",
    status: "error",
    detail: "Missing id",
  });

  const events = channel.getSnapshot().toolEvents;
  assert.equal(events.length, 1);
  assert.equal(events[0].id, "call_plan_3");
  assert.equal(events[0].detail, "Missing id");
  channel.finish();
});

test("isToolActivityPillExpandable disables expansion for single-item pills whose label and detail are already shown", () => {
  assert.equal(isToolActivityPillExpandable([]), false);
  assert.equal(
    isToolActivityPillExpandable([
      { label: "Read memory", status: "done", detail: "1 memory" },
    ]),
    false,
  );
  assert.equal(
    isToolActivityPillExpandable([
      { label: "Drafting workspace changes…", status: "running" },
    ]),
    false,
  );
  assert.equal(
    isToolActivityPillExpandable([
      { label: "Read memory", status: "done", detail: "1 memory" },
      { label: "Checked tasks", status: "done", detail: "4 tasks" },
    ]),
    true,
  );
});

test("findTrailingEmptyStoppedTurn matches identical prompt after empty stopped assistant bubble", () => {
  const messages = [
    { id: "u1", role: "user", content: "Old turn", status: "complete" },
    { id: "a1", role: "assistant", content: "Old reply", status: "complete" },
    { id: "u2", role: "user", content: "Here is my schedule", status: "complete" },
    { id: "a2", role: "assistant", content: "", status: "stopped" },
  ];

  assert.deepEqual(findTrailingEmptyStoppedTurn(messages, "Here is my schedule"), {
    id: "u2",
    index: 2,
  });
  assert.equal(findTrailingEmptyStoppedTurn(messages, "Different prompt"), null);

  // Partial reply must NOT be treated as an empty orphan
  const withPartial = [
    ...messages.slice(0, 3),
    { id: "a2", role: "assistant", content: "Partial output", status: "stopped" },
  ];
  assert.equal(findTrailingEmptyStoppedTurn(withPartial, "Here is my schedule"), null);
});
