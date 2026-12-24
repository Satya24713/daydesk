"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { ArrowLeft, Check, ChevronRight, FileText, Search, X } from "lucide-react";
import { api } from "@/lib/client";
import {
  buildSearchIndex,
  getHighlightRanges,
  mergeSearchResults,
  querySearchIndex,
  type RemoteFtsPayload,
  type SearchScope,
  type SearchTagItem,
} from "@/lib/search-index";
import { priorityLabel, tagColors } from "@/lib/task-display";
import { MOTION_DURATION, staggerStyle } from "@/lib/motion";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import type { Journal, Task } from "@/lib/types";

function HighlightedText({ text, query }: { text: string; query: string }) {
  const ranges = getHighlightRanges(text, query);
  if (!ranges.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark key={`${start}-${end}`} className="ss-mark">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

type ResultAction =
  | { kind: "task"; task: Task }
  | { kind: "note"; note: Journal }
  | { kind: "tag"; tag: string };

const RECENT_SEARCHES_KEY = "daydesk:recent-searches";
const MAX_RECENT_SEARCHES = 5;

function loadRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function saveRecentSearches(items: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RECENT_SEARCHES_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES)),
    );
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function SearchSheet({
  open,
  initialScope = "all",
  tasks,
  journal,
  tags,
  tagItems,
  timezone,
  now,
  onClose,
  onSelectTask,
  onSelectNote,
  onSelectTag,
}: {
  open: boolean;
  initialScope?: SearchScope;
  tasks: Task[];
  journal: Journal[];
  tags: string[];
  tagItems: SearchTagItem[];
  timezone: string;
  now: Date;
  onClose: () => void;
  onSelectTask: (task: Task) => void;
  onSelectNote: (note: Journal) => void;
  onSelectTag: (tag: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [activeSelection, setActiveSelection] = useState<{ key: string; index: number }>({ key: "", index: -1 });
  const [closing, setClosing] = useState(false);
  const [typingTick, setTypingTick] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [ftsState, setFtsState] = useState<{ key: string; payload: RemoteFtsPayload | null }>({ key: "", payload: null });
  const [ftsDoneKey, setFtsDoneKey] = useState("");
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);

  const { handleProps } = useSheetDrag({
    onClose,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    active: open && !closing,
  });

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  function requestClose() {
    if (closing) return;
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setClosing(false);
      onClose();
    }, MOTION_DURATION.exit);
  }

  const index = useMemo(
    () => buildSearchIndex(tasks, journal, tagItems, timezone, now),
    [tasks, journal, tagItems, timezone, now],
  );

  const normalizedQuery = query.trim();
  const selectionKey = `${scope}:${query}`;
  const ftsKey = `${scope}:${normalizedQuery}`;
  const isNative =
    typeof window !== "undefined" && Boolean(window.AndroidBridge);
  const shouldQueryFts = open && isNative && Boolean(normalizedQuery) && scope !== "tag";
  const activeFtsPayload = shouldQueryFts && ftsState.key === ftsKey ? ftsState.payload : null;
  const ftsPending = shouldQueryFts && ftsDoneKey !== ftsKey;
  const activeIndex = activeSelection.key === selectionKey ? activeSelection.index : -1;
  const setActiveIndex = (next: number | ((prev: number) => number)) => {
    setActiveSelection((prev) => {
      const cur = prev.key === selectionKey ? prev.index : -1;
      const resolved = typeof next === "function" ? next(cur) : next;
      return { key: selectionKey, index: resolved };
    });
  };

  const localResults = useMemo(
    () => querySearchIndex(index, query, scope),
    [index, query, scope],
  );

  const results = useMemo(
    () => mergeSearchResults(localResults, activeFtsPayload, scope, timezone, now),
    [localResults, activeFtsPayload, scope, timezone, now],
  );

  useEffect(() => {
    if (!shouldQueryFts) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const ftsScope = scope === "task" || scope === "note" ? scope : "all";
      api<RemoteFtsPayload>(
        `search?q=${encodeURIComponent(normalizedQuery)}&scope=${encodeURIComponent(ftsScope)}&limit=40`,
      )
        .then((res) => {
          if (!cancelled && res && typeof res === "object") {
            const normalizedTasks = Array.isArray(res.tasks)
              ? res.tasks.map((raw) => {
                  if (!raw || typeof raw !== "object") return raw;
                  const t = raw as Record<string, unknown>;
                  const isDone =
                    t.done === true ||
                    t.done === 1 ||
                    (typeof t.done === "string" &&
                      (t.done === "1" || t.done.toLowerCase() === "true"));
                  return { ...t, done: isDone };
                })
              : res.tasks;
            setFtsState({ key: ftsKey, payload: { ...res, tasks: normalizedTasks } });
          }
        })
        .catch(() => {
          if (!cancelled) setFtsState({ key: ftsKey, payload: null });
        })
        .finally(() => {
          if (!cancelled) setFtsDoneKey(ftsKey);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shouldQueryFts, ftsKey, scope, normalizedQuery]);

  const showCalmState = !query.trim() && scope === "all";

  const upNextTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.done)
        .sort((a, b) => (a.due_at || "z").localeCompare(b.due_at || "z"))
        .slice(0, 3),
    [tasks],
  );

  const flatActions = useMemo<ResultAction[]>(() => {
    if (showCalmState) {
      return upNextTasks.map((task) => ({ kind: "task", task }));
    }
    return [
      ...results.tags.map((r) => ({ kind: "tag" as const, tag: r.tag.name })),
      ...results.tasks.map((r) => ({ kind: "task" as const, task: r.task })),
      ...results.notes.map((r) => ({ kind: "note" as const, note: r.note })),
    ];
  }, [showCalmState, upNextTasks, results]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (!open) {
        setQuery("");
        setScope("all");
        setActiveSelection({ key: "", index: -1 });
        return;
      }
      setScope(initialScope);
      setRecentSearches(loadRecentSearches());
      inputRef.current?.focus();
    }, open ? 40 : 0);
    return () => window.clearTimeout(id);
  }, [open, initialScope]);

  useEffect(() => {
    if (activeIndex < 0 || !bodyRef.current) return;
    const nodes =
      bodyRef.current.querySelectorAll<HTMLElement>("[data-ss-item]");
    nodes[activeIndex]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeIndex]);

  if (!open) return null;

  function recordRecentSearch(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [
        clean,
        ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      ].slice(0, MAX_RECENT_SEARCHES);
      saveRecentSearches(next);
      return next;
    });
  }

  function clearRecentSearches() {
    setRecentSearches([]);
    saveRecentSearches([]);
    inputRef.current?.focus();
  }

  function triggerAction(action: ResultAction) {
    if (query.trim()) {
      recordRecentSearch(query);
    } else if (action.kind === "tag") {
      recordRecentSearch(action.tag);
    }
    requestClose();
    if (action.kind === "task") onSelectTask(action.task);
    else if (action.kind === "note") onSelectNote(action.note);
    else onSelectTag(action.tag);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      if (!flatActions.length) return;
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % flatActions.length);
    } else if (e.key === "ArrowUp") {
      if (!flatActions.length) return;
      e.preventDefault();
      setActiveIndex((idx) =>
        idx <= 0 ? flatActions.length - 1 : idx - 1,
      );
    } else if (e.key === "Enter") {
      if (activeIndex >= 0 && flatActions[activeIndex]) {
        e.preventDefault();
        triggerAction(flatActions[activeIndex]);
      } else if (query.trim()) {
        recordRecentSearch(query);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        setQuery("");
        inputRef.current?.focus();
      } else {
        requestClose();
      }
    }
  }

  const trimmedQuery = query.trim();
  let cursorIdx = 0;

  return (
    <div
      ref={backdropRef}
      className={`ss-backdrop ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Search tasks, notes, and tags"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <section ref={sheetRef} className={`ss-panel ${closing ? "is-closing" : ""}`}>
        <div
          className="ss-handle"
          aria-hidden="true"
          onClick={requestClose}
          {...handleProps}
        />
        <header className="ss-header" {...handleProps}>
          <div className="ss-bar-row">
            <button
              type="button"
              className="ss-back-btn"
              aria-label="Close search"
              onClick={requestClose}
            >
              <ArrowLeft size={18} />
            </button>
            <div className={`ss-field-wrap ${query.length > 0 ? "has-query" : ""}`}>
              <span
                key={typingTick}
                className={`ss-icon ${typingTick > 0 ? "is-typing-bump" : ""}`}
                aria-hidden="true"
              >
                <Search size={16} />
              </span>
              <input
                ref={inputRef}
                className="ss-input"
                type="search"
                value={query}
                placeholder="Search tasks, notes, tags…"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                aria-label="Search your tasks, notes, and tags"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setTypingTick((t) => t + 1);
                }}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="ss-clear-btn"
                  aria-label="Clear search text"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="ss-scope-row">
            <div
              className="ss-scope-pills"
              role="group"
              aria-label="Filter search results by type"
            >
              {(
                [
                  ["all", "All"],
                  ["task", "Tasks"],
                  ["note", "Notes"],
                  ["tag", "Tags"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="ss-scope-pill"
                  aria-pressed={scope === value}
                  onClick={() => {
                    setScope(value);
                    inputRef.current?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {!showCalmState && (
              <span
                key={results.total}
                className="ss-summary ss-count-pop"
                aria-live="polite"
              >
                {results.total}
              </span>
            )}
          </div>
        </header>

        <div className="ss-body" ref={bodyRef} tabIndex={-1}>
          {showCalmState ? (
            <div className="ss-calm">
              {recentSearches.length > 0 && (
                <div className="ss-group">
                  <div className="ss-recent-head">
                    <p className="ss-section-label">Recent</p>
                    <button
                      type="button"
                      className="ss-recent-clear"
                      onClick={clearRecentSearches}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="ss-quick-tags">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        className="ss-quick-tag-chip"
                        onClick={() => {
                          setQuery(term);
                          recordRecentSearch(term);
                          inputRef.current?.focus();
                        }}
                      >
                        <span>{term}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {tagItems.length > 0 && (
                <div className="ss-group">
                  <p className="ss-section-label">Categories</p>
                  <div className="ss-quick-tags">
                    {tagItems.map((t) => {
                      const colors = tagColors(t.name, tags);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          className="ss-quick-tag-chip"
                          onClick={() => {
                            setQuery(t.name);
                            inputRef.current?.focus();
                          }}
                        >
                          <span
                            className="ss-tag-swatch"
                            style={{ background: colors["--tag-color"] }}
                            aria-hidden="true"
                          />
                          <span>{t.name}</span>
                          <span className="ss-chip-count">{t.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {upNextTasks.length > 0 && (
                <div className="ss-group">
                  <p className="ss-section-label">Up next</p>
                  <div className="ss-result-list">
                    {upNextTasks.map((task) => {
                      const idx = cursorIdx++;
                      const colors = task.tag
                        ? (tagColors(task.tag, tags) as CSSProperties)
                        : undefined;
                      const schedule =
                        index.taskScheduleById.get(task.id) || "";
                      return (
                        <button
                          key={task.id}
                          type="button"
                          data-ss-item
                          className={`ss-task-card ss-stagger-item ${task.tag ? "has-tag" : ""} ${idx === activeIndex ? "is-highlighted" : ""}`}
                          style={{ ...colors, ...staggerStyle(idx) }}
                          onClick={() => triggerAction({ kind: "task", task })}
                        >
                          <span className="ss-check-visual" aria-hidden="true" />
                          <div className="ss-task-main">
                            <p className="ss-task-title">{task.title}</p>
                            <div className="ss-task-meta">{schedule}</div>
                          </div>
                          <div className="ss-task-right">
                            {task.tag && (
                              <span className="ss-cat-tag">{task.tag}</span>
                            )}
                            <span
                              className={`ss-prio-dot is-${task.priority}`}
                              title={`${priorityLabel(task.priority)} priority`}
                            />
                            <ChevronRight size={15} className="ss-chevron" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : results.total === 0 && !ftsPending ? (
            <div className="ss-empty">
              <div className="ss-empty-icon" aria-hidden="true">
                <Search size={18} />
              </div>
              <p className="ss-empty-title">
                No matches for “{trimmedQuery || scope}”
              </p>
              <button
                type="button"
                className="ss-reset-btn"
                onClick={() => {
                  setQuery("");
                  setScope("all");
                  inputRef.current?.focus();
                }}
              >
                Clear search
              </button>
            </div>
          ) : (
            <>
              {results.tags.length > 0 && (
                <div className="ss-group">
                  <p className="ss-section-label">Categories</p>
                  <div className="ss-quick-tags">
                    {results.tags.map(({ tag: g }) => {
                      const idx = cursorIdx++;
                      const colors = tagColors(g.name, tags);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          data-ss-item
                          className={`ss-quick-tag-chip ${idx === activeIndex ? "is-highlighted" : ""}`}
                          onClick={() =>
                            triggerAction({ kind: "tag", tag: g.name })
                          }
                        >
                          <span
                            className="ss-tag-swatch"
                            style={{ background: colors["--tag-color"] }}
                            aria-hidden="true"
                          />
                          <span>
                            <HighlightedText
                              text={g.name}
                              query={trimmedQuery}
                            />
                          </span>
                          <span className="ss-chip-count">{g.count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.tasks.length > 0 && (
                <div className="ss-group">
                  <p className="ss-section-label">
                    Tasks ({results.tasks.length})
                  </p>
                  <div className="ss-result-list">
                    {results.tasks.map(({ task, schedule }) => {
                      const idx = cursorIdx++;
                      const colors = task.tag
                        ? (tagColors(task.tag, tags) as CSSProperties)
                        : undefined;
                      const isDone = Boolean(task.done);
                      return (
                        <button
                          key={task.id}
                          type="button"
                          data-ss-item
                          className={`ss-task-card ss-stagger-item ${task.tag ? "has-tag" : ""} ${isDone ? "is-done" : ""} ${idx === activeIndex ? "is-highlighted" : ""}`}
                          style={{ ...colors, ...staggerStyle(idx) }}
                          onClick={() => triggerAction({ kind: "task", task })}
                        >
                          <span className="ss-check-visual" aria-hidden="true">
                            {isDone && <Check size={13} strokeWidth={3} />}
                          </span>
                          <div className="ss-task-main">
                            <p className="ss-task-title">
                              <HighlightedText
                                text={task.title}
                                query={trimmedQuery}
                              />
                            </p>
                            <div className="ss-task-meta">
                              <HighlightedText
                                text={schedule}
                                query={trimmedQuery}
                              />
                            </div>
                          </div>
                          <div className="ss-task-right">
                            {task.tag && (
                              <span className="ss-cat-tag">
                                <HighlightedText
                                  text={task.tag}
                                  query={trimmedQuery}
                                />
                              </span>
                            )}
                            <span
                              className={`ss-prio-dot is-${task.priority}`}
                              title={`${priorityLabel(task.priority)} priority`}
                            />
                            <ChevronRight size={15} className="ss-chevron" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.notes.length > 0 && (
                <div className="ss-group">
                  <p className="ss-section-label">
                    Notes ({results.notes.length})
                  </p>
                  <div className="ss-result-list">
                    {results.notes.map(({ note, snippet }) => {
                      const idx = cursorIdx++;
                      return (
                        <button
                          key={note.id}
                          type="button"
                          data-ss-item
                          className={`ss-result-row ss-stagger-item ${idx === activeIndex ? "is-highlighted" : ""}`}
                          style={staggerStyle(idx)}
                          onClick={() => triggerAction({ kind: "note", note })}
                        >
                          <span className="ss-row-icon" aria-hidden="true">
                            <FileText size={15} />
                          </span>
                          <div className="ss-row-main">
                            <p className="ss-row-title">
                              <HighlightedText
                                text={
                                  note.summary ||
                                  note.body.slice(0, 60) ||
                                  "Journal entry"
                                }
                                query={trimmedQuery}
                              />
                            </p>
                            <p className="ss-row-snippet">
                              <HighlightedText
                                text={snippet}
                                query={trimmedQuery}
                              />
                            </p>
                          </div>
                          <ChevronRight size={15} className="ss-chevron" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
