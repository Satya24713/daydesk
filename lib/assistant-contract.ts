import { actionsArraySchema } from "./validation.ts";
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

export function safeWorkspaceData(value: unknown): AppData {
  if (!object(value)) {
    throw new Error("Could not load your workspace. Please try again.");
  }
  if (typeof value.error === "string") {
    throw new Error(
      value.error || "Could not load your workspace. Please try again.",
    );
  }
  if (
    !object(value.profile) ||
    typeof value.profile.name !== "string" ||
    typeof value.profile.timezone !== "string"
  ) {
    throw new Error("Could not load your workspace. Please try again.");
  }
  const profile: Profile = {
    name: value.profile.name,
    role: typeof value.profile.role === "string" ? value.profile.role : "",
    context:
      typeof value.profile.context === "string" ? value.profile.context : "",
    goals: typeof value.profile.goals === "string" ? value.profile.goals : "",
    timezone: value.profile.timezone,
    onboarded:
      value.profile.onboarded === true || value.profile.onboarded === 1 ? 1 : 0,
  };
  const tasks: Task[] = Array.isArray(value.tasks)
    ? value.tasks
        .filter(
          (t): t is Record<string, unknown> =>
            object(t) &&
            typeof t.id === "string" &&
            typeof t.title === "string",
        )
        .map((t) => ({
          id: t.id as string,
          title: t.title as string,
          notes: typeof t.notes === "string" ? t.notes : "",
          tag: typeof t.tag === "string" ? t.tag : "",
          kind: t.kind === "event" ? "event" : "task",
          priority:
            t.priority === "high" || t.priority === "low"
              ? t.priority
              : "normal",
          due_at: typeof t.due_at === "string" ? t.due_at : null,
          done: t.done === true || t.done === 1 ? 1 : 0,
          completed_at:
            typeof t.completed_at === "string" ? t.completed_at : null,
          created_at: typeof t.created_at === "string" ? t.created_at : "",
          updated_at: typeof t.updated_at === "string" ? t.updated_at : "",
        }))
    : [];
  const journal: Journal[] = Array.isArray(value.journal)
    ? value.journal
        .filter(
          (j): j is Record<string, unknown> =>
            object(j) && typeof j.id === "string" && typeof j.body === "string",
        )
        .map((j) => ({
          id: j.id as string,
          body: j.body as string,
          summary: typeof j.summary === "string" ? j.summary : null,
          created_at: typeof j.created_at === "string" ? j.created_at : "",
        }))
    : [];
  const metrics: Metric[] = Array.isArray(value.metrics)
    ? value.metrics
        .filter(
          (m): m is Record<string, unknown> =>
            object(m) &&
            typeof m.id === "string" &&
            typeof m.title === "string",
        )
        .map((m) => ({
          id: m.id as string,
          title: m.title as string,
          type: METRIC_TYPES.includes(m.type as Metric["type"])
            ? (m.type as Metric["type"])
            : "quantity",
          unit: typeof m.unit === "string" ? m.unit : "",
          goal:
            typeof m.goal === "number" && Number.isFinite(m.goal)
              ? m.goal
              : null,
          frequency:
            m.frequency === "weekly" || m.frequency === "monthly"
              ? m.frequency
              : "daily",
          aggregation: AGGREGATIONS.includes(
            m.aggregation as Metric["aggregation"],
          )
            ? (m.aggregation as Metric["aggregation"])
            : "sum",
          category: typeof m.category === "string" ? m.category : "",
          tags: typeof m.tags === "string" ? m.tags : "",
          notes: typeof m.notes === "string" ? m.notes : "",
          icon: typeof m.icon === "string" ? m.icon : "",
          ...(m.pinned !== undefined
            ? { pinned: m.pinned === true || m.pinned === 1 }
            : {}),
          created_at: typeof m.created_at === "string" ? m.created_at : "",
          updated_at: typeof m.updated_at === "string" ? m.updated_at : "",
        }))
    : [];
  const metricEntries: MetricEntry[] = Array.isArray(value.metricEntries)
    ? value.metricEntries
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
          end_at: typeof e.end_at === "string" ? e.end_at : null,
          notes: typeof e.notes === "string" ? e.notes : "",
          tags: typeof e.tags === "string" ? e.tags : "",
        }))
    : [];
  const memories: Memory[] = Array.isArray(value.memories)
    ? value.memories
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
          summary: typeof m.summary === "string" ? m.summary : "",
          ...(typeof m.content === "string" ? { content: m.content } : {}),
          created_at: typeof m.created_at === "string" ? m.created_at : "",
          updated_at: typeof m.updated_at === "string" ? m.updated_at : "",
        }))
    : [];
  return {
    profile,
    tasks,
    journal,
    messages: safeMessages(value.messages),
    metrics,
    metricEntries,
    memories,
    ...(object(value.taskTrackerLinks)
      ? {
          taskTrackerLinks: Object.entries(value.taskTrackerLinks).reduce<Record<string, string>>(
            (acc, [k, v]) => {
              if (typeof v === "string" && v) acc[k] = v;
              return acc;
            },
            Object.create(null),
          ),
        }
      : {}),
    aiConfigured: Boolean(value.aiConfigured),
    geminiConfigured:
      value.geminiConfigured !== undefined
        ? Boolean(value.geminiConfigured)
        : undefined,
    openAiConfigured:
      value.openAiConfigured !== undefined
        ? Boolean(value.openAiConfigured)
        : undefined,
    aiBaseUrl: typeof value.aiBaseUrl === "string" ? value.aiBaseUrl : undefined,
    keyStorageReady: Boolean(value.keyStorageReady),
    ...(object(value.windowMeta) &&
    typeof value.windowMeta.archivedTaskCount === "number" &&
    Number.isFinite(value.windowMeta.archivedTaskCount) &&
    typeof value.windowMeta.totalJournalCount === "number" &&
    Number.isFinite(value.windowMeta.totalJournalCount) &&
    typeof value.windowMeta.metricEntriesWindowDays === "number" &&
    Number.isFinite(value.windowMeta.metricEntriesWindowDays)
      ? {
          windowMeta: {
            archivedTaskCount: Math.max(
              0,
              Math.floor(value.windowMeta.archivedTaskCount),
            ),
            totalJournalCount: Math.max(
              0,
              Math.floor(value.windowMeta.totalJournalCount),
            ),
            metricEntriesWindowDays: Math.max(
              0,
              Math.floor(value.windowMeta.metricEntriesWindowDays),
            ),
            ...(typeof value.windowMeta.totalMetricEntryCount === "number" &&
            Number.isFinite(value.windowMeta.totalMetricEntryCount)
              ? {
                  totalMetricEntryCount: Math.max(
                    0,
                    Math.floor(value.windowMeta.totalMetricEntryCount),
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
}
