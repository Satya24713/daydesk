import { priorityRank } from "./task-display.ts";
import { relativeTaskDate, safeTimeZone } from "./dates.ts";
import type { Journal, Memory, Task } from "./types";

export type SearchScope = "all" | "task" | "note" | "brain" | "tag";

export type SearchTagItem = {
  id: string;
  name: string;
  count: number;
};

type SearchResultTask = {
  task: Task;
  schedule: string;
  score: number;
};

type SearchResultNote = {
  note: Journal;
  snippet: string;
  meta: string;
  score: number;
};

type SearchResultMemory = {
  memory: Memory;
  snippet: string;
  score: number;
};

type SearchResultTag = {
  tag: SearchTagItem;
  score: number;
};

export type SearchResults = {
  tasks: SearchResultTask[];
  notes: SearchResultNote[];
  memories: SearchResultMemory[];
  tags: SearchResultTag[];
  total: number;
};

type IndexedDoc = {
  id: number;
  kind: "task" | "note" | "brain" | "tag";
  primary: string;
  primaryLower: string;
  secondary: string;
  secondaryLower: string;
  tertiary: string;
  tertiaryLower: string;
  tokens: string[];
  boost: number;
  payload: Task | Journal | Memory | SearchTagItem;
  extra: string;
};

type TrieNode = {
  children: Map<string, TrieNode>;
  docs: Set<number>;
};

export type SearchIndex = {
  docs: IndexedDoc[];
  trie: TrieNode;
  taskScheduleById: Map<string, string>;
  noteSnippetById: Map<string, { snippet: string; meta: string }>;
};

const WORD_RE = /[\p{L}\p{N}]+/gu;
const DIACRITICS_RE = /[\u0300-\u036f]/g;

function tokenize(text: string): string[] {
  return (
    text
      .normalize("NFKD")
      .replace(DIACRITICS_RE, "")
      .toLowerCase()
      .match(WORD_RE) ?? []
  );
}

function insertTrie(root: TrieNode, token: string, docId: number) {
  let node = root;
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    let next = node.children.get(ch);
    if (!next) {
      next = { children: new Map(), docs: new Set() };
      node.children.set(ch, next);
    }
    next.docs.add(docId);
    node = next;
  }
}

function lookupPrefix(root: TrieNode, prefix: string): Set<number> | null {
  let node = root;
  for (let i = 0; i < prefix.length; i++) {
    const next = node.children.get(prefix[i]);
    if (!next) return null;
    node = next;
  }
  return node.docs;
}

let dlBufA = new Int32Array(64);
let dlBufB = new Int32Array(64);
let dlBufC = new Int32Array(64);

function ensureDlBuffers(minLen: number) {
  if (dlBufA.length >= minLen) return;
  const nextLen = Math.max(minLen, dlBufA.length * 2);
  dlBufA = new Int32Array(nextLen);
  dlBufB = new Int32Array(nextLen);
  dlBufC = new Int32Array(nextLen);
}

/** Bounded Damerau-Levenshtein (OSA) distance with early exit and zero-alloc scratch buffers. */
function isWithinEditDistance(a: string, b: string, maxDist: number): boolean {
  if (Math.abs(a.length - b.length) > maxDist) return false;
  const m = a.length;
  const n = b.length;
  ensureDlBuffers(n + 1);
  let prevPrev = dlBufA;
  let prev = dlBufB;
  let curr = dlBufC;
  for (let j = 0; j <= n; j++) {
    prev[j] = j;
    prevPrev[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ai = a.charCodeAt(i - 1);
    const aiPrev = i > 1 ? a.charCodeAt(i - 2) : -1;
    for (let j = 1; j <= n; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && aiPrev === bj) {
        const trans = prevPrev[j - 2] + 1;
        if (trans < val) val = trans;
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return false;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] <= maxDist;
}

const noteMetaFormatters = new Map<string, Intl.DateTimeFormat>();

function formatNoteMeta(dateIso: string, timezone: string): string {
  const date = new Date(dateIso);
  if (!Number.isFinite(date.getTime())) return "Journal";
  const tz = safeTimeZone(timezone);
  let fmt = noteMetaFormatters.get(tz);
  if (!fmt) {
    if (noteMetaFormatters.size > 32) noteMetaFormatters.clear();
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
    });
    noteMetaFormatters.set(tz, fmt);
  }
  return `Journal · ${fmt.format(date)}`;
}

export function buildSearchIndex(
  tasks: Task[],
  journal: Journal[],
  tags: SearchTagItem[],
  timezone: string,
  now: Date,
  memories: Memory[] = [],
): SearchIndex {
  const docs: IndexedDoc[] = [];
  const trie: TrieNode = { children: new Map(), docs: new Set() };
  const taskScheduleById = new Map<string, string>();
  const noteSnippetById = new Map<string, { snippet: string; meta: string }>();

  for (const task of tasks) {
    const schedule = task.due_at
      ? relativeTaskDate(task.due_at, timezone, !!task.done, now)
      : task.notes
        ? task.notes.slice(0, 60)
        : "Unscheduled";
    taskScheduleById.set(task.id, schedule);

    const primary = task.title;
    const secondary = task.tag || "";
    const tertiary = `${schedule} ${task.notes || ""}`;
    const tokens = tokenize(`${primary} ${secondary} ${tertiary}`);
    const id = docs.length;
    const boost = (task.done ? -8 : 6) + (2 - priorityRank(task.priority)) * 2;
    docs.push({
      id,
      kind: "task",
      primary,
      primaryLower: primary.toLowerCase(),
      secondary,
      secondaryLower: secondary.toLowerCase(),
      tertiary,
      tertiaryLower: tertiary.toLowerCase(),
      tokens,
      boost,
      payload: task,
      extra: schedule,
    });
    for (const tok of tokens) insertTrie(trie, tok, id);
  }

  for (const note of journal) {
    const rawBody = (note.body || "").replace(/\s+/g, " ").trim();
    const title = (note.summary || rawBody.slice(0, 60) || "Journal entry").trim();
    const snippet = rawBody.slice(0, 120) || "Empty entry";
    const meta = formatNoteMeta(note.created_at, timezone);
    noteSnippetById.set(note.id, { snippet, meta });

    const secondary = `${rawBody} ${note.summary || ""}`;
    const tokens = tokenize(`${title} ${secondary}`);
    const id = docs.length;
    docs.push({
      id,
      kind: "note",
      primary: title,
      primaryLower: title.toLowerCase(),
      secondary,
      secondaryLower: secondary.toLowerCase(),
      tertiary: meta,
      tertiaryLower: meta.toLowerCase(),
      tokens,
      boost: 2,
      payload: note,
      extra: snippet,
    });
    for (const tok of tokens) insertTrie(trie, tok, id);
  }

  for (const tag of tags) {
    const primary = tag.name;
    const tokens = tokenize(primary);
    const id = docs.length;
    docs.push({
      id,
      kind: "tag",
      primary,
      primaryLower: primary.toLowerCase(),
      secondary: "",
      secondaryLower: "",
      tertiary: "",
      tertiaryLower: "",
      tokens,
      boost: Math.min(tag.count, 5),
      payload: tag,
      extra: "",
    });
    for (const tok of tokens) insertTrie(trie, tok, id);
  }

  for (const memory of memories) {
    const primary = memory.title || memory.filename || "Brain page";
    const secondary = memory.area === "solution" ? "solution" : "note";
    const snippet = (memory.summary || memory.content || memory.filename || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const tertiary = `${memory.summary || ""} ${memory.filename || ""} ${memory.content || ""}`;
    const tokens = tokenize(`${primary} ${secondary} ${tertiary}`);
    const id = docs.length;
    docs.push({
      id,
      kind: "brain",
      primary,
      primaryLower: primary.toLowerCase(),
      secondary,
      secondaryLower: secondary.toLowerCase(),
      tertiary,
      tertiaryLower: tertiary.toLowerCase(),
      tokens,
      boost: (memory.pinned ? 5 : 2) + (memory.area === "solution" ? 1 : 0),
      payload: memory,
      extra: snippet || memory.filename || "Brain page",
    });
    const seen = new Set<string>();
    for (const tok of tokens) {
      if (seen.has(tok)) continue;
      seen.add(tok);
      insertTrie(trie, tok, id);
    }
  }

  return { docs, trie, taskScheduleById, noteSnippetById };
}

function scoreField(
  fieldLower: string,
  queryLower: string,
  queryTokens: string[],
  weight: number,
): number {
  if (!fieldLower) return 0;
  let score = 0;
  if (fieldLower === queryLower) score += weight * 6;
  else if (fieldLower.startsWith(queryLower)) score += weight * 4;
  else if (fieldLower.includes(queryLower)) score += weight * 2.5;

  for (const tok of queryTokens) {
    if (fieldLower.startsWith(tok)) score += weight * 1.4;
    else if (fieldLower.includes(tok)) score += weight * 0.9;
  }
  return score;
}

function pushDocResult(
  index: SearchIndex,
  doc: IndexedDoc,
  score: number,
  tasks: SearchResultTask[],
  notes: SearchResultNote[],
  memories: SearchResultMemory[],
  tags: SearchResultTag[],
) {
  if (doc.kind === "task") {
    tasks.push({ task: doc.payload as Task, schedule: doc.extra, score });
  } else if (doc.kind === "note") {
    const meta = index.noteSnippetById.get((doc.payload as Journal).id)!;
    notes.push({ note: doc.payload as Journal, snippet: meta.snippet, meta: meta.meta, score });
  } else if (doc.kind === "brain") {
    memories.push({ memory: doc.payload as Memory, snippet: doc.extra, score });
  } else {
    tags.push({ tag: doc.payload as SearchTagItem, score });
  }
}

function collectCandidateDocIds(
  index: SearchIndex,
  queryLower: string,
  queryTokens: string[],
  allowKind: (kind: IndexedDoc["kind"]) => boolean,
): Set<number> {
  const candidateIds = new Set<number>();
  for (const tok of queryTokens) {
    const hits = lookupPrefix(index.trie, tok);
    if (!hits) continue;
    for (const id of hits) {
      if (allowKind(index.docs[id].kind)) candidateIds.add(id);
    }
  }
  if (candidateIds.size >= 12) return candidateIds;

  const fuzzyTokens = queryLower.length >= 3 ? queryTokens.filter((t) => t.length >= 3) : [];
  for (const doc of index.docs) {
    if (!allowKind(doc.kind) || candidateIds.has(doc.id)) continue;
    if (
      doc.primaryLower.includes(queryLower) ||
      doc.secondaryLower.includes(queryLower) ||
      doc.tertiaryLower.includes(queryLower)
    ) {
      candidateIds.add(doc.id);
      continue;
    }
    if (
      fuzzyTokens.some((qTok) => {
        const maxDist = qTok.length >= 6 ? 2 : 1;
        return doc.tokens.some((t) => isWithinEditDistance(qTok, t, maxDist));
      })
    ) {
      candidateIds.add(doc.id);
    }
  }
  return candidateIds;
}

export function querySearchIndex(
  index: SearchIndex,
  rawQuery: string,
  scope: SearchScope,
): SearchResults {
  const query = rawQuery.trim();
  const queryLower = query.toLowerCase();
  const allowKind = (kind: IndexedDoc["kind"]) => scope === "all" || scope === kind;

  const tasks: SearchResultTask[] = [];
  const notes: SearchResultNote[] = [];
  const memories: SearchResultMemory[] = [];
  const tags: SearchResultTag[] = [];

  if (!query) {
    for (const doc of index.docs) {
      if (allowKind(doc.kind)) pushDocResult(index, doc, doc.boost, tasks, notes, memories, tags);
    }
    tasks.sort((a, b) => b.score - a.score);
    memories.sort((a, b) => b.score - a.score);
    tags.sort((a, b) => b.tag.count - a.tag.count);
    return { tasks, notes, memories, tags, total: tasks.length + notes.length + memories.length + tags.length };
  }

  const queryTokens = tokenize(queryLower);
  const candidateIds = collectCandidateDocIds(index, queryLower, queryTokens, allowKind);

  for (const id of candidateIds) {
    const doc = index.docs[id];
    if (!allowKind(doc.kind)) continue;
    let score =
      doc.boost +
      scoreField(doc.primaryLower, queryLower, queryTokens, 10) +
      scoreField(doc.secondaryLower, queryLower, queryTokens, 5) +
      scoreField(doc.tertiaryLower, queryLower, queryTokens, 2);

    if (
      queryTokens.length > 1 &&
      queryTokens.every(
        (t) =>
          doc.primaryLower.includes(t) ||
          doc.secondaryLower.includes(t) ||
          doc.tertiaryLower.includes(t),
      )
    ) {
      score += 12;
    }
    pushDocResult(index, doc, score, tasks, notes, memories, tags);
  }

  tasks.sort(
    (a, b) =>
      b.score - a.score ||
      priorityRank(a.task.priority) - priorityRank(b.task.priority),
  );
  notes.sort((a, b) => b.score - a.score);
  memories.sort((a, b) => b.score - a.score);
  tags.sort((a, b) => b.score - a.score || b.tag.count - a.tag.count);

  return {
    tasks: tasks.slice(0, 40),
    notes: notes.slice(0, 20),
    memories: memories.slice(0, 20),
    tags: tags.slice(0, 20),
    total: tasks.length + notes.length + memories.length + tags.length,
  };
}

/** Merge overlapping match intervals for clean <mark> highlighting. */
export function getHighlightRanges(
  text: string,
  rawQuery: string,
): Array<[number, number]> {
  const query = rawQuery.trim().toLowerCase();
  if (!query || !text) return [];
  const lower = text.toLowerCase();
  const terms = [...new Set([query, ...tokenize(query)])].filter(
    (t) => t.length > 0,
  );
  const intervals: Array<[number, number]> = [];
  for (const term of terms) {
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(term, from);
      if (idx === -1) break;
      intervals.push([idx, idx + term.length]);
      from = idx + Math.max(1, term.length);
    }
  }
  if (!intervals.length) return [];
  intervals.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = intervals[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Strip FTS5/FTS4 operator characters and append prefix wildcard `*`
 * to match the native DatabaseHelper.sanitizeFtsQuery behavior.
 */
export function sanitizeFtsQuery(rawQuery: string): string {
  if (!rawQuery) return "";
  const cleaned = rawQuery.replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  if (!cleaned) return "";
  const stopOps = new Set(["and", "or", "not", "near"]);
  return cleaned
    .split(/\s+/)
    .filter((part) => part.length > 0 && !stopOps.has(part.toLowerCase()))
    .map((part) => `${part}*`)
    .join(" ");
}

export type RemoteFtsPayload = {
  tasks?: unknown[];
  notes?: unknown[];
  memories?: unknown[];
};

/**
 * Merge native FTS5/FTS4 search matches (including archived tasks and older
 * journal notes outside the boot window) into local instant search results,
 * deduplicating by id while keeping local ranking order first.
 */
function parseRemoteTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== "string" || typeof t.title !== "string") return null;
  const doneFlag =
    t.done === true ||
    t.done === 1 ||
    (typeof t.done === "string" && (t.done === "1" || t.done.toLowerCase() === "true"));
  return {
    id: t.id,
    title: t.title,
    notes: typeof t.notes === "string" ? t.notes : "",
    tag: typeof t.tag === "string" ? t.tag : "",
    kind: t.kind === "event" ? "event" : "task",
    priority: t.priority === "high" || t.priority === "low" ? t.priority : "normal",
    due_at: typeof t.due_at === "string" ? t.due_at : null,
    done: doneFlag ? 1 : 0,
    completed_at: typeof t.completed_at === "string" ? t.completed_at : null,
    created_at: typeof t.created_at === "string" ? t.created_at : "",
    updated_at: typeof t.updated_at === "string" ? t.updated_at : "",
  };
}

function formatRemoteTaskSchedule(task: Task, timezone: string, now: Date): string {
  if (task.due_at) return relativeTaskDate(task.due_at, timezone, !!task.done, now);
  if (task.notes) return task.notes.slice(0, 60);
  return task.done ? "Completed" : "Unscheduled";
}

function parseRemoteNote(raw: unknown): Journal | null {
  if (!raw || typeof raw !== "object") return null;
  const n = raw as Record<string, unknown>;
  if (typeof n.id !== "string" || typeof n.body !== "string") return null;
  return {
    id: n.id,
    body: n.body,
    summary: typeof n.summary === "string" ? n.summary : null,
    created_at: typeof n.created_at === "string" ? n.created_at : "",
  };
}

function parseRemoteMemory(raw: unknown): { memory: Memory; snippet: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== "string" || typeof m.title !== "string") return null;
  const area = m.area === "solution" ? "solution" : "note";
  const summary = typeof m.summary === "string" ? m.summary : "";
  const content = typeof m.content === "string" ? m.content : undefined;
  const filename = typeof m.filename === "string" ? m.filename : "";
  const memory: Memory = {
    id: m.id,
    title: m.title,
    filename,
    summary,
    area,
    pinned: Boolean(m.pinned),
    content,
    created_at: typeof m.created_at === "string" ? m.created_at : "",
    updated_at: typeof m.updated_at === "string" ? m.updated_at : "",
  };
  const matched = typeof m.matched_snippet === "string" ? m.matched_snippet : "";
  const snippet = (matched || summary || content || filename || "Brain page")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return { memory, snippet };
}

export function mergeSearchResults(
  local: SearchResults,
  remote: RemoteFtsPayload | null | undefined,
  scope: SearchScope,
  timezone: string,
  now: Date,
): SearchResults {
  if (!remote) return local;

  const allowTasks = scope === "all" || scope === "task";
  const allowNotes = scope === "all" || scope === "note";
  const allowMemories = scope === "all" || scope === "brain";

  const seenTaskIds = new Set(local.tasks.map((r) => r.task.id));
  const extraTasks: SearchResultTask[] = [];
  if (allowTasks && Array.isArray(remote.tasks)) {
    for (const raw of remote.tasks) {
      const task = parseRemoteTask(raw);
      if (!task || seenTaskIds.has(task.id)) continue;
      seenTaskIds.add(task.id);
      extraTasks.push({ task, schedule: formatRemoteTaskSchedule(task, timezone, now), score: 1 });
    }
  }

  const seenNoteIds = new Set(local.notes.map((r) => r.note.id));
  const extraNotes: SearchResultNote[] = [];
  if (allowNotes && Array.isArray(remote.notes)) {
    for (const raw of remote.notes) {
      const note = parseRemoteNote(raw);
      if (!note || seenNoteIds.has(note.id)) continue;
      seenNoteIds.add(note.id);
      const rawBody = note.body.replace(/\s+/g, " ").trim();
      const snippet = rawBody.slice(0, 120) || "Empty entry";
      extraNotes.push({ note, snippet, meta: formatNoteMeta(note.created_at, timezone), score: 1 });
    }
  }

  const seenMemoryIds = new Set(local.memories.map((r) => r.memory.id));
  const extraMemories: SearchResultMemory[] = [];
  if (allowMemories && Array.isArray(remote.memories)) {
    for (const raw of remote.memories) {
      const parsed = parseRemoteMemory(raw);
      if (!parsed || seenMemoryIds.has(parsed.memory.id)) continue;
      seenMemoryIds.add(parsed.memory.id);
      extraMemories.push({ memory: parsed.memory, snippet: parsed.snippet, score: 1 });
    }
  }

  if (!extraTasks.length && !extraNotes.length && !extraMemories.length) return local;

  const tasks = [...local.tasks, ...extraTasks];
  const notes = [...local.notes, ...extraNotes];
  const memories = [...local.memories, ...extraMemories];
  return {
    tasks,
    notes,
    memories,
    tags: local.tags,
    total: tasks.length + notes.length + memories.length + local.tags.length,
  };
}
