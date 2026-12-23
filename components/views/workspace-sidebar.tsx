"use client";
import { memo } from "react";
import { Search, Settings } from "lucide-react";
import type { View } from "@/lib/workspace-helpers";
import { AiOrbLogo } from "../ui/ai-orb-logo";
import { WORKSPACE_NAV, type TagColorStyle } from "./view-types";

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  view,
  pending,
  metricsCount,
  tags,
  tag,
  tagColorMap,
  pendingTagCounts,
  aiOpen,
  aiBusy,
  profileName,
  memoriesCount,
  onOpenSearch,
  onChangeView,
  onSelectTag,
  onOpenAi,
  onOpenSettings,
}: {
  view: View;
  pending: number;
  metricsCount: number;
  tags: string[];
  tag: string;
  tagColorMap: Map<string, TagColorStyle>;
  pendingTagCounts: Map<string, number>;
  aiOpen: boolean;
  aiBusy: boolean;
  profileName: string;
  memoriesCount: number;
  onOpenSearch: () => void;
  onChangeView: (v: View) => void;
  onSelectTag: (t: string) => void;
  onOpenAi: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <button type="button" className="sb-search" onClick={onOpenSearch}>
        <Search size={15} />
        <span className="sb-search-text">Find or jump...</span>
        <kbd className="sb-kbd">Ctrl K</kbd>
      </button>

      <nav className="sb-section" aria-label="Workspace">
        <div className="sb-heading">
          <span>Workspace</span>
        </div>
        {WORKSPACE_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`sb-item ${view === item.id ? "is-active" : ""}`}
            aria-current={view === item.id ? "page" : undefined}
            onClick={() => onChangeView(item.id)}
          >
            <item.icon size={16} />
            <span className="sb-item-label">{item.label}</span>
            {item.id === "today" && pending > 0 && (
              <span className="sb-badge">{pending}</span>
            )}
            {item.id === "tracker" && (
              <span className="sb-count">{metricsCount}</span>
            )}
          </button>
        ))}
      </nav>

      <nav className="sb-section" aria-label="Tags">
        <div className="sb-heading">
          <span>Tags</span>
          <span>#</span>
        </div>
        {tags.length ? (
          tags.map((t) => {
            const colors = tagColorMap.get(t);
            return (
              <button
                key={t}
                type="button"
                className={`sb-item ${tag === t ? "is-active" : ""}`}
                onClick={() => onSelectTag(t)}
              >
                <span
                  className="sb-dot"
                  style={{ background: colors?.["--tag-color"] || "#0d9488" }}
                  aria-hidden="true"
                />
                <span className="sb-item-label">{t}</span>
                <span className="sb-count">{pendingTagCounts.get(t) || 0}</span>
              </button>
            );
          })
        ) : (
          <p className="sb-empty-tags">Make your own as you go.</p>
        )}
      </nav>

      <div className="sb-footer">
        <button
          type="button"
          className="sb-ai-btn"
          data-ai-open={aiOpen ? "true" : undefined}
          data-ai-busy={aiBusy ? "true" : undefined}
          onClick={onOpenAi}
        >
          <AiOrbLogo size={20} />
          <span>AI companion</span>
        </button>

        <button
          type="button"
          className="sb-profile-btn"
          aria-label="Open Workspace & Memories settings"
          onClick={onOpenSettings}
        >
          <span className="sb-avatar">
            {profileName ? profileName.slice(0, 1).toUpperCase() : "S"}
          </span>
          <span className="sb-profile-meta">
            <span className="sb-profile-name">
              {profileName || "Your workspace"}
            </span>
            <span className="sb-profile-sub">
              {memoriesCount} {memoriesCount === 1 ? "memory" : "memories"} ·
              Settings
            </span>
          </span>
          <Settings className="sb-gear" size={16} />
        </button>
      </div>
    </aside>
  );
});
