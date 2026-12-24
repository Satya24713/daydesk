"use client";
import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  type FormEvent,
} from "react";
import {
  BookOpen,
  Search,
  Settings,
  Sparkles,
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { dayKey } from "@/lib/dates";
import { shiftDay } from "@/lib/tracking";
import { captureMorphOrigin } from "@/lib/shared-transition";
import type { Journal } from "@/lib/types";
import {
  JOURNAL_MOODS,
  attachJournalMood,
  type JournalMood,
} from "../product/journal-mood";
import {
  JournalReaderOverlay,
  splitJournalEntry,
} from "../product/journal-reader";

export const JournalView = memo(function JournalView({
  journal,
  totalJournalCount,
  onLoadOlder,
  tz,
  now,
  onOpenSearch,
  onOpenSettings,
  onReflect,
  onExtractActions,
  onSaved,
  onJournalCreated,
  onJournalUpdated,
  onJournalDeleted,
}: {
  journal: Journal[];
  totalJournalCount?: number;
  onLoadOlder?: () => Promise<void>;
  tz: string;
  now?: Date;
  onOpenSearch?: () => void;
  onOpenSettings: () => void;
  onReflect: (value: string) => void;
  onExtractActions: (value: string) => void;
  onEditEntry?: (entry: Journal) => void;
  onSaved: (message: string) => Promise<void>;
  onJournalCreated?: (entry: Journal) => void;
  onJournalUpdated?: (entry: Journal) => void;
  onJournalDeleted?: (id: string) => void;
}) {
  const [journalDraft, setJournalDraft] = useState("");
  const [journalMood, setJournalMood] = useState<JournalMood | null>(null);
  const [journalBusy, setJournalBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const activeEntry = useMemo(
    () =>
      activeEntryId ? journal.find((e) => e.id === activeEntryId) ?? null : null,
    [journal, activeEntryId],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.__daydeskCloseJournalReader = () => {
      if (activeEntryId) {
        setActiveEntryId(null);
        return true;
      }
      return false;
    };
    return () => {
      delete window.__daydeskCloseJournalReader;
    };
  }, [activeEntryId]);

  const todayIso = dayKey(now ?? new Date(), tz);
  const yesterdayIso = shiftDay(todayIso, -1);

  const dayGroups = useMemo(() => {
    const dayFmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    const yearFmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const currentYear = todayIso.slice(0, 4);
    const buckets = new Map<string, { label: string; items: Journal[] }>();

    for (const entry of journal) {
      const key = dayKey(entry.created_at, tz) || "other";
      let bucket = buckets.get(key);
      if (!bucket) {
        let label = "Earlier";
        if (key === todayIso) label = "Today";
        else if (key === yesterdayIso) label = "Yesterday";
        else if (key !== "other") {
          const dt = new Date(entry.created_at);
          if (Number.isFinite(dt.getTime())) {
            label = key.slice(0, 4) === currentYear ? dayFmt.format(dt) : yearFmt.format(dt);
          }
        }
        bucket = { label, items: [] };
        buckets.set(key, bucket);
      }
      bucket.items.push(entry);
    }
    return Array.from(buckets.entries());
  }, [journal, tz, todayIso, yesterdayIso]);

  const timeFmt = useMemo(
    () =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour: "numeric",
        minute: "2-digit",
      }),
    [tz],
  );

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(220, Math.max(78, el.scrollHeight))}px`;
  }, [journalDraft]);

  async function saveJournal(e: FormEvent) {
    e.preventDefault();
    const trimmed = journalDraft.trim();
    if (!trimmed || journalBusy) return;
    setJournalBusy(true);
    try {
      const payload = attachJournalMood(trimmed, journalMood);
      const created = await api<
        Partial<Journal> & {
          id?: string;
          journal?: Partial<Journal>;
          data?: Partial<Journal>;
        }
      >("journal", "POST", { body: payload });
      const rawEntry =
        created && typeof created === "object"
          ? created.journal ?? created.data ?? created
          : null;
      const entryId =
        rawEntry && typeof rawEntry.id === "string" && rawEntry.id
          ? rawEntry.id
          : created && typeof created.id === "string" && created.id
            ? created.id
            : "";
      setJournalDraft("");
      setJournalMood(null);
      if (entryId && onJournalCreated) {
        const completeEntry: Journal = {
          id: entryId,
          body:
            typeof rawEntry?.body === "string" && rawEntry.body.trim()
              ? rawEntry.body
              : payload,
          summary:
            typeof rawEntry?.summary === "string" ? rawEntry.summary : null,
          created_at:
            typeof rawEntry?.created_at === "string" && rawEntry.created_at
              ? rawEntry.created_at
              : new Date().toISOString(),
        };
        onJournalCreated(completeEntry);
        toast.success("Thought saved");
      } else {
        await onSaved("Thought saved");
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setJournalBusy(false);
    }
  }

  const canSave = journalDraft.trim().length > 0 && !journalBusy;

  return (
    <div className="jn-shell">
      <header className="jn-header">
        <div className="jn-header-row">
          <h1 className="jn-page-title">Journal</h1>
          <div className="jn-header-actions">
            <button
              type="button"
              className="jn-icon-btn"
              aria-label="Search journal and workspace"
              onClick={() => {
                haptic("light");
                onOpenSearch?.();
              }}
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              className="jn-icon-btn"
              aria-label="Settings"
              onClick={() => {
                haptic("light");
                onOpenSettings();
              }}
            >
              <Settings size={18} />
            </button>
          </div>
        </div>
      </header>

      <form className="jn-composer" onSubmit={saveJournal}>
        <div className="jn-composer-body">
          <textarea
            ref={composerRef}
            className="jn-input"
            aria-label="Journal entry"
            placeholder="What’s taking up space in your head?"
            value={journalDraft}
            onChange={(e) => setJournalDraft(e.target.value)}
            maxLength={12000 - (journalMood ? attachJournalMood("x", journalMood).length - 1 : 0)}
            rows={3}
          />
          <div
            className="jn-tag-row"
            role="group"
            aria-label="Mood or context tag"
          >
            {JOURNAL_MOODS.map((mood) => {
              const active = journalMood === mood;
              return (
                <button
                  key={mood}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setJournalMood((cur) => (cur === mood ? null : mood))
                  }
                  className="jn-tag-pill"
                >
                  {active && <span className="jn-tag-dot" aria-hidden="true" />}
                  <span>{mood}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="jn-composer-footer">
          <p className="jn-reassurance">Just for you. No perfect words needed.</p>
          <button
            type="submit"
            className={`jn-save-btn ${canSave ? "is-ready" : ""}`}
            disabled={!canSave}
          >
            {journalBusy ? "Saving…" : "Save"}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        </div>
      </form>

      <section className="jn-stream" aria-label="Your thoughts">
        <div className="jn-stream-head">
          <h2 className="jn-stream-title">
            <span>Your thoughts</span>
            <span className="jn-count">({journal.length})</span>
          </h2>
        </div>

        {dayGroups.length ? (
          <div className="jn-groups">
            {dayGroups.map(([key, group]) => (
              <div className="jn-day-group" key={key}>
                <h3 className="jn-day-label">{group.label}</h3>
                <ul className="jn-day-sheet">
                  {group.items.map((entry) => {
                    const parsed = splitJournalEntry(entry.body);
                    const dt = new Date(entry.created_at);
                    const clock = Number.isFinite(dt.getTime())
                      ? timeFmt.format(dt)
                      : "";
                    return (
                      <li className="jn-row" key={entry.id}>
                        <button
                          type="button"
                          className="jn-row-trigger"
                          onClick={(e) => {
                            captureMorphOrigin(e.currentTarget);
                            haptic("light");
                            setActiveEntryId(entry.id);
                          }}
                        >
                          <div className="jn-row-main">
                            <p className="jn-row-title">{parsed.title}</p>
                            {parsed.preview && (
                              <p className="jn-row-preview">{parsed.preview}</p>
                            )}
                            <div className="jn-row-meta">
                              {clock && <span>{clock}</span>}
                              {parsed.mood && (
                                <>
                                  {clock && (
                                    <span className="jn-meta-sep" aria-hidden="true">
                                      ·
                                    </span>
                                  )}
                                  <span className="jn-meta-tag">{parsed.mood}</span>
                                </>
                              )}
                              {entry.summary && (
                                <>
                                  {(clock || parsed.mood) && (
                                    <span className="jn-meta-sep" aria-hidden="true">
                                      ·
                                    </span>
                                  )}
                                  <span className="jn-meta-ai" title="Has AI summary">
                                    <Sparkles size={11.5} aria-hidden="true" />
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <ChevronRight
                            size={16}
                            className="jn-row-chevron"
                            aria-hidden="true"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="jn-empty">
            <div className="jn-empty-icon" aria-hidden="true">
              <BookOpen size={22} />
            </div>
            <h3 className="jn-empty-title">
              A blank page, without the pressure.
            </h3>
            <p className="jn-empty-copy">
              A thought, a good moment, a messy brain dump. Start anywhere.
            </p>
          </div>
        )}
        {onLoadOlder &&
          typeof totalJournalCount === "number" &&
          journal.length < totalJournalCount && (
            <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
              <button
                type="button"
                className="jn-text-link"
                disabled={loadingOlder}
                onClick={async () => {
                  if (loadingOlder) return;
                  setLoadingOlder(true);
                  try {
                    await onLoadOlder();
                  } catch (e) {
                    toast.error((e as Error)?.message || "Could not load older entries.");
                  } finally {
                    setLoadingOlder(false);
                  }
                }}
              >
                {loadingOlder ? "Loading older entries…" : "Load older entries"}
              </button>
            </div>
          )}
      </section>

      {activeEntry && (
        <JournalReaderOverlay
          entry={activeEntry}
          tz={tz}
          onClose={() => setActiveEntryId(null)}
          onSaved={onSaved}
          onReflect={onReflect}
          onExtractActions={onExtractActions}
          onJournalUpdated={onJournalUpdated}
          onJournalDeleted={onJournalDeleted}
        />
      )}
    </div>
  );
});
