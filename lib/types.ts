import type { Metric, MetricEntry } from "./tracking";
export type Memory = {
  id: string;
  filename: string;
  title: string;
  summary: string;
  content?: string;
  pinned?: boolean;
  created_at: string;
  updated_at: string;
};
export type Task = {
  id: string;
  title: string;
  notes: string;
  tag: string;
  kind: "task" | "event";
  priority: "normal" | "high" | "low";
  due_at: string | null;
  done: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};
export type Profile = {
  name: string;
  role: string;
  context: string;
  goals: string;
  profile_md: string;
  timezone: string;
  onboarded: number;
};
export type Journal = {
  id: string;
  body: string;
  summary: string | null;
  created_at: string;
};
export type Action = {
  type:
    | "task"
    | "journal"
    | "profile"
    | "task_update"
    | "task_delete"
    | "journal_update"
    | "journal_delete"
    | "metric"
    | "metric_update"
    | "metric_delete"
    | "metric_entry"
    | "metric_entry_update"
    | "metric_entry_delete"
    | "memory"
    | "memory_update"
    | "memory_delete"
    | "automation"
    | "automation_update"
    | "automation_delete";
  id?: string;
  done?: boolean;
  metric_type?: Metric["type"];
  unit?: string;
  goal?: number | null;
  frequency?: Metric["frequency"];
  aggregation?: Metric["aggregation"];
  category?: string;
  tags?: string;
  icon?: string;
  pinned?: boolean;
  metric_id?: string;
  metric_ref?: number;
  value?: number;
  recorded_at?: string;
  end_at?: string | null;
  filename?: string;
  content?: string;
  mode?: "replace" | "append" | "patch" | "append_section";
  old_string?: string;
  new_string?: string;
  old_text?: string;
  new_text?: string;
  section?: string;
  profile_md?: string;
  title?: string;
  notes?: string;
  tag?: string;
  kind?: "task" | "event";
  priority?: "normal" | "high" | "low";
  due_at?: string | null;
  body?: string;
  summary?: string;
  name?: string;
  role?: string;
  context?: string;
  goals?: string;
  timezone?: string;
  enabled?: boolean;
  time_hhmm?: string;
  days?: string[];
  prompt?: string;
  include_tasks?: boolean;
  include_trackers?: boolean;
  include_journal?: boolean;
  memory_ids?: string[];
  allow_proposals?: boolean;
  skill_slug?: string;
};

export type SkillCatalogItem = {
  slug: string;
  title: string;
  description: string;
  source?: "builtin" | "user";
};
export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  status?: "complete" | "streaming" | "stopped" | "error";
  images?: { name: string; previewUrl: string }[];
  documents?: { name: string; kind?: "text" | "pdf"; pageCount?: number }[];
  memories?: { id: string; title: string }[];
  proposal: Action[] | null;
  proposal_error?: string;
  applied: number;
  created_at: string;
};
export type AppData = {
  tasks: Task[];
  profile: Profile;
  journal: Journal[];
  messages: Message[];
  metrics: Metric[];
  metricEntries: MetricEntry[];
  memories: Memory[];
  taskTrackerLinks?: Record<string, string>;
  aiConfigured: boolean;
  geminiConfigured?: boolean;
  openAiConfigured?: boolean;
  aiBaseUrl?: string;
  customInstructions?: string;
  keyStorageReady: boolean;
  windowMeta?: {
    archivedTaskCount: number;
    totalJournalCount: number;
    metricEntriesWindowDays: number;
    totalMetricEntryCount?: number;
  };
};
