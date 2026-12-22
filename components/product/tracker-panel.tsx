"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Flame,
  Info,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { SheetSelect } from "@/components/ui/native-pickers";
import { dayKey, fromZonedInput, safeTimeZone } from "@/lib/dates";
import {
  changeMetricType,
  resolveMetricUnitEdit,
  resolveMetricUpdate,
} from "@/lib/tracker-config";
import {
  AGGREGATIONS,
  METRIC_TYPES,
  daysInRange,
  entryTimestamp,
  entriesInRange,
  isMetricPinned,
  metricSeries,
  metricStats,
  metricUnit,
  normalizeMetricEntries,
  parseMetric,
  shiftDay,
  trackingRange,
  type Metric,
  type MetricEntry,
  type MetricInput,
  type TrackerRange,
} from "@/lib/tracking";
import {
  buildTrendsPrompt,
  computeTrackerInsights,
} from "@/lib/proactive-insights";
import type { Task } from "@/lib/types";
import { EntryEditor } from "./tracker-entry-editor";
import { AnimatedNumber } from "./animated-number";
import { TrackerIcon, TrackerIconPicker } from "./tracker-icon-picker";
import { useVisualViewport } from "@/lib/use-visual-viewport";
import { MOTION_DURATION, staggerStyle } from "@/lib/motion";
import { toast } from "sonner";
import "@/app/tracker.css";

const PERIODS: TrackerRange[] = ["day", "week", "month", "year", "custom"];
const PERIOD_STORAGE_KEY = "daydesk_tracker_period";

function loadSavedPeriod(): TrackerRange {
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

const typeLabels: Record<Metric["type"], string> = {
  quantity: "Quantity",
  duration: "Duration",
  count: "Count",
  score: "Score",
  event: "Event",
  yes_no: "Yes / no",
  time_interval: "Time interval",
};
const aggregationLabels: Record<Metric["aggregation"], string> = {
  sum: "Total",
  average: "Average",
  count: "Entry count",
  latest: "Latest",
  max: "Highest",
  streak: "Longest daily streak",
  percentage: "Yes / positive percentage",
};
const frequencyLabels = { daily: "day", weekly: "week", monthly: "month" };
const defaultMetric: MetricInput = {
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
const presets: (MetricInput & { emoji: string })[] = [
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
function number(value: number | null) {
  return value === null
    ? "—"
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(
        value,
      );
}
function dateLabel(value: string, includeYear = false) {
  if (/^\d{4}-\d{2}$/.test(value)) {
    const d = new Date(`${value}-01T12:00:00Z`);
    if (!Number.isFinite(d.getTime())) return value;
    return d.toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  const d = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return value;
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}
function seriesBucketLabel(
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
function defaultGroupingForRange(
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
function entryTime(value: string, timezone: string) {
  return new Date(value).toLocaleString(undefined, {
    timeZone: safeTimeZone(timezone),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
const scatterFormatters = new Map<string, Intl.DateTimeFormat>();
function getScatterFormatter(timezone: string) {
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
function formatScatterHour(value: number) {
  if (!Number.isFinite(value)) return "—";
  const totalMinutes = Math.max(0, Math.round(value * 60));
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

const CHART_ACCENT = "#2563EB";
const CHART_ACCENT_SOFT = "rgba(37, 99, 235, 0.36)";
const CHART_GRID_STROKE = "rgba(31, 30, 28, 0.08)";
const CHART_TICK_STYLE = { fontSize: 11, fill: "#78736A" };
const GROUPING_OPTIONS: { value: Metric["frequency"]; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

type TooltipPayloadItem = {
  value?: number | string | null;
  dataKey?: string | number;
  name?: string;
};

function TrackerChartTooltip({
  active,
  payload,
  label,
  unit,
  goal,
  isYesNo,
  isYesNoPercent,
  grouping,
  includeYear,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  unit: string;
  goal: number | null;
  isYesNo: boolean;
  isYesNoPercent: boolean;
  grouping: Metric["frequency"];
  includeYear: boolean;
}) {
  if (!active || !payload?.length) return null;
  const raw = payload[0]?.value;
  if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
    return null;
  }
  const numeric = Number(raw);
  const formattedLabel = label !== undefined
    ? seriesBucketLabel(String(label), grouping, includeYear)
    : "";
  const formattedValue = isYesNo && !isYesNoPercent
    ? numeric >= 1
      ? "Yes"
      : "No"
    : isYesNoPercent && (numeric === 0 || numeric === 100)
      ? numeric === 100
        ? "Yes · 100%"
        : "No · 0%"
      : `${number(numeric)}${unit ? ` ${unit}` : ""}`;
  const hasGoal = goal !== null && goal > 0;
  const goalMet = hasGoal && numeric >= goal;
  const delta = hasGoal ? goal - numeric : 0;
  const deltaText = hasGoal
    ? goalMet
      ? "Goal met ✓"
      : `-${number(delta)}${unit ? ` ${unit}` : ""}`
    : null;

  return (
    <div className="tk-chart-tooltip">
      {formattedLabel && <div className="tk-chart-tooltip-label">{formattedLabel}</div>}
      <div className="tk-chart-tooltip-row">
        <span className="tk-chart-tooltip-value">{formattedValue}</span>
        {deltaText && (
          <span
            className={`tk-chart-tooltip-pill ${goalMet ? "is-met" : "is-pending"}`}
          >
            {deltaText}
          </span>
        )}
      </div>
    </div>
  );
}

function TrackerSimpleTooltip({
  active,
  payload,
  label,
  mode,
  unit,
  isYesNo,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  mode: "scatter" | "distribution";
  unit: string;
  isYesNo: boolean;
}) {
  if (!active || !payload?.length) return null;
  if (mode === "scatter") {
    const hourItem = payload.find((p) => p.dataKey === "hour");
    const valItem = payload.find((p) => p.dataKey === "value");
    const hourNum = Number(hourItem?.value);
    const valNum = Number(valItem?.value);
    if (!Number.isFinite(valNum)) return null;
    return (
      <div className="tk-chart-tooltip">
        {Number.isFinite(hourNum) && (
          <div className="tk-chart-tooltip-label">{formatScatterHour(hourNum)}</div>
        )}
        <div className="tk-chart-tooltip-row">
          <span className="tk-chart-tooltip-value">
            {isYesNo ? (valNum ? "Yes" : "No") : `${number(valNum)}${unit ? ` ${unit}` : ""}`}
          </span>
        </div>
      </div>
    );
  }
  const count = Number(payload[0]?.value);
  if (!Number.isFinite(count)) return null;
  return (
    <div className="tk-chart-tooltip">
      {label !== undefined && (
        <div className="tk-chart-tooltip-label">{String(label)}</div>
      )}
      <div className="tk-chart-tooltip-row">
        <span className="tk-chart-tooltip-value">
          {number(count)} {count === 1 ? "entry" : "entries"}
        </span>
      </div>
    </div>
  );
}

export function TrackerPanel({
  metrics = [],
  entries = [],
  tasks = [],
  timezone,
  now = new Date(),
  openNewTrigger = 0,
  onAskAi,
  onChange,
}: {
  metrics: Metric[];
  entries: MetricEntry[];
  tasks?: Task[];
  timezone: string;
  now?: Date;
  openNewTrigger?: number;
  onAskAi?: (prompt: string) => void;
  onChange: (message: string) => void | Promise<void>;
}) {
  const today = useMemo(() => dayKey(now, timezone), [now, timezone]);
  const statsDate = useMemo(() => {
    const iso = today ? fromZonedInput(`${today}T12:00`, timezone) : null;
    return iso ? new Date(iso) : new Date(0);
  }, [today, timezone]);
  const [period, setPeriod] = useState<TrackerRange>(loadSavedPeriod);
  const [anchor, setAnchor] = useState(today);
  const [customStart, setCustomStart] = useState(shiftDay(today, -29));
  const [customEnd, setCustomEnd] = useState(today);
  const [selectedId, setSelectedId] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailClosing, setDetailClosing] = useState(false);
  const detailCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showGoalsInfo, setShowGoalsInfo] = useState(false);
  useEffect(() => {
    return () => {
      if (detailCloseTimer.current) clearTimeout(detailCloseTimer.current);
    };
  }, []);
  function closeDetail() {
    if (detailClosing) return;
    setDetailClosing(true);
    if (detailCloseTimer.current) clearTimeout(detailCloseTimer.current);
    detailCloseTimer.current = setTimeout(() => {
      detailCloseTimer.current = null;
      setDetailClosing(false);
      setDetailOpen(false);
    }, MOTION_DURATION.exit);
  }
  const [editor, setEditor] = useState<{
    metric: Metric | null;
    preset?: MetricInput;
  } | null>(null);
  const lastOpenNewTriggerRef = useRef(0);
  useEffect(() => {
    if (openNewTrigger > 0 && openNewTrigger !== lastOpenNewTriggerRef.current) {
      lastOpenNewTriggerRef.current = openNewTrigger;
      setEditor({ metric: null });
    }
  }, [openNewTrigger]);
  const [entryEditor, setEntryEditor] = useState<{
    metric: Metric;
    entry: MetricEntry | null;
  } | null>(null);
  const [chart, setChart] = useState("line");
  const areaGradId = `tk-area-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [grouping, setGrouping] = useState<Metric["frequency"]>(() =>
    period === "year" ? "monthly" : "daily",
  );
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  async function togglePin(m: Metric) {
    if (pinBusyId) return;
    setPinBusyId(m.id);
    const nextPinned = !isMetricPinned(m);
    try {
      await api(`metrics/${m.id}`, "PATCH", { pinned: nextPinned });
      await onChange(nextPinned ? "Pinned to Today" : "Unpinned from Today");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPinBusyId(null);
    }
  }
  const range = useMemo(
    () => trackingRange(period, anchor, { start: customStart, end: customEnd }),
    [period, anchor, customStart, customEnd],
  );
  const showYear =
    period === "year" ||
    range.start.slice(0, 4) !== range.end.slice(0, 4) ||
    range.start.slice(0, 4) !== today.slice(0, 4);
  const isFutureRange = range.start > today;
  const filteredEntries = entries;
  const visible = metrics;
  const selected = visible.find((m) => m.id === selectedId) || visible[0];
  const statsByMetric = useMemo(
    () =>
      new Map(
        metrics.map((m) => [
          m.id,
          metricStats(m, filteredEntries, range, timezone, statsDate),
        ]),
      ),
    [metrics, filteredEntries, range, timezone, statsDate],
  );
  const selectedStats = selected ? statsByMetric.get(selected.id)! : null;
  const series = useMemo(
    () =>
      selected
        ? metricSeries(selected, filteredEntries, range, timezone, grouping)
        : [],
    [selected, filteredEntries, range, timezone, grouping],
  );
  const dailySeries = useMemo(
    () =>
      selected
        ? metricSeries(selected, filteredEntries, range, timezone)
        : [],
    [selected, filteredEntries, range, timezone],
  );
  const selectedEntries = useMemo(
    () =>
      selected
        ? entriesInRange(
            normalizeMetricEntries(selected, filteredEntries),
            range,
            timezone,
          ).sort(
            (a, b) =>
              Date.parse(entryTimestamp(b)) - Date.parse(entryTimestamp(a)),
          )
        : [],
    [selected, filteredEntries, range, timezone],
  );
  const maxValue = Math.max(1, ...dailySeries.map((p) => p.value || 0));
  const chartUnit = selected ? metricUnit(selected) : "";
  const isYesNo = selected?.type === "yes_no";
  const isYesNoPercent = Boolean(isYesNo && selected?.aggregation === "percentage");
  const isYesNoBinary = Boolean(
    isYesNo &&
      selected?.aggregation !== "percentage" &&
      selected?.aggregation !== "sum" &&
      selected?.aggregation !== "count",
  );
  const chartGoal = useMemo(() => {
    if (!selected || selected.goal === null || selected.goal <= 0) return null;
    const additive =
      selected.aggregation === "sum" || selected.aggregation === "count";
    if (!additive || grouping === selected.frequency) return selected.goal;
    return null;
  }, [selected, grouping]);
  const chartYDomain = useMemo<[number, number]>(() => {
    if (isYesNoPercent) return [0, 108];
    if (isYesNoBinary) return [0, 1.15];
    const dataMax = series.reduce(
      (max, p) => (p.value !== null && p.value > max ? p.value : max),
      0,
    );
    const upper = Math.max(dataMax, chartGoal ?? 0);
    return [0, upper > 0 ? upper * 1.15 : 1];
  }, [series, chartGoal, isYesNoPercent, isYesNoBinary]);
  const chartYTicks = isYesNoPercent
    ? [0, 100]
    : isYesNoBinary
      ? [0, 1]
      : undefined;
  const chartYTickFormatter = (v: number) => {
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
  };
  const goalLabelText =
    chartGoal !== null
      ? isYesNoPercent && chartGoal === 100
        ? "Goal: Yes"
        : `Goal: ${number(chartGoal)}${chartUnit ? ` ${chartUnit}` : ""}`
      : "";
  const heatmapMonths = useMemo(() => {
    const groups: {
      month: string;
      pad: number;
      days: typeof dailySeries;
    }[] = [];
    for (const point of dailySeries) {
      const month = point.date.slice(0, 7);
      let group = groups[groups.length - 1];
      if (!group || group.month !== month) {
        const pad =
          (new Date(`${point.date}T12:00:00Z`).getUTCDay() + 6) % 7;
        group = { month, pad, days: [] };
        groups.push(group);
      }
      group.days.push(point);
    }
    return groups;
  }, [dailySeries]);
  const scatterData = useMemo(() => {
    const formatter = getScatterFormatter(timezone);
    return selectedEntries.map((e) => {
      const date = new Date(entryTimestamp(e));
      if (!Number.isFinite(date.getTime())) {
        return { hour: 0, value: e.value };
      }
      const parts = formatter.formatToParts(date);
      const hourPart = Number(
        parts.find((p) => p.type === "hour")?.value || 0,
      );
      const minutePart = Number(
        parts.find((p) => p.type === "minute")?.value || 0,
      );
      return {
        hour: hourPart + minutePart / 60,
        value: e.value,
      };
    });
  }, [selectedEntries, timezone]);
  const distribution = useMemo(() => {
    if (!selectedEntries.length) return [];
    const values = selectedEntries.map((e) => e.value),
      low = Math.min(...values),
      high = Math.max(...values);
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
  }, [selectedEntries]);
  function move(direction: number) {
    const d = new Date(`${anchor}T12:00:00Z`);
    if (period === "month") {
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + direction);
      setAnchor(d.toISOString().slice(0, 10));
    } else if (period === "year") {
      d.setUTCMonth(0, 1);
      d.setUTCFullYear(d.getUTCFullYear() + direction);
      setAnchor(d.toISOString().slice(0, 10));
    } else setAnchor(shiftDay(anchor, direction * (period === "week" ? 7 : 1)));
  }
  function selectPeriod(next: TrackerRange) {
    setPeriod(next);
    try {
      window.localStorage.setItem(PERIOD_STORAGE_KEY, next);
    } catch {
      // Ignore storage restriction.
    }
    const nextRange = trackingRange(next, anchor, {
      start: customStart,
      end: customEnd,
    });
    setGrouping(defaultGroupingForRange(next, daysInRange(nextRange).length));
  }
  function updateCustomStart(value: string) {
    if (!value) return;
    setCustomStart(value);
    const nextEnd = value > customEnd ? value : customEnd;
    if (value > customEnd) setCustomEnd(value);
    setGrouping(
      defaultGroupingForRange("custom", daysInRange({ start: value, end: nextEnd }).length),
    );
  }
  function updateCustomEnd(value: string) {
    if (!value) return;
    setCustomEnd(value);
    const nextStart = value < customStart ? value : customStart;
    if (value < customStart) setCustomStart(value);
    setGrouping(
      defaultGroupingForRange("custom", daysInRange({ start: nextStart, end: value }).length),
    );
  }
  const reachedCount = visible.filter(
    (m) => statsByMetric.get(m.id)?.goalMet,
  ).length;
  const ringRatio = visible.length ? reachedCount / visible.length : 0;
  const ringCircumference = 47.12;
  const ringOffset = ringCircumference * (1 - ringRatio);
  const totalEntries = visible.reduce(
    (sum, m) => sum + (statsByMetric.get(m.id)?.count || 0),
    0,
  );
  const insights = useMemo(
    () => computeTrackerInsights(metrics, entries, tasks, timezone, now),
    [metrics, entries, tasks, timezone, now],
  );
  return (
    <section className="tracker-panel" aria-label="Trackers">
      <div className="tracker-fixed-top shrink-0">
        <div className="tracker-heading">
          <h2>Trackers</h2>
          <button
            type="button"
            className="tk-new-btn"
            onClick={() => setEditor({ metric: null })}
          >
            <Plus size={15} strokeWidth={2.3} />
            New tracker
          </button>
        </div>
        <div className="tracker-controls">
          <div className="tk-segmented" role="tablist" aria-label="Time period">
            <div
              className="tk-segmented-thumb"
              aria-hidden="true"
              style={{
                width: `calc((100% - 6px) / ${PERIODS.length})`,
                transform: `translateX(${PERIODS.indexOf(period) * 100}%)`,
              }}
            />
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                className="tk-seg-btn"
                aria-selected={period === p}
                onClick={() => selectPeriod(p)}
              >
                {p[0].toUpperCase() + p.slice(1)}
              </button>
            ))}
          </div>
          {period === "custom" ? (
            <div className="tk-custom-range">
              <label className="tk-custom-field">
                <span>Start date</span>
                <input
                  aria-label="Start date"
                  type="date"
                  value={customStart}
                  max={customEnd}
                  onChange={(e) => updateCustomStart(e.target.value)}
                />
              </label>
              <label className="tk-custom-field">
                <span>End date</span>
                <input
                  aria-label="End date"
                  type="date"
                  value={customEnd}
                  min={customStart}
                  onChange={(e) => updateCustomEnd(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="date-bar">
              <button
                type="button"
                className="date-nav-btn"
                aria-label="Previous period"
                onClick={() => move(-1)}
              >
                <ChevronLeft size={17} />
              </button>
              <label className="date-picker-wrap">
                <span className="date-trigger-btn">
                  <span
                    key={`${period}-${range.start}-${range.end}`}
                    className="tabular tk-date-swap"
                  >
                    {dateLabel(range.start, showYear)}
                    {range.start !== range.end &&
                      ` – ${dateLabel(range.end, showYear)}`}
                  </span>
                  <CalendarDays size={15} />
                </span>
                <input
                  aria-label="Date in selected period"
                  className="native-date-overlay"
                  type="date"
                  value={anchor}
                  onChange={(e) => e.target.value && setAnchor(e.target.value)}
                />
              </label>
              {anchor !== today && (
                <button
                  type="button"
                  className="today-chip"
                  onClick={() => setAnchor(today)}
                >
                  Today
                </button>
              )}
              <button
                type="button"
                className="date-nav-btn"
                aria-label="Next period"
                onClick={() => move(1)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          )}
        </div>
        {metrics.length > 0 && (
          <div className="tk-summary-bar" aria-live="polite">
            <div className="tk-summary-left">
              <svg
                className={`tk-summary-ring ${visible.length > 0 && reachedCount === visible.length ? "is-complete" : ""}`}
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  className="ring-track"
                  cx="10"
                  cy="10"
                  r="7.5"
                  strokeWidth="2.5"
                />
                <circle
                  className="ring-fill"
                  cx="10"
                  cy="10"
                  r="7.5"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <span className="tabular tabular-nums">
                {isFutureRange ? (
                  "Upcoming range · no elapsed days yet"
                ) : (
                  <>
                    <strong>
                      <AnimatedNumber value={reachedCount} decimals={0} />
                    </strong>{" "}
                    of <strong>{visible.length}</strong> targets reached
                  </>
                )}
              </span>
            </div>
            <span className="tabular tabular-nums">
              <strong>
                <AnimatedNumber value={totalEntries} decimals={0} />
              </strong>{" "}
              entries
            </span>
          </div>
        )}
      </div>
      {!metrics.length ? (
        <div className="tracker-scroll-body">
          <div className="tracker-welcome">
            <span className="tracker-welcome-icon">
              <Activity size={30} />
            </span>
            <h3>What would you like to track?</h3>
            <p>
              Start with an idea below, or create your own. Every tracker can have
              its own units, schedule, and goal.
            </p>
            <div className="tracker-presets">
              {presets.map((p, idx) => (
                <button
                  key={p.title}
                  className="tk-preset-stagger"
                  style={staggerStyle(idx)}
                  onClick={() => {
                    setEditor({ metric: null, preset: p });
                  }}
                >
                  <span>{p.emoji}</span>
                  {p.title}
                  <Plus size={14} />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="tracker-scroll-body">
            {metrics.length > 0 && (
              <div className="tk-insights-strip" aria-label="Tracker insights">
                <div className="tk-insights-list">
                  {insights.length > 0 ? (
                    insights.map((item) => (
                      <div key={item.id} className="tk-insight-item">
                        <span
                          className={`tk-insight-dot is-${item.tone}`}
                          aria-hidden="true"
                        />
                        <span className="tk-insight-text tabular">
                          {item.text}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="tk-insight-item">
                      <span
                        className="tk-insight-dot is-neutral"
                        aria-hidden="true"
                      />
                      <span className="tk-insight-text">
                        Log a few days to unlock live trends
                      </span>
                    </div>
                  )}
                </div>
                {onAskAi && (
                  <button
                    type="button"
                    className="tk-ask-ai-pill"
                    onClick={() => {
                      haptic("light");
                      onAskAi(
                        buildTrendsPrompt(metrics, entries, tasks, timezone, now),
                      );
                    }}
                  >
                    <Sparkles size={13} strokeWidth={2.2} aria-hidden="true" />
                    <span>Ask AI</span>
                  </button>
                )}
              </div>
            )}
            <div className="tk-card" role="list">
            {visible.map((m, rowIdx) => {
              const s = statsByMetric.get(m.id)!;
              const usesPeriodGoal =
                m.frequency !== "daily" &&
                s.goalValue !== null &&
                s.goalValue !== s.value;
              const displayValue =
                m.aggregation === "streak"
                  ? s.value
                  : usesPeriodGoal
                    ? s.goalValue
                    : s.value;
              const pct =
                s.progress !== null
                  ? Math.min(100, Math.max(0, Math.round(s.progress)))
                  : (s.value ?? 0) > 0
                    ? 100
                    : 0;
              const goalMet = s.goalMet;
              const isProrated =
                s.isPartialPeriod &&
                s.fullTarget !== null &&
                s.target !== null &&
                s.fullTarget !== s.target;
              const periodStatus = isFutureRange
                ? "Upcoming"
                : isProrated
                  ? `Day ${s.elapsedDays}/${s.totalDays} · ${number(s.fullTarget)} ${metricUnit(m)} full`
                  : s.isPartialPeriod
                    ? m.aggregation === "streak" && s.totalPeriods > s.periods
                      ? `Day ${s.elapsedDays}/${s.totalDays} · ${s.totalPeriods} ${frequencyLabels[m.frequency]}s full`
                      : `Day ${s.elapsedDays}/${s.totalDays}`
                    : s.totalDays > 1 && s.target !== null
                      ? "Full period"
                      : "";
              const subtitle = [
                m.category || typeLabels[m.type],
                m.aggregation !== "sum" ? aggregationLabels[m.aggregation] : "",
                usesPeriodGoal
                  ? `${frequencyLabels[m.frequency]} goal`
                  : "",
                periodStatus,
              ]
                .filter(Boolean)
                .join(" · ");
              const isStreakSegmented =
                m.aggregation === "streak" && s.periods > 1;
              const metCount = Math.round((s.goalCompletion / 100) * s.periods);
              const segCount = Math.min(7, s.periods);
              const segFilled = Math.round((s.goalCompletion / 100) * segCount);
              return (
                <div
                  key={m.id}
                  role="listitem"
                  style={staggerStyle(rowIdx)}
                  className={`tk-row tk-row-stagger ${goalMet ? "is-reached" : ""} ${isMetricPinned(m) ? "is-featured" : ""} ${selected?.id === m.id && detailOpen ? "is-selected" : ""}`}
                >
                  <button
                    type="button"
                    className="tk-row-trigger"
                    onClick={() => {
                      setSelectedId(m.id);
                      setDetailOpen(true);
                    }}
                    aria-pressed={detailOpen && selected?.id === m.id}
                  >
                    <span className="tk-glyph" aria-hidden="true">
                      <TrackerIcon icon={m.icon} metric={m} size={16} />
                    </span>
                    <div className="tk-row-main">
                      <div className="tk-row-top">
                        <div className="tk-identity">
                          <h3 className="tk-name">
                            {m.title}
                            {isMetricPinned(m) && (
                              <Pin
                                size={11}
                                className="ledger-pin-icon"
                                aria-label="Pinned to Today"
                              />
                            )}
                          </h3>
                          {subtitle && (
                            <span className="tk-meta">{subtitle}</span>
                          )}
                        </div>
                        <div className="tk-value tabular tabular-nums">
                          {isStreakSegmented ? (
                            <>
                              <strong>
                                <AnimatedNumber value={metCount} decimals={0} />
                              </strong>
                              <span> / {s.periods} {frequencyLabels[m.frequency]}s</span>
                            </>
                          ) : (
                            <>
                              <strong>
                                <AnimatedNumber value={displayValue} />
                              </strong>
                              <span>
                                {s.target !== null ? (
                                  <>
                                    {" / "}
                                    <AnimatedNumber value={s.target} />
                                  </>
                                ) : (
                                  ""
                                )}{" "}
                                {metricUnit(m)}
                              </span>
                            </>
                          )}
                          {isProrated && (
                            <span className="tk-value-note">to date</span>
                          )}
                        </div>
                      </div>
                      {isStreakSegmented ? (
                        <div
                          className="tk-streak-track"
                          style={{
                            gridTemplateColumns: `repeat(${segCount}, 1fr)`,
                          }}
                          role="progressbar"
                          aria-label={`${m.title} progress`}
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          {Array.from({ length: segCount }, (_, i) => (
                            <span
                              key={i}
                              className={`tk-streak-seg ${i < segFilled ? "is-filled" : ""}`}
                            />
                          ))}
                        </div>
                      ) : (
                        <div
                          className="tk-progress-track"
                          role="progressbar"
                          aria-label={`${m.title} progress`}
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="tk-progress-fill"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="tk-btn-log"
                    aria-label={`Log ${m.title}`}
                    onClick={() => setEntryEditor({ metric: m, entry: null })}
                  >
                    <Plus size={17} strokeWidth={2.1} />
                  </button>
                </div>
              );
            })}
            </div>
          </div>
          {detailOpen && selected && selectedStats && typeof document !== "undefined" && createPortal(
            <div
              className={`detail-sheet is-open ${detailClosing ? "is-closing" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-label={`${selected.title} details`}
              onClick={(e) => {
                if (e.target === e.currentTarget) closeDetail();
              }}
            >
              <div className={`detail-sheet-frame ${detailClosing ? "is-closing" : ""}`}>
                <div className="detail-topbar">
                  <button
                    type="button"
                    className="back-btn"
                    onClick={closeDetail}
                  >
                    <ChevronLeft size={18} />
                    <span>Trackers</span>
                  </button>
                  <div className="detail-topbar-actions">
                    <button
                      type="button"
                      className={`detail-pin-btn ${isMetricPinned(selected) ? "is-pinned" : ""}`}
                      aria-pressed={isMetricPinned(selected)}
                      aria-label={
                        isMetricPinned(selected)
                          ? "Unpin from Today"
                          : "Pin to Today"
                      }
                      disabled={pinBusyId === selected.id}
                      onClick={() => void togglePin(selected)}
                    >
                      <Pin size={14} />
                      <span>
                        {isMetricPinned(selected) ? "Pinned" : "Today"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setEditor({ metric: selected })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() =>
                        setEntryEditor({ metric: selected, entry: null })
                      }
                    >
                      <Plus size={14} />
                      <span>Log</span>
                    </button>
                  </div>
                </div>

                <div className="detail-scroll-body">
                  <div className="detail-hero">
                    <div className="detail-hero-meta">
                      <span>{selected.category || typeLabels[selected.type]}</span>
                      <span>·</span>
                      <span>{aggregationLabels[selected.aggregation]}</span>
                      <span>·</span>
                      <span>
                        {dateLabel(range.start, showYear)}
                        {range.start !== range.end &&
                          ` – ${dateLabel(range.end, showYear)}`}
                      </span>
                    </div>
                    <div className="detail-hero-row">
                      <div className="detail-hero-title-wrap">
                        <span className="detail-hero-icon" aria-hidden="true">
                          <TrackerIcon icon={selected.icon} metric={selected} size={18} />
                        </span>
                        <h3 className="detail-hero-title">{selected.title}</h3>
                      </div>
                      <div className="detail-hero-stat">
                        <span className="detail-hero-val">
                          <AnimatedNumber value={selectedStats.value} />
                        </span>
                        <span className="detail-hero-unit">
                          {metricUnit(selected)}
                        </span>
                      </div>
                    </div>
                    <div className="detail-hero-sub">
                      <span>
                        {isFutureRange
                          ? "Upcoming range — no elapsed days yet"
                          : selectedStats.target !== null
                            ? selected.aggregation === "streak" &&
                              selectedStats.periods > 1
                              ? selectedStats.isPartialPeriod
                                ? `To date (${selectedStats.periods} of ${selectedStats.totalPeriods} ${frequencyLabels[selected.frequency]}s): ${number(selectedStats.goalCompletion)}%`
                                : `Completed (${selectedStats.periods} ${frequencyLabels[selected.frequency]}s): ${number(selectedStats.goalCompletion)}%`
                              : selectedStats.isPartialPeriod &&
                                  selectedStats.fullTarget !== null &&
                                  selectedStats.fullTarget !== selectedStats.target
                                ? `To date (day ${selectedStats.elapsedDays} of ${selectedStats.totalDays}): ${number(selectedStats.goalValue ?? 0)} / ${number(selectedStats.target)} ${metricUnit(selected)}`
                                : selectedStats.isPartialPeriod
                                  ? `In progress (day ${selectedStats.elapsedDays} of ${selectedStats.totalDays}): ${number(selectedStats.goalValue ?? 0)} / ${number(selectedStats.target)} ${metricUnit(selected)}`
                                  : `${selectedStats.totalDays > 1 ? "Period target" : "Day target"}: ${number(selectedStats.goalValue ?? 0)} / ${number(selectedStats.target)} ${metricUnit(selected)}`
                            : "No period target"}
                      </span>
                      <span>
                        {selectedStats.fullTarget !== null &&
                        selectedStats.totalDays > 1 &&
                        (isFutureRange ||
                          (selectedStats.isPartialPeriod &&
                            selectedStats.fullTarget !== selectedStats.target))
                          ? `Full period: ${number(selectedStats.fullTarget)} ${metricUnit(selected)} · ${selected.frequency[0].toUpperCase() + selected.frequency.slice(1)} goal: ${number(selected.goal ?? 0)} ${metricUnit(selected)}`
                          : selected.goal !== null
                            ? `${selected.frequency[0].toUpperCase() + selected.frequency.slice(1)} goal: ${number(selected.goal)} ${metricUnit(selected)}`
                            : "No goal set"}
                      </span>
                    </div>
                  </div>

                  <div className="section-card">
                    <p className="eyebrow">THE BIGGER PICTURE</p>
                    <div className="kpi-grid">
                      <div
                        className={`kpi-tile ${selectedStats.streak > 0 ? "is-streak-active" : ""}`}
                      >
                        <div className="kpi-value">
                          <Flame size={15} className="kpi-streak-icon" />
                          <AnimatedNumber value={selectedStats.streak} decimals={0} />
                        </div>
                        <div className="kpi-label">
                          {frequencyLabels[selected.frequency]} streak
                        </div>
                      </div>
                      <div className="kpi-tile">
                        <div className="kpi-value">
                          <AnimatedNumber value={selectedStats.consistency} decimals={0} />%
                        </div>
                        <div className="kpi-label">periods logged</div>
                      </div>
                      <div className="kpi-tile">
                        <div className="kpi-value">
                          {selected.goal !== null ? (
                            <>
                              <AnimatedNumber
                                value={selectedStats.goalCompletion}
                                decimals={0}
                              />
                              %
                            </>
                          ) : (
                            "—"
                          )}
                        </div>
                        <div className="kpi-label">periods meeting goal</div>
                      </div>
                      <div className="kpi-tile">
                        <div className="kpi-value">
                          <AnimatedNumber
                            value={
                              selectedStats.dailyAverage !== null &&
                              selectedStats.elapsedDays > 1 &&
                              selectedStats.elapsedDays < 7
                                ? selectedStats.dailyAverage
                                : selectedStats.weeklyAverage !== null &&
                                    selectedStats.elapsedDays >= 7
                                  ? selectedStats.weeklyAverage
                                  : selectedStats.value
                            }
                          />
                        </div>
                        <div className="kpi-label">
                          {metricUnit(selected)}{" "}
                          {selectedStats.elapsedDays === 1
                            ? range.start === today
                              ? "today"
                              : "/ day"
                            : selectedStats.dailyAverage !== null &&
                                selectedStats.elapsedDays > 1 &&
                                selectedStats.elapsedDays < 7
                              ? "/ day avg"
                              : selectedStats.weeklyAverage !== null &&
                                  selectedStats.elapsedDays >= 7
                                ? "/ week avg"
                                : "/ period"}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="section-card">
                    <div className="chart-controls">
                      <label className="sr-only" htmlFor="tracker-chart">
                        Visualization
                      </label>
                      <SheetSelect
                        id="tracker-chart"
                        className="select-pill"
                        title="Visualization"
                        aria-label="Visualization"
                        value={chart}
                        onChange={setChart}
                        options={[
                          { value: "line", label: "Line chart" },
                          { value: "bar", label: "Bar chart" },
                          { value: "heatmap", label: "Calendar heatmap" },
                          { value: "timeline", label: "Timeline" },
                          { value: "scatter", label: "Time of day" },
                          { value: "distribution", label: "Distribution" },
                        ]}
                      />
                      {["line", "bar"].includes(chart) && (
                        <div
                          className="chart-granularity-pills"
                          role="group"
                          aria-label="Chart grouping"
                        >
                          {GROUPING_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={grouping === opt.value}
                              className={`chart-granularity-btn ${grouping === opt.value ? "is-active" : ""}`}
                              onClick={() => {
                                if (grouping !== opt.value) {
                                  haptic("light");
                                  setGrouping(opt.value);
                                }
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="chart-sub-row">
                      <span className="chart-meta">
                        {metricUnit(selected)} · {timezone}
                      </span>
                      <button
                        type="button"
                        className="info-toggle"
                        aria-expanded={showGoalsInfo}
                        onClick={() => setShowGoalsInfo((v) => !v)}
                      >
                        <Info size={13} />
                        <span>How goals work</span>
                      </button>
                    </div>
                    {showGoalsInfo && (
                      <div className="methodology-note">
                        {selected.frequency[0].toUpperCase() +
                          selected.frequency.slice(1)}{" "}
                        goal
                        {selected.goal !== null
                          ? `: at least ${number(selected.goal)} ${metricUnit(selected)}`
                          : " not set"}
                        . Active multi-day ranges prorate additive daily goals
                        to elapsed days so far (labeled &ldquo;to date&rdquo;)
                        while also showing the full-period target. Completed
                        periods always compare against the full period.{" "}
                        {selected.aggregation === "percentage" &&
                          "Percentage counts positive entries out of all logged entries."}
                      </div>
                    )}
              {!selectedEntries.length ? (
                <p className="tracker-no-data">
                  No entries in this period. Log a measurement or choose another
                  date.
                </p>
              ) : chart === "heatmap" ? (
                <>
                  <div
                    className="tracker-heatmap-months"
                    role="img"
                    aria-label="Daily activity heatmap"
                  >
                    {heatmapMonths.map((group) => (
                      <div className="tracker-heatmap-month" key={group.month}>
                        {heatmapMonths.length > 1 && (
                          <div className="tracker-heatmap-month-title">
                            {dateLabel(group.month)}
                          </div>
                        )}
                        <div className="tracker-heatmap">
                          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                            (day) => (
                              <span className="tracker-weekday" key={day}>
                                {day}
                              </span>
                            ),
                          )}
                          {Array.from({ length: group.pad }, (_, i) => (
                            <span aria-hidden="true" key={`pad-${i}`} />
                          ))}
                          {group.days.map((p) => (
                            <div
                              key={p.date}
                              title={`${dateLabel(p.date, showYear)}: ${number(p.value)} ${metricUnit(selected)}`}
                              style={{
                                background:
                                  p.value === null
                                    ? "#eff1f5"
                                    : `rgba(78, 102, 224, ${0.18 + (Math.max(0, p.value) / maxValue) * 0.82})`,
                              }}
                            >
                              <span>{Number(p.date.slice(-2))}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="tracker-chart-note">
                    Each square is a day. Darker squares indicate higher values;
                    gray means no entry.
                  </p>
                </>
              ) : chart === "timeline" ? (
                <div className="tracker-timeline">
                  {selectedEntries.map((e) => (
                    <button
                      key={e.id}
                      onClick={() =>
                        setEntryEditor({ metric: selected, entry: e })
                      }
                    >
                      <span className="tracker-timeline-dot" />
                      <time>{entryTime(entryTimestamp(e), timezone)}</time>
                      {e.end_at && (
                        <small>
                          Started {entryTime(e.recorded_at, timezone)}
                        </small>
                      )}
                      <strong>
                        {selected.type === "yes_no"
                          ? e.value
                            ? "Yes"
                            : "No"
                          : `${number(e.value)} ${selected.unit}`}
                      </strong>
                      {e.notes && <small>{e.notes}</small>}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="tracker-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    {chart === "line" ? (
                      <AreaChart
                        data={series}
                        margin={{ top: 12, right: 10, left: 0, bottom: 2 }}
                      >
                        <defs>
                          <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={CHART_ACCENT} stopOpacity={0.24} />
                            <stop offset="100%" stopColor={CHART_ACCENT} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          stroke={CHART_GRID_STROKE}
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="date"
                          tickFormatter={(v) =>
                            seriesBucketLabel(String(v), grouping, showYear)
                          }
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                          minTickGap={28}
                        />
                        <YAxis
                          width={46}
                          domain={chartYDomain}
                          ticks={chartYTicks}
                          tickFormatter={chartYTickFormatter}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                        />
                        {chartGoal !== null && (
                          <ReferenceLine
                            y={chartGoal}
                            stroke="rgba(31, 30, 28, 0.34)"
                            strokeDasharray="4 4"
                            label={{
                              value: goalLabelText,
                              position: "insideTopRight",
                              fill: "#78736A",
                              fontSize: 10.5,
                              fontWeight: 600,
                            }}
                          />
                        )}
                        <Tooltip
                          cursor={{
                            stroke: "rgba(31, 30, 28, 0.22)",
                            strokeWidth: 1,
                            strokeDasharray: "3 3",
                          }}
                          content={
                            <TrackerChartTooltip
                              unit={chartUnit}
                              goal={chartGoal}
                              isYesNo={Boolean(isYesNo)}
                              isYesNoPercent={isYesNoPercent}
                              grouping={grouping}
                              includeYear={showYear}
                            />
                          }
                        />
                        <Area
                          dataKey="value"
                          name={selected.title}
                          type="monotone"
                          stroke={CHART_ACCENT}
                          strokeWidth={2.5}
                          fill={`url(#${areaGradId})`}
                          dot={{
                            r: 4,
                            fill: CHART_ACCENT,
                            stroke: "#FAF8F3",
                            strokeWidth: 2,
                          }}
                          activeDot={{
                            r: 6.5,
                            fill: CHART_ACCENT,
                            stroke: "#FAF8F3",
                            strokeWidth: 2.5,
                            style: {
                              filter: "drop-shadow(0 0 6px rgba(37, 99, 235, 0.45))",
                            },
                          }}
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    ) : chart === "bar" ? (
                      <BarChart
                        data={series}
                        margin={{ top: 12, right: 10, left: 0, bottom: 2 }}
                      >
                        <CartesianGrid
                          stroke={CHART_GRID_STROKE}
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="date"
                          tickFormatter={(v) =>
                            seriesBucketLabel(String(v), grouping, showYear)
                          }
                          tick={CHART_TICK_STYLE}
                          minTickGap={28}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          width={46}
                          domain={chartYDomain}
                          ticks={chartYTicks}
                          tickFormatter={chartYTickFormatter}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                        />
                        {chartGoal !== null && (
                          <ReferenceLine
                            y={chartGoal}
                            stroke="rgba(31, 30, 28, 0.34)"
                            strokeDasharray="4 4"
                            label={{
                              value: goalLabelText,
                              position: "insideTopRight",
                              fill: "#78736A",
                              fontSize: 10.5,
                              fontWeight: 600,
                            }}
                          />
                        )}
                        <Tooltip
                          cursor={{ fill: "rgba(31, 30, 28, 0.05)" }}
                          content={
                            <TrackerChartTooltip
                              unit={chartUnit}
                              goal={chartGoal}
                              isYesNo={Boolean(isYesNo)}
                              isYesNoPercent={isYesNoPercent}
                              grouping={grouping}
                              includeYear={showYear}
                            />
                          }
                        />
                        <Bar
                          dataKey="value"
                          radius={[8, 8, 2, 2]}
                          maxBarSize={32}
                          isAnimationActive={false}
                        >
                          {series.map((point) => {
                            const met =
                              chartGoal === null ||
                              (point.value !== null && point.value >= chartGoal);
                            return (
                              <Cell
                                key={point.date}
                                fill={met ? CHART_ACCENT : CHART_ACCENT_SOFT}
                              />
                            );
                          })}
                        </Bar>
                      </BarChart>
                    ) : chart === "scatter" ? (
                      <ScatterChart margin={{ top: 12, right: 10, left: 0, bottom: 2 }}>
                        <CartesianGrid
                          stroke={CHART_GRID_STROKE}
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="hour"
                          type="number"
                          domain={[0, 24]}
                          name="Hour of day"
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) => `${v}:00`}
                        />
                        <YAxis
                          dataKey="value"
                          type="number"
                          name={selected.unit || "Value"}
                          width={46}
                          ticks={chartYTicks}
                          tickFormatter={chartYTickFormatter}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{
                            stroke: "rgba(31, 30, 28, 0.22)",
                            strokeDasharray: "3 3",
                          }}
                          content={
                            <TrackerSimpleTooltip
                              mode="scatter"
                              unit={chartUnit}
                              isYesNo={Boolean(isYesNo)}
                            />
                          }
                        />
                        <Scatter
                          data={scatterData}
                          fill={CHART_ACCENT}
                          isAnimationActive={false}
                        />
                      </ScatterChart>
                    ) : (
                      <BarChart
                        data={distribution}
                        margin={{ top: 12, right: 10, left: 0, bottom: 2 }}
                      >
                        <CartesianGrid
                          stroke={CHART_GRID_STROKE}
                          strokeDasharray="3 3"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="name"
                          tick={{ fontSize: 10.5, fill: "#78736A" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          width={34}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: "rgba(31, 30, 28, 0.05)" }}
                          content={
                            <TrackerSimpleTooltip
                              mode="distribution"
                              unit={chartUnit}
                              isYesNo={Boolean(isYesNo)}
                            />
                          }
                        />
                        <Bar
                          dataKey="count"
                          name="Entries"
                          fill={CHART_ACCENT}
                          radius={[8, 8, 2, 2]}
                          maxBarSize={32}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
                  </div>

                  {chart !== "timeline" && (
                    <div className="section-card">
                      <div className="entries-header">
                        <h4 className="entries-title">Entries</h4>
                        <span className="entries-count">
                          {selectedEntries.length} in this period
                        </span>
                      </div>
                      {selectedEntries.length > 0 ? (
                        <div>
                          {selectedEntries.slice(0, 50).map((e) => (
                            <div className="entry-row" key={e.id}>
                              <div style={{ minWidth: 0 }}>
                                <div className="entry-time">
                                  {entryTime(entryTimestamp(e), timezone)}
                                </div>
                                {(e.notes || e.end_at) && (
                                  <div className="entry-note">
                                    {e.notes ||
                                      `Started ${entryTime(e.recorded_at, timezone)}`}
                                  </div>
                                )}
                              </div>
                              <div className="entry-right">
                                <span className="entry-val">
                                  {selected.type === "yes_no"
                                    ? e.value
                                      ? "Yes"
                                      : "No"
                                    : `${number(e.value)} ${selected.unit}`}
                                </span>
                                <button
                                  type="button"
                                  className="entry-edit-btn"
                                  aria-label="Edit entry"
                                  onClick={() =>
                                    setEntryEditor({
                                      metric: selected,
                                      entry: e,
                                    })
                                  }
                                >
                                  <Pencil size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                          {selectedEntries.length > 50 && (
                            <p className="tracker-chart-note">
                              Showing the latest 50 entries. Choose Timeline to
                              see all entries, or narrow the date range.
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="tracker-no-data">
                          No entries in this period yet.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )}
        </>
      )}
      {editor && (
        <MetricEditor
          key={editor.metric?.id || "new"}
          metric={
            metrics.find((m) => m.id === editor.metric?.id) || editor.metric
          }
          hasEntries={entries.some((e) => e.metric_id === editor.metric?.id)}
          preset={editor.preset}
          onClose={() => setEditor(null)}
          onSaved={onChange}
        />
      )}
      {entryEditor && (() => {
        const liveMetric =
          metrics.find((m) => m.id === entryEditor.metric.id) ||
          entryEditor.metric;
        const liveStats = statsByMetric.get(liveMetric.id);
        const latestEntry = normalizeMetricEntries(liveMetric, entries).sort(
          (a, b) =>
            Date.parse(entryTimestamp(b)) - Date.parse(entryTimestamp(a)),
        )[0];
        return (
          <EntryEditor
            key={`${liveMetric.id}-${entryEditor.entry?.id || "new"}`}
            metric={liveMetric}
            entry={entryEditor.entry}
            timezone={timezone}
            currentValue={
              liveMetric.frequency !== "daily"
                ? (liveStats?.goalValue ?? liveStats?.value ?? null)
                : (liveStats?.value ?? null)
            }
            targetValue={liveStats?.target ?? liveMetric.goal ?? null}
            lastValue={latestEntry ? latestEntry.value : null}
            onClose={() => setEntryEditor(null)}
            onSaved={onChange}
          />
        );
      })()}
    </section>
  );
}

function MetricEditor({
  metric,
  hasEntries,
  preset,
  onClose,
  onSaved,
}: {
  metric: Metric | null;
  hasEntries: boolean;
  preset?: MetricInput;
  onClose: () => void;
  onSaved: (message: string) => void | Promise<void>;
}) {
  const [form, setForm] = useState<MetricInput>(() => {
    const base = metric || preset || defaultMetric;
    return { ...base, icon: base.icon || "", pinned: isMetricPinned(base) };
  });
  const [goal, setGoal] = useState(form.goal === null ? "" : String(form.goal));
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const vp = useVisualViewport();
  const formDraft = useRef(form);
  const goalDraft = useRef(goal);
  const goalEdited = useRef(false);
  const committedUnit = useRef(form.unit);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [deleting, setDeleting] = useState(false),
    [closing, setClosing] = useState(false),
    [detailsOpen, setDetailsOpen] = useState(
      Boolean(metric?.category || metric?.tags || metric?.notes || preset?.category),
    );
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);
  function requestClose() {
    if (closing || busy) return;
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, MOTION_DURATION.exit);
  }
  function field<K extends keyof MetricInput>(key: K, value: MetricInput[K]) {
    const next = { ...formDraft.current, [key]: value };
    formDraft.current = next;
    setForm(next);
  }
  function configuration() {
    return {
      ...formDraft.current,
      goal: goalDraft.current.trim() === "" ? null : Number(goalDraft.current),
    };
  }
  function applyConfiguration(next: MetricInput) {
    const nextGoal = next.goal === null ? "" : String(next.goal);
    formDraft.current = next;
    goalDraft.current = nextGoal;
    committedUnit.current = next.unit;
    goalEdited.current = false;
    setForm(next);
    setGoal(nextGoal);
  }
  function configure(update: Partial<MetricInput>) {
    try {
      const current = resolveMetricUnitEdit(
        { ...configuration(), unit: committedUnit.current },
        formDraft.current.unit,
        hasEntries,
        goalEdited.current,
      );
      const next = resolveMetricUpdate(current, update, hasEntries).metric;
      applyConfiguration(next);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function commitUnit() {
    try {
      const next = resolveMetricUnitEdit(
        { ...configuration(), unit: committedUnit.current },
        formDraft.current.unit,
        hasEntries,
        goalEdited.current,
      );
      applyConfiguration(next);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = parseMetric(
        resolveMetricUnitEdit(
          { ...configuration(), unit: committedUnit.current },
          formDraft.current.unit,
          hasEntries,
          goalEdited.current,
        ),
      );
      await api(
        metric ? `metrics/${metric.id}` : "metrics",
        metric ? "PATCH" : "POST",
        payload,
      );
      applyConfiguration(payload);
      await onSaved(metric ? "Tracker updated" : "Tracker created");
      requestClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api(`metrics/${metric!.id}`, "DELETE");
      await onSaved("Tracker deleted");
      requestClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  if (typeof document === "undefined") return null;
  return (
    <>
      {createPortal(
        <div
          className={`ts-backdrop ${closing ? "is-closing" : ""}`}
          style={vp.style}
          data-kb-open={vp.keyboardOpen ? "true" : undefined}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ts-create-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) requestClose();
          }}
        >
          <div className={`ts-sheet ${closing ? "is-closing" : ""}`}>
            <div className="ts-handle-wrap" aria-hidden="true">
              <div className="ts-handle" />
            </div>
            <header className="ts-header">
              <div>
                <h2 className="ts-title" id="ts-create-title">
                  {metric ? "Edit tracker" : "Create a tracker"}
                </h2>
                <p className="ts-subtitle">One measurement, your own way.</p>
              </div>
              <button
                type="button"
                className="ts-close-btn"
                aria-label="Close"
                disabled={busy}
                onClick={requestClose}
              >
                <X size={16} strokeWidth={2.2} />
              </button>
            </header>

            <form id="ts-create-form" className="ts-body" onSubmit={save} noValidate>
              <div className="ts-field">
                <label className="ts-field-lbl" htmlFor="ts-tracker-name">
                  Name
                </label>
                <div className="ts-name-row">
                  <button
                    type="button"
                    className="ts-icon-trigger"
                    aria-label="Choose tracker icon"
                    aria-haspopup="dialog"
                    aria-expanded={iconPickerOpen}
                    title="Choose icon"
                    onClick={() => setIconPickerOpen(true)}
                  >
                    <TrackerIcon icon={form.icon} metric={form} size={20} />
                  </button>
                  <input
                    id="ts-tracker-name"
                    className="ts-input"
                    required
                    maxLength={240}
                    value={form.title}
                    onChange={(e) => field("title", e.target.value)}
                    placeholder="e.g. Water, weight, physics questions"
                  />
                </div>
              </div>

          <div className="ts-field">
            <span className="ts-field-lbl" id="ts-type-label">
              Measurement type
            </span>
            <div
              className="ts-type-grid"
              role="group"
              aria-labelledby="ts-type-label"
            >
              {METRIC_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="ts-type-pill"
                  aria-pressed={form.type === t}
                  onClick={() =>
                    configure(changeMetricType(configuration(), t))
                  }
                >
                  {typeLabels[t]}
                </button>
              ))}
            </div>
          </div>

          <div className="ts-field-row">
            <label className="ts-field">
              <span>Unit</span>
              <input
                className="ts-input"
                maxLength={40}
                value={form.unit}
                onChange={(e) => field("unit", e.target.value)}
                onBlur={commitUnit}
                placeholder={
                  form.type === "duration" || form.type === "time_interval"
                    ? "min, hours, sec"
                    : "ml, kg, pages…"
                }
              />
            </label>
            <label className="ts-field">
              <span>
                Goal{" "}
                <small className="ts-hint">
                  {metricUnit(form as Metric)
                    ? `${metricUnit(form as Metric)}/${frequencyLabels[form.frequency]}`
                    : "optional"}
                </small>
              </span>
              <input
                className="ts-input tabular"
                type="number"
                step="any"
                min="0.000001"
                value={goal}
                onChange={(e) => {
                  goalDraft.current = e.target.value;
                  goalEdited.current = true;
                  setGoal(e.target.value);
                }}
                placeholder="No goal"
              />
            </label>
          </div>

          <div className="ts-field-row">
            <div className="ts-field">
              <span>Goal frequency</span>
              <SheetSelect
                className="ts-select"
                title="Goal frequency"
                aria-label="Goal frequency"
                value={form.frequency}
                onChange={(val) =>
                  field("frequency", val as Metric["frequency"])
                }
                options={[
                  { value: "daily", label: "Daily" },
                  { value: "weekly", label: "Weekly" },
                  { value: "monthly", label: "Monthly" },
                ]}
              />
            </div>
            <div className="ts-field">
              <span>Combine entries with</span>
              <SheetSelect
                className="ts-select"
                title="Combine entries with"
                aria-label="Combine entries with"
                value={form.aggregation}
                onChange={(val) =>
                  configure({
                    aggregation: val as Metric["aggregation"],
                  })
                }
                options={AGGREGATIONS.map((a) => ({
                  value: a,
                  label: aggregationLabels[a],
                }))}
              />
            </div>
          </div>

          <div className="pin-toggle-row" style={{ marginTop: 12 }}>
            <div>
              <span className="pin-toggle-title">
                <Pin size={14} aria-hidden="true" />
                Pin to Today
              </span>
              <p className="pin-toggle-desc">
                Adds a shortcut on Today to open this logger.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(form.pinned)}
              aria-label="Pin to Today"
              className={`pin-switch ${form.pinned ? "is-on" : ""}`}
              onClick={() => field("pinned", !form.pinned)}
            >
              <span className="pin-switch-thumb" />
            </button>
          </div>

          <button
            type="button"
            className="ts-disclosure"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
          >
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>
              {detailsOpen
                ? "Hide category, tags & notes"
                : "Add category, tags & notes"}
            </span>
          </button>

          {detailsOpen && (
            <div className="ts-collapsible">
              <label className="ts-field">
                <span>Category / subject</span>
                <input
                  className="ts-input"
                  maxLength={120}
                  value={form.category}
                  onChange={(e) => field("category", e.target.value)}
                  placeholder="Health, study, finance…"
                />
              </label>
              <label className="ts-field">
                <span>
                  Tags <small className="ts-hint">comma separated</small>
                </span>
                <input
                  className="ts-input"
                  maxLength={500}
                  value={form.tags}
                  onChange={(e) => field("tags", e.target.value)}
                  placeholder="morning, exam prep"
                />
              </label>
              <label className="ts-field">
                <span>Notes</span>
                <textarea
                  className="ts-textarea"
                  rows={2}
                  maxLength={5000}
                  value={form.notes}
                  onChange={(e) => field("notes", e.target.value)}
                  placeholder="What this measures, or how you want to use it"
                />
              </label>
            </div>
          )}

          {form.type === "time_interval" && (
            <p className="ts-tz-note">
              Time intervals use min, hours, or seconds and log start &amp; end
              times.
            </p>
          )}
          {metric && hasEntries && (
            <p className="ts-tz-note">
              Existing entries keep their measurement type. Compatible physical
              units convert goals and history.
            </p>
          )}
          {error && (
            <p className="ts-error" role="alert">
              {error}
            </p>
          )}
          {deleting && (
            <p className="ts-error">
              This removes the tracker and all of its logged entries.
            </p>
          )}
        </form>

        <footer className="ts-footer">
          {metric && (
            <button
              type="button"
              className={`ts-btn-delete ${deleting ? "is-confirm" : ""}`}
              disabled={busy}
              onClick={() => (deleting ? remove() : setDeleting(true))}
            >
              <Trash2 size={15} />
              <span>{deleting ? "Confirm" : "Delete"}</span>
            </button>
          )}
          <button
            type="submit"
            form="ts-create-form"
            className="ts-btn-primary"
            disabled={busy}
          >
            {busy ? "Saving…" : metric ? "Save changes" : "Create tracker"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )}
      {iconPickerOpen && (
        <TrackerIconPicker
          value={form.icon || ""}
          onSelect={(nextIcon) => field("icon", nextIcon)}
          onClose={() => setIconPickerOpen(false)}
        />
      )}
    </>
  );
}
