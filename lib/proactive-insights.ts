/** Pure, deterministic proactive insights & prompt builders for Daydesk. */
import { dayKey, safeTimeZone } from "./dates.ts";
import {
  metricStats,
  metricUnit,
  normalizeMetricEntries,
  shiftDay,
  trackerDay,
  type Metric,
  type MetricEntry,
} from "./tracking.ts";
import type { Task } from "./types.ts";

export type DailyRitualMode = "morning" | "evening";

export type RitualSnapshot = {
  date?: string;
  openToday: Task[];
  completedToday: Task[];
  overdue: Task[];
  metrics: Metric[];
  entries: MetricEntry[];
  timezone: string;
  now?: Date;
};

export type TrackerInsight = {
  id: string;
  tone: "streak" | "progress" | "correlation" | "neutral";
  text: string;
};

const hourFormatters = new Map<string, Intl.DateTimeFormat>();

function getLocalHour(now: Date, tz: string): number {
  const zone = safeTimeZone(tz);
  let formatter = hourFormatters.get(zone);
  if (!formatter) {
    if (hourFormatters.size > 100) hourFormatters.clear();
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      hourCycle: "h23",
    });
    hourFormatters.set(zone, formatter);
  }
  const hourStr =
    formatter.formatToParts(now).find((p) => p.type === "hour")?.value || "0";
  const parsed = Number(hourStr);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export function getDailyRitualMode(now: Date, tz: string): DailyRitualMode {
  return getLocalHour(now, tz) < 17 ? "morning" : "evening";
}

function fmtNum(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
    value,
  );
}

function formatMetricValue(metric: Metric, value: number | null): string {
  if (value === null) return "no entry";
  if (metric.type === "yes_no") {
    if (metric.aggregation === "percentage") return `${fmtNum(value)}%`;
    return value >= 1 ? "Yes" : "No";
  }
  const unit = metricUnit(metric);
  return `${fmtNum(value)}${unit ? ` ${unit}` : ""}`;
}

function summarizeTaskTitles(tasks: Task[], limit: number): string {
  if (!tasks.length) return "none";
  const shown = tasks
    .slice(0, limit)
    .map((t) => {
      const tag = t.tag ? ` [${t.tag}]` : "";
      const prio = t.priority === "high" ? " (high)" : "";
      return `- ${t.title}${tag}${prio}`;
    })
    .join("\n");
  const extra = tasks.length - limit;
  return extra > 0 ? `${shown}\n- …and ${extra} more` : shown;
}

function summarizeTodayTrackers(
  metrics: Metric[],
  entries: MetricEntry[],
  today: string,
  tz: string,
  now: Date,
): string {
  if (!metrics.length) return "none";
  const range = { start: today, end: today };
  return metrics
    .slice(0, 8)
    .map((m) => {
      const s = metricStats(m, entries, range, tz, now);
      const val =
        s.count === 0 ? "0 / not logged" : formatMetricValue(m, s.value);
      const goal =
        m.goal !== null
          ? ` (target: ${fmtNum(m.goal)}${metricUnit(m) ? ` ${metricUnit(m)}` : ""} ${m.frequency})`
          : "";
      const streak = s.streak >= 2 ? ` · ${s.streak}-day streak` : "";
      return `- ${m.title}: ${val}${goal}${streak}`;
    })
    .join("\n");
}

export function buildRitualPrompt(
  mode: DailyRitualMode,
  snapshot: RitualSnapshot,
): string {
  const tz = safeTimeZone(snapshot.timezone);
  const now = snapshot.now ?? new Date();
  const today = snapshot.date || dayKey(now, tz);
  const trackerSummary = summarizeTodayTrackers(
    snapshot.metrics,
    snapshot.entries,
    today,
    tz,
    now,
  );

  const header = [
    `Date: ${today} (${tz})`,
    `Open today (${snapshot.openToday.length}):\n${summarizeTaskTitles(snapshot.openToday, 8)}`,
    `Completed today (${snapshot.completedToday.length}):\n${summarizeTaskTitles(snapshot.completedToday, 8)}`,
    `Overdue (${snapshot.overdue.length}):\n${summarizeTaskTitles(snapshot.overdue, 6)}`,
    `Trackers today:\n${trackerSummary}`,
  ].join("\n\n");

  if (mode === "morning") {
    return [
      "Give me a crisp Morning Briefing based on my actual Daydesk data below:",
      "",
      header,
      "",
      "Please cover:",
      "1. My top 2–3 priority tasks for today in recommended order (brief reason for each).",
      "2. Overdue triage suggestions — include reviewable proposal cards if rescheduling any overdue task helps.",
      "3. One concrete habit or tracker focus for today based on my current targets.",
    ].join("\n");
  }

  return [
    "Help me do a calm Evening Wind-down based on my actual Daydesk data below:",
    "",
    header,
    "",
    "Please cover:",
    "1. A quick wrap-up of what I completed today (keep it concise and honest).",
    "2. Reviewable proposal cards to snooze my unfinished open tasks to tomorrow (only if there are unfinished open tasks).",
    "3. A short 2–3 sentence journal reflection starter based on today's real activity (do not auto-save it).",
  ].join("\n");
}

function entryLocalDay(entry: MetricEntry, tz: string): string {
  return trackerDay(entry.end_at || entry.recorded_at, tz);
}

function aggregateDayItems(aggregation: Metric["aggregation"], items: MetricEntry[]): number {
  if (aggregation === "average") {
    return items.reduce((sum, item) => sum + item.value, 0) / items.length;
  }
  if (aggregation === "count") return items.length;
  if (aggregation === "max") {
    let maxVal = items[0].value;
    for (let i = 1; i < items.length; i++) {
      if (items[i].value > maxVal) maxVal = items[i].value;
    }
    return maxVal;
  }
  if (aggregation === "latest") {
    let best = items[0];
    let bestTs = Date.parse(best.end_at || best.recorded_at) || 0;
    for (let i = 1; i < items.length; i++) {
      const ts = Date.parse(items[i].end_at || items[i].recorded_at) || 0;
      if (ts >= bestTs) {
        bestTs = ts;
        best = items[i];
      }
    }
    return best.value;
  }
  if (aggregation === "percentage") {
    const positives = items.filter((item) => item.value > 0).length;
    return (positives / items.length) * 100;
  }
  return items.reduce((sum, item) => sum + item.value, 0);
}

function dailyValuesByDay(
  metric: Metric,
  entries: MetricEntry[],
  days: string[],
  tz: string,
): Map<string, number> {
  const daySet = new Set(days);
  const own = normalizeMetricEntries(metric, entries);
  const buckets = new Map<string, MetricEntry[]>();
  for (const e of own) {
    const d = entryLocalDay(e, tz);
    if (!d || !daySet.has(d)) continue;
    const list = buckets.get(d);
    if (list) list.push(e);
    else buckets.set(d, [e]);
  }
  const result = new Map<string, number>();
  for (const [d, items] of buckets.entries()) {
    if (items.length) result.set(d, aggregateDayItems(metric.aggregation, items));
  }
  return result;
}

function taskCompletionsByDay(
  tasks: Task[],
  days: string[],
  tz: string,
): Map<string, number> {
  const daySet = new Set(days);
  const counts = new Map<string, number>();
  for (const task of tasks) {
    if (!task.done) continue;
    const ts = task.completed_at || task.updated_at || task.due_at;
    if (!ts) continue;
    const d = dayKey(ts, tz);
    if (!d || !daySet.has(d)) continue;
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  return counts;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function avg(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

type CorrelationCandidate = { score: number; text: string; id: string };

function findBestTaskCorrelation(
  metrics: Metric[],
  metricMaps: Map<string, Map<string, number>>,
  taskMap: Map<string, number>,
  days: string[],
): CorrelationCandidate | null {
  if (taskMap.size < 3) return null;
  let best: CorrelationCandidate | null = null;
  for (const m of metrics) {
    const mMap = metricMaps.get(m.id);
    if (!mMap) continue;
    const overlap = days.filter((d) => mMap.has(d));
    if (overlap.length < 3) continue;
    const med = median(overlap.map((d) => mMap.get(d)!));
    const highDays = overlap.filter((d) => mMap.get(d)! > med);
    const lowDays = overlap.filter((d) => mMap.get(d)! <= med);
    if (!highDays.length || !lowDays.length) continue;

    const highAvg = avg(highDays.map((d) => taskMap.get(d) || 0));
    const lowAvg = avg(lowDays.map((d) => taskMap.get(d) || 0));
    const diff = highAvg - lowAvg;
    if (Math.abs(diff) < 0.75) continue;

    const score = Math.abs(diff) * overlap.length;
    const unit = metricUnit(m);
    const thresholdText =
      m.type === "yes_no"
        ? `days with ${m.title}`
        : `days with higher ${m.title} (> ${fmtNum(med)}${unit ? ` ${unit}` : ""})`;
    const text =
      diff > 0
        ? `On ${thresholdText}, you averaged ${fmtNum(highAvg)} tasks done vs ${fmtNum(lowAvg)} (${overlap.length}d)`
        : `On ${thresholdText}, you averaged fewer tasks done (${fmtNum(highAvg)} vs ${fmtNum(lowAvg)}, ${overlap.length}d)`;
    if (!best || score > best.score) {
      best = { id: `corr-task-${m.id}`, score, text };
    }
  }
  return best;
}

function evaluateMetricPairCorrelation(
  a: Metric,
  b: Metric,
  mapA: Map<string, number>,
  mapB: Map<string, number>,
  days: string[],
): CorrelationCandidate | null {
  const overlap = days.filter((d) => mapA.has(d) && mapB.has(d));
  if (overlap.length < 3) return null;
  const medA = median(overlap.map((d) => mapA.get(d)!));
  const highDays = overlap.filter((d) => mapA.get(d)! > medA);
  const lowDays = overlap.filter((d) => mapA.get(d)! <= medA);
  if (!highDays.length || !lowDays.length) return null;

  const highB = avg(highDays.map((d) => mapB.get(d)!));
  const lowB = avg(lowDays.map((d) => mapB.get(d)!));
  const base = Math.max(Math.abs(highB), Math.abs(lowB), 1e-6);
  const relDiff = (highB - lowB) / base;
  if (Math.abs(relDiff) < 0.2) return null;

  const unitB = metricUnit(b);
  const unitSuffix = unitB ? ` ${unitB}` : "";
  const labelA = a.type === "yes_no" ? `${a.title} days` : `higher ${a.title} days`;
  return {
    id: `corr-${a.id}-${b.id}`,
    score: Math.abs(relDiff) * overlap.length,
    text: `On ${labelA}, ${b.title} averaged ${fmtNum(highB)}${unitSuffix} vs ${fmtNum(lowB)}${unitSuffix} (${overlap.length}d)`,
  };
}

function findBestCorrelationInsight(
  metrics: Metric[],
  entriesByMetric: Map<string, MetricEntry[]>,
  tasks: Task[],
  days: string[],
  tz: string,
): TrackerInsight | null {
  const metricMaps = new Map<string, Map<string, number>>();
  for (const m of metrics) {
    const mEntries = entriesByMetric.get(m.id);
    if (!mEntries?.length) continue;
    const map = dailyValuesByDay(m, mEntries, days, tz);
    if (map.size >= 3) metricMaps.set(m.id, map);
  }
  if (!metricMaps.size) return null;

  const taskCandidate = findBestTaskCorrelation(
    metrics,
    metricMaps,
    taskCompletionsByDay(tasks, days, tz),
    days,
  );
  if (taskCandidate) {
    return { id: taskCandidate.id, tone: "correlation", text: taskCandidate.text };
  }

  let bestMetric: CorrelationCandidate | null = null;
  for (let i = 0; i < metrics.length; i++) {
    const mapA = metricMaps.get(metrics[i].id);
    if (!mapA) continue;
    for (let j = 0; j < metrics.length; j++) {
      if (i === j) continue;
      const mapB = metricMaps.get(metrics[j].id);
      if (!mapB) continue;
      const candidate = evaluateMetricPairCorrelation(metrics[i], metrics[j], mapA, mapB, days);
      if (candidate && (!bestMetric || candidate.score > bestMetric.score)) {
        bestMetric = candidate;
      }
    }
  }
  return bestMetric ? { id: bestMetric.id, tone: "correlation", text: bestMetric.text } : null;
}

function buildDailyProgressCandidate(
  m: Metric,
  s: ReturnType<typeof metricStats>,
): { priority: number; insight: TrackerInsight } | null {
  if (m.frequency !== "daily" || m.goal === null || m.goal <= 0) return null;
  const unit = metricUnit(m);
  const unitSuffix = unit ? ` ${unit}` : "";
  if (m.type === "yes_no") {
    if (s.count > 0 && s.goalMet) {
      return {
        priority: 2,
        insight: { id: `progress-${m.id}`, tone: "progress", text: `${m.title} · completed today` },
      };
    }
    return null;
  }
  const currentVal = s.value ?? 0;
  if (s.count > 0 && currentVal < m.goal) {
    const remaining = Math.max(0, m.goal - currentVal);
    return {
      priority: 4,
      insight: {
        id: `progress-${m.id}`,
        tone: "progress",
        text: `${m.title} at ${fmtNum(currentVal)} / ${fmtNum(m.goal)}${unitSuffix} — ${fmtNum(remaining)}${unitSuffix} to target`,
      },
    };
  }
  if (s.count > 0 && currentVal >= m.goal) {
    return {
      priority: 3,
      insight: {
        id: `progress-${m.id}`,
        tone: "progress",
        text: `${m.title} · hit ${fmtNum(currentVal)} / ${fmtNum(m.goal)}${unitSuffix} today`,
      },
    };
  }
  return {
    priority: 1,
    insight: {
      id: `progress-${m.id}`,
      tone: "progress",
      text: `${m.title} at 0 / ${fmtNum(m.goal)}${unitSuffix} — ${fmtNum(m.goal)}${unitSuffix} to target`,
    },
  };
}

export function computeTrackerInsights(
  metrics: Metric[],
  entries: MetricEntry[],
  tasks: Task[],
  tz: string,
  now: Date = new Date(),
): TrackerInsight[] {
  if (!metrics.length) return [];
  const zone = safeTimeZone(tz);
  const today = dayKey(now, zone);
  const todayRange = { start: today, end: today };
  const days14 = Array.from({ length: 14 }, (_, i) => shiftDay(today, -(13 - i)));

  const entriesByMetric = new Map<string, MetricEntry[]>();
  for (const entry of entries) {
    const bucket = entriesByMetric.get(entry.metric_id);
    if (bucket) bucket.push(entry);
    else entriesByMetric.set(entry.metric_id, [entry]);
  }

  const statsByMetric = new Map<string, ReturnType<typeof metricStats>>();
  let bestStreak: { metric: Metric; streak: number } | null = null;
  for (const m of metrics) {
    const s = metricStats(m, entriesByMetric.get(m.id) ?? [], todayRange, zone, now);
    statsByMetric.set(m.id, s);
    if (s.streak >= 2 && (!bestStreak || s.streak > bestStreak.streak)) {
      bestStreak = { metric: m, streak: s.streak };
    }
  }
  const streakUnit =
    bestStreak?.metric.frequency === "weekly"
      ? "week"
      : bestStreak?.metric.frequency === "monthly"
        ? "month"
        : "day";
  const streakInsight: TrackerInsight | null = bestStreak
    ? {
        id: `streak-${bestStreak.metric.id}`,
        tone: "streak",
        text: `${bestStreak.metric.title} · ${bestStreak.streak}-${streakUnit} streak`,
      }
    : null;

  const progressCandidates = metrics
    .map((m) => buildDailyProgressCandidate(m, statsByMetric.get(m.id)!))
    .filter((c): c is { priority: number; insight: TrackerInsight } => c !== null)
    .sort((a, b) => b.priority - a.priority);

  const progressInsight =
    progressCandidates.find(
      (c) => !bestStreak || c.insight.id !== `progress-${bestStreak.metric.id}`,
    )?.insight ??
    progressCandidates[0]?.insight ??
    null;

  const correlationInsight = findBestCorrelationInsight(
    metrics,
    entriesByMetric,
    tasks,
    days14,
    zone,
  );

  return [streakInsight, progressInsight, correlationInsight].filter(
    (item): item is TrackerInsight => item !== null,
  );
}

export function buildTrendsPrompt(
  metrics: Metric[],
  entries: MetricEntry[],
  tasks: Task[],
  tz: string,
  now: Date = new Date(),
): string {
  const zone = safeTimeZone(tz);
  const today = dayKey(now, zone);
  const start = shiftDay(today, -13);
  const range = { start, end: today };
  const days14 = Array.from({ length: 14 }, (_, i) => shiftDay(today, -(13 - i)));

  const metricLines = metrics.length
    ? metrics.slice(0, 12).map((m) => {
        const s = metricStats(m, entries, range, zone, now);
        const dayMap = dailyValuesByDay(m, entries, days14, zone);
        const unit = metricUnit(m);
        const goalText =
          m.goal !== null ? `, goal ${fmtNum(m.goal)}${unit ? ` ${unit}` : ""}/${m.frequency}` : "";
        const valText = formatMetricValue(m, s.value);
        const streakText = s.streak >= 2 ? `, ${s.streak}-${m.frequency === "weekly" ? "week" : m.frequency === "monthly" ? "month" : "day"} streak` : "";
        const avgText =
          s.dailyAverage !== null && m.aggregation === "sum"
            ? `, avg ${fmtNum(s.dailyAverage)}${unit ? ` ${unit}` : ""}/day`
            : "";
        return `- ${m.title}: ${dayMap.size}/14 days logged, ${m.aggregation} ${valText}${avgText}${goalText}${streakText}`;
      })
    : ["- No trackers yet"];

  const taskMap = taskCompletionsByDay(tasks, days14, zone);
  const completed14 = Array.from(taskMap.values()).reduce((a, b) => a + b, 0);
  const activeTaskDays = taskMap.size;

  return [
    `Analyze my last 14 days (${start} to ${today}, ${zone}) of Daydesk tracker & task data and give me concise, honest coaching:`,
    "",
    "Trackers (14-day summary):",
    ...metricLines,
    "",
    `Tasks completed in last 14 days: ${completed14} across ${activeTaskDays} active days.`,
    "",
    "Please highlight:",
    "1. What is going well (real streaks or consistency only).",
    "2. Any honest pattern or bottleneck (if data is sparse, say so plainly — do not invent correlations).",
    "3. One concrete, realistic adjustment for the next 7 days.",
  ].join("\n");
}
