import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateEntries,
  entriesInRange,
  entryDay,
  entryTimestamp,
  metricSeries,
  metricStats,
  normalizeMetricEntries,
  parseMetricEntry,
} from "../lib/tracking.ts";

const timezone = "Asia/Kolkata";
const sleep = {
  id: "sleep", title: "Sleep", type: "time_interval", unit: "hours", goal: 7,
  frequency: "daily", aggregation: "sum", category: "Health", tags: "", notes: "",
  created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z",
};
function interval(id, start, end) {
  return { id, ...parseMetricEntry({ metric_id: sleep.id, value: 0, recorded_at: start, end_at: end }, sleep) };
}
const nights = [
  interval("late", "2026-09-29T02:00:00+05:30", "2026-09-29T06:00:00+05:30"),
  interval("overnight", "2026-09-29T23:00:00+05:30", "2026-09-30T06:00:00+05:30"),
];

test("Sleep line uses consecutive wake-up dates for 2–6 AM and 11 PM–6 AM", () => {
  assert.deepEqual(
    metricSeries(sleep, nights, { start: "2026-09-29", end: "2026-09-30" }, timezone),
    [
      { date: "2026-09-29", value: 4, count: 1 },
      { date: "2026-09-30", value: 7, count: 1 },
    ],
  );
  assert.equal(entryDay(nights[1], timezone), "2026-09-30");
  assert.equal(entryTimestamp(nights[1]), nights[1].end_at);
  assert.deepEqual(
    entriesInRange(nights, { start: "2026-09-30", end: "2026-09-30" }, timezone).map(e => e.id),
    ["overnight"],
  );
});

test("Sleep daily goals, comparison, and streak use the same ending date as charts", () => {
  const stats = metricStats(
    sleep, nights, { start: "2026-09-30", end: "2026-09-30" }, timezone,
    new Date("2026-09-30T12:00:00+05:30"),
  );
  assert.equal(stats.value, 7);
  assert.equal(stats.previous, 4);
  assert.equal(stats.count, 1);
  assert.equal(stats.goalValue, 7);
  assert.equal(stats.target, 7);
  assert.equal(stats.progress, 100);
  assert.equal(stats.goalCompletion, 100);
  assert.equal(stats.streak, 1);
  assert.equal(aggregateEntries(nights, "streak", timezone), 2);
});

test("Intervals crossing week, month, and year boundaries belong to the ending period", () => {
  for (const [start, end, frequency, expected] of [
    ["2026-09-27T23:00:00+05:30", "2026-09-28T06:00:00+05:30", "weekly", "2026-09-28"],
    ["2026-09-30T23:00:00+05:30", "2026-10-01T06:00:00+05:30", "monthly", "2026-10"],
    ["2026-12-31T23:00:00+05:30", "2027-01-01T06:00:00+05:30", "daily", "2027-01-01"],
  ]) {
    const item = interval("boundary", start, end);
    const wakeDay = end.slice(0, 10);
    assert.deepEqual(
      metricSeries(sleep, [item], { start: wakeDay, end: wakeDay }, timezone, frequency),
      [{ date: expected, value: 7, count: 1 }],
    );
    assert.equal(entriesInRange([item], { start: start.slice(0, 10), end: start.slice(0, 10) }, timezone).length, 0);
  }
});

test("Wake-up date follows planning timezone and ordinary entries keep their recorded date", () => {
  const item = interval("local-end", "2026-09-29T21:00:00Z", "2026-09-30T00:30:00Z");
  assert.equal(entryDay(item, "America/Los_Angeles"), "2026-09-29");
  assert.equal(entryDay(item, timezone), "2026-09-30");
  const ordinary = { ...item, end_at: null };
  assert.equal(entryTimestamp(ordinary), ordinary.recorded_at);
  assert.equal(entryDay(ordinary, "UTC"), "2026-09-29");
});

test("Latest interval is ordered by completion and interval values follow current units", () => {
  const earlierStart = interval("long", "2026-09-28T23:00:00+05:30", "2026-09-30T08:00:00+05:30");
  assert.equal(aggregateEntries([...nights, earlierStart], "latest", timezone), 33);
  const minutes = { ...sleep, unit: "min", goal: 420 };
  assert.equal(normalizeMetricEntries(minutes, nights)[1].value, 420);
  assert.equal(nights[1].value, 7);
  assert.equal(metricStats(minutes, nights, { start: "2026-09-30", end: "2026-09-30" }, timezone, new Date("2026-09-30T12:00:00+05:30")).progress, 100);
});
