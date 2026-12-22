import { safeTimeZone } from "@/lib/dates";
import {
  entryTimestamp,
  trackingRange,
  type Metric,
  type MetricEntry,
  type MetricInput,
  type TrackerRange,
} from "@/lib/tracking";

export const PERIODS: TrackerRange[] = ["day", "week", "month", "year", "custom"];
export const PERIOD_STORAGE_KEY = "daydesk_tracker_period";

export const CHART_ACCENT = "#2563EB";
export const CHART_ACCENT_SOFT = "rgba(37, 99, 235, 0.36)";
export const CHART_GRID_STROKE = "rgba(31, 30, 28, 0.08)";
export const CHART_TICK_STYLE = { fontSize: 11, fill: "#78736A" };
export const CHART_DIST_X_TICK_STYLE = { fontSize: 10.5, fill: "#78736A" };
export const CHART_MARGIN = { top: 12, right: 10, left: 0, bottom: 2 };
export const GROUPING_OPTIONS: { value: Metric["frequency"]; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

export const typeLabels: Record<Metric["type"], string> = {
  quantity: "Quantity",
  duration: "Duration",
  count: "Count",
  score: "Score",
  event: "Event",
  yes_no: "Yes / no",
  time_interval: "Time interval",
};

export const aggregationLabels: Record<Metric["aggregation"], string> = {
  sum: "Total",
  average: "Average",
  count: "Entry count",
  latest: "Latest",
  max: "Highest",
  streak: "Longest daily streak",
  percentage: "Yes / positive percentage",
};

export const frequencyLabels = { daily: "day", weekly: "week", monthly: "month" };

export const defaultMetric: MetricInput = {
  title: "",
  type: "quantity",
  unit: "",
  goal: null,
  frequency: "daily",
  aggregation: "sum",
  category: "",
  tags: "",
  notes: "",
  icon: "",
  pinned: false,
};

export const presets: (MetricInput & { emoji: string })[] = [
  {
    ...defaultMetric,
    title: "Water",
    unit: "ml",
    goal: 2000,
    category: "Health",
    icon: "droplets",
    emoji: "💧",
  },
  {
    ...defaultMetric,
    title: "Study",
    type: "duration",
    unit: "min",
    goal: 120,
    category: "Learning",
    icon: "book-open",
    emoji: "📚",
  },
  {
    ...defaultMetric,
    title: "Questions solved",
    type: "count",
    unit: "questions",
    goal: 40,
    category: "Learning",
    icon: "calculator",
    emoji: "✏️",
  },
  {
    ...defaultMetric,
    title: "Sleep",
    type: "time_interval",
    unit: "hours",
    goal: 8,
    category: "Health",
    icon: "moon",
    emoji: "🌙",
  },
  {
    ...defaultMetric,
    title: "Daily habit",
    type: "yes_no",
    goal: 100,
    aggregation: "percentage",
    category: "Habits",
    icon: "sprout",
    emoji: "🌱",
  },
  {
    ...defaultMetric,
    title: "Weight",
    unit: "kg",
    aggregation: "latest",
    category: "Health",
    icon: "scale",
    emoji: "⚖️",
  },
];

export function loadSavedPeriod(): TrackerRange {
  if (typeof window === "undefined") return "week";
  try {
    const saved = window.localStorage.getItem(PERIOD_STORAGE_KEY);
    if (saved && PERIODS.includes(saved as TrackerRange)) {
      return saved as TrackerRange;
    }
  } catch {
    // Ignore storage restriction.
  }
  return "week";
}

const NUMBER_FMT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const UTC_MONTH_YEAR_FMT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const UTC_DAY_MONTH_FMT = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const UTC_DAY_MONTH_YEAR_FMT = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function number(value: number | null) {
  return value === null ? "—" : NUMBER_FMT.format(value);
}

export function dateLabel(value: string, includeYear = false) {
  if (/^\d{4}-\d{2}$/.test(value)) {
    const d = new Date(`${value}-01T12:00:00Z`);
    if (!Number.isFinite(d.getTime())) return value;
    return UTC_MONTH_YEAR_FMT.format(d);
  }
  const d = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return value;
  return (includeYear ? UTC_DAY_MONTH_YEAR_FMT : UTC_DAY_MONTH_FMT).format(d);
}

export function seriesBucketLabel(
  value: string,
  grouping: Metric["frequency"],
  includeYear: boolean,
) {
  if (grouping === "weekly" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const week = trackingRange("week", value);
    const sameYear = week.start.slice(0, 4) === week.end.slice(0, 4);
    const startText = dateLabel(week.start, includeYear || !sameYear);
    const endText = dateLabel(week.end, includeYear || !sameYear);
    return `${startText} – ${endText}`;
  }
  return dateLabel(value, includeYear);
}

export function defaultGroupingForRange(
  period: TrackerRange,
  dayCount: number,
): Metric["frequency"] {
  if (period === "year") return "monthly";
  if (period === "custom") {
    if (dayCount > 90) return "monthly";
    if (dayCount > 45) return "weekly";
  }
  return "daily";
}

const entryTimeFormatters = new Map<string, Intl.DateTimeFormat>();
export function entryTime(value: string, timezone: string) {
  const tz = safeTimeZone(timezone);
  let formatter = entryTimeFormatters.get(tz);
  if (!formatter) {
    if (entryTimeFormatters.size > 100) entryTimeFormatters.clear();
    formatter = new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    entryTimeFormatters.set(tz, formatter);
  }
  return formatter.format(new Date(value));
}

const scatterFormatters = new Map<string, Intl.DateTimeFormat>();
export function getScatterFormatter(timezone: string) {
  const tz = safeTimeZone(timezone);
  let formatter = scatterFormatters.get(tz);
  if (!formatter) {
    if (scatterFormatters.size > 100) scatterFormatters.clear();
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    scatterFormatters.set(tz, formatter);
  }
  return formatter;
}

export function formatScatterHour(value: number) {
  if (!Number.isFinite(value)) return "—";
  const totalMinutes = Math.max(0, Math.round(value * 60));
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function scatterXAxisTickFormatter(value: number) {
  return `${value}:00`;
}

export function computeChartGoal(
  selected: Metric | undefined,
  grouping: Metric["frequency"],
): number | null {
  if (!selected || selected.goal === null || selected.goal <= 0) return null;
  const additive =
    selected.aggregation === "sum" || selected.aggregation === "count";
  if (!additive || grouping === selected.frequency) return selected.goal;
  return null;
}

export type SeriesPoint = { date: string; value: number | null };

export function computeChartYDomain(
  series: SeriesPoint[],
  chartGoal: number | null,
  isYesNoPercent: boolean,
  isYesNoBinary: boolean,
): [number, number] {
  if (isYesNoPercent) return [0, 108];
  if (isYesNoBinary) return [0, 1.15];
  let dataMax = 0;
  for (const p of series) {
    if (p.value !== null && p.value > dataMax) dataMax = p.value;
  }
  const upper = Math.max(dataMax, chartGoal ?? 0);
  return [0, upper > 0 ? upper * 1.15 : 1];
}

export function formatChartYTick(
  v: number,
  isYesNoPercent: boolean,
  isYesNoBinary: boolean,
) {
  if (isYesNoPercent) {
    if (v === 100) return "Yes";
    if (v === 0) return "No";
    return `${number(v)}%`;
  }
  if (isYesNoBinary) {
    if (v === 1) return "Yes";
    if (v === 0) return "No";
    return number(v);
  }
  return number(v);
}

export function formatGoalLabel(
  chartGoal: number | null,
  isYesNoPercent: boolean,
  chartUnit: string,
) {
  if (chartGoal === null) return "";
  if (isYesNoPercent && chartGoal === 100) return "Goal: Yes";
  return `Goal: ${number(chartGoal)}${chartUnit ? ` ${chartUnit}` : ""}`;
}

export function buildHeatmapMonths<T extends SeriesPoint>(dailySeries: T[]) {
  const groups: { month: string; pad: number; days: T[] }[] = [];
  for (const point of dailySeries) {
    const month = point.date.slice(0, 7);
    let group = groups[groups.length - 1];
    if (!group || group.month !== month) {
      const pad = (new Date(`${point.date}T12:00:00Z`).getUTCDay() + 6) % 7;
      group = { month, pad, days: [] };
      groups.push(group);
    }
    group.days.push(point);
  }
  return groups;
}

export function buildScatterData(
  selectedEntries: MetricEntry[],
  timezone: string,
) {
  const formatter = getScatterFormatter(timezone);
  return selectedEntries.map((e) => {
    const date = new Date(entryTimestamp(e));
    if (!Number.isFinite(date.getTime())) {
      return { hour: 0, value: e.value };
    }
    const parts = formatter.formatToParts(date);
    const hourPart = Number(parts.find((p) => p.type === "hour")?.value || 0);
    const minutePart = Number(parts.find((p) => p.type === "minute")?.value || 0);
    return {
      hour: hourPart + minutePart / 60,
      value: e.value,
    };
  });
}

export function buildDistribution(selectedEntries: MetricEntry[]) {
  if (!selectedEntries.length) return [];
  const values = selectedEntries.map((e) => e.value);
  let low = values[0];
  let high = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] < low) low = values[i];
    if (values[i] > high) high = values[i];
  }
  const step = (high - low) / 5 || 1;
  return Array.from({ length: high === low ? 1 : 5 }, (_, i) => ({
    name:
      high === low
        ? number(low)
        : `${number(low + i * step)}–${number(low + (i + 1) * step)}`,
    count: values.filter(
      (v) =>
        v >= low + i * step &&
        (i === 4 || high === low ? v <= high : v < low + (i + 1) * step),
    ).length,
  }));
}
