"use client";
import { useEffect, useState } from "react";
import { ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";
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
    key: "tasks",
    title: "Tasks & schedule",
    description: "Add, complete, reschedule, and update tasks right away.",
  },
  {
    key: "reminders",
    title: "Reminders & birthdays",
    description: "Create and update one-time or repeating reminders.",
  },
  {
    key: "trackers",
    title: "Trackers & logs",
    description: "Create trackers and log new measurements directly.",
  },
  {
    key: "journal",
    title: "Journal",
    description: "Save and edit daily journal entries automatically.",
  },
  {
    key: "brain",
    title: "Brain notes",
    description: "Create and update notes automatically. Full overwrites still ask.",
  },
  {
    key: "profile",
    title: "Profile",
    description: "Update your preferences and goals in Profile.md.",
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
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ policy?: Partial<AutonomyPolicy> }>("settings/autonomy")
      .then((res) => {
        if (!active) return;
        const merged = { ...DEFAULT_POLICY, ...(res.policy || {}) };
        setPolicy(merged);
        if (merged.auto_delete) setAdvancedOpen(true);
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
  const showAdvanced = advancedOpen || policy.auto_delete;

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      <section className="st-pref-card">
        <div className="st-autonomy-intro">
          <div className="st-pref-head">
            <span className="st-pref-heading">
              <span className="st-pref-icon" aria-hidden="true">
                <ShieldCheck size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Act without asking</h3>
            </span>
            <p className="st-pref-sub">
              Turn on areas the assistant can update directly. You can always say &ldquo;ask me first&rdquo; in chat.
            </p>
          </div>
          <div className="st-autonomy-quick-actions">
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-secondary"
              disabled={loading || savingKey !== null || enabledCount === CATEGORY_ITEMS.length}
              onClick={() => void setAllCategories(true)}
            >
              Allow all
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
      </section>

      {error && (
        <p role="alert" className="st-feedback error" style={{ padding: "8px 2px" }}>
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
        ) : (
          CATEGORY_ITEMS.map((item) => {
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
          })
        )}
      </div>

      {/* Progressive disclosure for destructive permissions */}
      <section className="st-pref-card">
        <button
          type="button"
          className="st-disclosure-trigger"
          aria-expanded={showAdvanced}
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          <div className="st-pref-head">
            <span className="st-pref-heading">
              <span className="st-pref-icon" aria-hidden="true">
                <ShieldAlert size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Destructive actions</h3>
            </span>
            <p className="st-pref-sub">
              {policy.auto_delete ? "Auto-delete is on" : "Always asks before deleting"}
            </p>
          </div>
          <ChevronDown
            size={16}
            className={`st-accordion-chevron ${showAdvanced ? "is-open" : ""}`}
            aria-hidden="true"
          />
        </button>

        {showAdvanced && (
          <div className="st-disclosure-body">
            <label className="st-autonomy-row" style={{ padding: "8px 0" }}>
              <span className="st-autonomy-copy">
                <span className="st-cat-title st-autonomy-danger-title">
                  <span>Allow auto-delete</span>
                </span>
                <span className="st-cat-sub">
                  Lets the assistant delete tasks, reminders, entries, or notes without confirming. Recommended: keep off.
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
        )}
      </section>
    </div>
  );
}
