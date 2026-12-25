const formatters = new Map<string, Intl.DateTimeFormat>();
const validZones = new Map<string, string>();

function getFormatter(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
) {
  let formatter = formatters.get(key);
  if (!formatter) {
    if (formatters.size > 500) formatters.clear();
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

export function safeTimeZone(value: string) {
  if (!value) return "Asia/Kolkata";
  const cached = validZones.get(value);
  if (cached) return cached;
  try {
    getFormatter(`tz:${value}`, "en", { timeZone: value });
    if (validZones.size > 500) validZones.clear();
    validZones.set(value, value);
    return value;
  } catch {
    return "Asia/Kolkata";
  }
}

export function dayKey(value: string | Date, timeZone: string) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const tz = safeTimeZone(timeZone);
  return getFormatter(`day:${tz}`, "en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function formatDue(value: string, timeZone: string, withTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  const tz = safeTimeZone(timeZone);
  return getFormatter(
    withTime ? `due-time:${tz}` : `due-date:${tz}`,
    "en",
    {
      timeZone: tz,
      month: "short",
      day: "numeric",
      ...(withTime ? ({ hour: "numeric", minute: "2-digit" } as const) : {}),
    },
  ).format(date);
}

export function localInput(value: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function zonedClockParts(date: Date, timeZone: string) {
  const tz = safeTimeZone(timeZone);
  const parts = getFormatter(`zoned:${tz}`, "en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (name: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === name)!.value;
  return {
    year: part("year").padStart(4, "0"),
    month: part("month").padStart(2, "0"),
    day: part("day").padStart(2, "0"),
    hour: part("hour").padStart(2, "0"),
    minute: part("minute").padStart(2, "0"),
    second: part("second").padStart(2, "0"),
  };
}

export function zonedInput(value: string | null, timeZone: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const p = zonedClockParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function fromZonedInput(
  localValue: string,
  timeZone: string,
): string | null {
  if (!localValue || typeof localValue !== "string") return null;
  const match = localValue
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || "0");
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  const tz = safeTimeZone(timeZone);
  const offsetAt = (instant: number) => {
    const p = zonedClockParts(new Date(instant), tz);
    const localMs = Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second),
    );
    return localMs - Math.floor(instant / 1000) * 1000;
  };
  let timestamp = wall;
  const seen = new Set<number>();
  for (let i = 0; i < 6; i++) {
    if (seen.has(timestamp)) break;
    seen.add(timestamp);
    const next = wall - offsetAt(timestamp);
    if (next === timestamp) break;
    if (seen.has(next)) {
      // Nonexistent spring-forward DST gap: resolve consistently to the later post-transition instant.
      timestamp = Math.max(timestamp, next);
      break;
    }
    timestamp = next;
  }
  return new Date(timestamp).toISOString();
}

export function relativeTaskDate(
  value: string,
  timeZone: string,
  completed = false,
  now: Date = new Date(),
) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  const tz = safeTimeZone(timeZone);
  const distance = Math.round(
    (Date.parse(dayKey(date, tz)) - Date.parse(dayKey(now, tz))) / 86400000,
  );
  const day =
    distance === 0
      ? "Today"
      : distance === 1
        ? "Tomorrow"
        : distance === -1
          ? "Yesterday"
          : distance > 0
            ? `In ${distance} days`
            : `${Math.abs(distance)} days ago`;
  const time = getFormatter(`clock:${tz}`, "en", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${completed ? `Completed ${day.toLowerCase()}` : day} · ${time}`;
}


export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatClock(iso: string, tz: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const safeTz = safeTimeZone(tz);
  return getFormatter(`clock:${safeTz}`, "en-US", {
    timeZone: safeTz,
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function formatShortDue(iso: string, tz: string, todayIso: string) {
  const day = dayKey(iso, tz);
  const clock = formatClock(iso, tz);
  if (!day) return formatDue(iso, tz);
  if (day === todayIso) return `Today · ${clock}`;
  return formatDue(iso, tz);
}
