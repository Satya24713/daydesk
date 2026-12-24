"use client";
import { Plus, Search, Settings } from "lucide-react";
import { haptic } from "@/lib/haptics";

export function TopHeaderActions({
  onOpenSearch,
  onOpenSettings,
  onNewTask,
}: {
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onNewTask: () => void;
}) {
  return (
    <div className="top-header-actions">
      <button
        type="button"
        className="top-mobile-btn"
        aria-label="Search tasks"
        onClick={() => {
          haptic("light");
          onOpenSearch();
        }}
      >
        <Search size={17} />
      </button>
      <button
        type="button"
        className="top-mobile-btn"
        aria-label="Settings"
        onClick={() => {
          haptic("light");
          onOpenSettings();
        }}
      >
        <Settings size={17} />
      </button>
      <button
        type="button"
        className="new-task-btn"
        aria-label="Add task"
        onClick={() => {
          haptic("light");
          onNewTask();
        }}
      >
        <Plus size={18} strokeWidth={2.3} />
      </button>
    </div>
  );
}
