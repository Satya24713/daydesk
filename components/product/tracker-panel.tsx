"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Activity, Plus } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client";
import { dayKey, fromZonedInput } from "@/lib/dates";
import { MOTION_DURATION, staggerStyle } from "@/lib/motion";
import { computeTrackerInsights } from "@/lib/proactive-insights";
import { writeStorage } from "@/lib/storage";
import {
  daysInRange,
  entriesInRange,
  entryTimestamp,
  isMetricPinned,
  metricSeries,
  metricStats,
  metricUnit,
  normalizeMetricEntries,
  shiftDay,
  trackingRange,
  type Metric,
  type MetricEntry,
  type MetricInput,
  type TrackerRange,
} from "@/lib/tracking";
import type { Task } from "@/lib/types";
import {
  PERIOD_STORAGE_KEY,
  buildDistribution,
  buildHeatmapMonths,
  buildScatterData,
  computeChartGoal,
  computeChartYDomain,
  computeTrackerHueMap,
  defaultGroupingForRange,
  formatGoalLabel,
  loadSavedPeriod,
  presets,
} from "@/lib/tracker-helpers";
import { EntryEditor } from "./tracker-entry-editor";
import { RING_CIRCUMFERENCE, TrackerMetricRow } from "./tracker/tracker-metric-row";
import { TrackerControlsBar, TrackerDetailSheet } from "./tracker/tracker-detail-sheet";
import { MetricEditor } from "./tracker/tracker-metric-editor";
import "@/app/tracker.css";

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
    writeStorage(PERIOD_STORAGE_KEY, next);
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
  const trackerHues = useMemo(() => computeTrackerHueMap(metrics), [metrics]);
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
                  hue={trackerHues.get(m.id)}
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
              hue={trackerHues.get(selected.id)}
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
