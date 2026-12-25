import test from "node:test";
import assert from "node:assert/strict";
import { entryControlForMetric } from "../lib/tracker-entry-controls.ts";
import {
  buildActionSnapshots,
  deriveIntervalValue,
  groupAppliedSnapshots,
  sanitizeReceiptDetail,
} from "../lib/action-snapshots.ts";
import { metricStats, trackingRange } from "../lib/tracking.ts";

test("entryControlForMetric drives all 7 measurement types from schema, not title", () => {
  const waterControl = entryControlForMetric({
    type: "quantity",
    unit: "ml",
    goal: 2000,
    aggregation: "sum",
  });
  const weightControl = entryControlForMetric(
    {
      type: "quantity",
      unit: "kg",
      goal: 68,
      aggregation: "latest",
    },
    71.4,
  );
  const pagesControl = entryControlForMetric({
    type: "quantity",
    unit: "pages",
    goal: 150,
    aggregation: "sum",
  });
  const durationMin = entryControlForMetric({
    type: "duration",
    unit: "min",
    goal: 180,
    aggregation: "sum",
  });
  const durationHr = entryControlForMetric({
    type: "duration",
    unit: "hours",
    goal: 2,
    aggregation: "sum",
  });
  const countControl = entryControlForMetric({
    type: "count",
    unit: "problems",
    goal: 3,
    aggregation: "sum",
  });
  const eventControl = entryControlForMetric({
    type: "event",
    unit: "cups",
    goal: 2,
    aggregation: "count",
  });
  const scoreControl = entryControlForMetric({
    type: "score",
    unit: "pts",
    goal: 8,
    aggregation: "average",
  });
  const yesNoControl = entryControlForMetric({
    type: "yes_no",
    unit: "done",
    goal: 1,
    aggregation: "streak",
  });
  const intervalControl = entryControlForMetric({
    type: "time_interval",
    unit: "hours",
    goal: 8,
    aggregation: "sum",
  });

  assert.equal(waterControl.kind, "ruler");
  assert.equal(waterControl.ruler.step, 50);

  assert.equal(weightControl.kind, "ruler");
  assert.equal(weightControl.ruler.step, 0.1);
  assert.ok(weightControl.ruler.min <= 71.4 && weightControl.ruler.max >= 71.4);
  assert.deepEqual(weightControl.chips, {
    mode: "nudge",
    values: [-0.5, -0.1, 0.1, 0.5],
  });

  assert.equal(pagesControl.kind, "ruler");
  assert.ok(pagesControl.ruler.max >= 150);

  assert.equal(durationMin.kind, "ruler");
  assert.equal(durationMin.ruler.step, 5);
  assert.equal(durationHr.kind, "ruler");
  assert.equal(durationHr.ruler.step, 0.25);

  assert.equal(countControl.kind, "stepper");
  assert.equal(countControl.chips.mode, "add");
  assert.equal(eventControl.kind, "stepper");
  assert.equal(eventControl.chips.mode, "set");
  assert.equal(scoreControl.kind, "score");
  assert.equal(scoreControl.max, 8);
  assert.equal(yesNoControl.kind, "yes_no");
  assert.equal(intervalControl.kind, "time_interval");
});

test("metricStats clearly distinguishes active elapsed targets from full week/month targets", () => {
  const tz = "Asia/Kolkata";
  const now = new Date("2026-12-21T09:00:00+05:30");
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
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const reading = {
    ...water,
    id: "reading",
    title: "Reading",
    unit: "pages",
    goal: 150,
    frequency: "weekly",
  };

  const curWeek = metricStats(water, [], trackingRange("week", "2026-12-21"), tz, now);
  assert.equal(curWeek.elapsedDays, 1);
  assert.equal(curWeek.totalDays, 7);
  assert.equal(curWeek.target, 2000);
  assert.equal(curWeek.fullTarget, 14000);
  assert.equal(curWeek.isPartialPeriod, true);

  const prevWeek = metricStats(water, [], trackingRange("week", "2026-12-14"), tz, now);
  assert.equal(prevWeek.elapsedDays, 7);
  assert.equal(prevWeek.totalDays, 7);
  assert.equal(prevWeek.target, 14000);
  assert.equal(prevWeek.fullTarget, 14000);
  assert.equal(prevWeek.isPartialPeriod, false);

  const dec = metricStats(water, [], trackingRange("month", "2026-12-21"), tz, now);
  assert.equal(dec.elapsedDays, 21);
  assert.equal(dec.totalDays, 31);
  assert.equal(dec.target, 42000);
  assert.equal(dec.fullTarget, 62000);
  assert.equal(dec.isPartialPeriod, true);

  const nov = metricStats(water, [], trackingRange("month", "2026-11-15"), tz, now);
  assert.equal(nov.elapsedDays, 30);
  assert.equal(nov.totalDays, 30);
  assert.equal(nov.target, 60000);
  assert.equal(nov.fullTarget, 60000);
  assert.equal(nov.isPartialPeriod, false);

  const oct = metricStats(water, [], trackingRange("month", "2026-10-15"), tz, now);
  assert.equal(oct.elapsedDays, 31);
  assert.equal(oct.totalDays, 31);
  assert.equal(oct.target, 62000);
  assert.equal(oct.fullTarget, 62000);
  assert.equal(oct.isPartialPeriod, false);

  const futureWeek = metricStats(water, [], trackingRange("week", "2026-12-28"), tz, now);
  assert.equal(futureWeek.elapsedDays, 0);
  assert.equal(futureWeek.target, null);
  assert.equal(futureWeek.fullTarget, 14000);
  assert.equal(futureWeek.isPartialPeriod, false);

  const weeklyInDec = metricStats(reading, [], trackingRange("month", "2026-12-21"), tz, now);
  assert.equal(weeklyInDec.periods, 4);
  assert.equal(weeklyInDec.totalPeriods, 5);
  assert.equal(weeklyInDec.target, 600);
  assert.equal(weeklyInDec.fullTarget, 750);
  assert.equal(weeklyInDec.isPartialPeriod, true);
});

test("buildActionSnapshots preserves deleted entry context and groups batch deletions", () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({
    id: `w-${i + 1}`,
    metric_id: "weight",
    value: 70 + i * 0.2,
    recorded_at: `2026-12-${String(i + 1).padStart(2, "0")}T07:10:00+05:30`,
    end_at: null,
    notes: i === 0 ? "Morning weigh-in" : "",
    tags: "",
  }));
  const data = {
    profile: { name: "Satya", role: "", context: "", goals: "", timezone: "Asia/Kolkata", onboarded: 1 },
    tasks: [],
    journal: [],
    messages: [],
    metrics: [
      {
        id: "weight",
        title: "Weight",
        type: "quantity",
        unit: "kg",
        goal: 68,
        frequency: "weekly",
        aggregation: "latest",
        category: "Health",
        tags: "",
        notes: "",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
    metricEntries: entries,
    memories: [],
    aiConfigured: true,
    keyStorageReady: true,
  };
  const actions = entries.map((e) => ({ type: "metric_entry_delete", id: e.id }));

  const snapshots = buildActionSnapshots(actions, data, "Asia/Kolkata", "2026-12-21");
  // Simulate post-mutation state where live entries are gone.
  data.metricEntries = [];

  assert.equal(snapshots.length, 12);
  assert.equal(snapshots[0].title, "Weight");
  assert.equal(snapshots[0].valueText, "70 kg");
  assert.equal(snapshots[0].detailText, "Morning weigh-in");
  assert.ok(snapshots[0].timestampText?.includes("Dec 1"));

  const grouped = groupAppliedSnapshots(snapshots, actions);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].kind, "group");
  assert.equal(grouped[0].groupLabel, "Deleted 12 entries");
  assert.equal(grouped[0].sharedTitle, "Weight");
  assert.equal(grouped[0].isDelete, true);
  assert.equal(grouped[0].items.length, 12);
  assert.equal(grouped[0].items[11].title, "Weight");
  assert.equal(grouped[0].items[11].valueText, "72.2 kg");
});

test("groupAppliedSnapshots keeps singletons separate and groups homogeneous actions", () => {
  const mixed = [
    { type: "task", title: "Buy milk" },
    { type: "metric_entry_delete", id: "e1" },
    { type: "metric_entry_delete", id: "e2" },
  ];
  const snapshots = [
    { actionType: "task", title: "Buy milk", isDelete: false, verb: "Added" },
    { actionType: "metric_entry_delete", title: "Weight", valueText: "71 kg", isDelete: true, verb: "Deleted" },
    { actionType: "metric_entry_delete", title: "Water", valueText: "500 ml", isDelete: true, verb: "Deleted" },
  ];
  const grouped = groupAppliedSnapshots(snapshots, mixed);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].kind, "single");
  assert.equal(grouped[1].kind, "group");
  assert.equal(grouped[1].groupLabel, "Deleted 2 entries");
  assert.equal(grouped[1].sharedTitle, undefined);
});

test("buildActionSnapshots avoids duplicate unit on metric goals and derives time_interval duration", () => {
  const proposal = [
    {
      type: "metric",
      title: "Sleep",
      metric_type: "time_interval",
      unit: "hours",
      goal: 8,
    },
    {
      type: "metric_entry",
      metric_ref: 0,
      value: 0,
      recorded_at: "2026-12-25T01:00:00+05:30",
      end_at: "2026-12-25T10:38:00+05:30",
    },
    {
      type: "metric",
      title: "Focus",
      metric_type: "duration",
      unit: "minutes",
    },
  ];

  const snapshots = buildActionSnapshots(proposal, null, "Asia/Kolkata", "2026-12-25", proposal);
  assert.equal(snapshots[0].valueText, "Goal 8 hours");
  assert.equal(snapshots[0].detailText, undefined);
  assert.equal(snapshots[1].title, "Sleep");
  assert.equal(snapshots[1].valueText, "+9.63 hours");
  assert.equal(snapshots[2].valueText, undefined);
  assert.equal(snapshots[2].detailText, "minutes");

  assert.equal(
    deriveIntervalValue("2026-12-25T01:00:00+05:30", "2026-12-25T01:45:00+05:30", "minutes"),
    45,
  );
  assert.equal(
    deriveIntervalValue("2026-12-25T01:00:00+05:30", "2026-12-25T01:00:30+05:30", "seconds"),
    30,
  );
  assert.equal(
    deriveIntervalValue("2026-12-25T10:38:00+05:30", "2026-12-25T01:00:00+05:30", "hours"),
    undefined,
  );
  assert.equal(sanitizeReceiptDetail("Goal 8 hours", "hours"), undefined);
  assert.equal(sanitizeReceiptDetail("Goal 8 hours", "Pinned"), "Pinned");
  assert.equal(sanitizeReceiptDetail(undefined, "hours"), "hours");
});
