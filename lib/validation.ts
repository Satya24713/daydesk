import { z } from "zod";
import { metricSchema, entrySchema, memorySchema, reminderSchema, isValidTimeIntervalUnit } from "./record-schemas.ts";
const text = (max: number) => z.string().trim().max(max);
const dueSchema = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)), "Invalid date.")
  .nullable()
  .transform((value) => (value ? new Date(value).toISOString() : null));
const subtaskInputSchema = z.union([
  text(200).min(1),
  z
    .object({
      id: text(64).min(1).optional(),
      title: text(200).min(1),
      done: z.boolean().optional(),
    })
    .strict(),
]);
const subtasksArraySchema = z.array(subtaskInputSchema).max(30);
export const taskSchema = z
  .object({
    title: text(240).min(1, "Give your task a title."),
    notes: text(5000).default(""),
    tag: text(60).default(""),
    kind: z.enum(["task", "event"]).default("task"),
    priority: z.enum(["normal", "high", "low"]).default("normal"),
    due_at: dueSchema.default(null),
    subtasks: subtasksArraySchema.optional(),
  })
  .strict();
export const taskPatch = taskSchema
  .partial()
  .extend({ done: z.boolean().optional() })
  .strict();
export const profileSchema = z
  .object({
    name: text(100).min(1),
    role: text(100).optional().default(""),
    context: text(1000).optional().default(""),
    goals: text(2000).optional().default(""),
    profile_md: z.string().max(2000).optional().default(""),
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
const journalSchema = z.object({ body: text(12000).min(1) }).strict();
const baseActionSchema = z.discriminatedUnion("type", [
  taskPatch.extend({
    type: z.literal("task_update"),
    id: text(100).min(1),
    metric_id: text(100).optional(),
    add_subtasks: subtasksArraySchema.optional(),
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
  reminderSchema.extend({ type: z.literal("reminder") }),
  reminderSchema
    .partial()
    .extend({ type: z.literal("reminder_update"), id: text(100).min(1) })
    .strict(),
  z.object({ type: z.literal("reminder_delete"), id: text(100).min(1) }).strict(),
  z
    .object({
      type: z.literal("automation"),
      name: text(120).min(1),
      time_hhmm: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      prompt: text(4000).min(1),
      enabled: z.boolean().optional(),
      days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1).optional(),
      include_tasks: z.boolean().optional(),
      include_trackers: z.boolean().optional(),
      include_journal: z.boolean().optional(),
      memory_ids: z.array(text(100).min(1)).optional(),
      allow_proposals: z.boolean().optional(),
      skill_slug: text(64).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("automation_update"),
      id: text(100).min(1),
      name: text(120).min(1).optional(),
      time_hhmm: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      prompt: text(4000).min(1).optional(),
      enabled: z.boolean().optional(),
      days: z.array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).min(1).optional(),
      include_tasks: z.boolean().optional(),
      include_trackers: z.boolean().optional(),
      include_journal: z.boolean().optional(),
      memory_ids: z.array(text(100).min(1)).optional(),
      allow_proposals: z.boolean().optional(),
      skill_slug: text(64).optional(),
    })
    .strict(),
  z.object({ type: z.literal("automation_delete"), id: text(100).min(1) }).strict(),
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
      mode: z.enum(["patch", "append_section", "replace"]).optional(),
      old_text: z.string().max(2000).optional(),
      new_text: z.string().max(2000).optional(),
      section: text(120).min(1).optional(),
      content: z.string().max(1500).optional(),
      profile_md: z.string().max(2000).optional(),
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
  if (action.type === "profile") {
    const mode = action.mode;
    if (mode === "patch") {
      if (!action.old_text || !action.old_text.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile patch requires a non-empty old_text.",
          path: ["old_text"],
        });
      }
      if (action.new_text === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile patch requires new_text.",
          path: ["new_text"],
        });
      }
      if (action.section !== undefined || action.content !== undefined || action.profile_md !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile patch cannot be combined with section, content, or profile_md.",
          path: ["mode"],
        });
      }
    } else if (mode === "append_section") {
      if (!action.section || !action.section.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile append_section requires section.",
          path: ["section"],
        });
      }
      if (!action.content || !action.content.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile append_section requires non-empty content.",
          path: ["content"],
        });
      }
      if (action.old_text !== undefined || action.new_text !== undefined || action.profile_md !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile append_section cannot be combined with old_text, new_text, or profile_md.",
          path: ["mode"],
        });
      }
    } else if (mode === "replace") {
      if (action.profile_md === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile replace requires profile_md.",
          path: ["profile_md"],
        });
      }
      if (
        action.old_text !== undefined ||
        action.new_text !== undefined ||
        action.section !== undefined ||
        action.content !== undefined
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "profile replace cannot be combined with patch or append_section fields.",
          path: ["mode"],
        });
      }
    } else {
      if (action.old_text !== undefined || action.new_text !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Set mode: 'patch' when using old_text and new_text.",
          path: ["mode"],
        });
      }
      if (action.section !== undefined || action.content !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Set mode: 'append_section' when using section and content.",
          path: ["mode"],
        });
      }
    }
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
