"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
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
import { dayKey, fromZonedInput } from "@/lib/dates";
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
  computeTrackerInsights,
} from "@/lib/proactive-insights";
import type { Task } from "@/lib/types";
import { EntryEditor } from "./tracker-entry-editor";
import { AnimatedNumber } from "./animated-number";
import { TrackerIcon, TrackerIconPicker } from "./tracker-icon-picker";
import { useVisualViewport } from "@/lib/use-visual-viewport";
import { MOTION_DURATION, staggerStyle } from "@/lib/motion";
import { toast } from "sonner";
import {
  CHART_ACCENT,
  CHART_ACCENT_SOFT,
  CHART_DIST_X_TICK_STYLE,
  CHART_GRID_STROKE,
  CHART_MARGIN,
  CHART_TICK_STYLE,
  GROUPING_OPTIONS,
  PERIODS,
  PERIOD_STORAGE_KEY,
  aggregationLabels,
  buildDistribution,
  buildHeatmapMonths,
  buildScatterData,
  computeChartGoal,
  computeChartYDomain,
  dateLabel,
  defaultGroupingForRange,
  defaultMetric,
  entryTime,
  formatChartYTick,
  formatGoalLabel,
  formatScatterHour,
  frequencyLabels,
  loadSavedPeriod,
  number,
  presets,
  scatterXAxisTickFormatter,
  seriesBucketLabel,
  typeLabels,
  type SeriesPoint,
} from "@/lib/tracker-helpers";
import "@/app/tracker.css";

const LINE_CURSOR_STYLE = {
  stroke: "rgba(31, 30, 28, 0.22)",
  strokeWidth: 1,
  strokeDasharray: "3 3",
};
const BAR_CURSOR_STYLE = { fill: "rgba(31, 30, 28, 0.05)" };
const SCATTER_CURSOR_STYLE = {
  stroke: "rgba(31, 30, 28, 0.22)",
  strokeDasharray: "3 3",
};
const AREA_DOT_STYLE = {
  r: 4,
  fill: CHART_ACCENT,
  stroke: "#FAF8F3",
  strokeWidth: 2,
};
const AREA_ACTIVE_DOT_STYLE = {
  r: 6.5,
  fill: CHART_ACCENT,
  stroke: "#FAF8F3",
  strokeWidth: 2.5,
  style: {
    filter: "drop-shadow(0 0 6px rgba(37, 99, 235, 0.45))",
  },
};
const BAR_RADIUS: [number, number, number, number] = [8, 8, 2, 2];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const GOAL_LINE_STROKE = "rgba(31, 30, 28, 0.34)";
const RING_CIRCUMFERENCE = 47.12;

type TooltipPayloadItem = {
  value?: number | string | null;
  dataKey?: string | number;
  name?: string;
};

function formatTooltipValue(
  numeric: number,
  unit: string,
  isYesNo: boolean,
  isYesNoPercent: boolean,
): string {
  if (isYesNo && !isYesNoPercent) return numeric >= 1 ? "Yes" : "No";
  if (isYesNoPercent && (numeric === 0 || numeric === 100)) {
    return numeric === 100 ? "Yes · 100%" : "No · 0%";
  }
  return `${number(numeric)}${unit ? ` ${unit}` : ""}`;
}

function formatTooltipGoalDelta(
  numeric: number,
  goal: number | null,
  unit: string,
): { met: boolean; text: string } | null {
  if (goal === null || goal <= 0) return null;
  if (numeric >= goal) return { met: true, text: "Goal met ✓" };
  return { met: false, text: `-${number(goal - numeric)}${unit ? ` ${unit}` : ""}` };
}

const TrackerChartTooltip = memo(function TrackerChartTooltip({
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
  if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) return null;
  const numeric = Number(raw);
  const formattedLabel =
    label !== undefined ? seriesBucketLabel(String(label), grouping, includeYear) : "";
  const formattedValue = formatTooltipValue(numeric, unit, isYesNo, isYesNoPercent);
  const deltaInfo = formatTooltipGoalDelta(numeric, goal, unit);

  return (
    <div className="tk-chart-tooltip">
      {formattedLabel && <div className="tk-chart-tooltip-label">{formattedLabel}</div>}
      <div className="tk-chart-tooltip-row">
        <span className="tk-chart-tooltip-value">{formattedValue}</span>
        {deltaInfo && (
          <span className={`tk-chart-tooltip-pill ${deltaInfo.met ? "is-met" : "is-pending"}`}>
            {deltaInfo.text}
          </span>
        )}
      </div>
    </div>
  );
});

const TrackerSimpleTooltip = memo(function TrackerSimpleTooltip({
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
});

type MetricStatsResult = ReturnType<typeof metricStats>;

function formatMetricRowPeriodStatus(
  m: Metric,
  s: MetricStatsResult,
  unit: string,
  isFutureRange: boolean,
  isProrated: boolean,
): string {
  if (isFutureRange) return "Upcoming";
  if (isProrated) return `Day ${s.elapsedDays}/${s.totalDays} · ${number(s.fullTarget)} ${unit} full`;
  if (s.isPartialPeriod) {
    if (m.aggregation === "streak" && s.totalPeriods > s.periods) {
      return `Day ${s.elapsedDays}/${s.totalDays} · ${s.totalPeriods} ${frequencyLabels[m.frequency]}s full`;
    }
    return `Day ${s.elapsedDays}/${s.totalDays}`;
  }
  return s.totalDays > 1 && s.target !== null ? "Full period" : "";
}

function TrackerRowProgress({
  title,
  pct,
  isStreakSegmented,
  segCount,
  segFilled,
}: {
  title: string;
  pct: number;
  isStreakSegmented: boolean;
  segCount: number;
  segFilled: number;
}) {
  if (isStreakSegmented) {
    return (
      <div
        className="tk-streak-track"
        style={{ gridTemplateColumns: `repeat(${segCount}, 1fr)` }}
        role="progressbar"
        aria-label={`${title} progress`}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {Array.from({ length: segCount }, (_, i) => (
          <span key={i} className={`tk-streak-seg ${i < segFilled ? "is-filled" : ""}`} />
        ))}
      </div>
    );
  }
  return (
    <div
      className="tk-progress-track"
      role="progressbar"
      aria-label={`${title} progress`}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="tk-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

const TrackerMetricRow = memo(function TrackerMetricRow({
  metric: m,
  stats: s,
  rowIdx,
  isSelected,
  isFutureRange,
  onSelect,
  onLog,
}: {
  metric: Metric;
  stats: MetricStatsResult;
  rowIdx: number;
  isSelected: boolean;
  isFutureRange: boolean;
  onSelect: (id: string) => void;
  onLog: (metric: Metric) => void;
}) {
  const unit = metricUnit(m);
  const usesPeriodGoal =
    m.frequency !== "daily" && s.goalValue !== null && s.goalValue !== s.value;
  const displayValue =
    m.aggregation === "streak" ? s.value : usesPeriodGoal ? s.goalValue : s.value;
  const pct =
    s.progress !== null
      ? Math.min(100, Math.max(0, Math.round(s.progress)))
      : (s.value ?? 0) > 0
        ? 100
        : 0;
  const isProrated =
    s.isPartialPeriod && s.fullTarget !== null && s.target !== null && s.fullTarget !== s.target;
  const periodStatus = formatMetricRowPeriodStatus(m, s, unit, isFutureRange, isProrated);
  const subtitle = [
    m.category || typeLabels[m.type],
    m.aggregation !== "sum" ? aggregationLabels[m.aggregation] : "",
    usesPeriodGoal ? `${frequencyLabels[m.frequency]} goal` : "",
    periodStatus,
  ]
    .filter(Boolean)
    .join(" · ");
  const isStreakSegmented = m.aggregation === "streak" && s.periods > 1;
  const metCount = Math.round((s.goalCompletion / 100) * s.periods);
  const segCount = Math.min(7, s.periods);
  const segFilled = Math.round((s.goalCompletion / 100) * segCount);
  const pinned = isMetricPinned(m);

  return (
    <div
      role="listitem"
      style={staggerStyle(rowIdx)}
      className={`tk-row tk-row-stagger ${s.goalMet ? "is-reached" : ""} ${pinned ? "is-featured" : ""} ${isSelected ? "is-selected" : ""}`}
    >
      <button
        type="button"
        className="tk-row-trigger"
        onClick={() => onSelect(m.id)}
        aria-pressed={isSelected}
      >
        <span className="tk-glyph" aria-hidden="true">
          <TrackerIcon icon={m.icon} metric={m} size={16} />
        </span>
        <div className="tk-row-main">
          <div className="tk-row-top">
            <div className="tk-identity">
              <h3 className="tk-name">
                {m.title}
                {pinned && (
                  <Pin size={11} className="ledger-pin-icon" aria-label="Pinned to Today" />
                )}
              </h3>
              {subtitle && <span className="tk-meta">{subtitle}</span>}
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
                    {s.target !== null && (
                      <>
                        {" / "}
                        <AnimatedNumber value={s.target} />
                      </>
                    )}{" "}
                    {unit}
                  </span>
                </>
              )}
              {isProrated && <span className="tk-value-note">to date</span>}
            </div>
          </div>
          <TrackerRowProgress
            title={m.title}
            pct={pct}
            isStreakSegmented={isStreakSegmented}
            segCount={segCount}
            segFilled={segFilled}
          />
        </div>
      </button>
      <button
        type="button"
        className="tk-btn-log"
        aria-label={`Log ${m.title}`}
        onClick={() => onLog(m)}
      >
        <Plus size={17} strokeWidth={2.1} />
      </button>
    </div>
  );
});

const TrackerHeatmap = memo(function TrackerHeatmap({
  heatmapMonths,
  maxValue,
  chartUnit,
  showYear,
}: {
  heatmapMonths: { month: string; pad: number; days: SeriesPoint[] }[];
  maxValue: number;
  chartUnit: string;
  showYear: boolean;
}) {
  const scaleMax = maxValue > 0 ? maxValue : 1;

  return (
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
              {WEEKDAYS.map((day) => (
                <span className="tracker-weekday" key={day}>
                  {day}
                </span>
              ))}
              {Array.from({ length: group.pad }, (_, i) => (
                <span aria-hidden="true" key={`pad-${i}`} />
              ))}
              {group.days.map((p) => (
                <div
                  key={p.date}
                  title={`${dateLabel(p.date, showYear)}: ${number(p.value)} ${chartUnit}`}
                  style={{
                    background:
                      p.value === null
                        ? "#eff1f5"
                        : p.value < 0
                          ? `rgba(217, 79, 79, ${0.18 + (Math.abs(p.value) / scaleMax) * 0.82})`
                          : `rgba(78, 102, 224, ${0.18 + (p.value / scaleMax) * 0.82})`,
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
        Each square is a day. Darker squares indicate higher values; gray means
        no entry.
      </p>
    </>
  );
});

const TrackerTimeline = memo(function TrackerTimeline({
  metric,
  entries,
  timezone,
  onEditEntry,
}: {
  metric: Metric;
  entries: MetricEntry[];
  timezone: string;
  onEditEntry: (metric: Metric, entry: MetricEntry) => void;
}) {
  return (
    <div className="tracker-timeline">
      {entries.map((e) => (
        <button key={e.id} onClick={() => onEditEntry(metric, e)}>
          <span className="tracker-timeline-dot" />
          <time>{entryTime(entryTimestamp(e), timezone)}</time>
          {e.end_at && (
            <small>Started {entryTime(e.recorded_at, timezone)}</small>
          )}
          <strong>
            {metric.type === "yes_no"
              ? e.value
                ? "Yes"
                : "No"
              : `${number(e.value)} ${metric.unit}`}
          </strong>
          {e.notes && <small>{e.notes}</small>}
        </button>
      ))}
    </div>
  );
});

const TrackerChart = memo(function TrackerChart({
  chart,
  areaGradId,
  metricTitle,
  metricUnitValue,
  chartUnit,
  series,
  scatterData,
  distribution,
  grouping,
  showYear,
  chartGoal,
  chartYDomain,
  chartYTicks,
  isYesNo,
  isYesNoPercent,
  isYesNoBinary,
  goalLabelText,
}: {
  chart: string;
  areaGradId: string;
  metricTitle: string;
  metricUnitValue: string;
  chartUnit: string;
  series: SeriesPoint[];
  scatterData: { hour: number; value: number }[];
  distribution: { name: string; count: number }[];
  grouping: Metric["frequency"];
  showYear: boolean;
  chartGoal: number | null;
  chartYDomain: [number, number];
  chartYTicks: number[] | undefined;
  isYesNo: boolean;
  isYesNoPercent: boolean;
  isYesNoBinary: boolean;
  goalLabelText: string;
}) {
  const xTickFormatter = useCallback(
    (v: string | number) => seriesBucketLabel(String(v), grouping, showYear),
    [grouping, showYear],
  );
  const yTickFormatter = useCallback(
    (v: number) => formatChartYTick(v, isYesNoPercent, isYesNoBinary),
    [isYesNoPercent, isYesNoBinary],
  );
  const goalLabelConfig = useMemo(
    () => ({
      value: goalLabelText,
      position: "insideTopRight" as const,
      fill: "#78736A",
      fontSize: 10.5,
      fontWeight: 600,
    }),
    [goalLabelText],
  );
  const seriesTooltipContent = useMemo(
    () => (
      <TrackerChartTooltip
        unit={chartUnit}
        goal={chartGoal}
        isYesNo={isYesNo}
        isYesNoPercent={isYesNoPercent}
        grouping={grouping}
        includeYear={showYear}
      />
    ),
    [chartUnit, chartGoal, isYesNo, isYesNoPercent, grouping, showYear],
  );
  const scatterTooltipContent = useMemo(
    () => (
      <TrackerSimpleTooltip
        mode="scatter"
        unit={chartUnit}
        isYesNo={isYesNo}
      />
    ),
    [chartUnit, isYesNo],
  );
  const distributionTooltipContent = useMemo(
    () => (
      <TrackerSimpleTooltip
        mode="distribution"
        unit={chartUnit}
        isYesNo={isYesNo}
      />
    ),
    [chartUnit, isYesNo],
  );

  return (
    <div className="tracker-chart">
      <ResponsiveContainer width="100%" height="100%">
        {chart === "line" ? (
          <AreaChart data={series} margin={CHART_MARGIN}>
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
              tickFormatter={xTickFormatter}
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              minTickGap={28}
            />
            <YAxis
              width={46}
              domain={chartYDomain}
              ticks={chartYTicks}
              tickFormatter={yTickFormatter}
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
            />
            {chartGoal !== null && (
              <ReferenceLine
                y={chartGoal}
                stroke={GOAL_LINE_STROKE}
                strokeDasharray="4 4"
                label={goalLabelConfig}
              />
            )}
            <Tooltip cursor={LINE_CURSOR_STYLE} content={seriesTooltipContent} />
            <Area
              dataKey="value"
              name={metricTitle}
              type="monotone"
              stroke={CHART_ACCENT}
              strokeWidth={2.5}
              fill={`url(#${areaGradId})`}
              dot={AREA_DOT_STYLE}
              activeDot={AREA_ACTIVE_DOT_STYLE}
              connectNulls={false}
              isAnimationActive={false}
            />
          </AreaChart>
        ) : chart === "bar" ? (
          <BarChart data={series} margin={CHART_MARGIN}>
            <CartesianGrid
              stroke={CHART_GRID_STROKE}
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              tickFormatter={xTickFormatter}
              tick={CHART_TICK_STYLE}
              minTickGap={28}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              width={46}
              domain={chartYDomain}
              ticks={chartYTicks}
              tickFormatter={yTickFormatter}
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
            />
            {chartGoal !== null && (
              <ReferenceLine
                y={chartGoal}
                stroke={GOAL_LINE_STROKE}
                strokeDasharray="4 4"
                label={goalLabelConfig}
              />
            )}
            <Tooltip cursor={BAR_CURSOR_STYLE} content={seriesTooltipContent} />
            <Bar
              dataKey="value"
              radius={BAR_RADIUS}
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
          <ScatterChart margin={CHART_MARGIN}>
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
              tickFormatter={scatterXAxisTickFormatter}
            />
            <YAxis
              dataKey="value"
              type="number"
              name={metricUnitValue || "Value"}
              width={46}
              ticks={chartYTicks}
              tickFormatter={yTickFormatter}
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={SCATTER_CURSOR_STYLE}
              content={scatterTooltipContent}
            />
            <Scatter
              data={scatterData}
              fill={CHART_ACCENT}
              isAnimationActive={false}
            />
          </ScatterChart>
        ) : (
          <BarChart data={distribution} margin={CHART_MARGIN}>
            <CartesianGrid
              stroke={CHART_GRID_STROKE}
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="name"
              tick={CHART_DIST_X_TICK_STYLE}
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
              cursor={BAR_CURSOR_STYLE}
              content={distributionTooltipContent}
            />
            <Bar
              dataKey="count"
              name="Entries"
              fill={CHART_ACCENT}
              radius={BAR_RADIUS}
              maxBarSize={32}
              isAnimationActive={false}
            />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
});

function formatDetailTargetSub(
  selected: Metric,
  stats: MetricStatsResult,
  isFutureRange: boolean,
): string {
  if (isFutureRange) return "Upcoming range — no elapsed days yet";
  if (stats.target === null) return "No period target";
  if (selected.aggregation === "streak" && stats.periods > 1) {
    const unit = `${frequencyLabels[selected.frequency]}s`;
    return stats.isPartialPeriod
      ? `To date (${stats.periods} of ${stats.totalPeriods} ${unit}): ${number(stats.goalCompletion)}%`
      : `Completed (${stats.periods} ${unit}): ${number(stats.goalCompletion)}%`;
  }
  const valueText = `${number(stats.goalValue ?? 0)} / ${number(stats.target)} ${metricUnit(selected)}`;
  if (stats.isPartialPeriod) {
    const label =
      stats.fullTarget !== null && stats.fullTarget !== stats.target
        ? "To date"
        : "In progress";
    return `${label} (day ${stats.elapsedDays} of ${stats.totalDays}): ${valueText}`;
  }
  return `${stats.totalDays > 1 ? "Period target" : "Day target"}: ${valueText}`;
}

function formatDetailGoalMeta(
  selected: Metric,
  stats: MetricStatsResult,
  isFutureRange: boolean,
): string {
  const freqLabel = selected.frequency[0].toUpperCase() + selected.frequency.slice(1);
  const unit = metricUnit(selected);
  const showFullTarget =
    stats.fullTarget !== null &&
    stats.totalDays > 1 &&
    (isFutureRange || (stats.isPartialPeriod && stats.fullTarget !== stats.target));
  if (showFullTarget) {
    return `Full period: ${number(stats.fullTarget!)} ${unit} · ${freqLabel} goal: ${number(selected.goal ?? 0)} ${unit}`;
  }
  if (selected.goal !== null) {
    return `${freqLabel} goal: ${number(selected.goal)} ${unit}`;
  }
  return "No goal set";
}

function getDetailAverageStat(
  selected: Metric,
  stats: MetricStatsResult,
  rangeStart: string,
  today: string,
): { value: number; suffix: string } {
  const unit = metricUnit(selected);
  if (stats.dailyAverage !== null && stats.elapsedDays > 1 && stats.elapsedDays < 7) {
    return { value: stats.dailyAverage, suffix: `${unit} / day avg` };
  }
  if (stats.weeklyAverage !== null && stats.elapsedDays >= 7) {
    return { value: stats.weeklyAverage, suffix: `${unit} / week avg` };
  }
  const tail =
    stats.elapsedDays === 1 ? (rangeStart === today ? "today" : "/ day") : "/ period";
  return { value: stats.value ?? 0, suffix: `${unit} ${tail}` };
}

const CHART_VIEW_OPTIONS = [
  { value: "line", label: "Line chart" },
  { value: "bar", label: "Bar chart" },
  { value: "heatmap", label: "Calendar heatmap" },
  { value: "timeline", label: "Timeline" },
  { value: "scatter", label: "Time of day" },
  { value: "distribution", label: "Distribution" },
];

const TrackerControlsBar = memo(function TrackerControlsBar({
  period,
  range,
  showYear,
  anchor,
  today,
  customStart,
  customEnd,
  metricsCount,
  reachedCount,
  ringOffset,
  totalEntries,
  isFutureRange,
  onNewTracker,
  onSelectPeriod,
  onUpdateCustomStart,
  onUpdateCustomEnd,
  onMove,
  onSetAnchor,
}: {
  period: TrackerRange;
  range: { start: string; end: string };
  showYear: boolean;
  anchor: string;
  today: string;
  customStart: string;
  customEnd: string;
  metricsCount: number;
  reachedCount: number;
  ringOffset: number;
  totalEntries: number;
  isFutureRange: boolean;
  onNewTracker: () => void;
  onSelectPeriod: (next: TrackerRange) => void;
  onUpdateCustomStart: (value: string) => void;
  onUpdateCustomEnd: (value: string) => void;
  onMove: (direction: number) => void;
  onSetAnchor: (next: string) => void;
}) {
  return (
    <div className="tracker-fixed-top shrink-0">
      <div className="tracker-heading">
        <h2>Trackers</h2>
        <button type="button" className="tk-new-btn" onClick={onNewTracker}>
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
              onClick={() => onSelectPeriod(p)}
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
                onChange={(e) => onUpdateCustomStart(e.target.value)}
              />
            </label>
            <label className="tk-custom-field">
              <span>End date</span>
              <input
                aria-label="End date"
                type="date"
                value={customEnd}
                min={customStart}
                onChange={(e) => onUpdateCustomEnd(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <div className="date-bar">
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Previous period"
              onClick={() => onMove(-1)}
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
                  {range.start !== range.end && ` – ${dateLabel(range.end, showYear)}`}
                </span>
                <CalendarDays size={15} />
              </span>
              <input
                aria-label="Date in selected period"
                className="native-date-overlay"
                type="date"
                value={anchor}
                onChange={(e) => e.target.value && onSetAnchor(e.target.value)}
              />
            </label>
            {anchor !== today && (
              <button
                type="button"
                className="today-chip"
                onClick={() => onSetAnchor(today)}
              >
                Today
              </button>
            )}
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Next period"
              onClick={() => onMove(1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      {metricsCount > 0 && (
        <div className="tk-summary-bar" aria-live="polite">
          <div className="tk-summary-left">
            <svg
              className={`tk-summary-ring ${reachedCount === metricsCount ? "is-complete" : ""}`}
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <circle className="ring-track" cx="10" cy="10" r="7.5" strokeWidth="2.5" />
              <circle
                className="ring-fill"
                cx="10"
                cy="10"
                r="7.5"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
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
                  of <strong>{metricsCount}</strong> targets reached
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
  );
});

const TrackerDetailEntries = memo(function TrackerDetailEntries({
  selected,
  entries,
  timezone,
  onEditEntry,
}: {
  selected: Metric;
  entries: MetricEntry[];
  timezone: string;
  onEditEntry: (metric: Metric, entry: MetricEntry) => void;
}) {
  return (
    <div className="section-card">
      <div className="entries-header">
        <h4 className="entries-title">Entries</h4>
        <span className="entries-count">{entries.length} in this period</span>
      </div>
      {entries.length > 0 ? (
        <div>
          {entries.slice(0, 50).map((e) => (
            <div className="entry-row" key={e.id}>
              <div style={{ minWidth: 0 }}>
                <div className="entry-time">{entryTime(entryTimestamp(e), timezone)}</div>
                {(e.notes || e.end_at) && (
                  <div className="entry-note">
                    {e.notes || `Started ${entryTime(e.recorded_at, timezone)}`}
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
                  onClick={() => onEditEntry(selected, e)}
                >
                  <Pencil size={14} />
                </button>
              </div>
            </div>
          ))}
          {entries.length > 50 && (
            <p className="tracker-chart-note">
              Showing the latest 50 entries. Choose Timeline to see all entries, or narrow the date
              range.
            </p>
          )}
        </div>
      ) : (
        <p className="tracker-no-data">No entries in this period yet.</p>
      )}
    </div>
  );
});

const TrackerDetailSheet = memo(function TrackerDetailSheet({
  selected,
  selectedStats,
  selectedEntries,
  detailClosing,
  pinBusyId,
  range,
  showYear,
  today,
  timezone,
  isFutureRange,
  chart,
  grouping,
  showGoalsInfo,
  areaGradId,
  chartUnit,
  series,
  scatterData,
  distribution,
  heatmapMonths,
  maxValue,
  chartGoal,
  chartYDomain,
  chartYTicks,
  isYesNo,
  isYesNoPercent,
  isYesNoBinary,
  goalLabelText,
  onClose,
  onTogglePin,
  onEditMetric,
  onLogEntry,
  onEditEntry,
  onSetChart,
  onSetGrouping,
  onToggleGoalsInfo,
}: {
  selected: Metric;
  selectedStats: MetricStatsResult;
  selectedEntries: MetricEntry[];
  detailClosing: boolean;
  pinBusyId: string | null;
  range: { start: string; end: string };
  showYear: boolean;
  today: string;
  timezone: string;
  isFutureRange: boolean;
  chart: string;
  grouping: "daily" | "weekly" | "monthly";
  showGoalsInfo: boolean;
  areaGradId: string;
  chartUnit: string;
  series: SeriesPoint[];
  scatterData: ReturnType<typeof buildScatterData>;
  distribution: ReturnType<typeof buildDistribution>;
  heatmapMonths: ReturnType<typeof buildHeatmapMonths>;
  maxValue: number;
  chartGoal: number | null;
  chartYDomain: [number, number];
  chartYTicks: number[] | undefined;
  isYesNo: boolean;
  isYesNoPercent: boolean;
  isYesNoBinary: boolean;
  goalLabelText: string;
  onClose: () => void;
  onTogglePin: (m: Metric) => void;
  onEditMetric: (m: Metric) => void;
  onLogEntry: (m: Metric) => void;
  onEditEntry: (metric: Metric, entry: MetricEntry) => void;
  onSetChart: (next: string) => void;
  onSetGrouping: (next: "daily" | "weekly" | "monthly") => void;
  onToggleGoalsInfo: () => void;
}) {
  const pinned = isMetricPinned(selected);
  const avgStat = getDetailAverageStat(selected, selectedStats, range.start, today);
  const freqLabel = selected.frequency[0].toUpperCase() + selected.frequency.slice(1);

  return createPortal(
    <div
      className={`detail-sheet is-open ${detailClosing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${selected.title} details`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`detail-sheet-frame ${detailClosing ? "is-closing" : ""}`}>
        <div className="detail-topbar">
          <button type="button" className="back-btn" onClick={onClose}>
            <ChevronLeft size={18} />
            <span>Trackers</span>
          </button>
          <div className="detail-topbar-actions">
            <button
              type="button"
              className={`detail-pin-btn ${pinned ? "is-pinned" : ""}`}
              aria-pressed={pinned}
              aria-label={pinned ? "Unpin from Today" : "Pin to Today"}
              disabled={pinBusyId === selected.id}
              onClick={() => onTogglePin(selected)}
            >
              <Pin size={14} />
              <span>{pinned ? "Pinned" : "Today"}</span>
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onEditMetric(selected)}
            >
              Edit
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onLogEntry(selected)}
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
                {range.start !== range.end && ` – ${dateLabel(range.end, showYear)}`}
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
                <span className="detail-hero-unit">{metricUnit(selected)}</span>
              </div>
            </div>
            <div className="detail-hero-sub">
              <span>{formatDetailTargetSub(selected, selectedStats, isFutureRange)}</span>
              <span>{formatDetailGoalMeta(selected, selectedStats, isFutureRange)}</span>
            </div>
          </div>

          <div className="section-card">
            <p className="eyebrow">THE BIGGER PICTURE</p>
            <div className="kpi-grid">
              <div className={`kpi-tile ${selectedStats.streak > 0 ? "is-streak-active" : ""}`}>
                <div className="kpi-value">
                  <Flame size={15} className="kpi-streak-icon" />
                  <AnimatedNumber value={selectedStats.streak} decimals={0} />
                </div>
                <div className="kpi-label">{frequencyLabels[selected.frequency]} streak</div>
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
                      <AnimatedNumber value={selectedStats.goalCompletion} decimals={0} />%
                    </>
                  ) : (
                    "—"
                  )}
                </div>
                <div className="kpi-label">periods meeting goal</div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-value">
                  <AnimatedNumber value={avgStat.value} />
                </div>
                <div className="kpi-label">{avgStat.suffix}</div>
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
                onChange={onSetChart}
                options={CHART_VIEW_OPTIONS}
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
                          onSetGrouping(opt.value);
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
                onClick={onToggleGoalsInfo}
              >
                <Info size={13} />
                <span>How goals work</span>
              </button>
            </div>
            {showGoalsInfo && (
              <div className="methodology-note">
                {freqLabel} goal
                {selected.goal !== null
                  ? `: at least ${number(selected.goal)} ${metricUnit(selected)}`
                  : " not set"}
                . Active multi-day ranges prorate additive daily goals to elapsed days so far
                (labeled &ldquo;to date&rdquo;) while also showing the full-period target.
                Completed periods always compare against the full period.{" "}
                {selected.aggregation === "percentage" &&
                  "Percentage counts positive entries out of all logged entries."}
              </div>
            )}
            {!selectedEntries.length ? (
              <p className="tracker-no-data">
                No entries in this period. Log a measurement or choose another date.
              </p>
            ) : chart === "heatmap" ? (
              <TrackerHeatmap
                heatmapMonths={heatmapMonths}
                maxValue={maxValue}
                chartUnit={chartUnit}
                showYear={showYear}
              />
            ) : chart === "timeline" ? (
              <TrackerTimeline
                metric={selected}
                entries={selectedEntries}
                timezone={timezone}
                onEditEntry={onEditEntry}
              />
            ) : (
              <TrackerChart
                chart={chart}
                areaGradId={areaGradId}
                metricTitle={selected.title}
                metricUnitValue={selected.unit}
                chartUnit={chartUnit}
                series={series}
                scatterData={scatterData}
                distribution={distribution}
                grouping={grouping}
                showYear={showYear}
                chartGoal={chartGoal}
                chartYDomain={chartYDomain}
                chartYTicks={chartYTicks}
                isYesNo={isYesNo}
                isYesNoPercent={isYesNoPercent}
                isYesNoBinary={isYesNoBinary}
                goalLabelText={goalLabelText}
              />
            )}
          </div>

          {chart !== "timeline" && (
            <TrackerDetailEntries
              selected={selected}
              entries={selectedEntries}
              timezone={timezone}
              onEditEntry={onEditEntry}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
});

export function TrackerPanel({
  metrics = [],
  entries: propEntries = [],
  tasks = [],
  timezone,
  now = new Date(),
  openNewTrigger = 0,
  onChange,
}: {
  metrics: Metric[];
  entries: MetricEntry[];
  tasks?: Task[];
  timezone: string;
  now?: Date;
  openNewTrigger?: number;
  onChange: (message: string) => void | Promise<void>;
}) {
  const [hydratedEntries, setHydratedEntries] = useState<MetricEntry[] | null>(
    null,
  );
  const fullHydratedRef = useRef(false);
  const fullHydratingRef = useRef(false);
  const today = useMemo(() => dayKey(now, timezone), [now, timezone]);
  const statsDate = useMemo(() => {
    const iso = today ? fromZonedInput(`${today}T12:00`, timezone) : null;
    return iso ? new Date(iso) : new Date(0);
  }, [today, timezone]);
  const [period, setPeriod] = useState<TrackerRange>(loadSavedPeriod);
  const [anchor, setAnchor] = useState(today);
  const [customStart, setCustomStart] = useState(shiftDay(today, -29));
  const [customEnd, setCustomEnd] = useState(today);
  const range = useMemo(
    () => trackingRange(period, anchor, { start: customStart, end: customEnd }),
    [period, anchor, customStart, customEnd],
  );
  const needsFullHistory = useMemo(() => {
    const spanDays = daysInRange(range).length;
    const cutoffDay = shiftDay(today, -30);
    return period === "year" || spanDays > 30 || range.start < cutoffDay;
  }, [period, range, today]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const prevPropEntriesRef = useRef(propEntries);
  useEffect(() => {
    const propEntriesChanged = prevPropEntriesRef.current !== propEntries;
    prevPropEntriesRef.current = propEntries;
    const isNative =
      typeof window !== "undefined" && Boolean(window.AndroidBridge);
    if (propEntriesChanged && !needsFullHistory) {
      fullHydratedRef.current = false;
    }
    if (!isNative || !needsFullHistory || fullHydratingRef.current) {
      return;
    }
    if (fullHydratedRef.current && !propEntriesChanged) {
      return;
    }
    fullHydratingRef.current = true;
    api<MetricEntry[]>("metric-entries?days=0")
      .then((all) => {
        if (mountedRef.current && Array.isArray(all)) {
          fullHydratedRef.current = true;
          setHydratedEntries(all);
        }
      })
      .catch(() => {
        // Leave partial boot window in place if hydration fails.
      })
      .finally(() => {
        fullHydratingRef.current = false;
      });
  }, [needsFullHistory, propEntries]);
  const entries = useMemo(() => {
    if (!hydratedEntries || !hydratedEntries.length) return propEntries;
    const cutoffIso = propEntries.length
      ? propEntries[propEntries.length - 1].recorded_at
      : new Date(Date.parse(`${today}T12:00:00Z`) - 35 * 86_400_000).toISOString();
    const byId = new Map<string, MetricEntry>();
    for (const e of hydratedEntries) {
      if (e.recorded_at < cutoffIso) byId.set(e.id, e);
    }
    for (const e of propEntries) byId.set(e.id, e);
    return Array.from(byId.values());
  }, [hydratedEntries, propEntries, today]);
  const entriesRefreshSeqRef = useRef(0);
  const trackerMountedRef = useRef(true);
  useEffect(() => {
    trackerMountedRef.current = true;
    return () => {
      trackerMountedRef.current = false;
    };
  }, []);
  const handleEntriesChanged = useCallback(
    async (message: string) => {
      if (fullHydratedRef.current) {
        const seq = ++entriesRefreshSeqRef.current;
        try {
          const all = await api<MetricEntry[]>("metric-entries?days=0");
          if (trackerMountedRef.current && seq === entriesRefreshSeqRef.current && Array.isArray(all)) {
            setHydratedEntries(all);
          }
        } catch {
          // Ignore refresh failure; workspace refresh still runs.
        }
      }
      await onChange(message);
    },
    [onChange],
  );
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
  const closeDetail = useCallback(() => {
    setDetailClosing((prev) => {
      if (prev) return prev;
      if (detailCloseTimer.current) clearTimeout(detailCloseTimer.current);
      detailCloseTimer.current = setTimeout(() => {
        detailCloseTimer.current = null;
        setDetailClosing(false);
        setDetailOpen(false);
      }, MOTION_DURATION.exit);
      return true;
    });
  }, []);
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
  useEffect(() => {
    window.__daydeskCloseTrackerDetail = () => {
      if (entryEditor) {
        setEntryEditor(null);
        return true;
      }
      if (editor) {
        setEditor(null);
        return true;
      }
      if (detailOpen && !detailClosing) {
        closeDetail();
        return true;
      }
      return false;
    };
    return () => {
      delete window.__daydeskCloseTrackerDetail;
    };
  }, [closeDetail, detailClosing, detailOpen, editor, entryEditor]);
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
  const handleSelectMetric = useCallback((id: string) => {
    setSelectedId(id);
    setDetailOpen(true);
  }, []);
  const handleOpenEntryEditor = useCallback((metric: Metric) => {
    setEntryEditor({ metric, entry: null });
  }, []);
  const handleEditEntry = useCallback((metric: Metric, entry: MetricEntry) => {
    setEntryEditor({ metric, entry });
  }, []);
  const handleCloseEditor = useCallback(() => setEditor(null), []);
  const handleCloseEntryEditor = useCallback(() => setEntryEditor(null), []);
  const showYear =
    period === "year" ||
    range.start.slice(0, 4) !== range.end.slice(0, 4) ||
    range.start.slice(0, 4) !== today.slice(0, 4);
  const isFutureRange = range.start > today;
  const selected = useMemo(
    () => metrics.find((m) => m.id === selectedId) || metrics[0],
    [metrics, selectedId],
  );
  const statsByMetric = useMemo(
    () =>
      new Map(
        metrics.map((m) => [
          m.id,
          metricStats(m, entries, range, timezone, statsDate),
        ]),
      ),
    [metrics, entries, range, timezone, statsDate],
  );
  const selectedStats = selected ? statsByMetric.get(selected.id)! : null;
  const series = useMemo(
    () =>
      selected
        ? metricSeries(selected, entries, range, timezone, grouping)
        : [],
    [selected, entries, range, timezone, grouping],
  );
  const dailySeries = useMemo(
    () =>
      selected ? metricSeries(selected, entries, range, timezone) : [],
    [selected, entries, range, timezone],
  );
  const selectedEntries = useMemo(
    () =>
      selected
        ? entriesInRange(
            normalizeMetricEntries(selected, entries),
            range,
            timezone,
          ).sort(
            (a, b) =>
              Date.parse(entryTimestamp(b)) - Date.parse(entryTimestamp(a)),
          )
        : [],
    [selected, entries, range, timezone],
  );
  const maxValue = useMemo(() => {
    let max = 1;
    for (const p of dailySeries) {
      if (p.value !== null) {
        const abs = Math.abs(p.value);
        if (abs > max) max = abs;
      }
    }
    return max;
  }, [dailySeries]);
  const chartUnit = useMemo(
    () => (selected ? metricUnit(selected) : ""),
    [selected],
  );
  const isYesNo = selected?.type === "yes_no";
  const isYesNoPercent = Boolean(isYesNo && selected?.aggregation === "percentage");
  const isYesNoBinary = Boolean(
    isYesNo &&
      selected?.aggregation !== "percentage" &&
      selected?.aggregation !== "sum" &&
      selected?.aggregation !== "count",
  );
  const chartGoal = useMemo(
    () => computeChartGoal(selected, grouping),
    [selected, grouping],
  );
  const chartYDomain = useMemo<[number, number]>(
    () => computeChartYDomain(series, chartGoal, isYesNoPercent, isYesNoBinary),
    [series, chartGoal, isYesNoPercent, isYesNoBinary],
  );
  const chartYTicks = useMemo(
    () => (isYesNoPercent ? [0, 100] : isYesNoBinary ? [0, 1] : undefined),
    [isYesNoPercent, isYesNoBinary],
  );
  const goalLabelText = useMemo(
    () => formatGoalLabel(chartGoal, isYesNoPercent, chartUnit),
    [chartGoal, isYesNoPercent, chartUnit],
  );
  const heatmapMonths = useMemo(
    () => buildHeatmapMonths(dailySeries),
    [dailySeries],
  );
  const scatterData = useMemo(
    () => buildScatterData(selectedEntries, timezone),
    [selectedEntries, timezone],
  );
  const distribution = useMemo(
    () => buildDistribution(selectedEntries),
    [selectedEntries],
  );
  const editorHasEntries = useMemo(
    () =>
      editor?.metric
        ? entries.some((e) => e.metric_id === editor.metric?.id)
        : false,
    [editor, entries],
  );
  const entryEditorData = useMemo(() => {
    if (!entryEditor) return null;
    const liveMetric =
      metrics.find((m) => m.id === entryEditor.metric.id) ||
      entryEditor.metric;
    const liveStats = statsByMetric.get(liveMetric.id);
    const normalized = normalizeMetricEntries(liveMetric, entries);
    let latestEntry: MetricEntry | undefined;
    let latestTs = -Infinity;
    for (const e of normalized) {
      const ts = Date.parse(entryTimestamp(e));
      if (ts > latestTs) {
        latestTs = ts;
        latestEntry = e;
      }
    }
    return {
      liveMetric,
      currentValue:
        liveMetric.frequency !== "daily"
          ? (liveStats?.goalValue ?? liveStats?.value ?? null)
          : (liveStats?.value ?? null),
      targetValue: liveStats?.target ?? liveMetric.goal ?? null,
      lastValue: latestEntry ? latestEntry.value : null,
    };
  }, [entryEditor, metrics, entries, statsByMetric]);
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
  const { reachedCount, ringOffset, totalEntries } = useMemo(() => {
    let reached = 0;
    let total = 0;
    for (const m of metrics) {
      const st = statsByMetric.get(m.id);
      if (st?.goalMet) reached++;
      total += st?.count || 0;
    }
    const ratio = metrics.length ? reached / metrics.length : 0;
    return {
      reachedCount: reached,
      ringOffset: RING_CIRCUMFERENCE * (1 - ratio),
      totalEntries: total,
    };
  }, [metrics, statsByMetric]);
  const insights = useMemo(
    () => computeTrackerInsights(metrics, entries, tasks, timezone, now),
    [metrics, entries, tasks, timezone, now],
  );
  return (
    <section className="tracker-panel" aria-label="Trackers">
      <TrackerControlsBar
        period={period}
        range={range}
        showYear={showYear}
        anchor={anchor}
        today={today}
        customStart={customStart}
        customEnd={customEnd}
        metricsCount={metrics.length}
        reachedCount={reachedCount}
        ringOffset={ringOffset}
        totalEntries={totalEntries}
        isFutureRange={isFutureRange}
        onNewTracker={() => setEditor({ metric: null })}
        onSelectPeriod={selectPeriod}
        onUpdateCustomStart={updateCustomStart}
        onUpdateCustomEnd={updateCustomEnd}
        onMove={move}
        onSetAnchor={setAnchor}
      />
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
            <div className="tk-insights-strip" aria-label="Tracker insights">
              <div className="tk-insights-list">
                {insights.length > 0 ? (
                  insights.map((item) => (
                    <div key={item.id} className="tk-insight-item">
                      <span className={`tk-insight-dot is-${item.tone}`} aria-hidden="true" />
                      <span className="tk-insight-text tabular">{item.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="tk-insight-item">
                    <span className="tk-insight-dot is-neutral" aria-hidden="true" />
                    <span className="tk-insight-text">
                      Log a few days to unlock live trends
                    </span>
                  </div>
                )}
              </div>
            </div>
            <div className="tk-card" role="list">
              {metrics.map((m, rowIdx) => (
                <TrackerMetricRow
                  key={m.id}
                  metric={m}
                  stats={statsByMetric.get(m.id)!}
                  rowIdx={rowIdx}
                  isSelected={detailOpen && selected?.id === m.id}
                  isFutureRange={isFutureRange}
                  onSelect={handleSelectMetric}
                  onLog={handleOpenEntryEditor}
                />
              ))}
            </div>
          </div>
          {detailOpen && selected && selectedStats && typeof document !== "undefined" && (
            <TrackerDetailSheet
              selected={selected}
              selectedStats={selectedStats}
              selectedEntries={selectedEntries}
              detailClosing={detailClosing}
              pinBusyId={pinBusyId}
              range={range}
              showYear={showYear}
              today={today}
              timezone={timezone}
              isFutureRange={isFutureRange}
              chart={chart}
              grouping={grouping}
              showGoalsInfo={showGoalsInfo}
              areaGradId={areaGradId}
              chartUnit={chartUnit}
              series={series}
              scatterData={scatterData}
              distribution={distribution}
              heatmapMonths={heatmapMonths}
              maxValue={maxValue}
              chartGoal={chartGoal}
              chartYDomain={chartYDomain}
              chartYTicks={chartYTicks}
              isYesNo={Boolean(isYesNo)}
              isYesNoPercent={isYesNoPercent}
              isYesNoBinary={isYesNoBinary}
              goalLabelText={goalLabelText}
              onClose={closeDetail}
              onTogglePin={(m) => void togglePin(m)}
              onEditMetric={(m) => setEditor({ metric: m })}
              onLogEntry={(m) => setEntryEditor({ metric: m, entry: null })}
              onEditEntry={handleEditEntry}
              onSetChart={setChart}
              onSetGrouping={setGrouping}
              onToggleGoalsInfo={() => setShowGoalsInfo((v) => !v)}
            />
          )}
        </>
      )}
      {editor && (
        <MetricEditor
          key={editor.metric?.id || "new"}
          metric={metrics.find((m) => m.id === editor.metric?.id) || editor.metric}
          existingMetrics={metrics}
          hasEntries={editorHasEntries}
          preset={editor.preset}
          onClose={handleCloseEditor}
          onSaved={handleEntriesChanged}
        />
      )}
      {entryEditor && entryEditorData && (
        <EntryEditor
          key={`${entryEditorData.liveMetric.id}-${entryEditor.entry?.id || "new"}`}
          metric={entryEditorData.liveMetric}
          entry={entryEditor.entry}
          timezone={timezone}
          currentValue={entryEditorData.currentValue}
          targetValue={entryEditorData.targetValue}
          lastValue={entryEditorData.lastValue}
          onClose={handleCloseEntryEditor}
          onSaved={handleEntriesChanged}
        />
      )}
    </section>
  );
}

function MetricEditorDetails({
  form,
  detailsOpen,
  onToggleDetails,
  onFieldChange,
}: {
  form: MetricInput;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  onFieldChange: <K extends keyof MetricInput>(key: K, value: MetricInput[K]) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="ts-disclosure"
        aria-expanded={detailsOpen}
        onClick={onToggleDetails}
      >
        <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
        <span>
          {detailsOpen ? "Hide category, tags & notes" : "Add category, tags & notes"}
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
              onChange={(e) => onFieldChange("category", e.target.value)}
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
              onChange={(e) => onFieldChange("tags", e.target.value)}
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
              onChange={(e) => onFieldChange("notes", e.target.value)}
              placeholder="What this measures, or how you want to use it"
            />
          </label>
        </div>
      )}
    </>
  );
}

function MetricEditor({
  metric,
  existingMetrics = [],
  hasEntries,
  preset,
  onClose,
  onSaved,
}: {
  metric: Metric | null;
  existingMetrics?: Metric[];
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(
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

  function resolveCurrentUnitEdit() {
    return resolveMetricUnitEdit(
      { ...configuration(), unit: committedUnit.current },
      formDraft.current.unit,
      hasEntries,
      goalEdited.current,
    );
  }

  function configure(update: Partial<MetricInput>) {
    try {
      const next = resolveMetricUpdate(resolveCurrentUnitEdit(), update, hasEntries).metric;
      applyConfiguration(next);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function commitUnit() {
    try {
      applyConfiguration(resolveCurrentUnitEdit());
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
      const payload = parseMetric(resolveCurrentUnitEdit());
      const normalizedTitle = payload.title.trim().toLowerCase();
      const duplicate = existingMetrics.find(
        (m) => m.id !== metric?.id && m.title.trim().toLowerCase() === normalizedTitle,
      );
      if (duplicate) {
        const msg = `A tracker named "${duplicate.title.trim()}" already exists.`;
        setError(msg);
        toast.error(msg);
        return;
      }
      await api(metric ? `metrics/${metric.id}` : "metrics", metric ? "PATCH" : "POST", payload);
      applyConfiguration(payload);
      await onSaved(metric ? "Tracker updated" : "Tracker created");
      requestClose();
    } catch (err) {
      setError((err as Error).message);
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
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (typeof document === "undefined") return null;
  const resolvedUnit = metricUnit(form as Metric);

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
                <div className="ts-type-grid" role="group" aria-labelledby="ts-type-label">
                  {METRIC_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="ts-type-pill"
                      aria-pressed={form.type === t}
                      onClick={() => configure(changeMetricType(configuration(), t))}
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
                      {resolvedUnit ? `${resolvedUnit}/${frequencyLabels[form.frequency]}` : "optional"}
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
                    onChange={(val) => field("frequency", val as Metric["frequency"])}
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
                    onChange={(val) => configure({ aggregation: val as Metric["aggregation"] })}
                    options={AGGREGATIONS.map((a) => ({ value: a, label: aggregationLabels[a] }))}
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

              <MetricEditorDetails
                form={form}
                detailsOpen={detailsOpen}
                onToggleDetails={() => setDetailsOpen((v) => !v)}
                onFieldChange={field}
              />

              {form.type === "time_interval" && (
                <p className="ts-tz-note">
                  Time intervals use min, hours, or seconds and log start &amp; end times.
                </p>
              )}
              {metric && hasEntries && (
                <p className="ts-tz-note">
                  Existing entries keep their measurement type. Compatible physical units convert goals and history.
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
                  onClick={() => (deleting ? void remove() : setDeleting(true))}
                >
                  <Trash2 size={15} />
                  <span>{deleting ? "Confirm" : "Delete"}</span>
                </button>
              )}
              <button type="submit" form="ts-create-form" className="ts-btn-primary" disabled={busy}>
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
