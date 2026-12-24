import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateEntries,
  comparisonRange,
  entriesInRange,
  isMetricPinned,
  metricSeries,
  metricStats,
  parseMetric,
  parseMetricEntry,
  previousRange,
  quickLogStep,
  shiftDay,
  trackerDay,
  trackingRange,
} from "../lib/tracking.ts";
import {
  METRIC_LIMITS,
  entrySchema,
  entrySchemaForMetricType,
  metricSchema,
  validateEntryValueForMetricType,
} from "../lib/record-schemas.ts";

test("Current weeks and months compare their elapsed portion against the previous calendar period", () => {
  assert.deepEqual(
    comparisonRange(
      { start: "2026-09-21", end: "2026-09-27" },
      { start: "2026-09-21", end: "2026-09-23" },
    ),
    { start: "2026-09-14", end: "2026-09-16" },
  );
  assert.deepEqual(
    comparisonRange(
      { start: "2026-09-01", end: "2026-09-30" },
      { start: "2026-09-01", end: "2026-09-26" },
    ),
    { start: "2026-08-01", end: "2026-08-26" },
  );
});

const water = {
  id: "water",
  title: "Water",
  type: "quantity",
  unit: "ml",
  goal: 2000,
  frequency: "daily",
  aggregation: "sum",
  category: "Health",
  tags: "",
  notes: "",
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
};
function entry(
  value,
  recorded_at,
  metric_id = "water",
  id = `${metric_id}-${recorded_at}`,
) {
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
const utc = "UTC";

test("Tracker dates and intervals respect local days across UTC midnight", () => {
  assert.equal(
    trackerDay("2026-09-25T20:00:00Z", "Asia/Kolkata"),
    "2026-09-26",
  );
  const items = [
    entry(500, "2026-09-25T20:00:00Z"),
    entry(200, "2026-09-26T20:00:00Z"),
  ];
  assert.equal(
    entriesInRange(
      items,
      { start: "2026-09-26", end: "2026-09-26" },
      "Asia/Kolkata",
    ).length,
    1,
  );
});
test("Calendar ranges handle leap years, Monday weeks, and equal-length prior periods", () => {
  assert.deepEqual(trackingRange("month", "2024-02-11"), {
    start: "2024-02-01",
    end: "2024-02-29",
  });
  assert.deepEqual(trackingRange("week", "2026-09-27"), {
    start: "2026-09-21",
    end: "2026-09-27",
  });
  assert.deepEqual(previousRange({ start: "2026-09-21", end: "2026-09-23" }), {
    start: "2026-09-18",
    end: "2026-09-20",
  });
});
test("Aggregations preserve zero values and choose latest by timestamp, not input order", () => {
  const items = [
    entry(0, "2026-09-26T12:00:00Z"),
    entry(10, "2026-09-25T12:00:00Z"),
  ];
  assert.equal(aggregateEntries(items, "latest", utc), 0);
  assert.equal(aggregateEntries(items, "average", utc), 5);
  assert.equal(aggregateEntries(items, "sum", utc), 10);
  assert.equal(aggregateEntries(items, "count", utc), 2);
  assert.equal(aggregateEntries(items, "percentage", utc), 50);
  assert.equal(aggregateEntries([], "sum", utc), null);
});
test("Chart gaps stay empty and weekly groups combine only their own metric", () => {
  const items = [
    entry(100, "2026-09-21T10:00:00Z"),
    entry(400, "2026-09-23T10:00:00Z"),
    entry(999, "2026-09-23T10:00:00Z", "other"),
  ];
  const range = { start: "2026-09-21", end: "2026-09-27" };
  const daily = metricSeries(water, items, range, utc);
  assert.equal(daily.length, 7);
  assert.equal(daily[1].value, null);
  assert.equal(metricSeries(water, items, range, utc, "weekly")[0].value, 500);
});
test("Goal consistency uses elapsed days and current unfinished day preserves prior streak", () => {
  const items = [
    entry(2100, "2026-09-21T10:00:00Z"),
    entry(2200, "2026-09-22T10:00:00Z"),
  ];
  const stats = metricStats(
    water,
    items,
    { start: "2026-09-21", end: "2026-09-27" },
    utc,
    new Date("2026-09-23T12:00:00Z"),
  );
  assert.equal(stats.value, 4300);
  assert.equal(stats.target, 6000);
  assert.equal(stats.streak, 2);
  assert.equal(stats.periods, 3);
  assert.ok(Math.abs(stats.consistency - 66.66666666666666) < 0.0001);
  assert.equal(stats.change, null);
  assert.equal(
    metricStats(
      water,
      items,
      { start: "2026-09-21", end: "2026-09-27" },
      utc,
      new Date("2026-09-24T12:00:00Z"),
    ).streak,
    0,
  );
});
test("Average goals are not multiplied by elapsed days; percentage change handles zero safely", () => {
  const score = { ...water, aggregation: "average", goal: 80 };
  const items = [
    entry(0, "2026-09-20T12:00:00Z"),
    entry(90, "2026-09-21T12:00:00Z"),
  ];
  const stats = metricStats(
    score,
    items,
    { start: "2026-09-21", end: "2026-09-22" },
    utc,
    new Date("2026-09-22T18:00:00Z"),
  );
  assert.equal(stats.target, 80);
  assert.equal(stats.change, null);
  assert.equal(stats.dailyAverage, null);
});
test("Durations derive numeric value from actual elapsed time, including DST transition", () => {
  const sleep = { ...water, id: "sleep", type: "time_interval", unit: "hours" };
  const result = parseMetricEntry(
    {
      metric_id: "sleep",
      value: 999,
      recorded_at: "2026-11-01T00:00:00-04:00",
      end_at: "2026-11-01T08:00:00-05:00",
    },
    sleep,
  );
  assert.equal(result.value, 9);
  assert.throws(
    () =>
      parseMetricEntry(
        {
          metric_id: "sleep",
          value: 0,
          recorded_at: "2026-09-26T08:00:00Z",
          end_at: "2026-09-26T07:00:00Z",
        },
        sleep,
      ),
    /end must be after/,
  );
});
test("Validation rejects malformed numbers, dates, unsupported metrics, and fractional counts", () => {
  assert.equal(parseMetric({ ...water, title: " Water " }).title, "Water");
  assert.throws(() => parseMetric({ ...water, goal: -1 }), /goal/);
  assert.throws(() => parseMetric({ ...water, type: "anything" }), /supported/);
  assert.throws(
    () =>
      parseMetricEntry(
        { metric_id: "water", value: NaN, recorded_at: "2026-09-26T10:00:00Z" },
        water,
      ),
    /valid number/,
  );
  assert.throws(
    () =>
      parseMetricEntry(
        { metric_id: "water", value: 1, recorded_at: "2026-09-26" },
        water,
      ),
    /timestamp/,
  );
  assert.throws(
    () =>
      parseMetricEntry(
        { metric_id: "water", value: 1.5, recorded_at: "2026-09-26T10:00:00Z" },
        { ...water, type: "count" },
      ),
    /whole number/,
  );
  assert.throws(
    () =>
      parseMetricEntry(
        { metric_id: "water", value: 2, recorded_at: "2026-09-26T10:00:00Z" },
        { ...water, type: "yes_no" },
      ),
    /yes or no/,
  );
});
test("Weekly goals include earlier weekdays even when viewing one day", () => {
  const weekly = { ...water, frequency: "weekly", goal: 5000 };
  const stats = metricStats(
    weekly,
    [entry(3000, "2026-09-21T12:00:00Z"), entry(2500, "2026-09-23T12:00:00Z")],
    { start: "2026-09-23", end: "2026-09-23" },
    utc,
    new Date("2026-09-23T18:00:00Z"),
  );
  assert.equal(stats.value, 2500);
  assert.equal(stats.goalValue, 5500);
  assert.equal(stats.target, 5000);
  assert.equal(stats.goalCompletion, 100);
});

test("Signed quantities support refunds; time intervals reject ambiguous units", () => {
  assert.equal(
    parseMetricEntry(
      { metric_id: "water", value: -200, recorded_at: "2026-09-26T10:00:00Z" },
      water,
    ).value,
    -200,
  );
  assert.throws(
    () => parseMetric({ ...water, type: "time_interval", unit: "sessions" }),
    /unit/,
  );
});

test("Streaks longer than 3,660 days do not collapse to zero for daily or monthly trackers", () => {
  const endDay = "2026-09-30";
  const now = new Date("2026-09-30T12:00:00Z");
  const dailyEntries = Array.from({ length: 3700 }, (_, i) => {
    const day = shiftDay(endDay, -(3699 - i));
    return entry(2000, `${day}T10:00:00Z`, "water", `d-${i}`);
  });
  assert.equal(
    metricStats(water, dailyEntries, { start: "2026-09-01", end: "2026-09-30" }, utc, now).streak,
    3700,
  );
  assert.equal(
    metricStats(water, dailyEntries, { start: "2016-01-01", end: "2026-09-30" }, utc, now).streak,
    3700,
  );

  const monthly = { ...water, id: "monthly", frequency: "monthly", goal: 10 };
  const monthlyEntries = Array.from({ length: 125 }, (_, i) => {
    const totalMonths = 2026 * 12 + 8 - (124 - i);
    const year = Math.floor(totalMonths / 12);
    const month = String((totalMonths % 12) + 1).padStart(2, "0");
    return entry(10, `${year}-${month}-15T10:00:00Z`, "monthly", `m-${i}`);
  });
  assert.equal(
    metricStats(monthly, monthlyEntries, { start: "2026-09-01", end: "2026-09-30" }, utc, now).streak,
    125,
  );
});

test("parseMetric and parseMetricEntry enforce unified 240/120/500/5000 field limits", () => {
  const validMetric = parseMetric({
    ...water,
    title: "a".repeat(240),
    category: "b".repeat(120),
    tags: "c".repeat(500),
    notes: "d".repeat(5000),
  });
  assert.equal(validMetric.title.length, 240);
  assert.equal(validMetric.category.length, 120);
  assert.equal(validMetric.tags.length, 500);
  assert.equal(validMetric.notes.length, 5000);

  assert.throws(() => parseMetric({ ...water, title: "a".repeat(241) }), /240 characters/);
  assert.throws(() => parseMetric({ ...water, category: "b".repeat(121) }), /120 characters/);
  assert.throws(() => parseMetric({ ...water, tags: "c".repeat(501) }), /500 characters/);
  assert.throws(() => parseMetric({ ...water, notes: "d".repeat(5001) }), /5000 characters/);

  const validEntry = parseMetricEntry(
    {
      metric_id: "water",
      value: 250,
      recorded_at: "2026-09-26T10:00:00Z",
      tags: "c".repeat(500),
      notes: "d".repeat(5000),
    },
    water,
  );
  assert.equal(validEntry.tags.length, 500);
  assert.equal(validEntry.notes.length, 5000);

  assert.throws(
    () =>
      parseMetricEntry(
        {
          metric_id: "water",
          value: 250,
          recorded_at: "2026-09-26T10:00:00Z",
          tags: "c".repeat(501),
        },
        water,
      ),
    /500 characters/,
  );
  assert.throws(
    () =>
      parseMetricEntry(
        {
          metric_id: "water",
          value: 250,
          recorded_at: "2026-09-26T10:00:00Z",
          notes: "d".repeat(5001),
        },
        water,
      ),
    /5000 characters/,
  );
});

test("Custom ranges normalize inverted bounds and empty dates to the anchor", () => {
  assert.deepEqual(
    trackingRange("custom", "2026-12-20", { start: "2026-12-25", end: "2026-12-20" }),
    { start: "2026-12-20", end: "2026-12-25" },
  );
  assert.deepEqual(
    trackingRange("custom", "2026-12-20", { start: "", end: "" }),
    { start: "2026-12-20", end: "2026-12-20" },
  );
});

test("metricStats computes goalMet and progress consistently for streak and future ranges", () => {
  const workout = { ...water, id: "workout", type: "yes_no", unit: "done", goal: 1, aggregation: "streak" };
  const oneDay = [entry(1, "2026-12-20T07:00:00Z", "workout")];
  const now = new Date("2026-12-20T12:00:00Z");

  const dayStats = metricStats(workout, oneDay, { start: "2026-12-20", end: "2026-12-20" }, utc, now);
  assert.equal(dayStats.goalMet, true);
  assert.equal(dayStats.progress, 100);
  assert.equal(dayStats.elapsedDays, 1);

  const monthStats = metricStats(workout, oneDay, { start: "2026-12-01", end: "2026-12-31" }, utc, now);
  assert.equal(monthStats.goalMet, false);
  assert.equal(monthStats.progress, 5);
  assert.equal(monthStats.elapsedDays, 20);

  const futureStats = metricStats(water, oneDay, { start: "2026-12-28", end: "2027-01-03" }, utc, now);
  assert.equal(futureStats.goalMet, false);
  assert.equal(futureStats.progress, null);
  assert.equal(futureStats.elapsedDays, 0);
});

test("isMetricPinned, parseMetric pinned flag, and quickLogStep handle intervals safely", () => {
  assert.equal(isMetricPinned({ pinned: true }), true);
  assert.equal(isMetricPinned({ pinned: 1 }), true);
  assert.equal(isMetricPinned({ pinned: 0 }), false);
  assert.equal(isMetricPinned({ pinned: false }), false);
  assert.equal(isMetricPinned({}), false);

  assert.equal(parseMetric({ ...water, pinned: true }).pinned, true);
  assert.equal(parseMetric({ ...water, pinned: 1 }).pinned, true);
  assert.equal(parseMetric({ ...water, pinned: 0 }).pinned, false);
  assert.equal("pinned" in parseMetric(water), false);

  assert.equal(quickLogStep({ type: "time_interval", unit: "hours" }), null);
  assert.equal(quickLogStep({ type: "yes_no", unit: "" }), 1);
  assert.equal(quickLogStep({ type: "quantity", unit: "ml" }), 250);
  assert.equal(quickLogStep({ type: "quantity", unit: "l" }), 0.25);
  assert.equal(quickLogStep({ type: "duration", unit: "min" }), 15);
  assert.equal(quickLogStep({ type: "duration", unit: "hours" }), 1);
  assert.equal(quickLogStep({ type: "count", unit: "problems" }), 1);
});

test("Unified metric and entry schemas enforce integer count/event, binary yes_no, and field length boundaries", () => {
  assert.deepEqual(METRIC_LIMITS, {
    title: 240,
    unit: 40,
    category: 120,
    tags: 500,
    notes: 5000,
    icon: 32,
    metricId: 100,
  });

  // Integer constraints for count and event across parseMetricEntry, entrySchemaForMetricType, and helper
  for (const type of ["count", "event"]) {
    const metric = { ...water, type };
    assert.equal(
      parseMetricEntry({ metric_id: "water", value: 3, recorded_at: "2026-09-26T10:00:00Z" }, metric).value,
      3,
    );
    assert.equal(validateEntryValueForMetricType(3, type), null);
    assert.throws(
      () => parseMetricEntry({ metric_id: "water", value: 1.5, recorded_at: "2026-09-26T10:00:00Z" }, metric),
      /whole number/,
    );
    assert.throws(
      () => parseMetricEntry({ metric_id: "water", value: -1, recorded_at: "2026-09-26T10:00:00Z" }, metric),
      /cannot be negative/,
    );
    assert.equal(
      entrySchemaForMetricType(type).safeParse({
        metric_id: "water",
        value: 2.5,
        recorded_at: "2026-09-26T10:00:00Z",
      }).success,
      false,
    );
    assert.equal(
      entrySchemaForMetricType(type).safeParse({
        metric_id: "water",
        value: 2,
        recorded_at: "2026-09-26T10:00:00Z",
      }).success,
      true,
    );
  }

  // Binary yes_no constraints
  const yesNo = { ...water, type: "yes_no" };
  assert.equal(parseMetricEntry({ metric_id: "water", value: 0, recorded_at: "2026-09-26T10:00:00Z" }, yesNo).value, 0);
  assert.equal(parseMetricEntry({ metric_id: "water", value: 1, recorded_at: "2026-09-26T10:00:00Z" }, yesNo).value, 1);
  for (const bad of [-1, 0.5, 2]) {
    assert.throws(
      () => parseMetricEntry({ metric_id: "water", value: bad, recorded_at: "2026-09-26T10:00:00Z" }, yesNo),
      /yes or no/,
    );
    assert.equal(
      entrySchemaForMetricType("yes_no").safeParse({
        metric_id: "water",
        value: bad,
        recorded_at: "2026-09-26T10:00:00Z",
      }).success,
      false,
    );
  }

  // Field length boundaries on metricSchema, entrySchema, and parseMetric (including unit: 40, icon: 32)
  const baseMetric = {
    title: "a".repeat(240),
    type: "quantity",
    unit: "u".repeat(40),
    goal: 10,
    frequency: "daily",
    aggregation: "sum",
    category: "c".repeat(120),
    tags: "t".repeat(500),
    notes: "n".repeat(5000),
    icon: "i".repeat(32),
  };
  assert.equal(metricSchema.safeParse(baseMetric).success, true);
  assert.equal(parseMetric(baseMetric).unit.length, 40);
  assert.equal(parseMetric(baseMetric).icon.length, 32);

  assert.equal(metricSchema.safeParse({ ...baseMetric, title: "a".repeat(241) }).success, false);
  assert.equal(metricSchema.safeParse({ ...baseMetric, unit: "u".repeat(41) }).success, false);
  assert.equal(metricSchema.safeParse({ ...baseMetric, category: "c".repeat(121) }).success, false);
  assert.equal(metricSchema.safeParse({ ...baseMetric, tags: "t".repeat(501) }).success, false);
  assert.equal(metricSchema.safeParse({ ...baseMetric, notes: "n".repeat(5001) }).success, false);
  assert.equal(metricSchema.safeParse({ ...baseMetric, icon: "i".repeat(33) }).success, false);
  assert.throws(() => parseMetric({ ...baseMetric, unit: "u".repeat(41) }), /40 characters/);
  assert.throws(() => parseMetric({ ...baseMetric, icon: "i".repeat(33) }), /32 characters/);

  assert.equal(
    entrySchema.safeParse({
      metric_id: "m".repeat(100),
      value: 1,
      recorded_at: "2026-09-26T10:00:00Z",
      tags: "t".repeat(500),
      notes: "n".repeat(5000),
    }).success,
    true,
  );
  assert.equal(
    entrySchema.safeParse({
      metric_id: "m".repeat(101),
      value: 1,
      recorded_at: "2026-09-26T10:00:00Z",
    }).success,
    false,
  );
  assert.equal(
    entrySchema.safeParse({
      metric_id: "water",
      value: 1,
      recorded_at: "2026-09-26T10:00:00Z",
      tags: "t".repeat(501),
    }).success,
    false,
  );
  assert.equal(
    entrySchema.safeParse({
      metric_id: "water",
      value: 1,
      recorded_at: "2026-09-26T10:00:00Z",
      notes: "n".repeat(5001),
    }).success,
    false,
  );
});
