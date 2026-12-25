"use client";

import { memo, useCallback, useMemo } from "react";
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
import { entryTimestamp, type Metric, type MetricEntry } from "@/lib/tracking";
import {
  CHART_ACCENT,
  CHART_ACCENT_SOFT,
  CHART_DIST_X_TICK_STYLE,
  CHART_GRID_STROKE,
  CHART_MARGIN,
  CHART_TICK_STYLE,
  dateLabel,
  entryTime,
  formatChartYTick,
  formatScatterHour,
  number,
  scatterXAxisTickFormatter,
  seriesBucketLabel,
  type SeriesPoint,
} from "@/lib/tracker-helpers";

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

export const TrackerHeatmap = memo(function TrackerHeatmap({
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

export const TrackerTimeline = memo(function TrackerTimeline({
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

export const TrackerChart = memo(function TrackerChart({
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
