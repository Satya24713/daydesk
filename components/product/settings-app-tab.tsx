"use client";
import { useEffect, useRef, useState } from "react";
import { Compass, Download, HardDriveDownload, Monitor, Moon, Sparkles, Sun, Upload } from "lucide-react";
import { api } from "@/lib/client";
import { exportWorkspaceBackup, importWorkspaceBackup } from "@/lib/backup";
import { haptic, readHapticsEnabled, saveHapticsEnabled } from "@/lib/haptics";
import {
  readLaunchSplashEnabled,
  saveLaunchSplashEnabled,
} from "@/components/ui/launch-splash";
import {
  readThemePreference,
  saveThemePreference,
  type ThemePreference,
} from "@/lib/theme";
import type { AppData, Memory } from "@/lib/types";

export function SettingsAppTab({
  data,
  busy,
  error,
  setBusy,
  setError,
  onSaved,
  onClose,
  onOpenTour,
}: {
  data: AppData;
  busy: string;
  error: string;
  setBusy: (b: string) => void;
  setError: (e: string) => void;
  onSaved: (m: string) => Promise<void>;
  onClose: () => void;
  onOpenTour?: () => void;
}) {
  const [confirmImport, setConfirmImport] = useState<File | "native" | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const [launchSplashEnabled, setLaunchSplashEnabled] = useState<boolean>(() =>
    readLaunchSplashEnabled(),
  );
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() =>
    readHapticsEnabled(),
  );
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const sync = (event: Event) => {
      const next = (event as CustomEvent<{ pref?: ThemePreference }>).detail?.pref;
      if (next) setThemePref(next);
    };
    window.addEventListener("daydesk:themechange", sync);
    return () => window.removeEventListener("daydesk:themechange", sync);
  }, []);

  function selectTheme(next: ThemePreference) {
    setThemePref(next);
    saveThemePreference(next);
  }

  const totalTasks = data.tasks.length + (data.windowMeta?.archivedTaskCount ?? 0);
  const totalEntries = data.windowMeta?.totalMetricEntryCount ?? data.metricEntries.length;
  const totalJournal = data.windowMeta?.totalJournalCount ?? data.journal.length;
  const hasNativeExport =
    typeof window !== "undefined" && Boolean(window.AndroidBridge?.exportBackupFile);

  async function exportBackup() {
    setBusy("backup");
    setError("");
    try {
      const result = await exportWorkspaceBackup(data, (id) =>
        api<Memory>(`memories/${id}`, "GET"),
      );
      if (result.mode !== "native") {
        await onSaved(`Backup saved (${result.filename})`);
      }
    } catch (err) {
      setError((err as Error).message || "Could not export backup.");
    } finally {
      setBusy("");
    }
  }

  function triggerImportPicker() {
    setError("");
    if (typeof window !== "undefined" && window.AndroidBridge?.importBackupFile) {
      setConfirmImport("native");
      return;
    }
    importInputRef.current?.click();
  }

  async function runImport(file: File) {
    setBusy("import");
    setError("");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await importWorkspaceBackup(bytes, (payload) =>
        api("backup/import", "POST", payload),
      );
      setConfirmImport(null);
      await onSaved("Backup restored");
    } catch (err) {
      setError((err as Error).message || "Could not import backup.");
    } finally {
      setBusy("");
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  return (
    <div role="tabpanel" key="app" className="st-pref-stack st-tabpanel-enter">
      <section className="st-pref-card">
        <div className="st-pref-head">
          <div className="st-pref-heading">
            <span className="st-pref-icon" aria-hidden="true">
              {themePref === "dark" ? (
                <Moon size={15} strokeWidth={2.1} />
              ) : themePref === "system" ? (
                <Monitor size={15} strokeWidth={2.1} />
              ) : (
                <Sun size={15} strokeWidth={2.1} />
              )}
            </span>
            <h3 className="st-pref-title">Appearance</h3>
          </div>
          <p className="st-pref-sub">
            Espresso &amp; Linen in daylight, warm walnut dark mode at night.
          </p>
        </div>
        <div className="st-theme-grid" role="radiogroup" aria-label="Appearance theme">
          {(
            [
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
              ["system", "System", Monitor],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={themePref === id}
              className={`st-theme-option ${themePref === id ? "is-active" : ""}`}
              onClick={() => selectTheme(id)}
            >
              <Icon size={15} strokeWidth={2} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="st-pref-card">
        <div className="st-pref-head">
          <div className="st-pref-heading">
            <span className="st-pref-icon" aria-hidden="true">
              <Sparkles size={15} strokeWidth={2.1} />
            </span>
            <h3 className="st-pref-title">Motion &amp; Haptics</h3>
          </div>
        </div>
        <div className="st-autonomy-list">
          <label className="st-autonomy-row" style={{ padding: "6px 0" }}>
            <span className="st-autonomy-copy">
              <span className="st-cat-title">App opening animation</span>
              <span className="st-cat-sub">
                Show the Daydesk sunrise greeting when opening the app.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="st-switch"
              checked={launchSplashEnabled}
              aria-label="App opening animation"
              onChange={(e) => {
                const next = e.target.checked;
                haptic("selection");
                setLaunchSplashEnabled(next);
                saveLaunchSplashEnabled(next);
              }}
            />
          </label>
          <label className="st-autonomy-row" style={{ padding: "6px 0" }}>
            <span className="st-autonomy-copy">
              <span className="st-cat-title">Vibration &amp; haptics</span>
              <span className="st-cat-sub">
                Tactile feedback when tapping buttons, swiping tasks, or toggling switches.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="st-switch"
              data-no-haptic="true"
              checked={hapticsEnabled}
              aria-label="Vibration and haptics"
              onChange={(e) => {
                const next = e.target.checked;
                setHapticsEnabled(next);
                saveHapticsEnabled(next);
                if (next) haptic("selection");
              }}
            />
          </label>
        </div>
      </section>

      <section className="st-pref-card">
        <div className="st-pref-head">
          <div className="st-pref-heading">
            <span className="st-pref-icon" aria-hidden="true">
              <HardDriveDownload size={15} strokeWidth={2.1} />
            </span>
            <h3 className="st-pref-title">Safe copy of your data</h3>
          </div>
          <p className="st-pref-sub">
            Android cloud backup is off for privacy. Save a local .zip copy anytime.
          </p>
        </div>
        <p className="st-backup-stats tabular">
          {totalTasks} {totalTasks === 1 ? "task" : "tasks"}
          <span className="st-stat-dot" aria-hidden="true">·</span>
          {data.metrics.length} {data.metrics.length === 1 ? "tracker" : "trackers"}
          <span className="st-stat-dot" aria-hidden="true">·</span>
          {totalEntries} {totalEntries === 1 ? "entry" : "entries"}
          <span className="st-stat-dot" aria-hidden="true">·</span>
          {totalJournal} journal
          <span className="st-stat-dot" aria-hidden="true">·</span>
          {data.memories.length} {data.memories.length === 1 ? "memory" : "memories"}
        </p>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          aria-label="Choose backup zip file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              setError("");
              setConfirmImport(file);
            }
          }}
        />
        {confirmImport ? (
          <div className="st-backup-confirm">
            <p className="st-backup-confirm-text">
              {confirmImport === "native" ? (
                <>Restoring a backup replaces all current Daydesk data. Continue?</>
              ) : (
                <>
                  Restoring replaces all current Daydesk data with{" "}
                  <strong>{confirmImport.name}</strong>. Continue?
                </>
              )}
            </p>
            <div className="st-backup-actions">
              <button
                type="button"
                className="st-btn st-btn-secondary st-backup-btn"
                disabled={!!busy}
                onClick={() => {
                  setConfirmImport(null);
                  if (importInputRef.current) importInputRef.current.value = "";
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="st-btn st-btn-danger st-backup-btn"
                disabled={!!busy}
                onClick={() => {
                  if (confirmImport === "native") {
                    setConfirmImport(null);
                    window.AndroidBridge?.importBackupFile?.();
                    return;
                  }
                  void runImport(confirmImport);
                }}
              >
                {busy === "import" ? "Restoring…" : "Restore backup"}
              </button>
            </div>
          </div>
        ) : (
          <div className="st-backup-actions">
            <button
              type="button"
              className="st-btn st-btn-primary st-backup-btn"
              disabled={!!busy}
              onClick={() => void exportBackup()}
            >
              <Upload size={15} aria-hidden="true" />
              <span>{busy === "backup" ? "Saving…" : "Export (.zip)"}</span>
            </button>
            <button
              type="button"
              className="st-btn st-btn-secondary st-backup-btn"
              disabled={!!busy}
              onClick={triggerImportPicker}
            >
              <Download size={15} aria-hidden="true" />
              <span>Import (.zip)</span>
            </button>
          </div>
        )}
        <p className="st-backup-note">
          {hasNativeExport
            ? "Saves your Daydesk database, manifest.json, and all Markdown memories. API key stays locked in Android Keystore."
            : "Downloads workspace.json, manifest.json, and all Markdown memories in a single .zip file. Never includes your API key."}
        </p>
      </section>

      {onOpenTour && (
        <section className="st-pref-card">
          <div className="st-pref-head">
            <div className="st-pref-heading">
              <span className="st-pref-icon" aria-hidden="true">
                <Compass size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Interactive App Tour</h3>
            </div>
            <p className="st-pref-sub">
              Take a quick 5-card walkthrough of tasks, journal, trackers, AI, and widgets.
            </p>
          </div>
          <button
            type="button"
            className="st-btn st-btn-secondary st-pref-pill-btn w-full"
            onClick={() => {
              onClose();
              onOpenTour();
            }}
          >
            <Compass size={15} aria-hidden="true" />
            <span>Launch Interactive App Tour</span>
          </button>
        </section>
      )}

      {error && (
        <p role="alert" className="st-feedback error">
          {error}
        </p>
      )}
    </div>
  );
}
