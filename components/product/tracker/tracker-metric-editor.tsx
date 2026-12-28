"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Pin, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client";
import { MOTION_DURATION } from "@/lib/motion";
import { SheetSelect, SheetStepProvider, SheetStepRoot, SheetStepSlot } from "@/components/ui/native-pickers";
import { useVisualViewport } from "@/lib/use-visual-viewport";
import {
  changeMetricType,
  resolveMetricUnitEdit,
  resolveMetricUpdate,
} from "@/lib/tracker-config";
import {
  AGGREGATIONS,
  METRIC_TYPES,
  isMetricPinned,
  metricUnit,
  parseMetric,
  type Metric,
  type MetricInput,
} from "@/lib/tracking";
import {
  aggregationLabels,
  defaultMetric,
  frequencyLabels,
  typeLabels,
} from "@/lib/tracker-helpers";
import { TrackerIcon, TrackerIconPicker } from "../tracker-icon-picker";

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

export function MetricEditor({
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

  useEffect(() => {
    if (iconPickerOpen) return;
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
  }, [busy, closing, iconPickerOpen, onClose]);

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
            <SheetStepProvider>
            <SheetStepRoot>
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
            </SheetStepRoot>
            <SheetStepSlot onCloseSheet={() => { if (!busy) requestClose(); }} />
            </SheetStepProvider>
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

