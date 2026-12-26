import { pad2 } from "@/lib/dates";
import type { AutomationItem } from "@/lib/automations-cache";

export type AutomationDraft = {
  id?: string;
  name: string;
  enabled: boolean;
  hour12: number;
  minute: number;
  period: "AM" | "PM";
  days: string[];
  prompt: string;
  include_tasks: boolean;
  include_trackers: boolean;
  include_journal: boolean;
  memory_ids: string[];
  allow_proposals: boolean;
  skill_slug: string;
};

export const DAY_DEFS = [
  { key: "mon", short: "M", label: "Mon" },
  { key: "tue", short: "T", label: "Tue" },
  { key: "wed", short: "W", label: "Wed" },
  { key: "thu", short: "T", label: "Thu" },
  { key: "fri", short: "F", label: "Fri" },
  { key: "sat", short: "S", label: "Sat" },
  { key: "sun", short: "S", label: "Sun" },
] as const;

export const ALL_DAYS = DAY_DEFS.map((d) => d.key);
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];
const WEEKENDS = ["sat", "sun"];

export function hhmmTo12h(hhmm: string): { hour12: number; minute: number; period: "AM" | "PM" } {
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  const h24 = match ? Math.min(23, Math.max(0, Number(match[1]))) : 8;
  const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, period };
}

export function to24hHhmm(hour12: number, minute: number, period: "AM" | "PM"): string {
  const base = hour12 % 12;
  const h24 = period === "PM" ? base + 12 : base;
  return `${pad2(h24)}:${pad2(minute)}`;
}

export function formatTime12h(hhmm: string): string {
  const { hour12, minute, period } = hhmmTo12h(hhmm);
  return `${hour12}:${pad2(minute)} ${period}`;
}

export function formatCadence(days: string[]): string {
  const set = new Set(days.map((d) => d.toLowerCase()));
  if (set.size === 0 || set.size === 7) return "Daily";
  if (set.size === 5 && WEEKDAYS.every((d) => set.has(d))) return "Weekdays";
  if (set.size === 2 && WEEKENDS.every((d) => set.has(d))) return "Weekends";
  return DAY_DEFS.filter((d) => set.has(d.key))
    .map((d) => d.label)
    .join(", ");
}

export function formatLastRun(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  const diffMs = Date.now() - dt.getTime();
  if (diffMs >= 0 && diffMs < 60_000) return "Just now";
  if (diffMs >= 0 && diffMs < 3_600_000) {
    return `${Math.max(1, Math.floor(diffMs / 60_000))}m ago`;
  }
  if (diffMs >= 0 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
  }
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function makeDraft(item?: AutomationItem): AutomationDraft {
  if (!item) {
    return {
      name: "",
      enabled: true,
      hour12: 8,
      minute: 0,
      period: "AM",
      days: [...ALL_DAYS],
      prompt: "",
      include_tasks: true,
      include_trackers: true,
      include_journal: false,
      memory_ids: [],
      allow_proposals: false,
      skill_slug: "",
    };
  }
  const t = hhmmTo12h(item.time_hhmm);
  return {
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    hour12: t.hour12,
    minute: t.minute,
    period: t.period,
    days: item.days.length > 0 ? [...item.days] : [...ALL_DAYS],
    prompt: item.prompt,
    include_tasks: item.include_tasks,
    include_trackers: item.include_trackers,
    include_journal: item.include_journal,
    memory_ids: [...item.memory_ids],
    allow_proposals: Boolean(item.allow_proposals),
    skill_slug: item.skill_slug || "",
  };
}

