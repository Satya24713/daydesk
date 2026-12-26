import {
  getNotificationSettingsApi,
  hasNativeBridge,
  listAutomationsApi,
} from "./client.ts";

export type AutomationItem = {
  id: string;
  name: string;
  enabled: boolean;
  time_hhmm: string;
  days: string[];
  prompt: string;
  include_tasks: boolean;
  include_trackers: boolean;
  include_journal: boolean;
  memory_ids: string[];
  allow_proposals: boolean;
  skill_slug: string;
  last_run_at: string | null;
  created_at?: string;
  updated_at?: string;
};

export type NotificationSettings = {
  taskRemindersEnabled: boolean;
  aiNotificationsEnabled: boolean;
  hasPermission: boolean;
  canExactAlarms: boolean;
};

const ALL_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export const DEFAULT_NOTIF_SETTINGS: NotificationSettings = {
  taskRemindersEnabled: true,
  aiNotificationsEnabled: true,
  hasPermission: true,
  canExactAlarms: true,
};

export function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const s = value.trim().toLowerCase();
    if (s === "true" || s === "1") return true;
    if (s === "false" || s === "0") return false;
  }
  return fallback;
}

function parseStringArray(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function normalizeAutomation(raw: Record<string, unknown>): AutomationItem {
  const days = parseStringArray(raw.days_json ?? raw.days, [...ALL_DAYS]).map((d) =>
    d.toLowerCase(),
  );
  const validDays = days.filter((d) =>
    ALL_DAYS.includes(d as (typeof ALL_DAYS)[number]),
  );
  return {
    id: String(raw.id || ""),
    name: String(raw.name || "Automation"),
    enabled: toBoolean(raw.enabled, true),
    time_hhmm:
      typeof raw.time_hhmm === "string" && /^\d{2}:\d{2}$/.test(raw.time_hhmm)
        ? raw.time_hhmm
        : "08:00",
    days: validDays.length > 0 ? validDays : [...ALL_DAYS],
    prompt: String(raw.prompt || ""),
    include_tasks: toBoolean(raw.include_tasks, true),
    include_trackers: toBoolean(raw.include_trackers, true),
    include_journal: toBoolean(raw.include_journal, false),
    memory_ids: parseStringArray(raw.memory_ids_json ?? raw.memory_ids, []),
    allow_proposals: toBoolean(raw.allow_proposals, false),
    skill_slug: typeof raw.skill_slug === "string" ? raw.skill_slug.trim() : "",
    last_run_at:
      typeof raw.last_run_at === "string" && raw.last_run_at ? raw.last_run_at : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : undefined,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
  };
}

export function normalizeNotificationSettings(
  parsed: Partial<NotificationSettings>,
  fallback: NotificationSettings = DEFAULT_NOTIF_SETTINGS,
): NotificationSettings {
  return {
    taskRemindersEnabled: toBoolean(
      parsed.taskRemindersEnabled,
      fallback.taskRemindersEnabled,
    ),
    aiNotificationsEnabled: toBoolean(
      parsed.aiNotificationsEnabled,
      fallback.aiNotificationsEnabled,
    ),
    hasPermission: toBoolean(parsed.hasPermission, fallback.hasPermission),
    canExactAlarms: toBoolean(parsed.canExactAlarms, fallback.canExactAlarms),
  };
}

let cachedAutomations: AutomationItem[] | null = null;
let cachedNotificationSettings: NotificationSettings | null = null;
let prefetchStarted = false;

function cloneAutomationItem(item: AutomationItem): AutomationItem {
  return {
    ...item,
    days: [...item.days],
    memory_ids: Array.isArray(item.memory_ids) ? [...item.memory_ids] : [],
  };
}

export function getCachedAutomations(): AutomationItem[] | null {
  return cachedAutomations ? cachedAutomations.map(cloneAutomationItem) : null;
}

export function setCachedAutomations(items: AutomationItem[]): void {
  cachedAutomations = items.map(cloneAutomationItem);
}

export function getCachedNotificationSettings(): NotificationSettings | null {
  return cachedNotificationSettings ? { ...cachedNotificationSettings } : null;
}

export function setCachedNotificationSettings(
  settings: NotificationSettings,
): void {
  cachedNotificationSettings = { ...settings };
}

export function invalidateAutomationsCache(): void {
  cachedAutomations = null;
  cachedNotificationSettings = null;
  prefetchStarted = false;
}

/**
 * Silent cold-start pre-warm for Automations & Notification settings.
 * Populates the module-level cache from the native bridge (zero REST 404s on web)
 * so Settings -> Automations opens in 0ms without a loading flash.
 */
export function prefetchAutomationsAndNotifications(): void {
  if (typeof window === "undefined" || prefetchStarted || !hasNativeBridge()) return;
  prefetchStarted = true;

  void listAutomationsApi()
    .then((parsed) => {
      if (Array.isArray(parsed)) {
        cachedAutomations = parsed
          .filter(
            (item): item is Record<string, unknown> =>
              !!item && typeof item === "object",
          )
          .map(normalizeAutomation);
      }
    })
    .catch(() => {
      // Leave cache unset; AutomationsSettings will retry on open.
    });

  void getNotificationSettingsApi()
    .then((parsed) => {
      if (parsed && typeof parsed === "object") {
        cachedNotificationSettings = normalizeNotificationSettings(
          parsed as Partial<NotificationSettings>,
        );
      }
    })
    .catch(() => {
      // Leave cache unset; AutomationsSettings will retry on open.
    });
}
