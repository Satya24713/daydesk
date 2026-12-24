import test from "node:test";
import assert from "node:assert/strict";
import { partialReply, readSSE } from "../lib/assistant-stream.ts";
import { readFile } from "node:fs/promises";
import ts from "typescript";

test("Partial replies remain safe across every character boundary", () => {
  const reply = 'Hello!\nQuote: "study". Path: C:\\notes. Emoji: 🙂';
  const raw = JSON.stringify({
    actions: [{ title: "Do not show this", notes: '"reply": "hidden"' }],
    reply,
  });
  let last = "";
  for (let i = 0; i <= raw.length; i++) {
    const value = partialReply(raw.slice(0, i));
    assert.ok(reply.startsWith(value));
    assert.ok(value.startsWith(last));
    last = value;
  }
  assert.equal(last, reply);
  assert.equal(partialReply('{"reply":"A\\uD83D'), "A");
  assert.equal(partialReply('{"reply":"A\\uD83D\\uDE42'), "A🙂");
});

test("SSE decodes split UTF-8, CRLF, comments, multiline data and a final event", async () => {
  const bytes = new TextEncoder().encode(
    ": heartbeat\r\ndata: hello 🙂\r\ndata: next\r\n\r\ndata: final",
  );
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const events = [];
  for await (const event of readSSE(body)) events.push(event);
  assert.deepEqual(events, ["hello 🙂\nnext", "final"]);
});

const source = (
  await readFile(new URL("../lib/client.ts", import.meta.url), "utf8")
).replace(
  '"./assistant-stream.ts"',
  JSON.stringify(new URL("../lib/assistant-stream.ts", import.meta.url).href),
).replace(
  '"./assistant-contract.ts"',
  JSON.stringify(new URL("../lib/assistant-contract.ts", import.meta.url).href),
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const {
  api,
  deleteAutomationApi,
  getNotificationSettingsApi,
  listAutomationsApi,
  runAutomationNowApi,
  saveAutomationApi,
  saveNotificationSettingsApi,
  streamAssistant,
} = await import(
  "data:text/javascript;base64," + Buffer.from(output).toString("base64")
);

test("Native chat resolves asynchronously and delivers text before completion", async () => {
  let requestId;
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id) {
        requestId = id;
      },
    },
  };
  const updates = [];
  let resolved = false;
  const promise = streamAssistant("hello", (text) => updates.push(text)).then(
    (result) => {
      resolved = true;
      return result;
    },
  );
  assert.equal(resolved, false);
  window.onAndroidApiEvent(requestId, {
    type: "chunk",
    text: '{"reply":"Hello',
  });
  assert.deepEqual(updates, ["Hello"]);
  assert.equal(resolved, false);
  window.onAndroidApiEvent(requestId, {
    type: "done",
    result: { id: "reply-id", reply: "Hello!", actions: [] },
  });
  assert.equal((await promise).reply, "Hello!");
  // A late callback from a finished request cannot affect the next conversation.
  window.onAndroidApiEvent(requestId, { type: "chunk", text: " stale" });
  assert.deepEqual(updates, ["Hello"]);
});

test("Chat sends the actual send instant and preserves the selected planning timezone", async () => {
  let requestId, payload;
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id, path, method, body) {
        requestId = id;
        assert.equal(path, "assistant");
        assert.equal(method, "POST");
        payload = JSON.parse(body);
      },
    },
  };
  const before = Date.now();
  const pending = streamAssistant("Call Raj Bhai at 1:30 PM", () => {}, { timezone: "Asia/Calcutta" });
  const after = Date.now();
  assert.ok(Date.parse(payload.sent_at) >= before && Date.parse(payload.sent_at) <= after);
  assert.equal(payload.timezone, "Asia/Calcutta");
  window.onAndroidApiEvent(requestId, { type: "done", result: { id: "clock", reply: "Prepared", actions: [] } });
  await pending;
  const supplied = streamAssistant("Call Raj Bhai at 1:30 PM", () => {}, { sent_at: "2026-09-30T08:00:00Z", timezone: "Asia/Kolkata" });
  assert.equal(payload.sent_at, "2026-09-30T08:00:00Z");
  assert.equal(payload.timezone, "Asia/Kolkata");
  window.onAndroidApiEvent(requestId, { type: "done", result: { id: "clock-2", reply: "Prepared", actions: [] } });
  await supplied;
});

test("Native errors preserve partial text and reject instead of remaining busy", async () => {
  let requestId;
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id) {
        requestId = id;
      },
    },
  };
  let partial;
  const promise = streamAssistant("hello", (text) => {
    partial = text;
  });
  window.onAndroidApiEvent(requestId, {
    type: "chunk",
    text: '{"reply":"Some text',
  });
  window.onAndroidApiEvent(requestId, {
    type: "error",
    error: "Network interrupted",
  });
  await assert.rejects(promise, /Network interrupted/);
  assert.equal(partial, "Some text");
});

test("Malformed native tool output returns a readable reply without an unsafe plan", async () => {
  let requestId;
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id) {
        requestId = id;
      },
    },
  };
  const pending = streamAssistant("Create a task", () => {});
  window.onAndroidApiEvent(requestId, {
    type: "done",
    result: {
      id: "reply-unsafe",
      reply: "Here is your plan",
      actions: [{ type: "task", title: { text: "Read" }, due_at: "tomorrow" }],
    },
  });
  const result = await pending;
  assert.equal(result.reply, "Here is your plan");
  assert.deepEqual(result.actions, []);
  assert.match(result.proposal_error, /invalid details/);

  const unreadable = streamAssistant("Try again", () => {});
  window.onAndroidApiEvent(requestId, { type: "done", result: { id: "reply-bad", reply: {} } });
  await assert.rejects(unreadable, /unreadable reply/);
});

test("Web chat emits progressive text, then requires a saved completion event", async () => {
  globalThis.window = {};
  const originalFetch = globalThis.fetch;
  let controller;
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          controller = c;
        },
      }),
    );
  const updates = [];
  const pending = streamAssistant("hello", (text) => updates.push(text));
  await new Promise((resolve) => setImmediate(resolve));
  const emit = (event) =>
    controller.enqueue(
      new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`),
    );
  emit({ type: "chunk", text: '{"reply":"First' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(updates, ["First"]);
  emit({ type: "chunk", text: ' second","actions":[]}' });
  emit({
    type: "done",
    result: { id: "saved", reply: "First second", actions: [] },
  });
  assert.equal((await pending).id, "saved");
  assert.equal(updates.at(-1), "First second");
  const interrupted = streamAssistant("hello", () => {});
  await new Promise((resolve) => setImmediate(resolve));
  controller.close();
  await assert.rejects(interrupted, /interrupted/);
  globalThis.fetch = originalFetch;
});

test("Long task requests keep waiting past 45s when progress arrives and renew their stall window", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let id;
  globalThis.window = { AndroidBridge: { handleApiAsync(requestId) { id = requestId; } } };
  const updates = [];
  let progress = 0, settled = false;
  const pending = streamAssistant("Create twelve tasks", (text) => updates.push(text), {}, () => progress++);
  pending.then(() => { settled = true; }, () => { settled = true; });
  t.mock.timers.tick(30000);
  await Promise.resolve();
  assert.equal(settled, false);
  window.onAndroidApiEvent(id, { type: "progress" });
  assert.equal(progress, 1);
  assert.deepEqual(updates, []);
  t.mock.timers.tick(35000);
  await Promise.resolve();
  assert.equal(settled, false);
  window.onAndroidApiEvent(id, { type: "chunk", text: '{"reply":"Twelve tasks prepared"' });
  assert.deepEqual(updates, ["Twelve tasks prepared"]);
  assert.equal(settled, false);
  window.onAndroidApiEvent(id, { type: "done", result: { id: "long-reply", reply: "Twelve tasks prepared", actions: [] } });
  assert.equal((await pending).id, "long-reply");
  t.mock.timers.tick(300000);
  assert.equal(progress, 1);
});

test("Native chat defers stall timeout to StreamWatchdog past 45s and still enforces 300s ceiling", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let id;
  globalThis.window = { AndroidBridge: { handleApiAsync(requestId) { id = requestId; } } };
  let chunks = 0;
  let settled = false;
  const pending = streamAssistant("Create tasks", () => chunks++);
  pending.then(() => { settled = true; }, () => { settled = true; });
  t.mock.timers.tick(60000);
  await Promise.resolve();
  assert.equal(settled, false);
  const rejection = assert.rejects(pending, /timed out/);
  t.mock.timers.tick(240000);
  await rejection;
  window.onAndroidApiEvent(id, { type: "chunk", text: '{"reply":"late"}' });
  assert.equal(chunks, 0);
});

test("Plain Markdown streaming works directly alongside JSON-envelope fallback and forwards phase/tool events", async () => {
  let requestId;
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id) {
        requestId = id;
      },
    },
  };
  const updates = [];
  const phases = [];
  const toolEvents = [];
  const pending = streamAssistant(
    "Check my tasks",
    (text) => updates.push(text),
    {},
    undefined,
    undefined,
    undefined,
    (phase) => phases.push(phase),
    (ev) => toolEvents.push(ev),
  );
  window.onAndroidApiEvent(requestId, { type: "phase", phase: "thinking" });
  window.onAndroidApiEvent(requestId, { type: "phase", phase: "tool_running" });
  window.onAndroidApiEvent(requestId, { type: "tool_start", id: "c1", name: "tasks_query", label: "Checking tasks…" });
  window.onAndroidApiEvent(requestId, { type: "tool_done", id: "c1", name: "tasks_query", label: "Checked tasks", detail: "3 tasks" });
  window.onAndroidApiEvent(requestId, { type: "phase", phase: "answering" });
  window.onAndroidApiEvent(requestId, { type: "chunk", text: "You have **3 tasks** " });
  window.onAndroidApiEvent(requestId, { type: "chunk", text: "due today." });
  window.onAndroidApiEvent(requestId, {
    type: "done",
    result: { id: "plain-1", reply: "You have **3 tasks** due today.", actions: [] },
  });
  const res = await pending;
  assert.equal(res.reply, "You have **3 tasks** due today.");
  assert.deepEqual(updates, ["You have **3 tasks** ", "You have **3 tasks** due today."]);
  assert.deepEqual(phases, ["thinking", "tool_running", "answering"]);
  assert.equal(toolEvents.length, 2);
  assert.equal(toolEvents[0].status, "running");
  assert.equal(toolEvents[1].status, "done");
  assert.equal(toolEvents[1].detail, "3 tasks");
});

test("Continuous progress cannot exceed the 300s active-stream ceiling", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let id;
  globalThis.window = { AndroidBridge: { handleApiAsync(requestId) { id = requestId; } } };
  const pending = streamAssistant("Create tasks", () => {});
  const rejection = assert.rejects(pending, /timed out/);
  for (let i = 0; i < 9; i++) {
    t.mock.timers.tick(30000);
    window.onAndroidApiEvent(id, { type: "progress" });
  }
  t.mock.timers.tick(30000);
  await rejection;
});

function restoreClientGlobals(t) {
  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;
  t.after(() => {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    globalThis.fetch = prevFetch;
  });
}

test("api() handles Web fetch 200 OK, workspace normalization, non-OK errors, and timeouts", async (t) => {
  restoreClientGlobals(t);
  delete globalThis.window;

  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "task-1", ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const created = await api("tasks", "post", { title: "Read" });
  assert.deepEqual(created, { id: "task-1", ok: true });
  assert.equal(calls[0].url, "/api/tasks");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(calls[0].init.body, JSON.stringify({ title: "Read" }));
  assert.ok(calls[0].init.signal instanceof AbortSignal);

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
        tasks: [{ id: "t1", title: "Study", done: true }],
        messages: [{ id: "m1", role: "assistant", content: "Plan", applied: true }],
        memories: [{ id: "mem1", filename: "prefs.md", title: "Prefs", summary: "S" }],
      }),
      { status: 200 },
    );
  const ws = await api("workspace");
  assert.equal(ws.profile.onboarded, 1);
  assert.equal(ws.tasks[0].done, 1);
  assert.equal(ws.messages[0].applied, 1);
  assert.equal("content" in ws.memories[0], false);

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "Invalid task title" }), { status: 400 });
  await assert.rejects(api("tasks", "POST", {}), /Invalid task title/);

  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 500 });
  await assert.rejects(api("tasks", "POST", {}), /Could not save\. Please try again\./);

  globalThis.fetch = async () => new Response("<html>bad gateway</html>", { status: 502 });
  await assert.rejects(api("workspace"), /Could not reach your workspace\. Please try again\./);

  const originalTimeout = AbortSignal.timeout;
  t.after(() => {
    AbortSignal.timeout = originalTimeout;
  });
  let requestedTimeout;
  AbortSignal.timeout = (ms) => {
    requestedTimeout = ms;
    const controller = new AbortController();
    controller.abort(new globalThis.DOMException("The operation was aborted due to timeout", "TimeoutError"));
    return controller.signal;
  };
  globalThis.fetch = async (_url, init) => {
    if (init?.signal?.aborted) throw init.signal.reason;
    return new Response("{}");
  };
  await assert.rejects(api("workspace"), (err) => err?.name === "TimeoutError");
  assert.equal(requestedTimeout, 30000);
});

test("api() uses AndroidBridge.handleApiAsync for normal JSON, errors, and workspace normalization", async (t) => {
  restoreClientGlobals(t);
  const requests = [];
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id, path, method, body) {
        requests.push({ id, path, method, body });
      },
    },
  };

  const patchPromise = api("tasks/t1", "patch", { done: true });
  assert.equal(requests[0].path, "tasks/t1");
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].body, JSON.stringify({ done: true }));
  window.onAndroidApiEvent(requests[0].id, { type: "done", result: { ok: true } });
  assert.deepEqual(await patchPromise, { ok: true });

  const wsPromise = api("workspace");
  window.onAndroidApiEvent(requests[1].id, {
    type: "done",
    result: {
      profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
      tasks: [{ id: "t1", title: "Study", done: true }],
      messages: [{ id: "m1", role: "assistant", content: "Saved", applied: true }],
      memories: [{ id: "mem1", filename: "prefs.md", title: "Prefs", summary: "Summary" }],
    },
  });
  const ws = await wsPromise;
  assert.equal(ws.profile.onboarded, 1);
  assert.equal(ws.tasks[0].done, 1);
  assert.equal(ws.messages[0].applied, 1);
  assert.equal("content" in ws.memories[0], false);

  const errPromise = api("tasks", "POST", { title: "" });
  window.onAndroidApiEvent(requests[2].id, { type: "error", error: "Give your task a title." });
  await assert.rejects(errPromise, /Give your task a title\./);
});

test("api() falls back to AndroidBridge.handleApi and handles errors cleanly", async (t) => {
  restoreClientGlobals(t);
  let nextResponse = "";
  let shouldThrow = null;
  globalThis.window = {
    AndroidBridge: {
      handleApi(path, method, body) {
        if (shouldThrow !== null) throw shouldThrow;
        assert.ok(typeof path === "string" && typeof method === "string" && typeof body === "string");
        return nextResponse;
      },
    },
  };

  nextResponse = JSON.stringify({
    profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
    tasks: [{ id: "t1", title: "Read", done: 1 }],
    messages: [{ id: "m1", role: "assistant", content: "Hi", applied: false }],
    memories: [{ id: "mem1", filename: "a.md", title: "A", summary: "S" }],
  });
  const ws = await api("workspace");
  assert.equal(ws.profile.onboarded, 1);
  assert.equal(ws.tasks[0].done, 1);
  assert.equal(ws.messages[0].applied, 0);
  assert.equal("content" in ws.memories[0], false);

  nextResponse = JSON.stringify({ id: "t2" });
  assert.deepEqual(await api("tasks", "POST", { title: "New" }), { id: "t2" });

  nextResponse = JSON.stringify({ error: "Endpoint not found" });
  await assert.rejects(api("unknown"), /Endpoint not found/);

  nextResponse = JSON.stringify({ error: "" });
  await assert.rejects(api("unknown"), /Could not save\. Please try again\./);

  nextResponse = "{not-json";
  await assert.rejects(api("workspace"), SyntaxError);

  shouldThrow = new Error("Native bridge failure");
  await assert.rejects(api("workspace"), /Native bridge failure/);

  shouldThrow = "non-error-throw";
  await assert.rejects(api("workspace"), /Could not reach your workspace\. Please try again\./);
});

test("Automations and notification settings APIs route through AndroidBridge.handleApiAsync", async (t) => {
  restoreClientGlobals(t);
  const requests = [];
  globalThis.window = {
    AndroidBridge: {
      handleApiAsync(id, path, method, body) {
        requests.push({ id, path, method, body });
      },
    },
  };

  const listP = listAutomationsApi();
  assert.equal(requests[0].path, "automations");
  assert.equal(requests[0].method, "GET");
  window.onAndroidApiEvent(requests[0].id, { type: "done", result: [{ id: "a1", name: "Morning" }] });
  assert.deepEqual(await listP, [{ id: "a1", name: "Morning" }]);

  const saveP = saveAutomationApi({ name: "Morning", time_hhmm: "08:00", prompt: "Brief me" });
  assert.equal(requests[1].path, "automations");
  assert.equal(requests[1].method, "POST");
  assert.equal(JSON.parse(requests[1].body).name, "Morning");
  window.onAndroidApiEvent(requests[1].id, { type: "done", result: { id: "a1", name: "Morning" } });
  assert.deepEqual(await saveP, { id: "a1", name: "Morning" });

  const runP = runAutomationNowApi("a1");
  assert.equal(requests[2].path, "automations/a1/run");
  assert.equal(requests[2].method, "POST");
  window.onAndroidApiEvent(requests[2].id, { type: "done", result: { ok: true } });
  assert.deepEqual(await runP, { ok: true });

  const delP = deleteAutomationApi("a1");
  assert.equal(requests[3].path, "automations/a1");
  assert.equal(requests[3].method, "DELETE");
  window.onAndroidApiEvent(requests[3].id, { type: "done", result: { ok: true } });
  assert.deepEqual(await delP, { ok: true });

  const getNotifP = getNotificationSettingsApi();
  assert.equal(requests[4].path, "notifications/settings");
  assert.equal(requests[4].method, "GET");
  window.onAndroidApiEvent(requests[4].id, {
    type: "done",
    result: { taskRemindersEnabled: true, aiNotificationsEnabled: false },
  });
  assert.deepEqual(await getNotifP, { taskRemindersEnabled: true, aiNotificationsEnabled: false });

  const saveNotifP = saveNotificationSettingsApi({ aiNotificationsEnabled: true });
  assert.equal(requests[5].path, "notifications/settings");
  assert.equal(requests[5].method, "PATCH");
  assert.equal(requests[5].body, JSON.stringify({ aiNotificationsEnabled: true }));
  window.onAndroidApiEvent(requests[5].id, {
    type: "done",
    result: { taskRemindersEnabled: true, aiNotificationsEnabled: true },
  });
  assert.deepEqual(await saveNotifP, { taskRemindersEnabled: true, aiNotificationsEnabled: true });
});
