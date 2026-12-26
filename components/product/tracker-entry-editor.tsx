"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Check, Minus, Plus, Trash2, X } from "lucide-react";
import { api } from "@/lib/client";
import { DateTimeSheetPicker } from "@/components/ui/native-pickers";
import { MOTION_DURATION } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { fromZonedInput, safeTimeZone, zonedInput } from "@/lib/dates";
import {
  entryControlForMetric,
  roundClean,
  type ChipSpec,
  type EntryControlSchema,
} from "@/lib/tracker-entry-controls";
import {
  durationValue,
  metricUnit,
  parseMetricEntry,
  type Metric,
  type MetricEntry,
} from "@/lib/tracking";
import { useVisualViewport } from "@/lib/use-visual-viewport";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import { RulerSlider } from "./ruler-slider";

const typeLabels: Record<Metric["type"], string> = {
  quantity: "Quantity",
  duration: "Duration",
  count: "Count",
  score: "Score",
  event: "Event",
  yes_no: "Yes / no",
  time_interval: "Time interval",
};

function fmtNum(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "0";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(
    value,
  );
}

function formatWhenPill(dtLocal: string, timezone: string) {
  const iso = fromZonedInput(dtLocal, timezone);
  if (!iso) return "Set date & time";
  const tz = safeTimeZone(timezone);
  const dateText = new Date(iso).toLocaleString(undefined, {
    timeZone: tz,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const shortTz =
    new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      timeZoneName: "short",
    })
      .formatToParts(new Date(iso))
      .find((p) => p.type === "timeZoneName")?.value || tz;
  return `${dateText} · ${shortTz}`;
}

type InputRenderContext = {
  metric: Metric;
  schema: EntryControlSchema;
  value: string;
  setValue: (next: string) => void;
  recordedAt: string;
  setRecordedAt: (next: string) => void;
  endAt: string;
  setEndAt: (next: string) => void;
  timezone: string;
  intervalPreview: number | null;
  resetValue: string;
  onExpandAnchor: (next: number) => void;
};

function QuickChipBar({
  chips,
  value,
  resetValue,
  fallbackBase,
  min,
  onSelect,
}: {
  chips: ChipSpec;
  value: string;
  resetValue: string;
  fallbackBase: number;
  min?: number;
  onSelect: (next: string) => void;
}) {
  function apply(amt: number) {
    if (chips.mode === "set") {
      onSelect(String(amt));
      return;
    }
    const base =
      value.trim() !== "" && Number.isFinite(Number(value))
        ? Number(value)
        : fallbackBase;
    const raw = roundClean(base + amt);
    onSelect(String(min !== undefined ? Math.max(min, raw) : raw));
  }

  return (
    <div className="ts-quick-chips">
      {chips.values.map((amt) => {
        const isActive = chips.mode === "set" && Number(value) === amt;
        const label =
          chips.mode === "set" ? String(amt) : amt > 0 ? `+${amt}` : String(amt);
        return (
          <button
            key={amt}
            type="button"
            className={`ts-chip-btn tabular ${isActive ? "is-selected" : ""}`}
            aria-pressed={chips.mode === "set" ? isActive : undefined}
            onClick={() => apply(amt)}
          >
            {label}
          </button>
        );
      })}
      {value !== "" && value !== resetValue && (
        <button
          type="button"
          className="ts-chip-btn is-reset"
          onClick={() => onSelect(resetValue)}
        >
          Reset
        </button>
      )}
    </div>
  );
}

function RulerInput(ctx: InputRenderContext) {
  const defaultVal = ctx.schema.kind === "ruler" ? ctx.schema.ruler.defaultValue : 0;
  const numericVal =
    ctx.value.trim() !== "" && Number.isFinite(Number(ctx.value))
      ? Number(ctx.value)
      : defaultVal;
  const lastRulerValueRef = useRef<number>(numericVal);
  if (ctx.schema.kind !== "ruler") return null;
  const { ruler, chips } = ctx.schema;
  return (
    <div className="ts-hero-box is-ruler">
      <RulerSlider
        value={numericVal}
        min={ruler.min}
        max={ruler.max}
        step={ruler.step}
        majorEvery={ruler.majorEvery}
        unit={ctx.metric.unit}
        allowNegative={ruler.allowNegative}
        label={`Adjust ${ctx.metric.title.toLowerCase()}`}
        onChange={(next) => {
          if (next !== lastRulerValueRef.current) {
            lastRulerValueRef.current = next;
            haptic("selection");
          }
          ctx.setValue(String(next));
        }}
        onCommitOutOfRange={(next) => ctx.onExpandAnchor(next)}
      />
      {chips && (
        <div className="ts-ruler-chips">
          <QuickChipBar
            chips={chips}
            value={ctx.value}
            resetValue={ctx.resetValue}
            fallbackBase={ruler.defaultValue}
            min={ruler.allowNegative ? undefined : ruler.min}
            onSelect={(next) => {
              const parsed = Number(next);
              if (Number.isFinite(parsed) && (parsed < ruler.min || parsed > ruler.max)) {
                ctx.onExpandAnchor(parsed);
              }
              ctx.setValue(next);
            }}
          />
        </div>
      )}
    </div>
  );
}

function StepperInput(ctx: InputRenderContext) {
  if (ctx.schema.kind !== "stepper") return null;
  const { min, step, defaultValue, chips } = ctx.schema;
  const current =
    ctx.value.trim() !== "" && Number.isFinite(Number(ctx.value))
      ? Number(ctx.value)
      : defaultValue;

  return (
    <div className="ts-hero-box">
      <div className="ts-stepper-row">
        <button
          type="button"
          className="ts-stepper-btn"
          aria-label={`Decrease ${ctx.metric.title.toLowerCase()}`}
          disabled={current <= min}
          onClick={() => ctx.setValue(String(Math.max(min, Math.round(current - step))))}
        >
          <Minus size={18} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <div className="ts-stepper-readout">
          <label htmlFor="ts-value-input" className="sr-only">
            Value
          </label>
          <input
            id="ts-value-input"
            className="ts-hero-input tabular"
            type="number"
            inputMode="numeric"
            step={step}
            min={min}
            value={ctx.value}
            onChange={(e) => ctx.setValue(e.target.value)}
            placeholder="0"
          />
          {ctx.metric.unit && (
            <span className="ts-hero-unit">{ctx.metric.unit}</span>
          )}
        </div>
        <button
          type="button"
          className="ts-stepper-btn"
          aria-label={`Increase ${ctx.metric.title.toLowerCase()}`}
          onClick={() => ctx.setValue(String(Math.max(min, Math.round(current + step))))}
        >
          <Plus size={18} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
      <QuickChipBar
        chips={chips}
        value={ctx.value}
        resetValue={ctx.resetValue}
        fallbackBase={0}
        min={min}
        onSelect={ctx.setValue}
      />
    </div>
  );
}

function ScoreInput(ctx: InputRenderContext) {
  if (ctx.schema.kind !== "score") return null;
  const { max } = ctx.schema;
  return (
    <div className="ts-hero-box">
      <div
        className="ts-rating-row"
        style={{ gridTemplateColumns: `repeat(${max}, 1fr)` }}
        role="radiogroup"
        aria-label={`Score from 1 to ${max}`}
      >
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={Number(ctx.value) === n}
            className={`ts-rating-pill tabular ${Number(ctx.value) === n ? "is-selected" : ""}`}
            onClick={() => ctx.setValue(String(n))}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="ts-rating-scale">
        <span>Low</span>
        <span>Great</span>
      </div>
    </div>
  );
}

function YesNoInput(ctx: InputRenderContext) {
  return (
    <div className="ts-hero-box">
      <div className="ts-yesno-row" role="radiogroup" aria-label="Completed">
        <button
          type="button"
          role="radio"
          aria-checked={ctx.value === "1"}
          className={`ts-yesno-btn ${ctx.value === "1" ? "is-selected" : ""}`}
          onClick={() => ctx.setValue("1")}
        >
          Yes, done
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={ctx.value === "0"}
          className={`ts-yesno-btn ${ctx.value === "0" ? "is-selected is-no" : ""}`}
          onClick={() => ctx.setValue("0")}
        >
          No / skipped
        </button>
      </div>
    </div>
  );
}

function TimeIntervalInput(ctx: InputRenderContext) {
  return (
    <div className="ts-hero-box">
      <div className="ts-interval-readout tabular">
        {ctx.intervalPreview !== null ? (
          <>
            <span className="ts-interval-num">{fmtNum(ctx.intervalPreview)}</span>
            <span className="ts-hero-unit">{ctx.metric.unit}</span>
          </>
        ) : (
          <span className="ts-interval-hint">Pick start &amp; end time</span>
        )}
      </div>
      <div className="ts-field-row">
        <div className="ts-field">
          <span>Started at</span>
          <DateTimeSheetPicker
            className="ts-input tabular"
            title="Started at"
            aria-label="Started at"
            timezone={ctx.timezone}
            clearable={false}
            value={ctx.recordedAt}
            onChange={ctx.setRecordedAt}
          />
        </div>
        <div className="ts-field">
          <span>Ended at</span>
          <DateTimeSheetPicker
            className="ts-input tabular"
            title="Ended at"
            aria-label="Ended at"
            timezone={ctx.timezone}
            clearable={false}
            value={ctx.endAt}
            min={ctx.recordedAt}
            onChange={ctx.setEndAt}
          />
        </div>
      </div>
      <p className="ts-tz-note">Timezone: {ctx.timezone}</p>
    </div>
  );
}

const ENTRY_INPUT_RENDERERS: Record<
  Metric["type"],
  (ctx: InputRenderContext) => ReactNode
> = {
  quantity: RulerInput,
  duration: RulerInput,
  count: StepperInput,
  event: StepperInput,
  score: ScoreInput,
  yes_no: YesNoInput,
  time_interval: TimeIntervalInput,
};

type EntryGoalPreview = {
  text: string;
  badge: string;
  basePct: number;
  nextPct: number;
  reached: boolean;
};

function resolveInitialEntryValue(
  entry: MetricEntry | null,
  schema: ReturnType<typeof entryControlForMetric>,
  metric: Metric,
  lastValue: number | null,
): string {
  if (entry) return String(entry.value);
  if (schema.kind === "ruler") {
    return metric.aggregation === "latest" && lastValue !== null
      ? String(lastValue)
      : String(schema.ruler.defaultValue);
  }
  if (schema.kind === "stepper" || schema.kind === "score" || schema.kind === "yes_no") {
    return String(schema.defaultValue);
  }
  return "";
}

function computeLatestGoalPreview(
  base: number,
  nextVal: number,
  targetValue: number,
  unit: string,
  lastValue: number | null,
  parsedNum: number | null,
): EntryGoalPreview {
  const diff =
    lastValue !== null && parsedNum !== null && Number.isFinite(parsedNum)
      ? roundClean(parsedNum - lastValue)
      : null;
  const toGoal = roundClean(Math.abs(nextVal - targetValue));
  const badge =
    toGoal === 0
      ? "Goal reached"
      : diff !== null && diff !== 0
        ? `${diff > 0 ? "+" : ""}${fmtNum(diff)} ${unit}`
        : `${fmtNum(toGoal)} ${unit} from goal`;
  const ratio =
    nextVal > 0 ? (Math.min(base, targetValue) / Math.max(base, targetValue)) * 100 : 0;
  return {
    text: `${fmtNum(base)} → ${fmtNum(nextVal)} ${unit}`,
    badge,
    basePct: Math.min(100, Math.max(0, ratio)),
    nextPct: toGoal === 0 ? 100 : 65,
    reached: toGoal === 0,
  };
}

function computeEntryGoalPreview(
  metric: Metric,
  currentValue: number | null,
  targetValue: number | null,
  lastValue: number | null,
  parsedNum: number | null,
  entry: MetricEntry | null,
): EntryGoalPreview | null {
  if (targetValue === null || targetValue <= 0) return null;
  if (
    metric.aggregation === "average" ||
    metric.aggregation === "percentage" ||
    metric.aggregation === "streak"
  ) {
    return null;
  }
  const base = currentValue ?? 0;
  const hasNum = parsedNum !== null && Number.isFinite(parsedNum);
  const delta = hasNum
    ? metric.aggregation === "count"
      ? entry ? 0 : 1
      : parsedNum - (entry ? entry.value : 0)
    : 0;
  const additive = metric.aggregation === "sum" || metric.aggregation === "count";
  const nextVal = additive ? roundClean(base + delta) : hasNum ? parsedNum : base;
  const unit = metricUnit(metric);

  if (metric.aggregation === "latest") {
    return computeLatestGoalPreview(base, nextVal, targetValue, unit, lastValue, parsedNum);
  }
  const basePct = Math.min(100, Math.max(0, (base / targetValue) * 100));
  const nextPct = Math.min(100, Math.max(0, (nextVal / targetValue) * 100));
  const reached = nextVal >= targetValue;
  return {
    text: `${fmtNum(base)} → ${fmtNum(nextVal)} / ${fmtNum(targetValue)} ${unit}`,
    badge: reached ? "Goal reached" : delta > 0 ? `+${fmtNum(delta)} ${unit}` : `${Math.round(nextPct)}%`,
    basePct,
    nextPct,
    reached,
  };
}

function EntryPreviewBanner({ preview }: { preview: EntryGoalPreview | null }) {
  if (!preview) return null;
  return (
    <div className={`ts-preview ${preview.reached ? "is-reached" : ""}`}>
      <div className="ts-preview-head">
        <span className="tabular">{preview.text}</span>
        <span className={`ts-preview-badge tabular ${preview.reached ? "is-reached" : ""}`}>
          {preview.badge}
        </span>
      </div>
      <div className="ts-preview-track">
        <div className="ts-preview-base" style={{ width: `${preview.basePct}%` }} />
        <div className="ts-preview-new" style={{ width: `${preview.nextPct}%` }} />
      </div>
    </div>
  );
}

export function EntryEditor({
  metric,
  entry,
  timezone,
  currentValue = null,
  targetValue = null,
  lastValue = null,
  onClose,
  onSaved,
}: {
  metric: Metric;
  entry: MetricEntry | null;
  timezone: string;
  currentValue?: number | null;
  targetValue?: number | null;
  lastValue?: number | null;
  onClose: () => void;
  onSaved: (message: string) => void | Promise<void>;
}) {
  const [rulerAnchor, setRulerAnchor] = useState<number | null>(
    entry ? entry.value : lastValue,
  );
  const schema = useMemo(
    () => entryControlForMetric(metric, rulerAnchor),
    [metric, rulerAnchor],
  );
  const resetValue = useMemo(
    () => resolveInitialEntryValue(entry, schema, metric, lastValue),
    [entry, schema, metric, lastValue],
  );

  const [value, setValue] = useState(resetValue);
  const [recordedAt, setRecordedAt] = useState(() =>
    zonedInput(entry?.recorded_at || new Date().toISOString(), timezone),
  );
  const [endAt, setEndAt] = useState(() => zonedInput(entry?.end_at || null, timezone));
  const [notes, setNotes] = useState(entry?.notes || "");
  const [tags, setTags] = useState(entry?.tags || "");
  const [whenOpen, setWhenOpen] = useState(Boolean(entry || metric.type === "time_interval"));
  const [detailsOpen, setDetailsOpen] = useState(Boolean(entry?.notes || entry?.tags));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLFormElement>(null);
  const vp = useVisualViewport();

  const { handleProps } = useSheetDrag({
    onClose,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    disabled: busy,
    active: !closing,
  });

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !closing && !e.defaultPrevented) {
        e.preventDefault();
        setClosing(true);
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, MOTION_DURATION.exit);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, closing, onClose]);

  function requestClose(delay = 0) {
    if (closing) return;
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    const startExit = () => {
      setClosing(true);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, MOTION_DURATION.exit);
    };
    if (delay > 0) {
      closeTimerRef.current = setTimeout(startExit, delay);
    } else {
      startExit();
    }
  }

  const intervalPreview = useMemo(() => {
    if (metric.type !== "time_interval" || !recordedAt || !endAt) return null;
    const startIso = fromZonedInput(recordedAt, timezone);
    const endIso = fromZonedInput(endAt, timezone);
    if (!startIso || !endIso || Date.parse(endIso) <= Date.parse(startIso)) return null;
    try {
      return durationValue(startIso, endIso, metric.unit);
    } catch {
      return null;
    }
  }, [metric, recordedAt, endAt, timezone]);

  const parsedNum =
    metric.type === "time_interval"
      ? intervalPreview
      : value.trim() === ""
        ? null
        : Number(value);

  const preview = useMemo(
    () =>
      computeEntryGoalPreview(metric, currentValue, targetValue, lastValue, parsedNum, entry),
    [metric, currentValue, targetValue, lastValue, parsedNum, entry],
  );

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (value.trim() === "" && metric.type !== "time_interval") throw new Error("Enter a value.");
      const recordedIso = fromZonedInput(recordedAt, timezone);
      if (!recordedIso) throw new Error("Enter a valid date and time.");
      const endIso = endAt ? fromZonedInput(endAt, timezone) : null;
      if (endAt && !endIso) throw new Error("Enter a valid date and time.");
      const payload = parseMetricEntry(
        { metric_id: metric.id, value: Number(value), recorded_at: recordedIso, end_at: endIso, notes, tags },
        metric,
      );
      await api(entry ? `metric-entries/${entry.id}` : "metric-entries", entry ? "PATCH" : "POST", payload);
      await onSaved(entry ? "Entry updated" : "Entry logged");
      setJustSaved(true);
      requestClose(220);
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
      await api(`metric-entries/${entry!.id}`, "DELETE");
      await onSaved("Entry deleted");
      requestClose(0);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (typeof document === "undefined") return null;
  const InputComponent = ENTRY_INPUT_RENDERERS[metric.type];
  const submitLabel = busy ? "Saving…" : entry ? "Save changes" : "Log entry";

  return createPortal(
    <div
      ref={backdropRef}
      className={`ts-backdrop ${closing ? "is-closing" : ""}`}
      style={vp.style}
      data-kb-open={vp.keyboardOpen ? "true" : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ts-entry-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) requestClose();
      }}
    >
      <div ref={sheetRef} className={`ts-sheet ${closing ? "is-closing" : ""}`}>
        <div {...handleProps}>
          <div className="ts-handle-wrap" aria-hidden="true">
            <div className="ts-handle" />
          </div>
          <header className="ts-header">
            <div>
              <h2 className="ts-title" id="ts-entry-title">
                {entry ? `Edit ${metric.title.toLowerCase()}` : `Log ${metric.title.toLowerCase()}`}
              </h2>
              <p className="ts-subtitle">
                {typeLabels[metric.type]}
                {metric.unit ? ` · ${metric.unit}` : ""}
              </p>
            </div>
            <button
              type="button"
              className="ts-close-btn"
              aria-label="Close"
              disabled={busy}
              onClick={() => requestClose()}
            >
              <X size={16} strokeWidth={2.2} />
            </button>
          </header>
        </div>

        <form ref={bodyRef} id="ts-entry-form" className="ts-body" onSubmit={save} noValidate>
          <InputComponent
            metric={metric}
            schema={schema}
            value={value}
            setValue={setValue}
            recordedAt={recordedAt}
            setRecordedAt={setRecordedAt}
            endAt={endAt}
            setEndAt={setEndAt}
            timezone={timezone}
            intervalPreview={intervalPreview}
            resetValue={resetValue}
            onExpandAnchor={setRulerAnchor}
          />

          <EntryPreviewBanner preview={preview} />

          {metric.type !== "time_interval" && (
            <>
              <div className="ts-meta-row">
                <span className="ts-meta-label">When</span>
                <button
                  type="button"
                  className="ts-meta-pill tabular"
                  aria-expanded={whenOpen}
                  onClick={() => setWhenOpen((v) => !v)}
                >
                  <CalendarDays size={14} aria-hidden="true" />
                  <span>{formatWhenPill(recordedAt, timezone)}</span>
                </button>
              </div>
              {whenOpen && (
                <div className="ts-collapsible">
                  <div className="ts-field">
                    <span>Date &amp; time</span>
                    <DateTimeSheetPicker
                      className="ts-input tabular"
                      title="Date & time"
                      aria-label="Date & time"
                      timezone={timezone}
                      clearable={false}
                      value={recordedAt}
                      onChange={setRecordedAt}
                    />
                  </div>
                  <p className="ts-tz-note">Dates use your planning timezone ({timezone}).</p>
                </div>
              )}
            </>
          )}

          <button
            type="button"
            className="ts-disclosure"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
          >
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{detailsOpen ? "Hide note & tags" : "Add note or tags"}</span>
          </button>

          {detailsOpen && (
            <div className="ts-collapsible">
              <label className="ts-field">
                <span>
                  Notes <small className="ts-hint">optional</small>
                </span>
                <textarea
                  className="ts-textarea"
                  rows={2}
                  maxLength={5000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="How did it go?"
                />
              </label>
              <label className="ts-field">
                <span>
                  Tags <small className="ts-hint">comma separated</small>
                </span>
                <input
                  className="ts-input"
                  maxLength={500}
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="morning, chapter 4…"
                />
              </label>
            </div>
          )}

          {error && (
            <p className="ts-error" role="alert">
              {error}
            </p>
          )}
        </form>

        <footer className="ts-footer">
          {entry && (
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
          <button
            type="submit"
            form="ts-entry-form"
            className={`ts-btn-primary ${justSaved ? "is-saved" : ""}`}
            data-state={justSaved ? "saved" : busy ? "saving" : "ready"}
            disabled={busy || justSaved}
          >
            {justSaved ? (
              <>
                <Check size={15} strokeWidth={2.5} className="ai-icon-pop" />
                <span>Logged</span>
              </>
            ) : (
              submitLabel
            )}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
