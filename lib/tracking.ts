/** Shared, timezone-aware measurement engine. Intervals belong to their ending day. */
import { dayKey } from "./dates.ts";
import {
  AGGREGATIONS,
  METRIC_FREQUENCIES,
  METRIC_LIMITS,
  METRIC_TYPES,
  isValidTimeIntervalUnit,
  validateEntryValueForMetricType,
} from "./record-schemas.ts";
export { AGGREGATIONS, METRIC_TYPES };
export type Metric = {
  id: string;
  title: string;
  type: (typeof METRIC_TYPES)[number];
  unit: string;
  goal: number | null;
  frequency: "daily" | "weekly" | "monthly";
  aggregation: (typeof AGGREGATIONS)[number];
  category: string;
  tags: string;
  notes: string;
  icon?: string;
  pinned?: boolean | number;
  created_at: string;
  updated_at: string;
};
export type MetricEntry = {
  id: string;
  metric_id: string;
  value: number;
  recorded_at: string;
  end_at: string | null;
  notes: string;
  tags: string;
};
export type MetricInput = Omit<Metric, "id" | "created_at" | "updated_at" | "pinned"> & {
  pinned?: boolean;
};
export function isMetricPinned(metric: Pick<Metric, "pinned">) {
  return metric.pinned === true || metric.pinned === 1;
}
/** Returns null for time_interval because it requires both start and end timestamps. */
export function quickLogStep(metric: Pick<Metric, "type" | "unit">): number | null {
  if (metric.type === "time_interval") return null;
  if (metric.type === "yes_no") return 1;
  const u = metric.unit.trim().toLowerCase();
  if (metric.type === "duration") {
    if (["h", "hr", "hrs", "hour", "hours"].includes(u)) return 1;
    if (["s", "sec", "secs", "second", "seconds"].includes(u)) return 60;
    if (["m", "min", "mins", "minute", "minutes"].includes(u)) return 15;
    return 1;
  }
  if (metric.type === "quantity") {
    if (["ml", "milliliter", "milliliters", "millilitre", "millilitres"].includes(u)) return 250;
    if (["l", "liter", "liters", "litre", "litres"].includes(u)) return 0.25;
  }
  return 1;
}
export type EntryInput = Omit<MetricEntry, "id">;
export type TrackerRange = "day" | "week" | "month" | "year" | "custom";
export type DateRange = { start: string; end: string };
const DAY = 86400000;

function shortText(value: unknown, max: number, field: string) {
  if (typeof value !== "string" || value.length > max)
    throw new Error(`${field} must be text of at most ${max} characters.`);
  return value.trim();
}
function parseMetricGoal(rawGoal: unknown): number | null {
  if (rawGoal === null || rawGoal === undefined || rawGoal === "") return null;
  if (typeof rawGoal !== "number" || !Number.isFinite(rawGoal) || rawGoal <= 0) {
    throw new Error("A goal must be greater than zero, or left blank.");
  }
  return rawGoal;
}

export function parseMetric(input: unknown): MetricInput {
  if (!input || typeof input !== "object")
    throw new Error("A tracker is required.");
  const b = input as Record<string, unknown>;
  const title = shortText(b.title, METRIC_LIMITS.title, "Title");
  if (!title) throw new Error("Give your tracker a name.");
  if (!METRIC_TYPES.includes(b.type as Metric["type"]))
    throw new Error("Choose a supported measurement type.");
  if (!AGGREGATIONS.includes(b.aggregation as Metric["aggregation"]))
    throw new Error("Choose a supported aggregation.");
  if (!METRIC_FREQUENCIES.includes(String(b.frequency) as Metric["frequency"]))
    throw new Error("Choose a daily, weekly, or monthly goal.");
  const goal = parseMetricGoal(b.goal);
  if (b.type === "time_interval" && !isValidTimeIntervalUnit(String(b.unit ?? "")))
    throw new Error("Time intervals need a unit of min, hours, or seconds.");
  return {
    title,
    type: b.type as Metric["type"],
    unit: shortText(b.unit ?? "", METRIC_LIMITS.unit, "Unit"),
    goal,
    frequency: b.frequency as Metric["frequency"],
    aggregation: b.aggregation as Metric["aggregation"],
    category: shortText(b.category ?? "", METRIC_LIMITS.category, "Category"),
    tags: shortText(b.tags ?? "", METRIC_LIMITS.tags, "Tags"),
    notes: shortText(b.notes ?? "", METRIC_LIMITS.notes, "Notes"),
    ...(b.icon !== undefined ? { icon: shortText(b.icon ?? "", METRIC_LIMITS.icon, "Icon") } : {}),
    ...(b.pinned !== undefined ? { pinned: b.pinned === true || b.pinned === 1 } : {}),
  };
}
function isoTimestamp(value: unknown, field: string) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ||
    !/(Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error(`${field} must be a valid timestamp with timezone.`);
  return new Date(value).toISOString();
}
function secondsPerUnit(unit: string): number | null {
  const normalized = unit.toLowerCase().trim();
  if (["h", "hr", "hrs", "hour", "hours"].includes(normalized)) return 3600;
  if (["s", "sec", "secs", "second", "seconds"].includes(normalized)) return 1;
  if (["m", "min", "mins", "minute", "minutes"].includes(normalized)) return 60;
  return null;
}
export function durationValue(start: string, end: string, unit: string) {
  const divisor = secondsPerUnit(unit);
  if (divisor === null)
    throw new Error("Time intervals need a unit of min, hours, or seconds.");
  return (Date.parse(end) - Date.parse(start)) / 1000 / divisor;
}
export function parseMetricEntry(input: unknown, metric: Metric): EntryInput {
  if (!input || typeof input !== "object")
    throw new Error("An entry is required.");
  const b = input as Record<string, unknown>;
  if (b.metric_id !== metric.id)
    throw new Error("The entry belongs to a different tracker.");
  const recorded_at = isoTimestamp(b.recorded_at, "Entry time");
  const end_at = b.end_at ? isoTimestamp(b.end_at, "End time") : null;
  let value = b.value;
  if (metric.type === "time_interval") {
    if (!end_at || Date.parse(end_at) <= Date.parse(recorded_at))
      throw new Error("The end must be after the start.");
    value = durationValue(recorded_at, end_at, metric.unit);
  }
  const valueErr = validateEntryValueForMetricType(value as number, metric.type);
  if (valueErr) throw new Error(valueErr);
  return {
    metric_id: metric.id,
    value: value as number,
    recorded_at,
    end_at,
    notes: shortText(b.notes ?? "", METRIC_LIMITS.notes, "Notes"),
    tags: shortText(b.tags ?? "", METRIC_LIMITS.tags, "Tags"),
  };
}
export function trackerDay(value: string | Date, timezone: string) {
  return dayKey(value, timezone);
}
// Completed intervals, including sleep, are logged on the date they finish.
export function entryTimestamp(entry: MetricEntry) {
  return entry.end_at || entry.recorded_at;
}
export function entryDay(entry: MetricEntry, timezone: string) {
  return trackerDay(entryTimestamp(entry), timezone);
}
export function normalizeMetricEntries(metric: Metric, entries: MetricEntry[]) {
  return entries
    .filter((entry) => entry.metric_id === metric.id)
    .map((entry) => {
      if (metric.type !== "time_interval" || !entry.end_at) return entry;
      // The interval's timestamps remain authoritative after a unit change.
      return {
        ...entry,
        value: durationValue(entry.recorded_at, entry.end_at, metric.unit),
      };
    });
}
export function shiftDay(date: string, delta: number) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + delta * DAY)
    .toISOString()
    .slice(0, 10);
}
export function rangeDayCount(range: DateRange): number {
  const days =
    Math.round((Date.parse(range.end) - Date.parse(range.start)) / DAY) + 1;
  return Number.isFinite(days) && days >= 1 && days <= 3660 ? days : 0;
}
export function daysInRange(range: DateRange) {
  const days = rangeDayCount(range);
  if (!days) return [];
  return Array.from({ length: days }, (_, i) => shiftDay(range.start, i));
}
export function trackingRange(
  period: TrackerRange,
  anchor: string,
  custom?: DateRange,
): DateRange {
  if (period === "custom") {
    const start = custom?.start || anchor;
    const end = custom?.end || anchor;
    return start <= end ? { start, end } : { start: end, end: start };
  }
  if (period === "day") return { start: anchor, end: anchor };
  const d = new Date(`${anchor}T12:00:00Z`);
  if (period === "week") {
    const start = shiftDay(anchor, -((d.getUTCDay() + 6) % 7));
    return { start, end: shiftDay(start, 6) };
  }
  if (period === "month")
    return {
      start: `${anchor.slice(0, 7)}-01`,
      end: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12))
        .toISOString()
        .slice(0, 10),
    };
  return {
    start: `${anchor.slice(0, 4)}-01-01`,
    end: `${anchor.slice(0, 4)}-12-31`,
  };
}
export function previousRange(range: DateRange) {
  const length = rangeDayCount(range);
  return {
    start: shiftDay(range.start, -length),
    end: shiftDay(range.start, -1),
  };
}
export function comparisonRange(range: DateRange, elapsed: DateRange) {
  let prior = previousRange(range);
  if (
    range.start.endsWith("-01-01") &&
    range.end === `${range.start.slice(0, 4)}-12-31`
  )
    prior = trackingRange("year", shiftDay(range.start, -1));
  else if (
    range.start.endsWith("-01") &&
    trackingRange("month", range.start).end === range.end
  )
    prior = trackingRange("month", shiftDay(range.start, -1));
  const length = rangeDayCount(elapsed);
  if (!length) return { start: prior.start, end: shiftDay(prior.start, -1) };
  const end = shiftDay(prior.start, length - 1);
  return { start: prior.start, end: end < prior.end ? end : prior.end };
}
export function entriesInRange(
  entries: MetricEntry[],
  range: DateRange,
  timezone: string,
) {
  return entries.filter((e) => {
    const key = entryDay(e, timezone);
    return key >= range.start && key <= range.end;
  });
}
function longestRun(keys: string[]) {
  let longest = 0,
    current = 0,
    prevEpochDay = Number.NaN;
  for (const key of [...new Set(keys)].sort()) {
    const epochDay = Math.round(Date.parse(`${key}T12:00:00Z`) / DAY);
    current =
      Number.isFinite(prevEpochDay) && epochDay === prevEpochDay + 1
        ? current + 1
        : 1;
    if (current > longest) longest = current;
    prevEpochDay = epochDay;
  }
  return longest;
}
export function aggregateEntries(
  entries: MetricEntry[],
  aggregation: Metric["aggregation"],
  timezone: string,
): number | null {
  if (!entries.length) return null;
  switch (aggregation) {
    case "count":
      return entries.length;
    case "average":
      return entries.reduce((s, e) => s + e.value, 0) / entries.length;
    case "max": {
      let maxVal = entries[0].value;
      for (let i = 1; i < entries.length; i++) {
        if (entries[i].value > maxVal) maxVal = entries[i].value;
      }
      return maxVal;
    }
    case "latest": {
      let best = entries[0];
      let bestTs = Date.parse(entryTimestamp(best)) || 0;
      for (let i = 1; i < entries.length; i++) {
        const ts = Date.parse(entryTimestamp(entries[i])) || 0;
        if (ts > bestTs) {
          bestTs = ts;
          best = entries[i];
        }
      }
      return best.value;
    }
    case "percentage":
      return (entries.filter((e) => e.value > 0).length / entries.length) * 100;
    case "streak":
      return longestRun(
        entries.filter((e) => e.value > 0).map((e) => entryDay(e, timezone)),
      );
    default:
      return entries.reduce((s, e) => s + e.value, 0);
  }
}
export function bucketKey(day: string, frequency: Metric["frequency"]) {
  if (frequency === "monthly") return day.slice(0, 7);
  if (frequency === "weekly") return trackingRange("week", day).start;
  return day;
}
function prevPeriodKey(key: string, frequency: Metric["frequency"]) {
  if (frequency === "monthly") {
    const [year, month] = key.split("-").map(Number);
    return month === 1
      ? `${String(year - 1).padStart(4, "0")}-12`
      : `${String(year).padStart(4, "0")}-${String(month - 1).padStart(2, "0")}`;
  }
  return shiftDay(key, frequency === "weekly" ? -7 : -1);
}
export function metricSeries(
  metric: Metric,
  entries: MetricEntry[],
  range: DateRange,
  timezone: string,
  frequency: Metric["frequency"] = "daily",
) {
  const buckets = new Map<string, MetricEntry[]>();
  for (const day of daysInRange(range))
    if (!buckets.has(bucketKey(day, frequency)))
      buckets.set(bucketKey(day, frequency), []);
  for (const e of entriesInRange(
    normalizeMetricEntries(metric, entries),
    range,
    timezone,
  ))
    buckets.get(bucketKey(entryDay(e, timezone), frequency))?.push(e);
  return [...buckets].map(([date, items]) => ({
    date,
    value: aggregateEntries(items, metric.aggregation, timezone),
    count: items.length,
  }));
}
function expandGoalRange(range: DateRange, frequency: Metric["frequency"]): DateRange {
  if (frequency === "daily") return { ...range };
  const span = frequency === "weekly" ? "week" : "month";
  return {
    start: trackingRange(span, range.start).start,
    end: trackingRange(span, range.end).end,
  };
}

function groupEntriesByPeriod(
  own: MetricEntry[],
  frequency: Metric["frequency"],
  today: string,
  timezone: string,
): { byPeriod: Map<string, MetricEntry[]>; earliestDay: string } {
  const byPeriod = new Map<string, MetricEntry[]>();
  let earliestDay = "";
  for (const e of own) {
    const d = entryDay(e, timezone);
    if (!d || d > today) continue;
    if (!earliestDay || d < earliestDay) earliestDay = d;
    const key = bucketKey(d, frequency);
    const list = byPeriod.get(key);
    if (list) list.push(e);
    else byPeriod.set(key, [e]);
  }
  return { byPeriod, earliestDay };
}

function isPeriodGoalMet(periodValue: number | null, goal: number | null): boolean {
  if (periodValue === null) return false;
  return goal === null ? periodValue > 0 : periodValue >= goal;
}

function computeMetricStreak(
  metric: Metric,
  own: MetricEntry[],
  today: string,
  timezone: string,
): number {
  const { byPeriod, earliestDay } = groupEntriesByPeriod(own, metric.frequency, today, timezone);
  if (!earliestDay || !today) return 0;

  let streak = 0;
  let key = bucketKey(today, metric.frequency);
  const earliestKey = bucketKey(earliestDay, metric.frequency);
  let isCurrent = true;
  while (key >= earliestKey) {
    const items = byPeriod.get(key);
    const periodValue = items ? aggregateEntries(items, metric.aggregation, timezone) : null;
    if (isPeriodGoalMet(periodValue, metric.goal)) streak++;
    else if (!isCurrent) break;
    isCurrent = false;
    const prev = prevPeriodKey(key, metric.frequency);
    if (prev >= key) break;
    key = prev;
  }
  return streak;
}

function computeGoalEvaluation(
  metric: Metric,
  periodsCount: number,
  achieved: number,
  target: number | null,
  goalValue: number | null,
) {
  const goalCompletion = periodsCount ? (achieved / periodsCount) * 100 : 0;
  const isStreakAgg = metric.aggregation === "streak";
  if (metric.goal === null || !periodsCount) {
    return { goalCompletion, progress: null, goalMet: false };
  }
  if (isStreakAgg) {
    return {
      goalCompletion,
      progress: goalCompletion,
      goalMet: achieved === periodsCount,
    };
  }
  const hasComparableTarget = target !== null && target > 0 && goalValue !== null;
  return {
    goalCompletion,
    progress: target && goalValue !== null ? (goalValue / target) * 100 : null,
    goalMet: hasComparableTarget && goalValue >= target,
  };
}

function computePercentChange(value: number | null, previous: number | null): number | null {
  if (value === null || previous === null || previous === 0) return null;
  return ((value - previous) / Math.abs(previous)) * 100;
}

export function metricStats(
  metric: Metric,
  entries: MetricEntry[],
  range: DateRange,
  timezone: string,
  now = new Date(),
) {
  const own = normalizeMetricEntries(metric, entries);
  const today = trackerDay(now, timezone);
  const elapsed = { start: range.start, end: range.end > today ? today : range.end };
  const current = entriesInRange(own, elapsed, timezone);
  const prior = entriesInRange(own, comparisonRange(range, elapsed), timezone);
  const value = aggregateEntries(current, metric.aggregation, timezone);
  const previous = aggregateEntries(prior, metric.aggregation, timezone);

  const goalRange = expandGoalRange(elapsed, metric.frequency);
  if (goalRange.end > today) goalRange.end = today;
  const dayCount = daysInRange(elapsed).length;
  const periods = dayCount
    ? metricSeries(metric, own, goalRange, timezone, metric.frequency)
    : [];
  const goalValue = aggregateEntries(
    entriesInRange(own, goalRange, timezone),
    metric.aggregation,
    timezone,
  );
  const logged = periods.filter((p) => p.count > 0).length;
  const achieved = periods.filter((p) => isPeriodGoalMet(p.value, metric.goal)).length;

  const fullGoalRange = expandGoalRange(range, metric.frequency);
  const totalDays = daysInRange(range).length;
  const totalPeriods = new Set(
    daysInRange(fullGoalRange).map((d) => bucketKey(d, metric.frequency)),
  ).size;
  const additive = metric.aggregation === "sum" || metric.aggregation === "count";
  const target =
    metric.goal === null || !periods.length
      ? null
      : metric.goal * (additive ? periods.length : 1);
  const fullTarget =
    metric.goal === null || !totalPeriods
      ? null
      : metric.goal * (additive ? totalPeriods : 1);
  const streak = computeMetricStreak(metric, own, today, timezone);
  const { goalCompletion, progress, goalMet } = computeGoalEvaluation(
    metric,
    periods.length,
    achieved,
    target,
    goalValue,
  );
  const dailyAverage = additive && value !== null && dayCount ? value / dayCount : null;

  return {
    value,
    previous,
    change: computePercentChange(value, previous),
    count: current.length,
    consistency: periods.length ? (logged / periods.length) * 100 : 0,
    goalCompletion,
    target,
    fullTarget,
    totalDays,
    totalPeriods,
    isPartialPeriod: dayCount > 0 && dayCount < totalDays,
    goalValue,
    progress,
    goalMet,
    elapsedDays: dayCount,
    streak,
    dailyAverage,
    weeklyAverage: dailyAverage !== null ? dailyAverage * 7 : null,
    periods: periods.length,
  };
}
export function metricUnit(metric: Metric) {
  if (metric.aggregation === "percentage") return "%";
  if (metric.aggregation === "count") return "entries";
  if (metric.aggregation === "streak") return "days";
  return metric.unit;
}
