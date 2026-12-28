import test from "node:test";
import assert from "node:assert/strict";
import {
  invalidProposalMessage,
  readProposal,
  safeAssistantResult,
  safeMessages,
  safeWorkspaceData,
} from "../lib/assistant-contract.ts";
import { aiResultSchema, MAX_IMAGE_BASE64_CHARS, validateEncodedImageAttachment } from "../lib/validation.ts";
import {
  dayKey,
  formatDue,
  fromZonedInput,
  localInput,
  relativeTaskDate,
  safeTimeZone,
  zonedInput,
} from "../lib/dates.ts";

test("Malformed saved proposals become a readable error without throwing", () => {
  for (const proposal of [
    "{broken JSON",
    "null",
    { unexpected: [] },
    [null],
    [{}],
    [{ type: null, title: "Read" }],
    [{ type: "unknown_tool", title: "Read" }],
    [{ type: "task", title: { text: "Read" } }],
    [{ type: "task", title: "Read", due_at: "tomorrow" }],
    [{ type: "task", title: "Read", due_at: "2026-09-31T09:30:00Z" }],
    [{ type: "metric_entry", metric_id: "water", value: 250, recorded_at: "bad-date" }],
    Array.from({ length: 13 }, () => ({ type: "task", title: "Read" })),
  ]) {
    assert.deepEqual(readProposal(proposal), {
      actions: [],
      error: invalidProposalMessage,
    });
  }
});

test("A single invalid tool rejects the entire plan, including valid preceding actions", () => {
  const proposal = [
    { type: "task_delete", id: "task-1" },
    { type: "memory", title: "Preference", filename: "memory.md", content: {} },
    { type: "task", title: "This must not be partially applied" },
  ];
  const original = structuredClone(proposal);
  assert.deepEqual(readProposal(proposal), {
    actions: [],
    error: invalidProposalMessage,
  });
  assert.deepEqual(proposal, original);
});

test("Supported task, metric, entry, and memory changes survive saved proposal validation", () => {
  const actions = [
    { type: "task", title: " Read ", due_at: "2026-09-27T09:30:00+05:30", notes: null },
    { type: "task_update", id: "task-1", due_at: null, done: true },
    { type: "task_delete", id: "task-2" },
    { type: "metric", title: "Water", metric_type: "quantity", unit: "ml", goal: 2000 },
    { type: "metric_update", id: "metric-1", goal: null, aggregation: "average" },
    { type: "metric_delete", id: "metric-2" },
    { type: "metric_entry", metric_ref: 3, value: 250, recorded_at: "2026-09-27T10:00:00+05:30", end_at: null },
    { type: "metric_entry_update", id: "entry-1", value: 500 },
    { type: "metric_entry_delete", id: "entry-2" },
    { type: "memory", filename: "memory.md", title: "Preferences", content: "I study in the morning." },
    { type: "memory_update", id: "memory-1", content: "I now study in the evening." },
    { type: "memory_delete", id: "memory-2" },
  ];
  const original = structuredClone(actions);
  const direct = readProposal(actions);
  assert.equal(direct.error, undefined);
  assert.deepEqual(direct.actions.map((action) => action.type), actions.map((action) => action.type));
  assert.equal(direct.actions[0].title, "Read");
  assert.equal(direct.actions[0].notes, "");
  assert.equal(direct.actions[0].due_at, "2026-09-27T04:00:00.000Z");
  assert.equal(direct.actions[1].due_at, null);
  assert.equal(direct.actions[4].goal, null);
  assert.equal(direct.actions[6].recorded_at, "2026-09-27T04:30:00.000Z");
  assert.equal(direct.actions[6].end_at, null);
  assert.deepEqual(readProposal(JSON.stringify(actions)), direct);
  assert.deepEqual(readProposal({ actions }), direct);
  assert.deepEqual(actions, original);
});

test("Missing proposals are harmless while bad chat fields receive display-safe replacements", () => {
  assert.deepEqual(readProposal(undefined), { actions: [] });
  assert.deepEqual(readProposal(null), { actions: [] });
  assert.deepEqual(safeMessages({ messages: [] }), []);
  const saved = [
    null,
    [],
    "unreadable row",
    { id: "user-1", role: "user", content: "Create a task", created_at: "2026-09-27T00:00:00Z" },
    { id: "assistant-1", role: "assistant", content: "Here is a plan", proposal: "{broken", applied: false },
    { id: {}, role: "tool", content: { text: "bad" }, created_at: {}, applied: "true" },
    { id: "assistant-2", role: "assistant", content: "Saved", proposal: [{ type: "task", title: "Read" }], applied: true },
  ];
  const original = structuredClone(saved);
  const messages = safeMessages(saved);
  assert.equal(messages.length, 4);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[0].content, "Create a task");
  assert.equal(messages[1].content, "Here is a plan");
  assert.equal(messages[1].proposal_error, invalidProposalMessage);
  assert.deepEqual(messages[1].proposal, []);
  assert.equal(typeof messages[2].id, "string");
  assert.equal(messages[2].role, "assistant");
  assert.equal(messages[2].content, "This saved message could not be displayed.");
  assert.equal(messages[2].created_at, "");
  assert.equal(messages[2].applied, 0);
  assert.equal(messages[3].applied, 1);
  assert.equal(messages[3].proposal[0].title, "Read");
  assert.deepEqual(saved, original);
});

test("Live tool results keep the reply usable and block malformed actions", () => {
  const result = safeAssistantResult({
    id: "reply-1",
    userId: "user-1",
    reply: "I prepared a plan.",
    actions: [{ type: "task", title: "Read", due_at: "invalid" }],
  });
  assert.equal(result.reply, "I prepared a plan.");
  assert.equal(result.userId, "user-1");
  assert.deepEqual(result.actions, []);
  assert.equal(result.proposal_error, invalidProposalMessage);
  const legacy = safeAssistantResult({
    id: "reply-2",
    reply: "Done",
    proposal: JSON.stringify([{ type: "task_update", id: "task-1", done: true }]),
  });
  assert.equal(legacy.actions[0].done, true);
  assert.equal(legacy.proposal_error, undefined);
  assert.equal(safeAssistantResult({ id: "reply-3", reply: "Hello" }).actions.length, 0);
  for (const value of [null, [], {}, { id: 1, reply: "Hello" }, { id: "reply-4", reply: {} }]) {
    assert.throws(() => safeAssistantResult(value), /unreadable reply/);
  }
});

test("Bad stored dates cannot crash task or message formatting", () => {
  for (const value of ["", "tomorrow", "not-a-date", "2026-99-99", "Infinity"]) {
    assert.equal(dayKey(value, "Asia/Kolkata"), "");
    assert.equal(formatDue(value, "Asia/Kolkata"), "Date unavailable");
    assert.equal(localInput(value), "");
    assert.equal(relativeTaskDate(value, "Asia/Kolkata"), "Date unavailable");
  }
  assert.equal(dayKey(new Date(NaN), "Asia/Kolkata"), "");
});

test("Cross-layer action invariants reject empty update/profile patches, invalid time_interval units, and out-of-order metric_ref", () => {
  // 1. Empty *_update and profile patches
  for (const emptyPatch of [
    { type: "task_update", id: "task-1" },
    { type: "journal_update", id: "journal-1" },
    { type: "metric_update", id: "metric-1" },
    { type: "metric_entry_update", id: "entry-1" },
    { type: "memory_update", id: "memory-1" },
    { type: "profile" },
  ]) {
    assert.deepEqual(readProposal([emptyPatch]), {
      actions: [],
      error: invalidProposalMessage,
    });
    assert.equal(
      aiResultSchema.safeParse({ reply: "Updated.", actions: [emptyPatch] }).success,
      false,
    );
  }

  // 2. time_interval unit rules
  for (const badMetric of [
    { type: "metric", title: "Sleep", metric_type: "time_interval", unit: "ml" },
    { type: "metric", title: "Sleep", metric_type: "time_interval", unit: "" },
    { type: "metric", title: "Sleep", metric_type: "time_interval" },
    { type: "metric_update", id: "m-1", metric_type: "time_interval", unit: "kg" },
  ]) {
    assert.deepEqual(readProposal([badMetric]), {
      actions: [],
      error: invalidProposalMessage,
    });
    assert.equal(
      aiResultSchema.safeParse({ reply: "Created.", actions: [badMetric] }).success,
      false,
    );
  }
  for (const goodMetric of [
    { type: "metric", title: "Sleep", metric_type: "time_interval", unit: "hours" },
    { type: "metric", title: "Nap", metric_type: "time_interval", unit: "min" },
    { type: "metric_update", id: "m-1", metric_type: "time_interval", unit: "s" },
  ]) {
    assert.equal(readProposal([goodMetric]).error, undefined);
    assert.equal(
      aiResultSchema.safeParse({ reply: "Created.", actions: [goodMetric] }).success,
      true,
    );
  }

  // 3. metric_ref bounds and target-type ordering
  const selfRef = [
    { type: "metric_entry", metric_ref: 0, value: 5, recorded_at: "2026-09-27T10:00:00Z" },
  ];
  const forwardRef = [
    { type: "metric_entry", metric_ref: 1, value: 5, recorded_at: "2026-09-27T10:00:00Z" },
    { type: "metric", title: "Water", metric_type: "quantity", unit: "ml" },
  ];
  const nonMetricRef = [
    { type: "task", title: "Not a metric" },
    { type: "metric_entry", metric_ref: 0, value: 5, recorded_at: "2026-09-27T10:00:00Z" },
  ];
  for (const badPlan of [selfRef, forwardRef, nonMetricRef]) {
    assert.deepEqual(readProposal(badPlan), {
      actions: [],
      error: invalidProposalMessage,
    });
    assert.equal(
      aiResultSchema.safeParse({ reply: "Logged.", actions: badPlan }).success,
      false,
    );
  }
  const validPlan = [
    { type: "metric", title: "Water", metric_type: "quantity", unit: "ml" },
    { type: "metric_entry", metric_ref: 0, value: 250, recorded_at: "2026-09-27T10:00:00Z" },
  ];
  assert.equal(readProposal(validPlan).error, undefined);
  assert.equal(
    aiResultSchema.safeParse({ reply: "Logged.", actions: validPlan }).success,
    true,
  );
});


test("Invalid saved timezone falls back consistently instead of breaking rendering", () => {
  const due = "2026-09-27T04:00:00Z";
  const now = new Date("2026-09-26T04:00:00Z");
  for (const zone of ["Mars/Space", "not-a-timezone", ""]) {
    assert.equal(safeTimeZone(zone), "Asia/Kolkata");
    assert.equal(dayKey(due, zone), "2026-09-27");
    assert.equal(formatDue(due, zone), formatDue(due, "Asia/Kolkata"));
    assert.equal(relativeTaskDate(due, zone, false, now), relativeTaskDate(due, "Asia/Kolkata", false, now));
  }
  assert.equal(safeTimeZone("America/New_York"), "America/New_York");
});

test("safeWorkspaceData normalizes flags, accepts metadata-only memories, and rejects invalid payloads", () => {
  const workspace = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
    tasks: [
      { id: "t1", title: "Bool done", done: true },
      { id: "t2", title: "Int done", done: 1 },
      { id: "t3", title: "Bool open", done: false },
      { id: "t4", title: "Int open", done: 0 },
    ],
    messages: [
      { id: "m1", role: "assistant", content: "Plan 1", applied: true },
      { id: "m2", role: "assistant", content: "Plan 2", applied: 1 },
      { id: "m3", role: "assistant", content: "Plan 3", applied: false },
      { id: "m4", role: "user", content: "Hello", applied: 0 },
    ],
    memories: [
      { id: "mem1", filename: "prefs.md", title: "Preferences", summary: "Metadata only" },
      { id: "mem2", filename: "full.md", title: "Full", summary: "Loaded", content: "# Content" },
    ],
  });
  assert.equal(workspace.profile.onboarded, 1);
  assert.deepEqual(workspace.tasks.map((task) => task.done), [1, 1, 0, 0]);
  assert.deepEqual(workspace.messages.map((message) => message.applied), [1, 1, 0, 0]);
  assert.equal(workspace.memories.length, 2);
  assert.equal("content" in workspace.memories[0], false);
  assert.equal(workspace.memories[0].content, undefined);
  assert.equal(workspace.memories[1].content, "# Content");

  assert.equal(
    safeWorkspaceData({ profile: { name: "Satya", timezone: "UTC", onboarded: 1 } }).profile.onboarded,
    1,
  );
  assert.equal(
    safeWorkspaceData({ profile: { name: "Satya", timezone: "UTC", onboarded: false } }).profile.onboarded,
    0,
  );
  assert.equal(
    safeWorkspaceData({ profile: { name: "Satya", timezone: "UTC", onboarded: 0 } }).profile.onboarded,
    0,
  );

  for (const invalid of [
    null,
    [],
    {},
    { tasks: [] },
    { profile: { name: "Satya" } },
    { profile: { timezone: "Asia/Kolkata" } },
    { error: "" },
  ]) {
    assert.throws(() => safeWorkspaceData(invalid), /Could not load your workspace/);
  }
  assert.throws(() => safeWorkspaceData({ error: "Database unavailable" }), /Database unavailable/);
});

test("zonedInput and fromZonedInput convert UTC and planning timezones across DST transitions", () => {
  assert.equal(zonedInput("2026-09-27T04:00:00.000Z", "Asia/Kolkata"), "2026-09-27T09:30");
  assert.equal(fromZonedInput("2026-09-27T09:30", "Asia/Kolkata"), "2026-09-27T04:00:00.000Z");
  assert.equal(zonedInput("2026-09-27T20:00:00.000Z", "Asia/Kolkata"), "2026-09-28T01:30");
  assert.equal(fromZonedInput("2026-09-28T01:30", "Asia/Kolkata"), "2026-09-27T20:00:00.000Z");
  assert.equal(zonedInput("2026-09-27T04:00:00.000Z", "UTC"), "2026-09-27T04:00");
  assert.equal(fromZonedInput("2026-09-27T04:00", "UTC"), "2026-09-27T04:00:00.000Z");

  // America/New_York standard (EST, -05:00) vs daylight saving (EDT, -04:00)
  assert.equal(zonedInput("2026-01-15T17:00:00.000Z", "America/New_York"), "2026-01-15T12:00");
  assert.equal(fromZonedInput("2026-01-15T12:00", "America/New_York"), "2026-01-15T17:00:00.000Z");
  assert.equal(zonedInput("2026-07-15T16:00:00.000Z", "America/New_York"), "2026-07-15T12:00");
  assert.equal(fromZonedInput("2026-07-15T12:00", "America/New_York"), "2026-07-15T16:00:00.000Z");

  // 2026 spring-forward transition on 2026-03-08 (01:59 EST -> 03:00 EDT)
  assert.equal(zonedInput("2026-03-08T06:30:00.000Z", "America/New_York"), "2026-03-08T01:30");
  assert.equal(fromZonedInput("2026-03-08T01:30", "America/New_York"), "2026-03-08T06:30:00.000Z");
  assert.equal(zonedInput("2026-03-08T07:30:00.000Z", "America/New_York"), "2026-03-08T03:30");
  assert.equal(fromZonedInput("2026-03-08T03:30", "America/New_York"), "2026-03-08T07:30:00.000Z");
  assert.equal(fromZonedInput("2026-03-08T02:30", "America/New_York"), "2026-03-08T07:30:00.000Z");

  // 2026 fall-back transition on 2026-11-01 (01:59 EDT -> 01:00 EST)
  assert.equal(zonedInput("2026-11-01T04:30:00.000Z", "America/New_York"), "2026-11-01T00:30");
  assert.equal(fromZonedInput("2026-11-01T00:30", "America/New_York"), "2026-11-01T04:30:00.000Z");
  assert.equal(zonedInput("2026-11-01T05:30:00.000Z", "America/New_York"), "2026-11-01T01:30");
  assert.equal(zonedInput("2026-11-01T06:30:00.000Z", "America/New_York"), "2026-11-01T01:30");
  const fallBack = fromZonedInput("2026-11-01T01:30", "America/New_York");
  assert.equal(fallBack, "2026-11-01T05:30:00.000Z");
  assert.equal(zonedInput(fallBack, "America/New_York"), "2026-11-01T01:30");
  assert.equal(zonedInput("2026-11-01T07:30:00.000Z", "America/New_York"), "2026-11-01T02:30");
  assert.equal(fromZonedInput("2026-11-01T02:30", "America/New_York"), "2026-11-01T07:30:00.000Z");

  assert.equal(zonedInput(null, "Asia/Kolkata"), "");
  assert.equal(zonedInput("not-a-date", "Asia/Kolkata"), "");
  assert.equal(fromZonedInput("", "Asia/Kolkata"), null);
  assert.equal(fromZonedInput("2026-09-27", "Asia/Kolkata"), null);
  assert.equal(fromZonedInput("2026-02-30T10:00", "Asia/Kolkata"), null);
});

test("Metric proposals preserve icon and pinned fields and recall allows up to 10 IDs", () => {
  const parsed = readProposal([
    {
      type: "metric",
      title: "Water",
      metric_type: "quantity",
      unit: "ml",
      goal: 2000,
      icon: "droplets",
      pinned: true,
    },
    {
      type: "metric_update",
      id: "water",
      icon: "glass-water",
      pinned: false,
    },
  ]);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.actions[0].icon, "droplets");
  assert.equal(parsed.actions[0].pinned, true);
  assert.equal(parsed.actions[1].icon, "glass-water");
  assert.equal(parsed.actions[1].pinned, false);

  const tenIds = Array.from({ length: 10 }, (_, i) => `mem-${i}`);
  assert.equal(
    aiResultSchema.safeParse({ reply: "", actions: [], recall: tenIds }).success,
    true,
  );
  assert.equal(
    aiResultSchema.safeParse({
      reply: "",
      actions: [],
      recall: [...tenIds, "mem-10"],
    }).success,
    false,
  );
});

test("memory_update validates replace, append, patch, and pinned modes with backend parity", () => {
  // Valid patch
  const validPatch = readProposal([
    {
      type: "memory_update",
      id: "mem-1",
      mode: "patch",
      old_string: "Morning study",
      new_string: "Evening study",
    },
  ]);
  assert.equal(validPatch.error, undefined);
  assert.equal(validPatch.actions[0].mode, "patch");
  assert.equal(validPatch.actions[0].old_string, "Morning study");
  assert.equal(validPatch.actions[0].new_string, "Evening study");

  // Patch missing old_string fails
  const badPatch = readProposal([
    {
      type: "memory_update",
      id: "mem-1",
      mode: "patch",
      new_string: "Evening study",
    },
  ]);
  assert.ok(badPatch.error);

  // Valid append
  const validAppend = readProposal([
    {
      type: "memory_update",
      id: "mem-1",
      mode: "append",
      content: "- Prefers dark mode",
    },
  ]);
  assert.equal(validAppend.error, undefined);
  assert.equal(validAppend.actions[0].mode, "append");

  // Append missing content fails
  const badAppend = readProposal([
    {
      type: "memory_update",
      id: "mem-1",
      mode: "append",
    },
  ]);
  assert.ok(badAppend.error);

  // Valid replace (explicit and default) + pinned
  const validReplace = readProposal([
    {
      type: "memory_update",
      id: "mem-1",
      mode: "replace",
      content: "# Updated",
      pinned: true,
    },
  ]);
  assert.equal(validReplace.error, undefined);
  assert.equal(validReplace.actions[0].pinned, true);
});

test("validateEncodedImageAttachment enforces 6,000,000-char base64 cap and MIME parity with AndroidBridge", () => {
  assert.deepEqual(validateEncodedImageAttachment("image/jpeg", "abcd", "photo.jpg"), { ok: true });
  assert.deepEqual(validateEncodedImageAttachment("image/gif", "a".repeat(MAX_IMAGE_BASE64_CHARS), "anim.gif"), { ok: true });

  const oversized = validateEncodedImageAttachment("image/gif", "a".repeat(MAX_IMAGE_BASE64_CHARS + 1), "huge.gif");
  assert.equal(oversized.ok, false);
  assert.match(oversized.error, /huge\.gif is too large/i);

  const badMime = validateEncodedImageAttachment("image/svg+xml", "abcd", "icon.svg");
  assert.equal(badMime.ok, false);

  const empty = validateEncodedImageAttachment("image/png", "   ", "blank.png");
  assert.equal(empty.ok, false);
});

test("safeMessages, safeAssistantResult, and safeWorkspaceData preserve tool_trace, auto_applied, can_undo, and autonomyPolicy", () => {
  const oversizedTrace = Array.from({ length: 30 }, (_, i) => ({
    id: `t-${i}`,
    name: "tasks_query",
    label: `Check ${i}`,
    status: i === 1 ? "error" : "done",
    durationMs: 145.6,
    summary: "x".repeat(220),
  }));
  const msgs = safeMessages([
    {
      id: "a1",
      role: "assistant",
      content: "Done",
      applied: 1,
      auto_applied: 1,
      can_undo: true,
      tool_trace_json: JSON.stringify(oversizedTrace),
      proposal: [{ type: "task_update", id: "t1", done: true }],
    },
    {
      id: "a2",
      role: "assistant",
      content: "Broken trace",
      applied: false,
      tool_trace_json: "{not-json",
    },
  ]);
  assert.equal(msgs[0].auto_applied, true);
  assert.equal(msgs[0].can_undo, true);
  assert.equal(msgs[0].tool_trace.length, 24);
  assert.equal(msgs[0].tool_trace[0].durationMs, 146);
  assert.equal(msgs[0].tool_trace[0].detail.length, 160);
  assert.equal(msgs[0].tool_trace[1].status, "error");
  assert.equal(msgs[1].auto_applied, undefined);
  assert.equal(msgs[1].can_undo, undefined);
  assert.equal(msgs[1].tool_trace, undefined);

  const live = safeAssistantResult({
    id: "a3",
    reply: "Applied",
    applied: true,
    autoApplied: true,
    can_undo: true,
    tool_trace: [{ id: "c1", name: "workspace_search", label: "Searching workspace", status: "done", summary: "3 hits", durationMs: 82 }],
    actions: [{ type: "task", title: "Walk" }],
  });
  assert.equal(live.applied, true);
  assert.equal(live.auto_applied, true);
  assert.equal(live.can_undo, true);
  assert.equal(live.tool_trace[0].detail, "3 hits");
  assert.equal(live.tool_trace[0].durationMs, 82);

  const ws = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata" },
    autonomyPolicy: { tasks: true, brain: 1, auto_delete: false },
  });
  assert.deepEqual(ws.autonomyPolicy, {
    brain: true,
    tasks: true,
    reminders: false,
    trackers: false,
    journal: false,
    profile: false,
    automations: false,
    auto_delete: false,
  });
});

test("safeAssistantResult preserves auto-apply flags and linkedTrackers", () => {
  const res = safeAssistantResult({
    id: "m_auto_1",
    reply: "Added your task.",
    applied: true,
    auto_applied: 1,
    can_undo: 1,
    linkedTrackers: [
      { taskId: "t1", metricId: "m1" },
      { taskId: "", metricId: "m2" },
    ],
    actions: [{ type: "create_task", title: "Review notes" }],
  });
  assert.equal(res.applied, true);
  assert.equal(res.auto_applied, true);
  assert.equal(res.can_undo, true);
  assert.deepEqual(res.linkedTrackers, [{ taskId: "t1", metricId: "m1" }]);
});
