import { safeTimeZone } from "./dates.ts";
import type { Action } from "./types";

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();

function getZonedFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = zonedFormatters.get(tz);
  if (!fmt) {
    if (zonedFormatters.size >= 32) zonedFormatters.clear();
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    zonedFormatters.set(tz, fmt);
  }
  return fmt;
}

/** Give the model the local clock directly, rather than asking it to convert UTC. */
export function zonedDateTime(value: string | Date, timeZone: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = getZonedFormatter(safeTimeZone(timeZone)).formatToParts(date);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === name)!.value;
  const local = `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
  const offset = Math.round((Date.parse(`${local}Z`) - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  const sign = offset < 0 ? "-" : "+";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

export function assistantTimeContext(
  input: { sent_at?: string; timezone?: string },
  profileTimeZone?: string,
  now: Date = new Date(),
) {
  // Match the planning timezone used by the saved workspace and Upcoming task list.
  const timezone = safeTimeZone(profileTimeZone || input.timezone || "Asia/Kolkata");
  const sent = input.sent_at && Number.isFinite(Date.parse(input.sent_at)) ? new Date(input.sent_at) : now;
  const messageLocal = zonedDateTime(sent, timezone);
  return {
    now: now.toISOString(),
    message_sent_at: sent.toISOString(),
    timezone,
    current_local_datetime: zonedDateTime(now, timezone),
    message_local_datetime: messageLocal,
    message_local_date: messageLocal.slice(0, 10),
  };
}

/** Saved task clocks are authoritative local values; the stored UTC instant remains unchanged. */
export function localizeTaskTimes<T extends Record<string, unknown>>(
  records: T[],
  timeZone: string,
) {
  const timezone = safeTimeZone(timeZone);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true,
  });
  return records.map((record) => {
    const due = typeof record.due_at === "string" && Number.isFinite(Date.parse(record.due_at))
      ? record.due_at
      : null;
    const local = due ? zonedDateTime(due, timezone) : null;
    return {
      ...record,
      due_at_local: local,
      due_date_local: local?.slice(0, 10) ?? null,
      due_time_local: due ? clock.format(new Date(due)).replace(/[\u00a0\u202f]/g, " ") : null,
    };
  });
}

function requestedClock(message: string) {
  // Leave conversions, ranges, alternatives and named zones to the full planning context.
  if (/\b(?:UTC|GMT|IST|PST|PDT|EST|EDT|CST|CDT|MST|MDT|BST|CET|CEST|EET|EEST|JST|AEST|AEDT|ACST|ACDT|NZST|NZDT|time|timezone|instead|before|after|between|until|from|not)\b|[A-Za-z_]+\/[A-Za-z_]+|[+-]\d{2}:\d{2}/i.test(message)) return null;
  if (/\b[Ii]n\s+\p{Lu}/u.test(message)) return null;
  const mentions = [...message.matchAll(/\b(?:\d{1,2}:[0-5]\d(?:\s*(?:a\.?m\.?|p\.?m\.?))?|\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?))\b/gi)];
  if (mentions.length !== 1) return null;
  const clocks = [...message.matchAll(/\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/gi)];
  if (clocks.length !== 1) return null;
  const match = clocks[0];
  const hour = Number(match[1]);
  if (hour < 1 || hour > 12 || !/\bat\s*$/i.test(message.slice(0, match.index))) return null;
  // A location or other qualifier after the clock could specify a different timezone.
  if (!/^(?:\s*(?:today|tomorrow|yesterday))?\s*[.!?,;]*\s*$/i.test(message.slice(match.index! + match[0].length))) return null;
  return `${String(hour % 12 + (/^p/i.test(match[3]) ? 12 : 0)).padStart(2, "0")}:${match[2] || "00"}`;
}

function localClockTimestamp(day: string, clock: string, timeZone: string) {
  const local = `${day}T${clock}:00`;
  const wall = Date.parse(`${local}Z`);
  let timestamp = wall;
  for (let i = 0; i < 4; i++) {
    const offset = Date.parse(`${zonedDateTime(new Date(timestamp), timeZone).slice(0, 19)}Z`) - timestamp;
    const next = wall - offset;
    if (next === timestamp) break;
    timestamp = next;
  }
  const matches = (instant: number) => zonedDateTime(new Date(instant), timeZone).slice(0, 19) === local;
  // Do not guess for nonexistent or repeated clocks around daylight-saving changes.
  if (!matches(timestamp) || matches(timestamp - 3600000) || matches(timestamp + 3600000)) return null;
  return new Date(timestamp).toISOString();
}

/** Repair only the recognizable UTC-as-local mistake for one unambiguous task clock. */
export function preserveRequestedTaskTime<T extends Action>(actions: T[], message: string, timeZone: string): T[] {
  const clock = requestedClock(message);
  if (!clock) return actions;
  const scheduled = actions.filter((action) => (action.type === "task" || action.type === "task_update") && action.due_at);
  if (scheduled.length !== 1) return actions;
  const task = scheduled[0];
  if (task.type !== "task" && task.type !== "task_update") return actions;
  const due = task.due_at!;
  if (!Number.isFinite(Date.parse(due)) || !/(?:Z|[+]00:00)$/i.test(due) || due.slice(11, 16) !== clock || zonedDateTime(due, timeZone).slice(11, 16) === clock) return actions;
  const corrected = localClockTimestamp(due.slice(0, 10), clock, timeZone);
  return corrected ? actions.map((action) => action === task ? { ...action, due_at: corrected } : action) : actions;
}
