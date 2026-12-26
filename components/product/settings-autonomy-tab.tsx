"use client";
import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "@/lib/client";
import type { AutonomyPolicy } from "@/lib/types";

const DEFAULT_POLICY: AutonomyPolicy = {
  brain: false,
  tasks: false,
  reminders: false,
  trackers: false,
  journal: false,
  profile: false,
  automations: false,
  auto_delete: false,
};

const CATEGORY_ITEMS: Array<{
  key: keyof Omit<AutonomyPolicy, "auto_delete">;
  title: string;
  description: string;
}> = [
  {
    key: "brain",
    title: "Brain (Notes & Solutions)",
    description: "Create, patch, and append Brain pages automatically. Full overwrites still ask.",
  },
  {
    key: "tasks",
    title: "Tasks & Schedule",
    description: "Add, complete, reschedule, and update tasks without a confirmation popup.",
  },
  {
    key: "reminders",
    title: "Reminders & Birthdays",
    description: "Create and update one-time or repeating reminders automatically.",
  },
  {
    key: "trackers",
    title: "Trackers & Logs",
    description: "Create trackers and log new measurements directly.",
  },
  {
    key: "journal",
    title: "Journal",
    description: "Save and edit daily journal entries automatically.",
  },
  {
    key: "profile",
    title: "Profile",
    description: "Update Profile.md preferences and goals automatically.",
  },
  {
    key: "automations",
    title: "Automations",
    description: "Create and adjust scheduled briefings automatically.",
  },
];

export function SettingsAutonomyTab({
  onPolicyChange,
}: {
  onPolicyChange?: (policy: AutonomyPolicy) => void;
} = {}) {
  const [policy, setPolicy] = useState<AutonomyPolicy>(DEFAULT_POLICY);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ policy?: Partial<AutonomyPolicy> }>("settings/autonomy")
      .then((res) => {
        if (!active) return;
        setPolicy({ ...DEFAULT_POLICY, ...(res.policy || {}) });
      })
      .catch((e) => {
        if (active) setError((e as Error).message || "Could not load autonomy settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function toggleKey(key: keyof AutonomyPolicy) {
    const next: AutonomyPolicy = { ...policy, [key]: !policy[key] };
    setPolicy(next);
    setSavingKey(key);
    setError("");
    try {
      const res = await api<{ policy?: Partial<AutonomyPolicy> }>(
        "settings/autonomy",
        "PUT",
        next,
      );
      if (res.policy) {
        const merged = { ...DEFAULT_POLICY, ...res.policy };
        setPolicy(merged);
        onPolicyChange?.(merged);
      } else {
        onPolicyChange?.(next);
      }
    } catch (e) {
      setPolicy(policy);
      setError((e as Error).message || "Could not save autonomy setting.");
    } finally {
      setSavingKey(null);
    }
  }

  async function setAllCategories(enabled: boolean) {
    const next: AutonomyPolicy = {
      ...policy,
      brain: enabled,
      tasks: enabled,
      reminders: enabled,
      trackers: enabled,
      journal: enabled,
      profile: enabled,
      automations: enabled,
    };
    setPolicy(next);
    setSavingKey("all");
    setError("");
    try {
      const res = await api<{ policy?: Partial<AutonomyPolicy> }>(
        "settings/autonomy",
        "PUT",
        next,
      );
      if (res.policy) {
        const merged = { ...DEFAULT_POLICY, ...res.policy };
        setPolicy(merged);
        onPolicyChange?.(merged);
      } else {
        onPolicyChange?.(next);
      }
    } catch (e) {
      setPolicy(policy);
      setError((e as Error).message || "Could not save autonomy settings.");
    } finally {
      setSavingKey(null);
    }
  }

  const enabledCount = CATEGORY_ITEMS.filter((item) => policy[item.key]).length;

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      <div className="st-gemini-card">
        <div className="st-autonomy-intro">
          <div className="st-gemini-identity">
            <span className="st-gemini-icon" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h3 className="st-gemini-title">Auto-Apply Permissions</h3>
              <p className="st-gemini-sub">
                Choose which areas the assistant can update without asking first.
              </p>
            </div>
          </div>
          <div className="st-autonomy-quick-actions">
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-secondary"
              disabled={loading || savingKey !== null || enabledCount === CATEGORY_ITEMS.length}
              onClick={() => void setAllCategories(true)}
            >
              Enable all
            </button>
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-secondary"
              disabled={loading || savingKey !== null || enabledCount === 0}
              onClick={() => void setAllCategories(false)}
            >
              Ask for all
            </button>
          </div>
        </div>
        <p className="st-autonomy-note">
          Saying &ldquo;ask me before applying&rdquo; in chat always overrides auto-apply and shows the
          review card. Mixed plans require every included category to be enabled.
        </p>
      </div>

      {error && (
        <p role="alert" className="st-feedback error">
          {error}
        </p>
      )}

      <div className="st-cat-card" aria-busy={loading}>
        {loading ? (
          <div className="st-skeleton-list" role="status" aria-label="Loading permissions">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="st-skeleton-row" />
            ))}
          </div>
        ) : CATEGORY_ITEMS.map((item) => {
          const checked = policy[item.key];
          return (
            <label key={item.key} className="st-autonomy-row">
              <span className="st-autonomy-copy">
                <span className="st-cat-title">{item.title}</span>
                <span className="st-cat-sub">{item.description}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="st-switch"
                checked={checked}
                disabled={loading || savingKey !== null}
                aria-label={item.title}
                onChange={() => void toggleKey(item.key)}
              />
            </label>
          );
        })}
      </div>

      <div className="st-cat-card st-autonomy-danger-card">
        <label className="st-autonomy-row">
          <span className="st-autonomy-copy">
            <span className="st-cat-title st-autonomy-danger-title">
              <ShieldAlert size={15} aria-hidden="true" />
              <span>Allow Auto-Delete</span>
            </span>
            <span className="st-cat-sub">
              Let the assistant delete tasks, reminders, entries, or Brain pages automatically when
              that category is enabled. Recommended: keep off.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="st-switch"
            checked={policy.auto_delete}
            disabled={loading || savingKey !== null}
            aria-label="Allow Auto-Delete"
            onChange={() => void toggleKey("auto_delete")}
          />
        </label>
      </div>
    </div>
  );
}
