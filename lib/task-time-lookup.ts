import { safeTimeZone } from "./dates.ts";

type ScheduledTask = {
  title?: unknown;
  due_at?: unknown;
  done?: unknown;
};

function words(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isTaskTimeQuestion(message: string) {
  return /\b(?:time|timing|when)\b/.test(words(message));
}

/** Answer only a simple time question naming one exact pending task.
 * Other requests, including edits, conversions, and ambiguous titles, use the AI.
 */
export function taskTimeReply(
  message: string,
  tasks: ScheduledTask[],
  timeZone: string,
): string | null {
  const query = ` ${words(message)} `;
  const matches = tasks.filter((task) => {
    if (task.done || typeof task.title !== "string") return false;
    const title = words(task.title);
    return title.length > 0 && query.includes(` ${title} `);
  });
  if (matches.length !== 1) return null;
  const task = matches[0];
  const title = task.title as string;
  // Match the whole request, so a second question or action is never discarded.
  const request = query.replace(` ${words(title)} `, " <task> ").trim()
    .replace(/^please /, "").replace(/ please$/, "")
    .replace(/^(?:(?:can|could|would) you )?(?:tell|show) me /, "");
  const simpleLookup = [
    /^(?:upcoming )?(?:tasks? )?<task> (?:time|timing)$/,
    /^(?:the )?(?:time|timing) (?:of|for) (?:my |the )?(?:task )?<task>$/,
    /^(?:what time|when) is (?:my |the )?(?:task )?<task>(?: (?:scheduled|due)(?: (?:for|on|at))?)?$/,
  ].some((pattern) => pattern.test(request));
  if (!simpleLookup) return null;
  if (task.due_at === null || task.due_at === undefined || task.due_at === "")
    return `“${title}” does not have a scheduled time.`;
  if (typeof task.due_at !== "string" || !Number.isFinite(Date.parse(task.due_at)))
    return null;
  const timezone = safeTimeZone(timeZone);
  const date = new Date(task.due_at);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, weekday: "long", year: "numeric", month: "long", day: "numeric",
  }).format(date);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true,
  }).format(date).replace(/[\u00a0\u202f]/g, " ");
  return `“${title}” is scheduled for ${day} at ${clock} (${timezone}).`;
}
