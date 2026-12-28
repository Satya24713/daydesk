"use client";

import { memo, type CSSProperties } from "react";
import { Pin, Plus } from "lucide-react";
import { staggerStyle } from "@/lib/motion";
import { isMetricPinned, metricStats, metricUnit, type Metric } from "@/lib/tracking";
import {
  aggregationLabels,
  frequencyLabels,
  number,
  typeLabels,
} from "@/lib/tracker-helpers";
import { AnimatedNumber } from "../animated-number";
import { TrackerIcon } from "../tracker-icon-picker";

export const RING_CIRCUMFERENCE = 47.12;

export type MetricStatsResult = ReturnType<typeof metricStats>;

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

export const TrackerMetricRow = memo(function TrackerMetricRow({
  metric: m,
  stats: s,
  rowIdx,
  hue,
  isSelected,
  isFutureRange,
  onSelect,
  onLog,
}: {
  metric: Metric;
  stats: MetricStatsResult;
  rowIdx: number;
  hue?: number;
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

  const rowStyle = {
    ...staggerStyle(rowIdx),
    ...(hue !== undefined ? { "--tracker-hue": String(hue) } : {}),
  } as CSSProperties;

  return (
    <div
      role="listitem"
      style={rowStyle}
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
