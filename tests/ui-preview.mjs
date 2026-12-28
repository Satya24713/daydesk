// Local UI QA only: synthetic tasks and a deliberately delayed reply stream.
// Does not read the user's database, profile, or Gemini key.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { reconfiguredEntryValue, resolveMetricUpdate } from "../lib/tracker-config.ts";
import { shiftDay } from "../lib/tracking.ts";
import { taskTimeReply } from "../lib/task-time-lookup.ts";
const root = path.resolve("android/app/src/main/assets/www");
const now = new Date();
const crashRegression = process.env.QA_MALFORMED_PROPOSALS === "1";
const trackerRegression = process.env.QA_TRACKER_REGRESSION === "1";
const unitRegression = process.env.QA_TRACKER_UNIT_REGRESSION === "1";
const taskTimeRegression = process.env.QA_TASK_TIME_REGRESSION === "1";
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
}).format(now);
const future = new Date(new Date(today).getTime() + 2 * 86400000)
  .toISOString()
  .slice(0, 10);
const make = (id, title, tag, priority, date, done = 0) => ({
  id,
  title,
  tag,
  priority,
  due_at: date + "T09:00:00+05:30",
  done,
  kind: "task",
  notes: "",
  created_at: now.toISOString(),
  updated_at: now.toISOString(),
  completed_at: null,
});
const ts = now.toISOString();
const dayAt = (offset, time) => `${shiftDay(today, offset)}T${time}:00+05:30`;
const metric = (id, title, type, unit, goal, frequency, aggregation, category, tags = "", notes = "", pinned = false) => ({
  id, title, type, unit, goal, frequency, aggregation, category, tags, notes, pinned: pinned ? 1 : 0, created_at: ts, updated_at: ts,
});
const entry = (id, metric_id, value, recorded_at, notes = "", end_at = null, tags = "") => ({
  id, metric_id, value, recorded_at, end_at, notes, tags,
});
const data = {
  profile: {
    name: "Preview",
    role: "",
    context: "",
    goals: "",
    timezone: "Asia/Kolkata",
    onboarded: 1,
  },
  tasks: [
    make("one", "Finish the physics assignment", "college", "high", today),
    make("two", "Review lecture notes", "study", "normal", today),
    make("three", "Read for 20 minutes", "personal", "low", today),
    make("four", "Pack my bag", "personal", "low", today, 1),
    { ...make("t1", "Submit lab report draft", "college", "high", today), due_at: today + "T11:30:00+05:30" },
    { ...make("t2", "Practice DSA graphs", "study", "high", today), due_at: today + "T11:30:00+05:30" },
    { ...make("t3", "Email internship mentor", "work", "normal", today), due_at: today + "T14:00:00+05:30" },
    { ...make("t4", "Fix navbar spacing PR", "work", "high", today), due_at: today + "T14:00:00+05:30" },
    { ...make("t5", "Evening 5km run", "health", "normal", today), due_at: today + "T18:00:00+05:30" },
    { ...make("t6", "Grocery run for meal prep", "errands", "low", today), due_at: today + "T18:00:00+05:30" },
    { ...make("t7", "Renew metro card", "errands", "low", today), due_at: today + "T18:00:00+05:30" },
    { ...make("t8", "Stretch and foam roll", "health", "low", today), due_at: today + "T20:30:00+05:30" },
    { ...make("t9", "Plan tomorrow's study block", "study", "normal", today), due_at: today + "T20:30:00+05:30" },
    { ...make("t10", "Call parents", "personal", "normal", today), due_at: today + "T20:30:00+05:30" },
    make("five", "Academic Audit", "college", "normal", future),
    {
      ...make(
        "six",
        "Sessional Test — Calculus and Linear Algebra",
        "exam",
        "high",
        future,
      ),
      kind: "event",
    },
  ],
  journal: [],
  messages: crashRegression ? [
    { id: "broken-json", role: "assistant", content: "Saved malformed JSON fixture", proposal: "[{broken", created_at: now.toISOString(), applied: 0 },
    { id: "missing-type", role: "assistant", content: "Saved missing action type fixture", proposal: [{ title: "No type" }], created_at: now.toISOString(), applied: 0 },
    { id: "bad-date", role: "assistant", content: "Saved invalid date fixture", proposal: [{ type: "task", title: "Study", due_at: "tomorrow" }], created_at: now.toISOString(), applied: 0 },
  ] : [],
  metrics: [
    metric("water", "Water", "quantity", "ml", 2000, "daily", "sum", "Health", "daily", "", true),
    metric("weight", "Weight", "quantity", "kg", 68, "weekly", "latest", "Health", "body", "", true),
    metric("sleep", "Sleep", "time_interval", "hours", 8, "daily", "sum", "Health", "rest, night", "", true),
    metric("focus", "Deep Focus", "duration", "min", 180, "daily", "sum", "Study", "pomodoro", "", true),
    metric("dsa", "DSA Practice", "count", "problems", 3, "daily", "sum", "Study", "coding, prep"),
    metric("mood", "Mood Check-in", "score", "pts", 8, "daily", "average", "Wellness", "mindset"),
    metric("workout", "Workout", "yes_no", "done", 1, "daily", "streak", "Fitness", "gym, habit", "", true),
    metric("coffee", "Coffee", "event", "cups", 2, "daily", "count", "Habits", "caffeine", "", true),
    metric("reading", "Reading", "quantity", "pages", 150, "weekly", "sum", "Personal", "books"),
  ],
  metricEntries: [
    entry("water-1", "water", 500, dayAt(0, "08:30"), "Morning glass"),
    entry("water-2", "water", 750, dayAt(0, "12:15"), "Bottle refill"),
    entry("water-3", "water", 1800, dayAt(-1, "20:00")),
    entry("water-4", "water", 2100, dayAt(-2, "19:30")),
    entry("weight-1", "weight", 71.4, dayAt(-1, "07:10"), "Morning weigh-in"),
    entry("weight-2", "weight", 71.8, dayAt(-6, "07:15")),
    entry("weight-3", "weight", 72.6, dayAt(-9, "07:20")),
    entry("sleep-1", "sleep", 7, dayAt(-1, "23:30"), "Good rest", dayAt(0, "06:30")),
    entry("sleep-2", "sleep", 6.5, dayAt(-2, "00:15"), "Late study", dayAt(-1, "06:45")),
    entry("sleep-3", "sleep", 8, dayAt(-3, "23:00"), "Weekend", dayAt(-2, "07:00")),
    entry("focus-1", "focus", 90, dayAt(0, "10:00"), "Physics problem set"),
    entry("focus-2", "focus", 45, dayAt(0, "15:00"), "Calculus revision"),
    entry("focus-3", "focus", 160, dayAt(-1, "17:00")),
    entry("focus-4", "focus", 120, dayAt(-2, "14:00")),
    entry("dsa-1", "dsa", 2, dayAt(0, "11:30"), "Graphs BFS/DFS"),
    entry("dsa-2", "dsa", 3, dayAt(-1, "18:00"), "Dynamic programming"),
    entry("dsa-3", "dsa", 1, dayAt(-2, "19:00"), "Binary search"),
    entry("mood-1", "mood", 8, dayAt(0, "09:00"), "Focused morning"),
    entry("mood-2", "mood", 7, dayAt(-1, "21:00"), "Solid day"),
    entry("mood-3", "mood", 6, dayAt(-2, "20:30"), "A bit tired"),
    entry("workout-1", "workout", 1, dayAt(0, "07:00"), "Push day"),
    entry("workout-2", "workout", 1, dayAt(-1, "07:15"), "5km run"),
    entry("workout-3", "workout", 1, dayAt(-2, "07:30"), "Mobility"),
    entry("coffee-1", "coffee", 1, dayAt(0, "09:15"), "Black coffee"),
    entry("coffee-2", "coffee", 1, dayAt(0, "14:30"), "Iced latte"),
    entry("coffee-3", "coffee", 1, dayAt(-1, "10:00"), "Espresso"),
    entry("reading-1", "reading", 28, dayAt(0, "21:00"), "Atomic Habits"),
    entry("reading-2", "reading", 35, dayAt(-1, "21:30"), "Atomic Habits"),
    entry("reading-3", "reading", 22, dayAt(-2, "22:00"), "Deep Work"),
  ],
  memories: [{ id: "memory-one", filename: "memory.md", title: "Study preferences", summary: "How I like to study", content: "# Study preferences\nI prefer 25-minute study sessions.", created_at: now.toISOString(), updated_at: now.toISOString() }],
  aiConfigured: true,
  geminiConfigured: true,
  openAiConfigured: true,
  aiBaseUrl: "https://integrate.api.nvidia.com/v1",
  keyStorageReady: true,
};
if (trackerRegression) {
  if (!data.metrics.some((m) => m.id === "sleep")) {
    data.metrics.push({ id: "sleep", title: "Sleep", type: "time_interval", unit: "hours", goal: 7, frequency: "daily", aggregation: "sum", category: "Health", tags: "", notes: "", created_at: now.toISOString(), updated_at: now.toISOString() });
  }
  const yesterday = shiftDay(today, -1);
  data.metricEntries.push(
    { id: "sleep-late", metric_id: "sleep", value: 4, recorded_at: `${yesterday}T02:00:00+05:30`, end_at: `${yesterday}T06:00:00+05:30`, notes: "Late bedtime", tags: "" },
    { id: "sleep-overnight", metric_id: "sleep", value: 7, recorded_at: `${yesterday}T23:00:00+05:30`, end_at: `${today}T06:00:00+05:30`, notes: "Overnight sleep", tags: "" },
  );
}
if (unitRegression) {
  data.metrics.unshift({ id: "dsa", title: "DSA question", type: "quantity", unit: "Problems", goal: 1, frequency: "daily", aggregation: "sum", category: "", tags: "dsa, coding", notes: "", created_at: now.toISOString(), updated_at: now.toISOString() });
  // A tracker can have history even when its selected week contains no entries.
  data.metricEntries.push({ id: "dsa-old", metric_id: "dsa", value: 2, recorded_at: `${shiftDay(today, -30)}T09:00:00+05:30`, end_at: null, notes: "Historical entry", tags: "" });
}
if (taskTimeRegression) {
  data.tasks.unshift({ ...make("raj", "Call Raj Bhai", "personal", "normal", "2026-10-02"), due_at: "2026-10-02T13:30:00Z" });
}
function memoryMetadata(memory) {
  return {
    id: memory.id,
    filename: memory.filename,
    title: memory.title,
    summary: memory.summary,
    created_at: memory.created_at,
    updated_at: memory.updated_at,
  };
}

function handleModelsRoute(send) {
  const models = [];
  if (data.geminiConfigured) {
    models.push(
      { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", supportsImages: true, family: "gemini", provider: "gemini", isDefault: true },
      { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", supportsImages: true, family: "gemini", provider: "gemini", isDefault: false },
      { id: "gemma-4-26b-a4b-it", name: "Gemma 4 26B A4B", supportsImages: true, family: "gemma", provider: "gemini", isDefault: false },
      { id: "gemma-4-31b-it", name: "Gemma 4 31B", supportsImages: true, family: "gemma", provider: "gemini", isDefault: false },
    );
  }
  if (data.openAiConfigured) {
    models.push(
      { id: "nvidia/llama-3.1-nemotron-70b-instruct", name: "nvidia/llama-3.1-nemotron-70b-instruct", supportsImages: false, family: "nvidia", provider: "openai", isDefault: models.length === 0 },
      { id: "meta/llama-3.2-90b-vision-instruct", name: "meta/llama-3.2-90b-vision-instruct", supportsImages: true, family: "meta", provider: "openai", isDefault: false },
      { id: "deepseek-ai/deepseek-r1", name: "deepseek-ai/deepseek-r1", supportsImages: false, family: "deepseek", provider: "openai", isDefault: false },
    );
  }
  return send({ source: "preview", models });
}

function handleSettingsRoute(pathname, method, res, payload, send) {
  if (pathname === "/api/settings/gemini") {
    if (method === "DELETE") {
      data.geminiConfigured = false;
      data.aiConfigured = Boolean(data.geminiConfigured || data.openAiConfigured);
      send({ ok: true, connected: false });
      return true;
    }
    if (method === "PUT" || method === "POST") {
      data.geminiConfigured = true;
      data.aiConfigured = true;
      send({ ok: true, connected: true });
      return true;
    }
  }
  if (pathname === "/api/settings/ai") {
    if (method === "DELETE") {
      data.openAiConfigured = false;
      data.aiBaseUrl = "https://integrate.api.nvidia.com/v1";
      data.aiConfigured = Boolean(data.geminiConfigured || data.openAiConfigured);
      send({ ok: true, connected: false });
      return true;
    }
    if (method === "PUT" || method === "POST") {
      const nextBase = String(payload.baseUrl || "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\/\S+$/i.test(nextBase)) {
        res.statusCode = 400;
        send({ error: "Enter a valid http:// or https:// base URL." });
        return true;
      }
      data.aiBaseUrl = nextBase;
      data.openAiConfigured = true;
      data.aiConfigured = true;
      send({ ok: true, connected: true, baseUrl: nextBase });
      return true;
    }
  }
  return false;
}

function handleBackupImport(res, payload, send) {
  if (!payload || typeof payload !== "object" || !payload.profile) {
    res.statusCode = 400;
    return send({ error: "Invalid backup payload." });
  }
  if (payload.profile && typeof payload.profile === "object") {
    data.profile = { ...data.profile, ...payload.profile };
  }
  for (const k of ["tasks", "journal", "messages", "metrics", "metricEntries", "memories"]) {
    if (Array.isArray(payload[k])) data[k] = payload[k];
  }
  return send({ ok: true });
}

function handleProfileUpdate(res, payload, send) {
  if (payload.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: String(payload.timezone) });
    } catch {
      res.statusCode = 400;
      return send({ error: "Choose a valid timezone." });
    }
  }
  if (payload.name !== undefined && !String(payload.name).trim()) {
    res.statusCode = 400;
    return send({ error: "Give your profile a name." });
  }
  const fields = ["name", "role", "context", "goals"];
  const patch = {
    onboarded: payload.onboarded === false || payload.onboarded === 0 ? 0 : 1,
  };
  for (const f of fields) {
    if (payload[f] !== undefined) patch[f] = String(payload[f]).trim();
  }
  if (payload.timezone !== undefined) patch.timezone = String(payload.timezone);
  Object.assign(data.profile, patch);
  return send({ ok: true });
}

function patchCollectionRecord(key, recordId, record, payload, res, send) {
  if (key === "metrics") {
    try {
      const own = data.metricEntries.filter((entry) => entry.metric_id === recordId);
      const resolved = resolveMetricUpdate(record, payload, own.length > 0);
      if (resolved.entryFactor !== null && resolved.entryFactor !== 1) {
        own.forEach((entry) => {
          entry.value = reconfiguredEntryValue(entry, resolved.metric, resolved.entryFactor, record.unit);
        });
      }
      Object.assign(record, resolved.metric);
    } catch (error) {
      res.statusCode = 400;
      send({ error: error.message });
      return false;
    }
  } else {
    Object.assign(record, payload);
  }
  record.updated_at = new Date().toISOString();
  return true;
}

function handleCollectionRoute(pathname, method, res, payload, send) {
  const [, , collection, recordId] = pathname.split("/");
  const key = { metrics: "metrics", "metric-entries": "metricEntries", memories: "memories" }[collection];
  if (!key) return false;
  if (method === "GET" && !recordId) {
    send(key === "memories" ? data.memories.map(memoryMetadata) : data[key]);
    return true;
  }
  if (method === "POST") {
    const id = crypto.randomUUID();
    data[key].push({
      ...(key === "memories" ? { summary: "", content: "" } : {}),
      ...payload,
      id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    send({ id, ok: true });
    return true;
  }
  const record = data[key].find((item) => item.id === recordId);
  if (!record) {
    res.statusCode = 404;
    send({ error: "Not found" });
    return true;
  }
  if (method === "GET") {
    send(record);
    return true;
  }
  if (method === "PATCH" && !patchCollectionRecord(key, recordId, record, payload, res, send)) {
    return true;
  }
  if (method === "DELETE") {
    data[key] = data[key].filter((item) => item.id !== recordId);
    if (key === "metrics") {
      data.metricEntries = data.metricEntries.filter((item) => item.metric_id !== recordId);
    }
  }
  send({ ok: true });
  return true;
}

function normalizePreviewSubtasks(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") {
        const title = item.trim();
        return title ? { id: crypto.randomUUID(), title, done: false } : null;
      }
      if (item && typeof item === "object") {
        const title = String(item.title || "").trim();
        if (!title) return null;
        return {
          id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
          title,
          done: Boolean(item.done),
        };
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 30);
}

function handleTasksRoute(pathname, method, res, payload, send) {
  if (pathname === "/api/tasks" && method === "POST") {
    const id = crypto.randomUUID();
    data.tasks.unshift({
      id,
      title: String(payload.title || "").trim(),
      notes: String(payload.notes || ""),
      tag: String(payload.tag || ""),
      kind: payload.kind === "event" ? "event" : "task",
      priority: ["high", "low"].includes(payload.priority) ? payload.priority : "normal",
      due_at: payload.due_at ?? null,
      done: 0,
      completed_at: null,
      subtasks: normalizePreviewSubtasks(payload.subtasks),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    send({ id, ok: true });
    return true;
  }
  if (!pathname.startsWith("/api/tasks/")) return false;
  const taskId = pathname.split("/").at(-1);
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task) {
    res.statusCode = 404;
    send({ error: "Not found" });
    return true;
  }
  if (method === "PATCH") {
    const { subtasks, add_subtasks, ...rest } = payload;
    Object.assign(task, rest, { updated_at: new Date().toISOString() });
    if (subtasks !== undefined) {
      task.subtasks = normalizePreviewSubtasks(subtasks);
    } else if (Array.isArray(add_subtasks)) {
      task.subtasks = [...(task.subtasks || []), ...normalizePreviewSubtasks(add_subtasks)].slice(0, 30);
    }
    if ("done" in payload) {
      task.done = payload.done ? 1 : 0;
      task.completed_at = task.done ? new Date().toISOString() : null;
    }
    send({ ok: true });
    return true;
  }
  if (method === "DELETE") {
    data.tasks = data.tasks.filter((t) => t.id !== taskId);
    send({ ok: true });
    return true;
  }
  return false;
}

function buildDemoProposalActions(lower) {
  if (/\bdelete\b/i.test(lower)) return [{ type: "task_delete", id: "t7" }];
  if (/\bjournal\b/i.test(lower)) {
    return [{ type: "journal", body: "Felt scattered in the morning, but once I wrote down the three blocks I actually felt lighter.", summary: "Breaking a noisy morning into three clear blocks reduced overwhelm." }];
  }
  if (/\bmemory\b/i.test(lower)) {
    return [{ type: "memory_update", id: "memory-one", filename: "memory.md", title: "Study preferences", content: "# Study preferences\n- Prefer 25-minute Pomodoro blocks.\n- Prefer DSA problem practice after dinner instead of mornings." }];
  }
  if (/\b(habit|meditation|link)\b/i.test(lower)) {
    return [
      { type: "metric", title: "Meditation", metric_type: "duration", unit: "min", goal: 10, frequency: "daily", aggregation: "sum", icon: "flower-2", pinned: true },
      { type: "metric_entry", metric_ref: 0, value: 10, recorded_at: now.toISOString(), notes: "Morning breathing" },
    ];
  }
  if (/\bgoal\b/i.test(lower)) {
    return [{ type: "metric_update", id: "water", goal: 2500, icon: "glass-water", pinned: true }];
  }
  return [
    { type: "metric_entry", metric_id: "water", value: 500, recorded_at: now.toISOString(), notes: "Preview quick log" },
    { type: "metric_update", id: "water", goal: 2500, icon: "glass-water", pinned: true },
    { type: "task", title: "Review physics notes", tag: "study", priority: "high", due_at: `${today}T19:00:00+05:30` },
  ];
}

function buildAssistantResponse(msgText, payload) {
  const modelLabel = payload.model && payload.model !== "auto" ? payload.model : "auto";
  const imgCount = Array.isArray(payload.images) ? payload.images.length : 0;
  const lower = msgText.toLowerCase();
  const savedTimeReply = taskTimeReply(msgText, data.tasks, data.profile.timezone);
  const isDemoProposal =
    !crashRegression &&
    !savedTimeReply &&
    /\b(water|demo|tracker|habit|plan|log|delete|journal|memory|exam)\b/i.test(lower);

  let reply = savedTimeReply;
  if (!reply && crashRegression) reply = "Tool reply regression fixture.";
  if (!reply && isDemoProposal) {
    const viewName = payload.ui_context?.active_view || "today";
    const visibleCount = payload.ui_context?.visible_task_ids?.length ?? data.tasks.length;
    reply = `Here’s a preview proposal (${viewName} view, ${visibleCount} visible tasks): review and toggle each change before applying.`;
  }
  if (!reply) {
    const imgSuffix = imgCount ? ` · ${imgCount} image${imgCount === 1 ? "" : "s"}` : "";
    reply = `[${modelLabel}${imgSuffix}] Let’s start with your physics assignment. Work on the first question for 20 minutes, then take a short break.`;
  }

  let actions = [];
  if (crashRegression) {
    actions = msgText.includes("malformed")
      ? [null, { type: "task", title: { invalid: true }, due_at: "tomorrow" }]
      : [{ type: "task", title: "Tool proposal renders safely", due_at: now.toISOString() }];
  } else if (isDemoProposal) {
    actions = buildDemoProposalActions(lower);
  }
  return { reply, actions, savedTimeReply, isDemoProposal };
}

async function handleAssistantStream(res, payload) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
  });
  const msgText = String(payload.message || "");
  const { reply, actions, savedTimeReply, isDemoProposal } = buildAssistantResponse(msgText, payload);
  const raw = JSON.stringify({ reply, actions });
  const initialDelay = savedTimeReply ? 5 : crashRegression ? 50 : isDemoProposal ? 180 : 1800;
  const chunkDelay = savedTimeReply || crashRegression ? 5 : isDemoProposal ? 20 : 300;

  await new Promise((resolve) => setTimeout(resolve, initialDelay));
  for (let i = 0; i < raw.length; i += 8) {
    if (res.destroyed) return;
    res.write(`data: ${JSON.stringify({ type: "chunk", text: raw.slice(i, i + 8) })}\n\n`);
    await new Promise((resolve) => setTimeout(resolve, chunkDelay));
  }
  if (msgText.includes("fail")) {
    res.end(`data: ${JSON.stringify({ type: "error", error: "Preview: connection interrupted. Your message is ready to retry." })}\n\n`);
    return;
  }
  const userId = crypto.randomUUID();
  const id = crypto.randomUUID();
  data.messages.push(
    { id: userId, role: "user", content: msgText, proposal: null, applied: 0, created_at: now.toISOString() },
    { id, role: "assistant", content: reply, proposal: actions, applied: 0, created_at: now.toISOString() },
  );
  res.end(`data: ${JSON.stringify({ type: "done", result: { id, userId, reply, actions } })}\n\n`);
}

function applyPreviewAction(a, index, createdMetrics) {
  if (!a) return;
  if (a.type === "task") {
    data.tasks.unshift({
      id: crypto.randomUUID(),
      title: a.title,
      notes: a.notes || "",
      tag: a.tag || "",
      kind: a.kind === "event" ? "event" : "task",
      priority: a.priority || "normal",
      due_at: a.due_at ?? null,
      done: 0,
      completed_at: null,
      subtasks: normalizePreviewSubtasks(a.subtasks),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  } else if (a.type === "task_update") {
    const t = data.tasks.find((x) => x.id === a.id);
    if (t) {
      const { subtasks, add_subtasks, ...rest } = a;
      Object.assign(t, rest, { done: a.done === undefined ? t.done : a.done ? 1 : 0 });
      if (subtasks !== undefined) t.subtasks = normalizePreviewSubtasks(subtasks);
      else if (Array.isArray(add_subtasks)) t.subtasks = [...(t.subtasks || []), ...normalizePreviewSubtasks(add_subtasks)].slice(0, 30);
    }
  } else if (a.type === "task_delete") {
    data.tasks = data.tasks.filter((x) => x.id !== a.id);
  } else if (a.type === "metric") {
    const id = crypto.randomUUID();
    createdMetrics.set(index, id);
    data.metrics.push({ ...a, type: a.metric_type || "quantity", id, pinned: a.pinned ? 1 : 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  } else if (a.type === "metric_update") {
    const m = data.metrics.find((x) => x.id === a.id);
    if (m) {
      if (a.icon !== undefined) m.icon = a.icon;
      if (a.pinned !== undefined) m.pinned = a.pinned ? 1 : 0;
      if (a.goal !== undefined) m.goal = a.goal;
      if (a.title !== undefined) m.title = a.title;
    }
  } else if (a.type === "metric_entry") {
    const mid = a.metric_ref !== undefined ? createdMetrics.get(a.metric_ref) : a.metric_id;
    if (mid) data.metricEntries.push({ id: crypto.randomUUID(), metric_id: mid, value: a.value, recorded_at: a.recorded_at, end_at: a.end_at ?? null, notes: a.notes || "", tags: a.tags || "" });
  }
}

function handleAssistantApply(res, payload, send) {
  const msg = data.messages.find((m) => m.id === payload.messageId);
  if (!msg) {
    res.statusCode = 404;
    return send({ error: "Plan not found." });
  }
  if (msg.applied) return send({ ok: true, alreadyApplied: true });
  const actions = Array.isArray(msg.proposal) ? msg.proposal : [];
  const indices = Array.isArray(payload.selectedIndices)
    ? payload.selectedIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < actions.length)
    : actions.map((_, i) => i);
  if (actions.length && !indices.length) {
    res.statusCode = 400;
    return send({ error: "Select at least one change to apply." });
  }
  const createdMetrics = new Map();
  for (const i of indices) applyPreviewAction(actions[i], i, createdMetrics);
  if (indices.length < actions.length) {
    const remap = new Map();
    msg.proposal = indices.map((origIdx, newIdx) => {
      const copy = { ...actions[origIdx] };
      if (copy.type === "metric_entry" && copy.metric_ref !== undefined && remap.has(copy.metric_ref)) {
        copy.metric_ref = remap.get(copy.metric_ref);
      }
      remap.set(origIdx, newIdx);
      return copy;
    });
  }
  msg.applied = 1;
  return send({ ok: true, count: indices.length });
}

async function handleApiRequest(url, req, res, send) {
  let body = "";
  for await (const chunk of req) body += chunk;
  const payload = body ? JSON.parse(body) : {};
  const { pathname } = url;
  const { method } = req;

  if (pathname === "/api/workspace") {
    return send({ ...data, memories: data.memories.map(memoryMetadata) });
  }
  if (pathname === "/api/assistant/models" && method === "GET") {
    return handleModelsRoute(send);
  }
  if (handleSettingsRoute(pathname, method, res, payload, send)) return;
  if (pathname === "/api/backup/import" && method === "POST") {
    return handleBackupImport(res, payload, send);
  }
  if (pathname === "/api/profile" && (method === "PATCH" || method === "POST")) {
    return handleProfileUpdate(res, payload, send);
  }
  if (handleCollectionRoute(pathname, method, res, payload, send)) return;
  if (handleTasksRoute(pathname, method, res, payload, send)) return;
  if (pathname === "/api/assistant" && method === "POST") {
    return handleAssistantStream(res, payload);
  }
  if (pathname === "/api/assistant/apply" && method === "POST") {
    return handleAssistantApply(res, payload, send);
  }
  if (pathname === "/api/assistant" && method === "DELETE") {
    data.messages = [];
    return send({ ok: true });
  }
  res.statusCode = 404;
  return send({ error: "QA endpoint not implemented" });
}

async function serveStaticAsset(url, res) {
  try {
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep)) throw Error("Invalid path");
    const file = await fs.readFile(target);
    const type =
      {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".woff2": "font/woff2",
        ".svg": "image/svg+xml",
      }[path.extname(target)] || "application/octet-stream";
    res.setHeader("Content-Type", type);
    res.end(file);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (value) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(value));
    };
    if (url.pathname === "/mobile") {
      const width = Number(url.searchParams.get("width")) || 390;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html><head><meta charset="utf-8"><title>Daydesk — mobile QA</title></head><body style="margin:0;background:#eef1f5;display:grid;place-items:center;min-height:100vh"><iframe title="Mobile app preview" src="/" style="border:0;width:${Math.max(320, Math.min(width, 760))}px;height:844px;background:white;box-shadow:0 8px 60px #16213c20"></iframe></body></html>`,
      );
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(url, req, res, send);
    }
    return serveStaticAsset(url, res);
  })
  .listen(4173, "127.0.0.1", () =>
    console.log("UI QA: http://127.0.0.1:4173/mobile"),
  );
