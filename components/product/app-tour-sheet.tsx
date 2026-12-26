"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity, BookOpen, Check, ChevronLeft, ChevronRight,
  KeyRound, LayoutGrid, Mic, Plus, Sparkles, Sun, X,
} from "lucide-react";
import { haptic } from "@/lib/haptics";

const STEPS = [
  { id: "tasks", eyebrow: "1 of 5 · Today", title: "Tasks & Today", subtitle: "Tap the checkbox to feel how Daydesk checks off your day." },
  { id: "journal", eyebrow: "2 of 5 · Journal", title: "Journal & Extract Actions", subtitle: "Pick a mood and turn quick notes into concrete tasks." },
  { id: "trackers", eyebrow: "3 of 5 · Tracker", title: "Trackers & Rituals", subtitle: "Tap +1 to log habits fast and watch your bar fill live." },
  { id: "ai", eyebrow: "4 of 5 · AI & Voice", title: "AI Companion & Voice Orb", subtitle: "Try a sample prompt or talk hands-free using the floating orb." },
  { id: "setup", eyebrow: "5 of 5 · Widgets & Keys", title: "Widgets, Automations & API Key", subtitle: "Add home screen widgets and connect your own free API key." },
] as const;

const MOODS = ["Calm", "Focused", "Grateful", "Tired"] as const;
const PROMPTS = [
  { id: "evening", label: "Plan my evening", reply: "Here's a calm 2-step evening block after 6:30 PM.", action: "Add task · 30m walk & dinner prep (6:30 PM)" },
  { id: "water", label: "Log 2L water", reply: "Logged 2.0 L to your Water tracker for today.", action: "Tracker updated · Water 2.0 / 2.5 L (80%)" },
] as const;

const CARD_SOFT = "border-[var(--accent)]/30 bg-[var(--accent-soft,rgba(37,99,235,0.09))] text-[var(--accent-foreground,#294cdd)]";
const TIP = "rounded-xl bg-[var(--muted)] px-3 py-2 text-[12px] text-[var(--muted-foreground)]";

export function AppTourSheet({
  onClose,
  onSetupApiKey,
}: {
  onClose: () => void;
  onSetupApiKey: () => void;
}) {
  const [step, setStep] = useState(0);
  const [demoDone, setDemoDone] = useState(false);
  const [demoMood, setDemoMood] = useState<(typeof MOODS)[number]>("Focused");
  const [extracted, setExtracted] = useState(false);
  const [waterCount, setWaterCount] = useState(2);
  const [activePrompt, setActivePrompt] = useState<string | null>(null);
  const swipeX = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const total = STEPS.length;
  const current = STEPS[step];
  const isLast = step === total - 1;
  const chosen = PROMPTS.find((p) => p.id === activePrompt);
  const waterGoal = 5;
  const waterPct = Math.min(100, Math.round((waterCount / waterGoal) * 100));

  function goTo(next: number) {
    const clamped = Math.max(0, Math.min(total - 1, next));
    if (clamped === step) return;
    haptic("selection");
    setStep(clamped);
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daydeskTourTitle"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section
        className="flex w-full max-w-[440px] flex-col overflow-hidden rounded-t-[24px] border border-[var(--border)] bg-[var(--bg-surface,#ffffff)] shadow-2xl sm:rounded-[24px]"
        style={{ maxHeight: "90dvh" }}
        onTouchStart={(e) => { swipeX.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          if (swipeX.current === null) return;
          const delta = (e.changedTouches[0]?.clientX ?? swipeX.current) - swipeX.current;
          swipeX.current = null;
          if (delta < -48) goTo(step + 1);
          else if (delta > 48) goTo(step - 1);
        }}
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 pt-4 pb-3.5">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-foreground,#294cdd)]">
              {current.eyebrow}
            </p>
            <h2 id="daydeskTourTitle" className="mt-0.5 text-[18px] font-semibold tracking-[-0.02em] text-[var(--foreground,#111827)]">
              {current.title}
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--muted-foreground)]">{current.subtitle}</p>
          </div>
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            aria-label="Skip app tour"
            onClick={() => { haptic("light"); onClose(); }}
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-[220px] flex-1 overflow-y-auto px-5 py-5">
          {step === 0 && (
            <div className="space-y-3">
              <button
                type="button"
                className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition ${
                  demoDone ? CARD_SOFT : "border-[var(--border)] bg-[var(--bg-surface,#ffffff)]"
                }`}
                onClick={() => { const next = !demoDone; setDemoDone(next); haptic(next ? "success" : "light"); }}
              >
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                  demoDone ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border-strong,rgba(15,23,42,0.2))]"
                }`}>
                  {demoDone && <Check size={14} strokeWidth={2.8} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-[14px] font-medium ${demoDone ? "text-[var(--muted-foreground)] line-through" : "text-[var(--foreground,#111827)]"}`}>
                    Review tomorrow&apos;s top 3 priorities
                  </p>
                  <p className="text-[11px] text-[var(--muted-foreground)]">Today · 7:30 PM · personal</p>
                </div>
                <Sun size={15} className="shrink-0 text-[var(--accent-foreground,#294cdd)]" />
              </button>
              <p className={TIP}>Quick tip: On Today &amp; Upcoming, swipe any task row right to complete it or left to snooze to tomorrow.</p>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {MOODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={demoMood === m}
                    className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                      demoMood === m ? CARD_SOFT : "border-[var(--border)] bg-[var(--bg-surface,#ffffff)] text-[var(--muted-foreground)]"
                    }`}
                    onClick={() => { setDemoMood(m); haptic("selection"); }}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--muted)]/60 p-3.5 text-[13px] text-[var(--foreground,#111827)]">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground)]">
                  <BookOpen size={13} />
                  <span>Note preview · Mood: {demoMood}</span>
                </div>
                &ldquo;Need to email Arjun the project slides before Friday morning.&rdquo;
              </div>
              <button type="button" className="st-btn st-btn-secondary w-full" onClick={() => { setExtracted(true); haptic("medium"); }}>
                <Sparkles size={14} />
                <span>{extracted ? "Action extracted" : "Extract actions"}</span>
              </button>
              {extracted && (
                <div className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-medium ${CARD_SOFT}`}>
                  <Check size={14} strokeWidth={2.5} />
                  <span>New task preview: Email Arjun project slides</span>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface,#ffffff)] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft,rgba(37,99,235,0.09))] text-[var(--accent-foreground,#294cdd)]">
                      <Activity size={16} />
                    </span>
                    <div>
                      <p className="text-[14px] font-semibold text-[var(--foreground,#111827)]">Hydration</p>
                      <p className="text-[12px] text-[var(--muted-foreground)] tabular">{waterCount} / {waterGoal} glasses ({waterPct}%)</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="st-btn st-btn-primary"
                    style={{ minHeight: 34, padding: "0 12px" }}
                    onClick={() => { setWaterCount((c) => (c >= waterGoal ? 1 : c + 1)); haptic(waterCount + 1 >= waterGoal ? "success" : "medium"); }}
                  >
                    <Plus size={14} />
                    <span>+1</span>
                  </button>
                </div>
                <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[var(--muted)]">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-300" style={{ width: `${waterPct}%` }} />
                </div>
              </div>
              <p className={TIP}>Pin your favorite trackers so they stay one tap away at the top of Today.</p>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {PROMPTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activePrompt === item.id}
                    className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                      activePrompt === item.id ? CARD_SOFT : "border-[var(--border)] bg-[var(--bg-surface,#ffffff)] text-[var(--foreground,#111827)]"
                    }`}
                    onClick={() => { setActivePrompt(item.id); haptic("light"); }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {chosen ? (
                <div className="space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--muted)]/60 p-3.5 text-[13px]">
                  <p className="text-[var(--foreground,#111827)]">{chosen.reply}</p>
                  <div className="flex items-center gap-2 rounded-xl border border-[var(--accent)]/30 bg-[var(--bg-surface,#ffffff)] px-2.5 py-2 text-[12px] font-medium text-[var(--accent-foreground,#294cdd)]">
                    <Sparkles size={13} />
                    <span>{chosen.action}</span>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-[var(--border)] px-3.5 py-5 text-center text-[12px] text-[var(--muted-foreground)]">
                  Tap either chip above to preview an AI reply &amp; action card.
                </div>
              )}
              <div className={`flex items-center gap-2 ${TIP}`}>
                <Mic size={14} className="shrink-0 text-[var(--accent-foreground,#294cdd)]" />
                <span>Tip: Hold or tap the floating Voice Orb to speak tasks and notes hands-free.</span>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <div className="grid gap-2">
                <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--muted)]/50 p-3 text-[12px]">
                  <LayoutGrid size={16} className="mt-0.5 shrink-0 text-[var(--accent-foreground,#294cdd)]" />
                  <div>
                    <p className="font-semibold text-[var(--foreground,#111827)]">3 Home Screen Widgets</p>
                    <p className="text-[var(--muted-foreground)]">Quick Capture, Today Momentum, and Habit Ring sync straight with your device.</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--muted)]/50 p-3 text-[12px]">
                  <Sparkles size={16} className="mt-0.5 shrink-0 text-[var(--accent-foreground,#294cdd)]" />
                  <div>
                    <p className="font-semibold text-[var(--foreground,#111827)]">Automations &amp; Briefings</p>
                    <p className="text-[var(--muted-foreground)]">Schedule morning plans and evening check-ins from Settings → Automations.</p>
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-2 pt-1">
                <button type="button" className="st-btn st-btn-primary w-full" onClick={() => { haptic("medium"); onSetupApiKey(); }}>
                  <KeyRound size={15} />
                  <span>Set up API Key</span>
                </button>
                <button type="button" className="st-btn st-btn-secondary w-full" onClick={() => { haptic("success"); onClose(); }}>
                  <span>Start using Daydesk</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-40"
            disabled={step === 0}
            onClick={() => goTo(step - 1)}
          >
            <ChevronLeft size={14} />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-0.5" role="tablist" aria-label="Tour progress">
            {STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === step}
                aria-label={`Go to card ${idx + 1}: ${s.title}`}
                className="flex h-9 items-center justify-center rounded-full px-1.5"
                onClick={() => goTo(idx)}
              >
                <span
                  aria-hidden="true"
                  className={`block h-1.5 rounded-full transition-all ${idx === step ? "w-5 bg-[var(--accent)]" : "w-1.5 bg-[var(--border-strong,rgba(15,23,42,0.2))]"}`}
                />
              </button>
            ))}
          </div>

          {!isLast ? (
            <button
              type="button"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-[var(--accent-foreground,#294cdd)]"
              onClick={() => goTo(step + 1)}
            >
              <span>Next</span>
              <ChevronRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[var(--muted-foreground)]"
              onClick={() => { haptic("light"); onClose(); }}
            >
              <span>Done</span>
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
