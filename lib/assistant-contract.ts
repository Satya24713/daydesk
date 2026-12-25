import { actionsArraySchema } from "./validation.ts";
import { migrateLegacyProfileToMarkdown } from "./profile.ts";
import {
  AGGREGATIONS,
  METRIC_TYPES,
  type Metric,
  type MetricEntry,
} from "./tracking.ts";
import type {
  Action,
  AppData,
  Journal,
  Memory,
  Message,
  Profile,
  Task,
} from "./types";

export const invalidProposalMessage =
  "This saved plan contains invalid details and cannot be applied. Ask the assistant to prepare it again. Your other data is unchanged.";

const UNBACKED_MUTATION_CLAIM_RE =
  /\b(?:i(?:'ve| have)\s+(?:unscheduled|updated|moved|rescheduled|added|created|deleted|removed|logged|saved|completed|marked|cleared|pinned|unpinned))\b/i;

/** Detect replies claiming past-tense mutations when no actions were queued. */
export function hasUnbackedMutationClaim(
  reply: string,
  actions?: Action[] | null,
): boolean {
  if (actions && actions.length > 0) return false;
  if (!reply) return false;
  return UNBACKED_MUTATION_CLAIM_RE.test(reply);
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Treat model output and previously saved proposals as untrusted input. Never apply a partial plan. */
export function readProposal(value: unknown): {
  actions: Action[];
  error?: string;
} {
  if (value === undefined || value === null) return { actions: [] };
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { actions: [], error: invalidProposalMessage };
    }
  }
  if (object(value) && Array.isArray(value.actions)) value = value.actions;
  if (!Array.isArray(value) || value.length > 12)
    return { actions: [], error: invalidProposalMessage };
  const cleaned: Record<string, unknown>[] = [];
  for (const item of value) {
    if (!object(item)) return { actions: [], error: invalidProposalMessage };
    const clean = { ...item };
    // Models may emit null for unused optional fields; retain intentional nullable dates/goals.
    for (const [key, fieldValue] of Object.entries(clean)) {
      if (fieldValue === null && !["due_at", "end_at", "goal"].includes(key))
        delete clean[key];
    }
    cleaned.push(clean);
  }
  const parsed = actionsArraySchema.safeParse(cleaned);
  if (!parsed.success) return { actions: [], error: invalidProposalMessage };
  return { actions: parsed.data as Action[] };
}

export function safeMessages(value: unknown): Message[] {
  if (!Array.isArray(value)) return [];
  return value.filter(object).map((message, index) => {
    const proposal = readProposal(message.proposal);
    return {
      id:
        typeof message.id === "string"
          ? message.id
          : `unreadable-message-${index}`,
      role: message.role === "user" ? "user" : "assistant",
      content:
        typeof message.content === "string"
          ? message.content
          : "This saved message could not be displayed.",
      ...(typeof message.thinking === "string" && message.thinking.trim()
        ? { thinking: message.thinking }
        : {}),
      created_at:
        typeof message.created_at === "string" ? message.created_at : "",
      applied: message.applied === true || message.applied === 1 ? 1 : 0,
      proposal: proposal.actions,
      proposal_error:
        typeof message.proposal_error === "string"
          ? message.proposal_error
          : proposal.error,
    };
  });
}

export function safeAssistantResult(value: unknown) {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    typeof value.reply !== "string"
  ) {
    throw new Error(
      "The assistant returned an unreadable reply. Please try again.",
    );
  }
  const proposal = readProposal(value.actions ?? value.proposal);
  return {
    id: value.id,
    userId: typeof value.userId === "string" ? value.userId : undefined,
    reply: value.reply,
    ...(typeof value.thinking === "string" && value.thinking.trim()
      ? { thinking: value.thinking }
      : {}),
    actions: proposal.actions,
    proposal_error:
      typeof value.proposal_error === "string"
        ? value.proposal_error
        : proposal.error,
  };
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseSafeTasks(raw: unknown): Task[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is Record<string, unknown> => object(t) && typeof t.id === "string" && typeof t.title === "string")
    .map((t) => ({
      id: t.id as string,
      title: t.title as string,
      notes: str(t.notes),
      tag: str(t.tag),
      kind: t.kind === "event" ? "event" : "task",
      priority: t.priority === "high" || t.priority === "low" ? t.priority : "normal",
      due_at: nullableStr(t.due_at),
      done: t.done === true || t.done === 1 ? 1 : 0,
      completed_at: nullableStr(t.completed_at),
      created_at: str(t.created_at),
      updated_at: str(t.updated_at),
    }));
}

function parseSafeJournal(raw: unknown): Journal[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((j): j is Record<string, unknown> => object(j) && typeof j.id === "string" && typeof j.body === "string")
    .map((j) => ({
      id: j.id as string,
      body: j.body as string,
      summary: nullableStr(j.summary),
      created_at: str(j.created_at),
    }));
}

function parseSafeMetrics(raw: unknown): Metric[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is Record<string, unknown> => object(m) && typeof m.id === "string" && typeof m.title === "string")
    .map((m) => ({
      id: m.id as string,
      title: m.title as string,
      type: METRIC_TYPES.includes(m.type as Metric["type"]) ? (m.type as Metric["type"]) : "quantity",
      unit: str(m.unit),
      goal: typeof m.goal === "number" && Number.isFinite(m.goal) ? m.goal : null,
      frequency: m.frequency === "weekly" || m.frequency === "monthly" ? m.frequency : "daily",
      aggregation: AGGREGATIONS.includes(m.aggregation as Metric["aggregation"])
        ? (m.aggregation as Metric["aggregation"])
        : "sum",
      category: str(m.category),
      tags: str(m.tags),
      notes: str(m.notes),
      icon: str(m.icon),
      ...(m.pinned !== undefined ? { pinned: m.pinned === true || m.pinned === 1 } : {}),
      created_at: str(m.created_at),
      updated_at: str(m.updated_at),
    }));
}

function parseSafeMetricEntries(raw: unknown): MetricEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (e): e is Record<string, unknown> =>
        object(e) &&
        typeof e.id === "string" &&
        typeof e.metric_id === "string" &&
        typeof e.value === "number" &&
        Number.isFinite(e.value) &&
        typeof e.recorded_at === "string",
    )
    .map((e) => ({
      id: e.id as string,
      metric_id: e.metric_id as string,
      value: e.value as number,
      recorded_at: e.recorded_at as string,
      end_at: nullableStr(e.end_at),
      notes: str(e.notes),
      tags: str(e.tags),
    }));
}

function parseSafeMemories(raw: unknown): Memory[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (m): m is Record<string, unknown> =>
        object(m) &&
        typeof m.id === "string" &&
        typeof m.filename === "string" &&
        typeof m.title === "string",
    )
    .map((m) => ({
      id: m.id as string,
      filename: m.filename as string,
      title: m.title as string,
      summary: str(m.summary),
      ...(typeof m.content === "string" ? { content: m.content } : {}),
      ...(m.pinned !== undefined ? { pinned: Boolean(m.pinned) } : {}),
      created_at: str(m.created_at),
      updated_at: str(m.updated_at),
    }));
}

function parseSafeWindowMeta(raw: unknown): AppData["windowMeta"] | undefined {
  if (!object(raw)) return undefined;
  const archived = raw.archivedTaskCount;
  const totalJournal = raw.totalJournalCount;
  const windowDays = raw.metricEntriesWindowDays;
  if (
    typeof archived !== "number" || !Number.isFinite(archived) ||
    typeof totalJournal !== "number" || !Number.isFinite(totalJournal) ||
    typeof windowDays !== "number" || !Number.isFinite(windowDays)
  ) {
    return undefined;
  }
  const totalMetricEntries = raw.totalMetricEntryCount;
  return {
    archivedTaskCount: Math.max(0, Math.floor(archived)),
    totalJournalCount: Math.max(0, Math.floor(totalJournal)),
    metricEntriesWindowDays: Math.max(0, Math.floor(windowDays)),
    ...(typeof totalMetricEntries === "number" && Number.isFinite(totalMetricEntries)
      ? { totalMetricEntryCount: Math.max(0, Math.floor(totalMetricEntries)) }
      : {}),
  };
}

export function safeWorkspaceData(value: unknown): AppData {
  if (!object(value)) {
    throw new Error("Could not load your workspace. Please try again.");
  }
  if (typeof value.error === "string") {
    throw new Error(value.error || "Could not load your workspace. Please try again.");
  }
  if (
    !object(value.profile) ||
    typeof value.profile.name !== "string" ||
    typeof value.profile.timezone !== "string"
  ) {
    throw new Error("Could not load your workspace. Please try again.");
  }
  const legacyRole = str(value.profile.role);
  const legacyContext = str(value.profile.context);
  const legacyGoals = str(value.profile.goals);
  const rawProfileMd =
    typeof value.profile.profile_md === "string"
      ? value.profile.profile_md
      : migrateLegacyProfileToMarkdown({
          role: legacyRole,
          context: legacyContext,
          goals: legacyGoals,
        });
  const profile: Profile = {
    name: value.profile.name,
    role: legacyRole,
    context: legacyContext,
    goals: legacyGoals,
    profile_md: rawProfileMd,
    timezone: value.profile.timezone,
    onboarded: value.profile.onboarded === true || value.profile.onboarded === 1 ? 1 : 0,
  };
  const taskTrackerLinks = object(value.taskTrackerLinks)
    ? Object.entries(value.taskTrackerLinks).reduce<Record<string, string>>((acc, [k, v]) => {
        if (typeof v === "string" && v) acc[k] = v;
        return acc;
      }, Object.create(null))
    : undefined;
  const windowMeta = parseSafeWindowMeta(value.windowMeta);
  return {
    profile,
    tasks: parseSafeTasks(value.tasks),
    journal: parseSafeJournal(value.journal),
    messages: safeMessages(value.messages),
    metrics: parseSafeMetrics(value.metrics),
    metricEntries: parseSafeMetricEntries(value.metricEntries),
    memories: parseSafeMemories(value.memories),
    ...(taskTrackerLinks ? { taskTrackerLinks } : {}),
    aiConfigured: Boolean(value.aiConfigured),
    geminiConfigured:
      value.geminiConfigured !== undefined ? Boolean(value.geminiConfigured) : undefined,
    openAiConfigured:
      value.openAiConfigured !== undefined ? Boolean(value.openAiConfigured) : undefined,
    aiBaseUrl: typeof value.aiBaseUrl === "string" ? value.aiBaseUrl : undefined,
    customInstructions:
      typeof value.customInstructions === "string" ? value.customInstructions : "",
    keyStorageReady: Boolean(value.keyStorageReady),
    ...(windowMeta ? { windowMeta } : {}),
  };
}
