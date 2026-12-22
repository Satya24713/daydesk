import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRitualPrompt,
  buildTrendsPrompt,
  computeTrackerInsights,
  getDailyRitualMode,
} from "../lib/proactive-insights.ts";

function makeMetric(overrides = {}) {
  return {
    id: "m1",
    title: "Water",
    type: "quantity",
    unit: "ml",
    goal: 2000,
    frequency: "daily",
    aggregation: "sum",
    category: "Health",
    tags: "",
    notes: "",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function makeEntry(metric_id, value, recorded_at, id = `${metric_id}-${recorded_at}-${value}`) {
  return {
    id,
    metric_id,
    value,
    recorded_at,
    end_at: null,
    notes: "",
    tags: "",
  };
}

function makeTask(overrides = {}) {
  return {
    id: "t1",
    title: "Write report",
    notes: "",
    tag: "Work",
    kind: "task",
    priority: "normal",
    due_at: "2026-12-22T09:00:00Z",
    done: 0,
    completed_at: null,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

test("getDailyRitualMode respects 17:00 local cutoff across timezones", () => {
  // 16:59 IST = 11:29 UTC
  assert.equal(
    getDailyRitualMode(new Date("2026-12-22T11:29:00Z"), "Asia/Kolkata"),
    "morning",
  );
  // 17:00 IST = 11:30 UTC
  assert.equal(
    getDailyRitualMode(new Date("2026-12-22T11:30:00Z"), "Asia/Kolkata"),
    "evening",
  );
  // Same instant in UTC is 11:30 -> morning
  assert.equal(
    getDailyRitualMode(new Date("2026-12-22T11:30:00Z"), "UTC"),
    "morning",
  );
  // 23:45 UTC -> evening
  assert.equal(
    getDailyRitualMode(new Date("2026-12-22T23:45:00Z"), "UTC"),
    "evening",
  );
});

test("computeTrackerInsights returns empty array when no metrics exist", () => {
  const insights = computeTrackerInsights([], [], [], "UTC", new Date("2026-12-22T10:00:00Z"));
  assert.deepEqual(insights, []);
});

test("computeTrackerInsights shows streak and today goal pace copy", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const workout = makeMetric({
    id: "workout",
    title: "Bro Split Workout",
    type: "yes_no",
    unit: "",
    goal: 1,
    aggregation: "sum",
  });
  const water = makeMetric({ id: "water", title: "Water", unit: "ml", goal: 2000 });
  const entries = [
    makeEntry("workout", 1, "2026-12-21T08:00:00Z"),
    makeEntry("workout", 1, "2026-12-22T08:00:00Z"),
    makeEntry("water", 500, "2026-12-22T09:00:00Z"),
  ];

  const insights = computeTrackerInsights([workout, water], entries, [], "UTC", now);
  assert.equal(insights.length, 2);
  assert.match(insights[0].text, /Bro Split Workout · 2-day streak/);
  assert.match(insights[1].text, /Water at 500 \/ 2,000 ml — 1,500 ml to target/);
});

test("computeTrackerInsights never fabricates correlations on sparse data (< 3 days)", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const sleep = makeMetric({ id: "sleep", title: "Sleep", unit: "hours", goal: 8, aggregation: "average" });
  const water = makeMetric({ id: "water", title: "Water", unit: "ml", goal: 2000 });
  // Only 2 overlapping days
  const entries = [
    makeEntry("sleep", 8, "2026-12-21T07:00:00Z"),
    makeEntry("sleep", 5, "2026-12-22T07:00:00Z"),
    makeEntry("water", 2500, "2026-12-21T12:00:00Z"),
    makeEntry("water", 500, "2026-12-22T12:00:00Z"),
  ];
  const tasks = [
    makeTask({ id: "a", done: 1, completed_at: "2026-12-21T15:00:00Z" }),
    makeTask({ id: "b", done: 1, completed_at: "2026-12-21T16:00:00Z" }),
  ];

  const insights = computeTrackerInsights([sleep, water], entries, tasks, "UTC", now);
  assert.equal(
    insights.some((i) => i.tone === "correlation"),
    false,
  );
});

test("computeTrackerInsights surfaces correlation when >= 3 overlapping days show real difference", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const sleep = makeMetric({ id: "sleep", title: "Sleep", unit: "hours", goal: 8, aggregation: "average" });
  const entries = [
    makeEntry("sleep", 8, "2026-12-19T07:00:00Z"),
    makeEntry("sleep", 8, "2026-12-20T07:00:00Z"),
    makeEntry("sleep", 5, "2026-12-21T07:00:00Z"),
    makeEntry("sleep", 5, "2026-12-22T07:00:00Z"),
  ];
  const tasks = [
    makeTask({ id: "t1", done: 1, completed_at: "2026-12-19T12:00:00Z" }),
    makeTask({ id: "t2", done: 1, completed_at: "2026-12-19T14:00:00Z" }),
    makeTask({ id: "t3", done: 1, completed_at: "2026-12-19T16:00:00Z" }),
    makeTask({ id: "t4", done: 1, completed_at: "2026-12-20T12:00:00Z" }),
    makeTask({ id: "t5", done: 1, completed_at: "2026-12-20T15:00:00Z" }),
    makeTask({ id: "t6", done: 1, completed_at: "2026-12-21T12:00:00Z" }),
    makeTask({ id: "t7", done: 1, completed_at: "2026-12-22T12:00:00Z" }),
  ];

  const insights = computeTrackerInsights([sleep], entries, tasks, "UTC", now);
  const corr = insights.find((i) => i.tone === "correlation");
  assert.ok(corr, "expected a correlation insight with 4 overlapping days");
  assert.match(corr.text, /Sleep/);
  assert.match(corr.text, /4d/);
});

test("buildRitualPrompt produces structured morning and evening prompts with real data", () => {
  const now = new Date("2026-12-22T09:00:00Z");
  const water = makeMetric({ id: "water", title: "Water", unit: "ml", goal: 2000 });
  const snapshot = {
    openToday: [makeTask({ title: "Ship Phase 6B", priority: "high" })],
    completedToday: [makeTask({ id: "t2", title: "Morning run", done: 1 })],
    overdue: [makeTask({ id: "t3", title: "Pay electricity bill" })],
    metrics: [water],
    entries: [makeEntry("water", 500, "2026-12-22T08:00:00Z")],
    timezone: "UTC",
    now,
  };

  const morning = buildRitualPrompt("morning", snapshot);
  assert.match(morning, /Morning Briefing/);
  assert.match(morning, /Ship Phase 6B/);
  assert.match(morning, /Pay electricity bill/);
  assert.match(morning, /Water: 500 ml/);
  assert.match(morning, /top 2–3 priority tasks/i);
  assert.match(morning, /overdue triage/i);

  const evening = buildRitualPrompt("evening", snapshot);
  assert.match(evening, /Evening Wind-down/);
  assert.match(evening, /Morning run/);
  assert.match(evening, /snooze/i);
  assert.match(evening, /journal reflection starter/i);
});

test("buildTrendsPrompt includes 14-day summary and honesty guardrails", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const water = makeMetric({ id: "water", title: "Water", unit: "ml", goal: 2000 });
  const entries = [makeEntry("water", 1500, "2026-12-22T10:00:00Z")];
  const tasks = [makeTask({ id: "t1", done: 1, completed_at: "2026-12-22T11:00:00Z" })];

  const prompt = buildTrendsPrompt([water], entries, tasks, "UTC", now);
  assert.match(prompt, /14 days/);
  assert.match(prompt, /Water: 1\/14 days logged/);
  assert.match(prompt, /Tasks completed in last 14 days: 1/);
  assert.match(prompt, /do not invent correlations/i);
});
