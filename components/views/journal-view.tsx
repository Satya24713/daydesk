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
  attachJournalMood,
  collectJournalTags,
  normalizeJournalTag,
  type JournalMood,
} from "../product/journal-mood";
import {
  JournalReaderOverlay,
  splitJournalEntry,
} from "../product/journal-reader";

type CreatedJournalResponse = Partial<Journal> & {
  id?: string;
  journal?: Partial<Journal>;
  data?: Partial<Journal>;
};

function resolveCreatedJournalEntry(
  created: CreatedJournalResponse | null | undefined,
  fallbackBody: string,
): Journal | null {
  const rawEntry =
    created && typeof created === "object"
      ? created.journal ?? created.data ?? created
      : null;
  const entryId =
    (rawEntry && typeof rawEntry.id === "string" && rawEntry.id) ||
    (created && typeof created.id === "string" && created.id) ||
    "";
  if (!entryId) return null;
  return {
    id: entryId,
    body: typeof rawEntry?.body === "string" && rawEntry.body.trim() ? rawEntry.body : fallbackBody,
    summary: typeof rawEntry?.summary === "string" ? rawEntry.summary : null,
    created_at:
      typeof rawEntry?.created_at === "string" && rawEntry.created_at
        ? rawEntry.created_at
        : new Date().toISOString(),
  };
}

function JournalEntryRow({
  entry,
  timeFmt,
  onSelect,
}: {
  entry: Journal;
  timeFmt: Intl.DateTimeFormat;
  onSelect: (id: string, target: HTMLElement) => void;
}) {
  const parsed = splitJournalEntry(entry.body);
  const dt = new Date(entry.created_at);
  const clock = Number.isFinite(dt.getTime()) ? timeFmt.format(dt) : "";
  return (
    <li className="jn-row">
      <button
        type="button"
        className="jn-row-trigger"
        onClick={(e) => onSelect(entry.id, e.currentTarget)}
      >
        <div className="jn-row-main">
          <p className="jn-row-title">{parsed.title}</p>
          {parsed.preview && <p className="jn-row-preview">{parsed.preview}</p>}
          <div className="jn-row-meta">
            {clock && <span>{clock}</span>}
            {parsed.mood && (
              <>
                {clock && <span className="jn-meta-sep" aria-hidden="true">·</span>}
                <span className="jn-meta-tag">{parsed.mood}</span>
              </>
            )}
            {entry.summary && (
              <>
                {(clock || parsed.mood) && <span className="jn-meta-sep" aria-hidden="true">·</span>}
                <span className="jn-meta-ai" title="Has AI summary">
                  <Sparkles size={11.5} aria-hidden="true" />
                </span>
              </>
            )}
          </div>
        </div>
        <ChevronRight size={16} className="jn-row-chevron" aria-hidden="true" />
      </button>
    </li>
  );
}

export const JournalView = memo(function JournalView({
  journal,
  totalJournalCount,
  onLoadOlder,
  tz,
  now,
  requestedEntryId,
  onConsumeRequestedEntry,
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
  requestedEntryId?: string | null;
  onConsumeRequestedEntry?: () => void;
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
  const [journalTitle, setJournalTitle] = useState("");
  const [journalDraft, setJournalDraft] = useState("");
  const [journalMood, setJournalMood] = useState<JournalMood | null>(null);
  const [addingTag, setAddingTag] = useState(false);
  const [customTagInput, setCustomTagInput] = useState("");
  const [journalBusy, setJournalBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const effectiveActiveEntryId = activeEntryId ?? requestedEntryId ?? null;
  const closeReader = () => {
    setActiveEntryId(null);
    if (requestedEntryId) onConsumeRequestedEntry?.();
  };

  const availableTags = useMemo(
    () => collectJournalTags(journal, journalMood),
    [journal, journalMood],
  );

  const activeEntry = useMemo(
    () => (effectiveActiveEntryId ? journal.find((e) => e.id === effectiveActiveEntryId) ?? null : null),
    [journal, effectiveActiveEntryId],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.__daydeskCloseJournalReader = () => {
      if (effectiveActiveEntryId) {
        setActiveEntryId(null);
        if (requestedEntryId) onConsumeRequestedEntry?.();
        return true;
      }
      return false;
    };
    return () => {
      delete window.__daydeskCloseJournalReader;
    };
  }, [effectiveActiveEntryId, requestedEntryId, onConsumeRequestedEntry]);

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
    () => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }),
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
    const titleTrimmed = journalTitle.trim();
    const bodyTrimmed = journalDraft.trim();
    const combined =
      titleTrimmed && bodyTrimmed
        ? `${titleTrimmed}
${bodyTrimmed}`
        : titleTrimmed || bodyTrimmed;
    if (!combined || journalBusy) return;
    setJournalBusy(true);
    try {
      const payload = attachJournalMood(combined, journalMood);
      const created = await api<CreatedJournalResponse>("journal", "POST", { body: payload });
      const completeEntry = resolveCreatedJournalEntry(created, payload);
      setJournalTitle("");
      setJournalDraft("");
      setJournalMood(null);
      setAddingTag(false);
      setCustomTagInput("");
      if (completeEntry && onJournalCreated) {
        onJournalCreated(completeEntry);
        toast.success("Thought saved");
      } else {
        await onSaved("Thought saved");
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setJournalBusy(false);
    }
  }

  function commitCustomTag() {
    const clean = normalizeJournalTag(customTagInput);
    if (clean) setJournalMood(clean);
    setCustomTagInput("");
    setAddingTag(false);
  }

  const canSave = (journalTitle.trim().length > 0 || journalDraft.trim().length > 0) && !journalBusy;
  const openEntry = (id: string, target: HTMLElement) => {
    captureMorphOrigin(target);
    haptic("light");
    setActiveEntryId(id);
  };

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
          <input
            type="text"
            className="jn-title-input"
            aria-label="Journal title"
            placeholder="Title (optional)"
            value={journalTitle}
            maxLength={140}
            onChange={(e) => setJournalTitle(e.target.value)}
          />
          <textarea
            ref={composerRef}
            className="jn-input"
            aria-label="Journal entry"
            placeholder="What’s taking up space in your head?"
            value={journalDraft}
            onChange={(e) => setJournalDraft(e.target.value)}
            maxLength={12000 - (journalMood ? attachJournalMood("x", journalMood).length - 1 : 0) - (journalTitle ? journalTitle.length + 1 : 0)}
            rows={3}
          />
          <div className="jn-tag-row" role="group" aria-label="Mood or context tag">
            {availableTags.map((mood) => {
              const active = journalMood === mood;
              return (
                <button
                  key={mood}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setJournalMood((cur) => (cur === mood ? null : mood))}
                  className="jn-tag-pill"
                >
                  {active && <span className="jn-tag-dot" aria-hidden="true" />}
                  <span>{mood}</span>
                </button>
              );
            })}
            {addingTag ? (
              <input
                type="text"
                className="jn-tag-inline-input"
                aria-label="Custom tag name"
                placeholder="New tag…"
                maxLength={28}
                autoFocus
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onBlur={commitCustomTag}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitCustomTag();
                  } else if (e.key === "Escape") {
                    setCustomTagInput("");
                    setAddingTag(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="jn-tag-pill jn-tag-add-btn"
                onClick={() => setAddingTag(true)}
              >
                + Tag
              </button>
            )}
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
                  {group.items.map((entry) => (
                    <JournalEntryRow
                      key={entry.id}
                      entry={entry}
                      timeFmt={timeFmt}
                      onSelect={openEntry}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="jn-empty">
            <div className="jn-empty-icon" aria-hidden="true">
              <BookOpen size={22} />
            </div>
            <h3 className="jn-empty-title">A blank page, without the pressure.</h3>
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
          availableTags={availableTags}
          onClose={closeReader}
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
