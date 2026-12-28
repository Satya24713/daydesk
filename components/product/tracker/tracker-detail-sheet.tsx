"use client";

import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Info,
  Pencil,
  Pin,
  Plus,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import { safeTimeZone } from "@/lib/dates";
import { SheetSelect, SheetStepProvider, SheetStepRoot, SheetStepSlot } from "@/components/ui/native-pickers";
import {
  entryTimestamp,
  isMetricPinned,
  metricUnit,
  type Metric,
  type MetricEntry,
  type TrackerRange,
} from "@/lib/tracking";
import {
  GROUPING_OPTIONS,
  PERIODS,
  aggregationLabels,
  buildDistribution,
  buildHeatmapMonths,
  buildScatterData,
  dateLabel,
  entryTime,
  frequencyLabels,
  number,
  typeLabels,
  type SeriesPoint,
} from "@/lib/tracker-helpers";
import { AnimatedNumber } from "../animated-number";
import { TrackerIcon } from "../tracker-icon-picker";
import { TrackerChart, TrackerHeatmap, TrackerTimeline } from "./tracker-charts";
import { RING_CIRCUMFERENCE, type MetricStatsResult } from "./tracker-metric-row";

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

export const TrackerControlsBar = memo(function TrackerControlsBar({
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

type EntryMonthGroup = {
  key: string;
  label: string;
  items: MetricEntry[];
};

function groupEntriesByMonth(entries: MetricEntry[], timezone: string): EntryMonthGroup[] {
  const safeTz = safeTimeZone(timezone);
  const keyFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
  });
  const labelFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    month: "long",
    year: "numeric",
  });
  const groups: EntryMonthGroup[] = [];
  const byKey = new Map<string, EntryMonthGroup>();

  for (const entry of entries) {
    const date = new Date(entryTimestamp(entry));
    let key = "unknown";
    let label = "Unknown date";
    if (!Number.isNaN(date.getTime())) {
      const parts = keyFmt.formatToParts(date);
      const year = parts.find((p) => p.type === "year")?.value ?? "0000";
      const month = parts.find((p) => p.type === "month")?.value ?? "00";
      key = `${year}-${month}`;
      label = labelFmt.format(date);
    }
    let group = byKey.get(key);
    if (!group) {
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(entry);
  }
  return groups;
}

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
  const [collapsed, setCollapsed] = useState(false);
  const monthGroups = useMemo(
    () => groupEntriesByMonth(entries, timezone),
    [entries, timezone],
  );
  const [toggledMonths, setToggledMonths] = useState<Record<string, boolean>>({});
  const latestMonthKey = monthGroups[0]?.key;

  const isMonthExpanded = (key: string) =>
    key in toggledMonths ? toggledMonths[key] : key === latestMonthKey;

  const toggleMonth = (key: string) => {
    setToggledMonths((prev) => {
      const currentlyExpanded = key in prev ? prev[key] : key === latestMonthKey;
      return { ...prev, [key]: !currentlyExpanded };
    });
  };

  return (
    <div className="section-card">
      <button
        type="button"
        className={`entries-header entries-header-toggle ${collapsed ? "is-collapsed" : ""}`}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
      >
        <span className="entries-title-wrap">
          <h4 className="entries-title">Entries</h4>
          <span className="entries-count tabular">{entries.length} in this period</span>
        </span>
        <ChevronDown size={16} className="entries-chevron" aria-hidden="true" />
      </button>
      {!collapsed && (
        monthGroups.length > 0 ? (
          <div className="entries-month-list">
            {monthGroups.map((group) => {
              const expanded = isMonthExpanded(group.key);
              return (
                <div className="entries-month-group" key={group.key}>
                  <button
                    type="button"
                    className={`entries-month-header ${expanded ? "" : "is-collapsed"}`}
                    aria-expanded={expanded}
                    onClick={() => toggleMonth(group.key)}
                  >
                    <span className="entries-month-label">{group.label}</span>
                    <span className="entries-month-meta">
                      <span className="entries-month-count tabular">{group.items.length}</span>
                      <ChevronDown size={14} className="entries-month-chevron" aria-hidden="true" />
                    </span>
                  </button>
                  {expanded && (
                    <div className="entries-month-body">
                      {group.items.map((e) => (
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
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="tracker-no-data">No entries in this period yet.</p>
        )
      )}
    </div>
  );
});

export const TrackerDetailSheet = memo(function TrackerDetailSheet({
  selected,
  selectedStats,
  selectedEntries,
  hue,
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
  hue?: number;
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !detailClosing) {
        if (document.querySelectorAll('[role="dialog"]').length > 1) return;
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailClosing, onClose]);

  const sheetStyle = hue !== undefined ? ({ "--tracker-hue": String(hue) } as CSSProperties) : undefined;

  return createPortal(
    <div
      className={`detail-sheet is-open ${detailClosing ? "is-closing" : ""}`}
      style={sheetStyle}
      role="dialog"
      aria-modal="true"
      aria-label={`${selected.title} details`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`detail-sheet-frame ${detailClosing ? "is-closing" : ""}`}>
        <SheetStepProvider>
        <SheetStepRoot>
        <div className="detail-topbar">
          <button type="button" className="back-btn" aria-label="Back to Trackers" onClick={onClose}>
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
                  <span>
                    <AnimatedNumber value={selectedStats.consistency} decimals={0} />%
                  </span>
                </div>
                <div className="kpi-label">periods logged</div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-value">
                  {selected.goal !== null ? (
                    <span>
                      <AnimatedNumber value={selectedStats.goalCompletion} decimals={0} />%
                    </span>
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
              key={selected.id}
              selected={selected}
              entries={selectedEntries}
              timezone={timezone}
              onEditEntry={onEditEntry}
            />
          )}
        </div>
        </SheetStepRoot>
        <SheetStepSlot onCloseSheet={onClose} />
        </SheetStepProvider>
      </div>
    </div>,
    document.body,
  );
});
