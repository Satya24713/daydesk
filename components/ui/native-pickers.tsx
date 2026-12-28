"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { dayKey, fromZonedInput, pad2, safeTimeZone } from "@/lib/dates";
import { haptic } from "@/lib/haptics";
import { useSheetDrag } from "@/lib/use-sheet-drag";

export type SheetSelectOption = {
  value: string;
  label: string;
  description?: string;
};

type ActiveSheetStep = {
  id: string;
  title: string;
  onBack: () => void;
};

type SheetStepContextValue = {
  activeStep: ActiveSheetStep | null;
  slotEl: HTMLDivElement | null;
  setSlotEl: (el: HTMLDivElement | null) => void;
  openStep: (step: ActiveSheetStep) => void;
  closeStep: (id: string) => void;
};

const SheetStepContext = createContext<SheetStepContextValue | null>(null);

const activeSheetStepClosers: Array<{ id: string; onBack: () => void }> = [];

export function closeActiveSheetStep(): boolean {
  const top = activeSheetStepClosers[activeSheetStepClosers.length - 1];
  if (!top) return false;
  top.onBack();
  return true;
}

export function useSheetStep() {
  return useContext(SheetStepContext);
}

export function SheetStepProvider({ children }: { children: ReactNode }) {
  const [activeStep, setActiveStep] = useState<ActiveSheetStep | null>(null);
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);

  const openStep = useCallback((step: ActiveSheetStep) => {
    setActiveStep(step);
  }, []);

  const closeStep = useCallback((id: string) => {
    setActiveStep((prev) => (prev?.id === id ? null : prev));
  }, []);

  const value = useMemo(
    () => ({ activeStep, slotEl, setSlotEl, openStep, closeStep }),
    [activeStep, slotEl, openStep, closeStep],
  );

  return (
    <SheetStepContext.Provider value={value}>
      {children}
    </SheetStepContext.Provider>
  );
}

/**
 * Renders the swapped Step 2 view inside a parent sheet's slot (header with Back arrow + content).
 * Place inside a sheet container wrapped by `<SheetStepProvider>`.
 */
export function SheetStepSlot({ onCloseSheet }: { onCloseSheet?: () => void }) {
  const ctx = useSheetStep();
  const localSlotRef = useRef<HTMLDivElement>(null);
  const setSlotEl = ctx?.setSlotEl;

  useEffect(() => {
    if (!setSlotEl) return;
    setSlotEl(localSlotRef.current);
    return () => setSlotEl(null);
  }, [setSlotEl]);

  const activeStep = ctx?.activeStep ?? null;

  useEffect(() => {
    if (!activeStep) return;
    const entry = { id: activeStep.id, onBack: activeStep.onBack };
    activeSheetStepClosers.push(entry);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (activeSheetStepClosers[activeSheetStepClosers.length - 1] !== entry) return;
      e.preventDefault();
      e.stopPropagation();
      entry.onBack();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      const idx = activeSheetStepClosers.lastIndexOf(entry);
      if (idx >= 0) activeSheetStepClosers.splice(idx, 1);
    };
  }, [activeStep]);

  if (!ctx) return null;

  return (
    <div
      className={activeStep ? "sheet-step-enter flex flex-col flex-1 min-h-0" : "hidden"}
      aria-hidden={!activeStep}
    >
      {activeStep && (
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                haptic("light");
                activeStep.onBack();
              }}
              aria-label="Back"
              className="h-9 w-9 -ml-1.5 inline-flex items-center justify-center rounded-full text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
            >
              <ChevronLeft size={20} strokeWidth={2.2} />
            </button>
            <h3 className="text-[15px] font-semibold text-[var(--text-primary)] m-0 truncate">
              {activeStep.title}
            </h3>
          </div>
          {onCloseSheet && (
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Close"
              className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors shrink-0"
            >
              <X size={17} />
            </button>
          )}
        </div>
      )}
      <div ref={localSlotRef} className="flex flex-col flex-1 min-h-0 overflow-hidden" />
    </div>
  );
}

/**
 * Wraps Step 1 content inside a `<SheetStepProvider>` so it hides cleanly when Step 2 is active,
 * preserving form state and scroll position without unmounting.
 */
export function SheetStepRoot({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ctx = useSheetStep();
  const hidden = Boolean(ctx?.activeStep);
  const hadStepRef = useRef(false);
  const [returning, setReturning] = useState(false);

  useEffect(() => {
    if (hidden) {
      hadStepRef.current = true;
      setReturning(false);
    } else if (hadStepRef.current) {
      hadStepRef.current = false;
      setReturning(true);
      const timer = window.setTimeout(() => setReturning(false), 240);
      return () => window.clearTimeout(timer);
    }
  }, [hidden]);

  return (
    <div
      className={`${hidden ? "hidden" : returning ? "sheet-step-return" : "contents"} ${className}`.trim()}
      aria-hidden={hidden || undefined}
    >
      {children}
    </div>
  );
}

export function BottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const { handleProps } = useSheetDrag({
    onClose,
    sheetRef,
    backdropRef,
    active: rendered && !closing,
  });

  useEffect(() => {
    if (open) {
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setClosing(false);
      setRendered(true);
    } else if (rendered) {
      setClosing(true);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      exitTimerRef.current = setTimeout(() => {
        exitTimerRef.current = null;
        setRendered(false);
        setClosing(false);
        previousFocusRef.current?.focus?.();
        previousFocusRef.current = null;
      }, 180);
    }
  }, [open, rendered]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      const sheet = sheetRef.current;
      if (!sheet || sheet.contains(document.activeElement)) return;
      const firstFocusable = sheet.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex="0"]',
      );
      firstFocusable?.focus?.();
    }, 30);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab" && sheetRef.current) {
        const focusables = Array.from(
          sheetRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!rendered || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={backdropRef}
      className={`np-backdrop fixed inset-0 z-[140] flex items-end sm:items-center justify-center bg-[var(--overlay-bg)] backdrop-blur-[2px] ${closing ? "is-closing" : ""}`}
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={title || "Picker"}
        className={`np-sheet w-full sm:max-w-md bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[var(--border-subtle)] max-h-[85dvh] flex flex-col overflow-hidden ${closing ? "is-closing" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetStepProvider>
          <SheetStepRoot>
            <div {...handleProps}>
              <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
                <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border-subtle)]">
                <h3 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
                  {title || "Choose an option"}
                </h3>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close picker"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <X size={17} />
                </button>
              </div>
            </div>
            {children}
          </SheetStepRoot>
          <SheetStepSlot onCloseSheet={onClose} />
        </SheetStepProvider>
      </div>
    </div>,
    document.body,
  );
}

export function SheetSelect({
  value,
  onChange,
  options,
  placeholder = "Select…",
  title,
  searchable = false,
  searchPlaceholder = "Search options…",
  className = "",
  id,
  "aria-label": ariaLabel,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SheetSelectOption[];
  placeholder?: string;
  title?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState("");
  const stepId = useId();
  const sheetStep = useSheetStep();
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const setOpen = useCallback((next: boolean) => {
    if (next) setQuery("");
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  }, [isControlled, onOpenChange]);

  const stepTitle = title || ariaLabel || "Select";
  useEffect(() => {
    if (!sheetStep) return;
    if (open) {
      sheetStep.openStep({
        id: stepId,
        title: stepTitle,
        onBack: () => setOpen(false),
      });
    } else {
      sheetStep.closeStep(stepId);
    }
    return () => {
      sheetStep.closeStep(stepId);
    };
  }, [open, sheetStep, stepId, stepTitle, setOpen]);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)),
    );
  }, [options, query]);

  function openSheet() {
    if (disabled) return;
    haptic("light");
    setOpen(true);
  }

  return (
    <>
      {!hideTrigger && (
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={openSheet}
          className={`flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
        >
          <span className="truncate flex-1">
            {selected ? selected.label : placeholder}
          </span>
          <ChevronDown size={14} className="shrink-0 opacity-60" aria-hidden="true" />
        </button>
      )}

      {(() => {
        const panel = (
          <>
        {searchable && (
          <div className="px-4 pt-3 pb-2 border-b border-[var(--border-subtle)]">
            <div className="relative flex items-center">
              <Search
                size={15}
                className="absolute left-3 text-[var(--text-muted)] pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full pl-9 pr-8 py-2 text-[14px] rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          role="listbox"
          aria-label={title || ariaLabel || "Options"}
          className="overflow-y-auto p-2 space-y-1 flex-1"
        >
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No matching options
            </p>
          ) : (
            filtered.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    haptic("selection");
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors ${
                    isSelected
                      ? "bg-[var(--blue-soft)] text-[var(--accent)] font-medium"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] leading-snug truncate">
                      {opt.label}
                    </div>
                    {opt.description && (
                      <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  )}
                </button>
              );
            })
          )}
        </div>
          </>
        );
        if (sheetStep) {
          return open && sheetStep.slotEl
            ? createPortal(panel, sheetStep.slotEl)
            : null;
        }
        return (
          <BottomSheet
            open={open}
            title={stepTitle}
            onClose={() => setOpen(false)}
          >
            {panel}
          </BottomSheet>
        );
      })()}
    </>
  );
}

type DateTimeParts = {
  year: number;
  month: number; // 0-11
  day: number; // 1-31
  hour24: number; // 0-23
  minute: number; // 0-59
};

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const SWIPE_MONTH_THRESHOLD = 48;

function parseYmdHm(value: string, todayYmd: string): DateTimeParts {
  const match = value
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (match) {
    return {
      year: Number(match[1]),
      month: Number(match[2]) - 1,
      day: Number(match[3]),
      hour24: Number(match[4]),
      minute: Number(match[5]),
    };
  }
  const [y, m, d] = todayYmd.split("-").map(Number);
  return {
    year: y || new Date().getFullYear(),
    month: (m ? m - 1 : new Date().getMonth()),
    day: d || new Date().getDate(),
    hour24: 9,
    minute: 0,
  };
}

function formatYmdHm(parts: DateTimeParts): string {
  return `${String(parts.year).padStart(4, "0")}-${pad2(parts.month + 1)}-${pad2(parts.day)}T${pad2(parts.hour24)}:${pad2(parts.minute)}`;
}

function addDaysToYmd(ymd: string, delta: number): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth(),
    day: dt.getUTCDate(),
  };
}

function formatPickerDisplay(value: string, timezone?: string, placeholder = "Set date & time"): string {
  if (!value) return placeholder;
  const tz = timezone ? safeTimeZone(timezone) : undefined;
  const iso = timezone ? fromZonedInput(value, timezone) : null;
  const date = iso ? new Date(iso) : new Date(value);
  if (!Number.isFinite(date.getTime())) return placeholder;
  return date.toLocaleString(undefined, {
    ...(tz ? { timeZone: tz } : {}),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const WHEEL_ITEM_HEIGHT = 36;
export const HOUR_ITEMS = Array.from({ length: 12 }, (_, i) => i + 1);
export const MINUTE_ITEMS = Array.from({ length: 60 }, (_, i) => i);
export const PERIOD_ITEMS: Array<"AM" | "PM"> = ["AM", "PM"];

export function WheelColumn<T extends string | number>({
  items,
  selectedValue,
  ariaLabel,
  onSelect,
  formatItem = (v) => (typeof v === "number" ? pad2(v) : v),
}: {
  items: T[];
  selectedValue: T;
  ariaLabel: string;
  onSelect: (value: T) => void;
  formatItem?: (value: T) => string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastIndexRef = useRef<number>(Math.max(0, items.indexOf(selectedValue)));
  const programmaticRef = useRef(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const idx = Math.max(0, items.indexOf(selectedValue));
    const targetTop = idx * WHEEL_ITEM_HEIGHT;
    lastIndexRef.current = idx;
    if (Math.abs(el.scrollTop - targetTop) > 1) {
      programmaticRef.current = true;
      el.scrollTop = targetTop;
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = setTimeout(() => {
        programmaticRef.current = false;
      }, 120);
    }
  }, [items, selectedValue]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    };
  }, []);

  function handleScroll() {
    const el = scrollerRef.current;
    if (!el || programmaticRef.current) return;
    const rawIdx = Math.round(el.scrollTop / WHEEL_ITEM_HEIGHT);
    const idx = Math.max(0, Math.min(items.length - 1, rawIdx));
    if (idx !== lastIndexRef.current) {
      lastIndexRef.current = idx;
      haptic("selection");
      onSelect(items[idx]);
    }
  }

  return (
    <div className="relative h-[108px] w-16 overflow-hidden">
      <div
        ref={scrollerRef}
        role="listbox"
        aria-label={ariaLabel}
        onScroll={handleScroll}
        className="h-full overflow-y-auto snap-y snap-mandatory overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          paddingTop: `${WHEEL_ITEM_HEIGHT}px`,
          paddingBottom: `${WHEEL_ITEM_HEIGHT}px`,
          WebkitOverflowScrolling: "touch",
        }}
      >
        {items.map((item) => {
          const isSelected = item === selectedValue;
          return (
            <button
              key={String(item)}
              type="button"
              role="option"
              aria-selected={isSelected}
              onClick={() => {
                const el = scrollerRef.current;
                const idx = items.indexOf(item);
                if (idx >= 0) {
                  lastIndexRef.current = idx;
                  el?.scrollTo({
                    top: idx * WHEEL_ITEM_HEIGHT,
                    behavior: "smooth",
                  });
                }
                if (!isSelected) {
                  haptic("selection");
                  onSelect(item);
                }
              }}
              className={`h-[36px] w-full snap-center flex items-center justify-center text-[17px] tabular-nums transition-all duration-150 ${
                isSelected
                  ? "font-semibold text-[var(--text-primary)] scale-100"
                  : "font-medium text-[var(--text-muted)]/75 scale-90"
              }`}
            >
              {formatItem(item)}
            </button>
          );
        })}
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-[var(--bg-canvas)] to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[var(--bg-canvas)] to-transparent"
      />
    </div>
  );
}

export function DateTimeSheetPicker({
  value,
  onChange,
  timezone = "Asia/Kolkata",
  title = "Date & time",
  placeholder = "Set date & time",
  displayValue,
  clearable = true,
  min,
  className = "",
  id,
  "aria-label": ariaLabel,
  disabled = false,
  showIcon = false,
}: {
  value: string;
  onChange: (next: string) => void;
  timezone?: string;
  title?: string;
  placeholder?: string;
  displayValue?: string;
  clearable?: boolean;
  min?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  showIcon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const stepId = useId();
  const sheetStep = useSheetStep();
  useEffect(() => {
    if (!sheetStep) return;
    if (open) {
      sheetStep.openStep({
        id: stepId,
        title,
        onBack: () => setOpen(false),
      });
    } else {
      sheetStep.closeStep(stepId);
    }
    return () => {
      sheetStep.closeStep(stepId);
    };
  }, [open, sheetStep, stepId, title]);
  const [todayYmd, setTodayYmd] = useState(
    () => dayKey(new Date(), timezone) || new Date().toISOString().slice(0, 10),
  );
  const [draft, setDraft] = useState<DateTimeParts>(() =>
    parseYmdHm(value, todayYmd),
  );
  const [viewYear, setViewYear] = useState(draft.year);
  const [viewMonth, setViewMonth] = useState(draft.month);
  const [monthSlideDir, setMonthSlideDir] = useState<"next" | "prev" | null>(null);
  const calTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  function openSheet() {
    if (disabled) return;
    const currentTodayYmd =
      dayKey(new Date(), timezone) || new Date().toISOString().slice(0, 10);
    setTodayYmd(currentTodayYmd);
    const initial = parseYmdHm(value, currentTodayYmd);
    setDraft(initial);
    setViewYear(initial.year);
    setViewMonth(initial.month);
    setMonthSlideDir(null);
    haptic("light");
    setOpen(true);
  }

  const minYmd = min && /^\d{4}-\d{2}-\d{2}/.test(min) ? min.slice(0, 10) : "";

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const cells: Array<{ day: number; ymd: string } | null> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${String(viewYear).padStart(4, "0")}-${pad2(viewMonth + 1)}-${pad2(d)}`;
      cells.push({ day: d, ymd });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const monthLabel = useMemo(() => {
    const dt = new Date(Date.UTC(viewYear, viewMonth, 15));
    return dt.toLocaleString(undefined, {
      timeZone: "UTC",
      month: "long",
      year: "numeric",
    });
  }, [viewYear, viewMonth]);

  const selectedYmd = `${String(draft.year).padStart(4, "0")}-${pad2(draft.month + 1)}-${pad2(draft.day)}`;
  const isPm = draft.hour24 >= 12;
  const hour12 = draft.hour24 % 12 === 0 ? 12 : draft.hour24 % 12;

  function stepMonth(delta: number) {
    haptic("selection");
    setMonthSlideDir(delta > 0 ? "next" : "prev");
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  }

  function applyQuickDay(offsetDays: number) {
    const target = addDaysToYmd(todayYmd, offsetDays);
    const chipYmd = `${String(target.year).padStart(4, "0")}-${pad2(target.month + 1)}-${pad2(target.day)}`;
    if (minYmd && chipYmd < minYmd) return;
    haptic("selection");
    const curKey = viewYear * 12 + viewMonth;
    const nextKey = target.year * 12 + target.month;
    if (nextKey !== curKey) {
      setMonthSlideDir(nextKey > curKey ? "next" : "prev");
    }
    setDraft((prev) => ({ ...prev, ...target }));
    setViewYear(target.year);
    setViewMonth(target.month);
  }

  function selectHour12(nextHour12: number) {
    setDraft((prev) => {
      const pm = prev.hour24 >= 12;
      const base = nextHour12 % 12;
      return {
        ...prev,
        hour24: pm ? base + 12 : base,
      };
    });
  }

  function selectMinute(nextMinute: number) {
    setDraft((prev) => ({
      ...prev,
      minute: nextMinute,
    }));
  }

  function setPeriod(pm: boolean) {
    if (pm === isPm) return;
    haptic("selection");
    setDraft((prev) => ({
      ...prev,
      hour24: pm ? (prev.hour24 % 12) + 12 : prev.hour24 % 12,
    }));
  }

  const triggerText =
    displayValue ?? formatPickerDisplay(value, timezone, placeholder);

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openSheet}
        className={`inline-flex items-center gap-1.5 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      >
        {showIcon && (
          <CalendarDays size={14} className="shrink-0 opacity-75" aria-hidden="true" />
        )}
        <span className={`truncate ${!value ? "text-[var(--text-muted)]" : ""}`}>
          {triggerText}
        </span>
      </button>

      {(() => {
        const panel = (
          <>
        <div className="overflow-y-auto px-4 py-3 space-y-3.5">
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {[
              { label: "Today", offset: 0 },
              { label: "Tomorrow", offset: 1 },
              { label: "Next Week", offset: 7 },
            ].map((chip) => {
              const target = addDaysToYmd(todayYmd, chip.offset);
              const chipYmd = `${String(target.year).padStart(4, "0")}-${pad2(target.month + 1)}-${pad2(target.day)}`;
              const active = selectedYmd === chipYmd;
              const isBeforeMin = Boolean(minYmd && chipYmd < minYmd);
              return (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isBeforeMin}
                  onClick={() => applyQuickDay(chip.offset)}
                  className={`shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-full text-[12px] font-medium transition-colors ${
                    isBeforeMin
                      ? "bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"
                      : active
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--border-subtle)]"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
            {clearable && (
              <button
                type="button"
                onClick={() => {
                  haptic("selection");
                  onChange("");
                  setOpen(false);
                }}
                className="shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-full text-[12px] font-medium bg-[var(--high-soft)] text-[var(--high)] hover:bg-[#fee2e2] transition-colors ml-auto"
              >
                Clear
              </button>
            )}
          </div>

          <div
            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (!t) return;
              calTouchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchEnd={(e) => {
              const start = calTouchStartRef.current;
              calTouchStartRef.current = null;
              const t = e.changedTouches[0];
              if (!start || !t) return;
              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) >= SWIPE_MONTH_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
                stepMonth(dx < 0 ? 1 : -1);
              }
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label="Previous month"
                className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--border-subtle)]/70"
              >
                <ChevronLeft size={16} />
              </button>
              <span
                key={`label-${viewYear}-${viewMonth}`}
                className={`text-[13px] font-semibold text-[var(--text-primary)] ${
                  monthSlideDir === "next"
                    ? "cal-month-slide-next"
                    : monthSlideDir === "prev"
                      ? "cal-month-slide-prev"
                      : ""
                }`}
              >
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label="Next month"
                className="h-9 w-9 inline-flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--border-subtle)]/70"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <div className="grid grid-cols-7 text-center mb-1">
              {WEEKDAYS.map((wd, idx) => (
                <span
                  key={idx}
                  className="text-[11px] font-medium text-[var(--text-muted)] py-1"
                >
                  {wd}
                </span>
              ))}
            </div>

            <div className="overflow-hidden">
            <div
              key={`grid-${viewYear}-${viewMonth}`}
              className={`grid grid-cols-7 gap-y-1 text-center ${
                monthSlideDir === "next"
                  ? "cal-month-slide-next"
                  : monthSlideDir === "prev"
                    ? "cal-month-slide-prev"
                    : ""
              }`}
            >
              {calendarCells.map((cell, idx) => {
                if (!cell) return <span key={`empty-${idx}`} />;
                const isSelected = cell.ymd === selectedYmd;
                const isToday = cell.ymd === todayYmd;
                const isDisabled = Boolean(minYmd && cell.ymd < minYmd);
                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      haptic("selection");
                      setDraft((prev) => ({
                        ...prev,
                        year: viewYear,
                        month: viewMonth,
                        day: cell.day,
                      }));
                    }}
                    className={`h-9 w-9 mx-auto rounded-full text-[13px] tabular-nums inline-flex items-center justify-center transition-colors ${
                      isSelected
                        ? "bg-[var(--accent)] text-white font-semibold shadow-xs"
                        : isToday
                          ? "ring-1 ring-[var(--accent)]/50 text-[var(--accent)] font-semibold hover:bg-[var(--blue-soft)]"
                          : "text-[var(--text-primary)] hover:bg-[var(--border-subtle)]/70"
                    } disabled:opacity-35 disabled:cursor-not-allowed`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>
            </div>
          </div>

          <div className="relative flex items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-1.5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-3 right-3 top-1/2 -translate-y-1/2 h-[36px] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            />

            <div className="relative z-10 flex items-center justify-center gap-1">
              <WheelColumn
                items={HOUR_ITEMS}
                selectedValue={hour12}
                ariaLabel="Hour"
                onSelect={selectHour12}
              />
              <span className="text-[17px] font-semibold text-[var(--text-muted)] px-0.5 select-none">
                :
              </span>
              <WheelColumn
                items={MINUTE_ITEMS}
                selectedValue={draft.minute}
                ariaLabel="Minute"
                onSelect={selectMinute}
              />
              <WheelColumn
                items={PERIOD_ITEMS}
                selectedValue={isPm ? "PM" : "AM"}
                ariaLabel="AM or PM"
                onSelect={(period) => setPeriod(period === "PM")}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-4 py-2 rounded-xl text-[13px] font-medium text-[var(--text-secondary)] bg-[var(--bg-subtle)] hover:bg-[var(--border-subtle)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              haptic("selection");
              onChange(formatYmdHm(draft));
              setOpen(false);
            }}
            className="px-5 py-2 rounded-xl text-[13px] font-semibold text-[var(--accent-ink)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] transition-colors"
          >
            Done
          </button>
        </div>
          </>
        );
        if (sheetStep) {
          return open && sheetStep.slotEl
            ? createPortal(panel, sheetStep.slotEl)
            : null;
        }
        return (
          <BottomSheet open={open} title={title} onClose={() => setOpen(false)}>
            {panel}
          </BottomSheet>
        );
      })()}
    </>
  );
}
