import { z } from "zod";
import { metricSchema, entrySchema, memorySchema, isValidTimeIntervalUnit } from "./record-schemas.ts";
const text = (max: number) => z.string().trim().max(max);
export const dueSchema = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid date.")
  .nullable()
  .transform((value) => (value ? new Date(value).toISOString() : null));
export const taskSchema = z
  .object({
    title: text(240).min(1, "Give your task a title."),
    notes: text(5000).default(""),
    tag: text(60).default(""),
    kind: z.enum(["task", "event"]).default("task"),
    priority: z.enum(["normal", "high", "low"]).default("normal"),
    due_at: dueSchema.default(null),
  })
  .strict();
export const taskPatch = taskSchema
  .partial()
  .extend({ done: z.boolean().optional() })
  .strict();
export const profileSchema = z
  .object({
    name: text(100).min(1),
    role: text(100),
    context: text(1000),
    goals: text(2000),
    timezone: z
      .string()
      .max(100)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }, "Choose a valid timezone."),
    onboarded: z.boolean().optional(),
  })
  .strict();
export const journalSchema = z.object({ body: text(12000).min(1) }).strict();
const baseActionSchema = z.discriminatedUnion("type", [
  taskPatch.extend({
    type: z.literal("task_update"),
    id: text(100).min(1),
    metric_id: text(100).optional(),
  }),
  z.object({ type: z.literal("task_delete"), id: text(100).min(1) }).strict(),
  journalSchema
    .partial()
    .extend({
      type: z.literal("journal_update"),
      id: text(100).min(1),
      summary: text(2000).optional(),
    })
    .strict(),
  z
    .object({ type: z.literal("journal_delete"), id: text(100).min(1) })
    .strict(),
  metricSchema
    .omit({ type: true })
    .extend({
      type: z.literal("metric"),
      metric_type: metricSchema.shape.type,
    }),
  metricSchema
    .omit({ type: true })
    .partial()
    .extend({
      type: z.literal("metric_update"),
      id: text(100).min(1),
      metric_type: metricSchema.shape.type.optional(),
    }),
  z.object({ type: z.literal("metric_delete"), id: text(100).min(1) }).strict(),
  entrySchema.extend({
    type: z.literal("metric_entry"),
    value: z.number().finite().optional(),
    metric_id: text(100).min(1).optional(),
    metric_ref: z.number().int().min(0).max(11).optional(),
  }),
  entrySchema
    .partial()
    .extend({ type: z.literal("metric_entry_update"), id: text(100).min(1) }),
  z
    .object({ type: z.literal("metric_entry_delete"), id: text(100).min(1) })
    .strict(),
  memorySchema.extend({ type: z.literal("memory") }),
  memorySchema
    .partial()
    .extend({
      type: z.literal("memory_update"),
      id: text(100).min(1),
      mode: z.enum(["replace", "append", "patch"]).optional(),
      old_string: z.string().max(10000).optional(),
      new_string: z.string().max(20000).optional(),
    })
    .strict(),
  z.object({ type: z.literal("memory_delete"), id: text(100).min(1) }).strict(),
  taskSchema.extend({
    type: z.literal("task"),
    metric_id: text(100).min(1).optional(),
  }),
  z
    .object({
      type: z.literal("journal"),
      body: text(12000).min(1),
      summary: text(2000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("profile"),
      name: text(100).min(1).optional(),
      role: text(100).optional(),
      context: text(1000).optional(),
      goals: text(2000).optional(),
      timezone: profileSchema.shape.timezone.optional(),
    })
    .strict(),
]);

function hasChangedUpdateFields(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return true;
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === "string" ? obj.type : "";
  if (type.endsWith("_update")) {
    return Object.keys(obj).some(
      (k) => k !== "type" && k !== "id" && obj[k] !== undefined,
    );
  }
  if (type === "profile") {
    return Object.keys(obj).some((k) => k !== "type" && obj[k] !== undefined);
  }
  return true;
}

const validatedActionSchema = baseActionSchema.superRefine((action, ctx) => {
  if (
    (action.type === "metric" || action.type === "metric_update") &&
    action.metric_type === "time_interval" &&
    (action.type === "metric" || action.unit !== undefined) &&
    !isValidTimeIntervalUnit(action.unit ?? "")
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Time intervals need a unit of min, hours, or seconds.",
      path: ["unit"],
    });
  }
  if (action.type === "metric_entry") {
    const hasId = Boolean(action.metric_id);
    const hasRef = action.metric_ref !== undefined;
    if (hasId === hasRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either metric_id or metric_ref, not both.",
        path: hasId ? ["metric_ref"] : ["metric_id"],
      });
    }
    if (action.value === undefined && !action.end_at) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide a numeric value or an end_at interval timestamp.",
        path: ["value"],
      });
    }
  }
  if (
    (action.type === "metric_entry" || action.type === "metric_entry_update") &&
    action.recorded_at &&
    action.end_at &&
    Date.parse(action.end_at) <= Date.parse(action.recorded_at)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "End time must be after start time.",
      path: ["end_at"],
    });
  }
  if (action.type === "memory_update") {
    const mode = action.mode ?? "replace";
    if (mode === "patch") {
      if (!action.old_string || !action.old_string.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "old_string is required for patch mode.",
          path: ["old_string"],
        });
      }
    } else if (mode === "append") {
      if (!action.content || !action.content.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "content is required for append mode.",
          path: ["content"],
        });
      }
    }
  }
});

export const MAX_IMAGE_BASE64_CHARS = 6_000_000;
const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function validateEncodedImageAttachment(
  mimeType: string,
  base64Data: string,
  fileName = "Image",
): { ok: true } | { ok: false; error: string } {
  const mime = (mimeType || "").trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    return { ok: false, error: "Use JPEG, PNG, WebP, or GIF images." };
  }
  const data = (base64Data || "").trim();
  if (!data) {
    return { ok: false, error: `Could not read ${fileName}.` };
  }
  if (data.length > MAX_IMAGE_BASE64_CHARS) {
    return { ok: false, error: `${fileName} is too large (max 4 MB).` };
  }
  return { ok: true };
}

export const actionSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!hasChangedUpdateFields(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "An update needs changed fields.",
      });
    }
  })
  .pipe(validatedActionSchema);

export const actionsArraySchema = z
  .array(actionSchema)
  .max(12)
  .superRefine((actions, ctx) => {
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (action.type === "metric_entry" && action.metric_ref !== undefined) {
        const ref = action.metric_ref;
        if (ref < 0 || ref >= i || actions[ref]?.type !== "metric") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Invalid metric reference.",
            path: [i, "metric_ref"],
          });
        }
      }
    }
  });
export const aiResultSchema = z
  .object({
    reply: text(10000),
    actions: actionsArraySchema,
    recall: z.array(text(100).min(1)).max(10).optional(),
  })
  .strict()
  .refine(
    (result) => !!result.reply || !!result.recall?.length,
    "A final reply is required.",
  );
