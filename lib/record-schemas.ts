import { z } from "zod";

export const METRIC_TYPES = [
  "quantity",
  "duration",
  "count",
  "score",
  "event",
  "yes_no",
  "time_interval",
] as const;

export type MetricType = (typeof METRIC_TYPES)[number];

export const METRIC_FREQUENCIES = ["daily", "weekly", "monthly"] as const;

export const AGGREGATIONS = [
  "sum",
  "average",
  "count",
  "latest",
  "max",
  "streak",
  "percentage",
] as const;

export const METRIC_LIMITS = {
  title: 240,
  unit: 40,
  category: 120,
  tags: 500,
  notes: 5000,
  icon: 32,
  metricId: 100,
} as const;

const TIME_INTERVAL_UNIT_RE =
  /^(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds)$/i;

export function isValidTimeIntervalUnit(unit: string): boolean {
  return TIME_INTERVAL_UNIT_RE.test(unit.trim());
}

/**
 * Canonical measurement-type value constraints shared between Zod schemas and
 * imperative entry parsing in `lib/tracking.ts`.
 */
export function validateEntryValueForMetricType(
  value: number,
  metricType: MetricType,
): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "Enter a valid number.";
  }
  if (
    ["duration", "count", "event", "time_interval"].includes(metricType) &&
    value < 0
  ) {
    return "This measurement cannot be negative.";
  }
  if (["count", "event"].includes(metricType) && !Number.isInteger(value)) {
    return "Enter a whole number.";
  }
  if (metricType === "yes_no" && value !== 0 && value !== 1) {
    return "Choose yes or no.";
  }
  return null;
}

const metricFields = {
  title: z.string().trim().min(1).max(METRIC_LIMITS.title),
  type: z.enum(METRIC_TYPES),
  unit: z.string().trim().max(METRIC_LIMITS.unit).default(""),
  goal: z.number().finite().positive().nullable().default(null),
  frequency: z.enum(METRIC_FREQUENCIES).default("daily"),
  aggregation: z.enum(AGGREGATIONS).default("sum"),
  category: z.string().trim().max(METRIC_LIMITS.category).default(""),
  tags: z.string().trim().max(METRIC_LIMITS.tags).default(""),
  notes: z.string().trim().max(METRIC_LIMITS.notes).default(""),
  icon: z.string().trim().max(METRIC_LIMITS.icon).optional(),
  pinned: z.boolean().optional(),
};

export const metricSchema = z.object(metricFields).strict();

export const entrySchema = z
  .object({
    metric_id: z.string().min(1).max(METRIC_LIMITS.metricId),
    value: z.number().finite(),
    recorded_at: z
      .string()
      .datetime({ offset: true })
      .refine((v) => Number.isFinite(Date.parse(v)), "Invalid date.")
      .transform((v) => new Date(v).toISOString()),
    end_at: z
      .string()
      .datetime({ offset: true })
      .refine((v) => Number.isFinite(Date.parse(v)), "Invalid date.")
      .nullable()
      .default(null)
      .transform((v) => (v ? new Date(v).toISOString() : null)),
    notes: z.string().trim().max(METRIC_LIMITS.notes).default(""),
    tags: z.string().trim().max(METRIC_LIMITS.tags).default(""),
  })
  .strict();

export function entrySchemaForMetricType(metricType: MetricType) {
  return entrySchema.superRefine((entry, ctx) => {
    const err = validateEntryValueForMetricType(entry.value, metricType);
    if (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err,
        path: ["value"],
      });
    }
  });
}

export const memorySchema = z
  .object({
    filename: z
      .string()
      .max(120)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/, "Use a simple .md filename."),
    title: z.string().trim().min(1).max(240),
    area: z.enum(["note", "solution"]).optional(),
    summary: z.string().trim().max(500).default(""),
    content: z
      .string()
      .max(20000)
      .refine((v) => v.trim().length > 0, "Add some memory content."),
    pinned: z.boolean().optional(),
  })
  .strict();

export const reminderSchema = z
  .object({
    section: z.string().trim().min(1).max(80).default("General"),
    title: z.string().trim().min(1).max(240),
    notes: z.string().trim().max(2000).default(""),
    next_trigger_at: z.string().trim().min(1).max(80),
    repeat_rule: z.enum(["once", "daily", "weekly", "monthly", "yearly"]).default("once"),
    lead_time_mins: z.number().int().min(0).max(10080).default(0),
    enabled: z.boolean().optional(),
  })
  .strict();
