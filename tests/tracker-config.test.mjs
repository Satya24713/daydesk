import test from "node:test";
import assert from "node:assert/strict";
import {
  changeMetricType,
  reconfiguredEntryValue,
  resolveMetricUpdate,
  resolveMetricUnitEdit,
  unitConversionFactor,
  unitScales,
  validateMetricValue,
} from "../lib/tracker-config.ts";
import { metricStats, metricUnit } from "../lib/tracking.ts";

const water = {
  id: "water",
  title: "Water",
  type: "quantity",
  unit: "ml",
  goal: 2000,
  frequency: "daily",
  aggregation: "sum",
  category: "",
  tags: "",
  notes: "",
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
};
const entry = {
  id: "one",
  metric_id: "water",
  value: 1000,
  recorded_at: "2026-09-30T08:00:00Z",
  end_at: null,
  notes: "",
  tags: "",
};

test("Measurement changes reset unrelated units and goals, including switching away from yes/no", () => {
  const habit = changeMetricType(water, "yes_no");
  assert.equal(habit.goal, 100);
  assert.equal(habit.unit, "");
  assert.equal(habit.aggregation, "percentage");
  const quantity = changeMetricType(habit, "quantity");
  assert.equal(quantity.goal, null);
  assert.equal(quantity.unit, "");
  assert.equal(quantity.aggregation, "sum");
  const duration = changeMetricType(water, "duration");
  assert.equal(duration.unit, "min");
  assert.equal(duration.goal, null);
});

test("Unit edits convert amounts and omitted goals; explicit goals and entry-based targets retain their meaning", () => {
  const converted = resolveMetricUpdate(water, { unit: "l" }, true);
  assert.equal(converted.entryFactor, 0.001);
  assert.equal(converted.metric.goal, 2);
  assert.equal(
    resolveMetricUpdate(water, { unit: "l", goal: 3 }, true).metric.goal,
    3,
  );
  const count = resolveMetricUpdate(
    { ...water, aggregation: "count", goal: 4 },
    { unit: "l" },
    true,
  );
  assert.equal(count.metric.goal, 4);
  const duration = resolveMetricUpdate(
    { ...water, type: "duration", unit: "hours", goal: 2 },
    { unit: "min" },
    true,
  );
  assert.equal(duration.metric.goal, 120);
  assert.equal(unitConversionFactor("m", "hours", "duration"), 1 / 60);
  assert.equal(unitConversionFactor("m", "cm", "quantity"), 100);
  assert.equal(unitConversionFactor(" KG ", "g", "quantity"), 1000);
});

test("Editor custom unit relabel preserves entered goals while untouched physical goals convert", () => {
  const dsa = { ...water, title: "DSA questions", unit: "Problems", goal: 1 };
  const renamed = resolveMetricUnitEdit(dsa, "questions", false, true);
  assert.equal(renamed.unit, "questions");
  assert.equal(renamed.goal, 1);
  const withHistory = resolveMetricUnitEdit(dsa, "questions", true);
  assert.equal(withHistory.goal, 1);
  const duration = { ...water, type: "duration", unit: "hours", goal: 7 };
  assert.equal(resolveMetricUnitEdit(duration, "min", true).goal, 420);
  assert.equal(
    resolveMetricUnitEdit({ ...duration, goal: 8 }, "min", true, true).goal,
    8,
  );
  const beforeUnit = resolveMetricUnitEdit(
    { ...dsa, goal: 3 },
    "questions",
    false,
    true,
  );
  const saved = resolveMetricUnitEdit(beforeUnit, "questions", false);
  assert.equal(saved.goal, 3);
  assert.throws(
    () => resolveMetricUnitEdit(duration, "questions", true, true),
    /cannot be converted/,
  );
});

test("Configured daily goal remains distinct from elapsed week progress across midnight", () => {
  const dsa = { ...water, unit: "questions", goal: 1 };
  const range = { start: "2026-09-28", end: "2026-10-04" };
  const tuesday = metricStats(
    dsa,
    [],
    range,
    "Asia/Kolkata",
    new Date("2026-09-29T23:59:00+05:30"),
  );
  const wednesday = metricStats(
    dsa,
    [],
    range,
    "Asia/Kolkata",
    new Date("2026-09-30T00:00:00+05:30"),
  );
  assert.equal(dsa.goal, 1);
  assert.equal(tuesday.target, 2);
  assert.equal(wednesday.target, 3);
  assert.equal(tuesday.goalValue, null);
  assert.equal(tuesday.count, 0);
});

test("Logged measurements reject incompatible reinterpretation; new configurations clear outdated goals", () => {
  assert.throws(
    () => resolveMetricUpdate(water, { unit: "questions" }, true),
    /cannot be converted/,
  );
  assert.throws(
    () => resolveMetricUpdate(water, { type: "yes_no" }, true),
    /measurement type/,
  );
  assert.equal(
    resolveMetricUpdate(water, { unit: "questions" }).metric.goal,
    null,
  );
  assert.equal(
    resolveMetricUpdate(water, { aggregation: "count" }, true).metric.goal,
    null,
  );
  assert.equal(metricUnit({ ...water, aggregation: "count" }), "entries");
  assert.equal(metricUnit({ ...water, aggregation: "streak" }), "days");
  assert.equal(metricUnit({ ...water, aggregation: "percentage" }), "%");
  assert.throws(() => validateMetricValue("count", 0.5), /whole numbers/);
});

test("Daily progress recalculates after a goal edit and remains equivalent when units convert", () => {
  const range = { start: "2026-09-30", end: "2026-09-30" };
  const now = new Date("2026-09-30T12:00:00Z");
  const initial = metricStats(water, [entry], range, "UTC", now);
  assert.equal(initial.progress, 50);
  const updated = metricStats(
    { ...water, goal: 4000 },
    [entry],
    range,
    "UTC",
    now,
  );
  assert.equal(updated.target, 4000);
  assert.equal(updated.progress, 25);
  const { metric, entryFactor } = resolveMetricUpdate(
    water,
    { unit: "l" },
    true,
  );
  const converted = metricStats(
    metric,
    [{ ...entry, value: entry.value * entryFactor }],
    range,
    "UTC",
    now,
  );
  assert.equal(converted.value, 1);
  assert.equal(converted.target, 2);
  assert.equal(converted.progress, initial.progress);
});

test("Custom labels can be renamed without resetting goals or historical amounts", () => {
  const questions = { ...water, unit: "Problems", goal: 1 };
  const renamed = resolveMetricUpdate(
    questions,
    { unit: "questions", category: "study" },
    true,
  );
  assert.equal(renamed.metric.unit, "questions");
  assert.equal(renamed.metric.goal, 1);
  assert.equal(renamed.metric.category, "study");
  assert.equal(renamed.entryFactor, 1);
  assert.equal(
    reconfiguredEntryValue(
      { ...entry, value: 2 },
      renamed.metric,
      renamed.entryFactor,
    ),
    2,
  );
  for (const type of ["quantity", "count", "event", "score"])
    assert.equal(unitConversionFactor("Problems", "questions", type), 1);
  assert.equal(unitConversionFactor("ml", "questions", "quantity"), null);
  assert.equal(unitConversionFactor("hours", "questions", "duration"), null);
  assert.equal(
    unitConversionFactor("custom duration", "other duration", "time_interval"),
    null,
  );
});

test("Interval reconfiguration derives duration from endpoints and unit aliases retain numeric precision", () => {
  const interval = { ...water, type: "time_interval", unit: "min" };
  assert.equal(
    reconfiguredEntryValue(
      {
        ...entry,
        value: 999,
        recorded_at: "2026-09-29T23:00:00Z",
        end_at: "2026-09-30T06:00:00Z",
      },
      interval,
      60,
    ),
    420,
  );
  assert.equal(
    reconfiguredEntryValue({ ...entry, value: 1234567890123 }, water, 1),
    1234567890123,
  );
  assert.equal(
    resolveMetricUpdate({ ...water, goal: 1234567890123 }, { unit: "ML" }, true)
      .metric.goal,
    1234567890123,
  );
});

test("Exact rational unitScales converts 300000 cm to 3 km without floating-point drift", () => {
  const scales = unitScales("cm", "km", "quantity");
  assert.deepEqual(scales, [10, 1000000]);
  const floatFactor = unitConversionFactor("cm", "km", "quantity");
  assert.notEqual(300000 * floatFactor, 3);
  const kmMetric = { ...water, unit: "km", goal: 3 };
  const cmEntry = { ...entry, value: 300000 };
  assert.equal(reconfiguredEntryValue(cmEntry, kmMetric, scales), 3);
  assert.equal(
    reconfiguredEntryValue(cmEntry, kmMetric, floatFactor, "cm"),
    3,
  );
  assert.equal(
    reconfiguredEntryValue(cmEntry, { ...kmMetric, type: "count" }, scales),
    3,
  );
  assert.equal(
    resolveMetricUpdate({ ...water, unit: "cm", goal: 300000 }, { unit: "km" }, true).metric.goal,
    3,
  );
});
