"use client";

import {
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import {
  ArrowUp,
  BookOpen,
  Brain,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  FileText,
  ImagePlus,
  Mic,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  Sun,
  X,
} from "lucide-react";
import { staggerStyle } from "@/lib/motion";
import type { AiModelOption } from "@/lib/client";
import {
  MAX_ATTACHED_FILES,
  type AttachedFileItem,
  type ComposerContextEstimate,
} from "@/lib/attachments";
import { MAX_ATTACHED_IMAGES, MAX_ATTACHED_MEMORIES } from "@/lib/workspace-helpers";
import type { AppData, SkillCatalogItem } from "@/lib/types";
import type { AttachedImage, View } from "./chat-formatters";

export const STARTER_ITEMS_BY_VIEW: Record<
  View,
  { icon: typeof Sun; label: string; prompt: string }[]
> = {
  upcoming: [
    {
      icon: CalendarDays,
      label: "Prepare for upcoming exam",
      prompt: "I have a test coming up. Help me make a preparation plan.",
    },
    {
      icon: Sun,
      label: "Spot schedule conflicts",
      prompt:
        "Review my upcoming tasks with their times and flag any overlaps or busy days.",
    },
    {
      icon: BookOpen,
      label: "Sort unscheduled tasks",
      prompt:
        "Look at my unscheduled tasks and suggest realistic times for the next few days.",
    },
  ],
  tracker: [
    {
      icon: ChartNoAxesCombined,
      label: "How are my trackers doing?",
      prompt:
        "Summarize my water, sleep, focus, and habit progress for today and this week.",
    },
    {
      icon: Sparkles,
      label: "Log 500 ml water",
      prompt: "Log 500 ml of water right now.",
    },
    {
      icon: Plus,
      label: "Create a daily habit tracker",
      prompt:
        "Help me set up a new daily habit tracker with a fitting icon and pin it to Today.",
    },
  ],
  journal: [
    {
      icon: BookOpen,
      label: "Untangle a brain dump",
      prompt:
        "I have a lot on my mind. Help me sort through it, one question at a time.",
    },
    {
      icon: Sparkles,
      label: "Reflect on recent entries",
      prompt:
        "Look at my recent journal entries and highlight one pattern and one small next step.",
    },
    {
      icon: Check,
      label: "Turn notes into tasks",
      prompt:
        "Review my latest journal entry and propose actionable tasks without duplicating existing ones.",
    },
  ],
  today: [
    {
      icon: Sun,
      label: "Plan today realistically",
      prompt:
        "Help me choose a realistic plan for today using my current tasks and their times.",
    },
    {
      icon: ChartNoAxesCombined,
      label: "Check today's progress",
      prompt:
        "Give me a quick snapshot of today's tasks, overdue items, and pinned habits.",
    },
    {
      icon: BookOpen,
      label: "Untangle a brain dump",
      prompt:
        "I have a lot on my mind. Help me sort through it, one question at a time.",
    },
  ],
};

export function ChatEmptyState({
  viewLabel,
  trackerCount,
  memoryCount,
  starterItems,
  onStartPrompt,
}: {
  viewLabel: string;
  trackerCount: number;
  memoryCount: number;
  starterItems: { icon: typeof Sun; label: string; prompt: string }[];
  onStartPrompt: (prompt: string) => void;
}) {
  return (
    <section className="empty-state" aria-label="Start conversation">
      <h3>Ready for {viewLabel.toLowerCase()}</h3>
      <p>
        First message sends your full current task list with local times,{" "}
        {trackerCount} {trackerCount === 1 ? "tracker" : "trackers"}, recent
        journal, and {memoryCount}{" "}
        {memoryCount === 1 ? "memory" : "memories"}.
      </p>
      <div className="empty-starters">
        {starterItems.map((item, idx) => (
          <button
            key={item.label}
            type="button"
            className="empty-starter-btn"
            style={staggerStyle(idx)}
            onClick={() => onStartPrompt(item.prompt)}
          >
            <item.icon size={16} aria-hidden="true" />
            <span className="empty-starter-label">{item.label}</span>
            <span className="empty-starter-arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function MemoryAttachPopover({
  supportsImages,
  activeModelLabel,
  attachedImagesCount,
  attachedFilesCount,
  memories,
  attachedMemoryIdSet,
  attachedMemoriesCount,
  onAddPhotoClick,
  onAddFileClick,
  onOpenMemoriesSettings,
  onToggleMemory,
}: {
  supportsImages: boolean;
  activeModelLabel: string;
  attachedImagesCount: number;
  attachedFilesCount: number;
  memories: AppData["memories"] | undefined;
  attachedMemoryIdSet: Set<string>;
  attachedMemoriesCount: number;
  onAddPhotoClick: () => void;
  onAddFileClick?: () => void;
  onOpenMemoriesSettings: () => void;
  onToggleMemory: (id: string) => void;
}) {
  return (
    <div className="mem-popover" role="menu" aria-label="Attach photo, file, or memory">
      {supportsImages ? (
        <button
          type="button"
          className="mem-pop-photo-btn"
          role="menuitem"
          disabled={attachedImagesCount >= MAX_ATTACHED_IMAGES}
          onClick={onAddPhotoClick}
        >
          <ImagePlus size={15} strokeWidth={2.1} aria-hidden="true" />
          <span>
            {attachedImagesCount >= MAX_ATTACHED_IMAGES
              ? `Max ${MAX_ATTACHED_IMAGES} photos attached`
              : "Add photo"}
          </span>
        </button>
      ) : (
        <p className="mem-pop-hint">
          {activeModelLabel} is text-only. Switch model to attach photos.
        </p>
      )}
      {onAddFileClick && (
        <button
          type="button"
          className="mem-pop-photo-btn"
          role="menuitem"
          disabled={attachedFilesCount >= MAX_ATTACHED_FILES}
          onClick={onAddFileClick}
        >
          <Paperclip size={15} strokeWidth={2.1} aria-hidden="true" />
          <span>
            {attachedFilesCount >= MAX_ATTACHED_FILES
              ? `Max ${MAX_ATTACHED_FILES} files attached`
              : "Add file or PDF"}
          </span>
        </button>
      )}
      <div className="mem-pop-divider" role="separator" />
      <div className="mem-pop-head">
        <span>Attach memory (max {MAX_ATTACHED_MEMORIES})</span>
        <button
          type="button"
          className="mem-pop-manage"
          onClick={onOpenMemoriesSettings}
        >
          Manage
        </button>
      </div>
      {memories?.length ? (
        memories.map((memory) => {
          const checked = attachedMemoryIdSet.has(memory.id);
          const disabled =
            !checked && attachedMemoriesCount >= MAX_ATTACHED_MEMORIES;
          return (
            <button
              key={memory.id}
              type="button"
              className="mem-pop-item"
              role="menuitemcheckbox"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => onToggleMemory(memory.id)}
            >
              <span className="mem-pop-copy">
                <span className="mem-pop-title">{memory.title}</span>
                <span className="mem-pop-file">{memory.filename}</span>
              </span>
              <span className={`mem-pop-check ${checked ? "is-on" : ""}`}>
                {checked && <Check size={11} strokeWidth={3} aria-hidden="true" />}
              </span>
            </button>
          );
        })
      ) : (
        <p className="mem-pop-empty">
          Create a memory in Settings to attach it here.
        </p>
      )}
    </div>
  );
}

export function SlashSkillPopover({
  query,
  skills,
  onSelectCommand,
}: {
  query: string;
  skills: SkillCatalogItem[];
  onSelectCommand: (commandText: string) => void;
}) {
  const normalized = query.trim().toLowerCase();
  const builtInShortcuts: SkillCatalogItem[] = [
    { slug: "t", title: "Local Time", description: "Instant offline local date, weekday, and clock" },
    { slug: "context", title: "Context Budget", description: "Inspect live AI prompt and token usage offline" },
  ];
  const allItems = [...skills, ...builtInShortcuts];
  const filtered = allItems.filter(
    (item) =>
      !normalized ||
      item.slug.toLowerCase().includes(normalized) ||
      item.title.toLowerCase().includes(normalized),
  );
  if (filtered.length === 0) return null;

  return (
    <div className="mem-popover" role="menu" aria-label="Slash commands and workflows">
      <div className="mem-pop-head">
        <span>Workflows &amp; Commands</span>
      </div>
      {filtered.map((item) => (
        <button
          key={item.slug}
          type="button"
          className="mem-pop-item"
          role="menuitem"
          onClick={() => onSelectCommand(`/${item.slug} `)}
        >
          <span className="mem-pop-copy">
            <span className="mem-pop-title">/{item.slug} — {item.title}</span>
            <span className="mem-pop-file">{item.description}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function ChatComposer({
  attachedImages,
  attachedFiles,
  attachedMemoryItems,
  contextUsage,
  promptRef,
  prompt,
  memoryPicker,
  thinkingEnabled,
  activeModel,
  aiBusy,
  imagesBlocked,
  clearingAi,
  aiConfigured,
  onDetachImage,
  onDetachFile,
  onDetachMemory,
  onFocus,
  onChange,
  onKeyDown,
  onToggleMemoryPicker,
  onToggleThinking,
  onStartVoice,
  onStopPrompt,
}: {
  attachedImages: AttachedImage[];
  attachedFiles: AttachedFileItem[];
  attachedMemoryItems: NonNullable<AppData["memories"]>;
  contextUsage: ComposerContextEstimate;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  prompt: string;
  memoryPicker: boolean;
  thinkingEnabled: boolean;
  activeModel: AiModelOption | undefined;
  aiBusy: boolean;
  imagesBlocked: boolean;
  clearingAi: boolean;
  aiConfigured: boolean;
  onDetachImage: (id: string) => void;
  onDetachFile?: (id: string) => void;
  onDetachMemory: (id: string) => void;
  onFocus: () => void;
  onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onToggleMemoryPicker: () => void;
  onToggleThinking: () => void;
  onStartVoice?: () => void;
  onStopPrompt: () => void;
}) {
  const thinkingUnsupported = Boolean(activeModel && activeModel.supportsThinking === false);
  const thinkingOn = thinkingEnabled && !thinkingUnsupported;
  const thinkingTitle = thinkingUnsupported
    ? "Thinking is not supported by the selected model"
    : thinkingEnabled
      ? "Thinking mode on"
      : "Thinking mode off";
  const sendDisabled =
    (!prompt.trim() && !attachedImages.length && !attachedFiles.length) ||
    imagesBlocked ||
    clearingAi ||
    !aiConfigured;

  return (
    <div className="composer" role="group" aria-label="Message composer">
      {(!!attachedMemoryItems.length || !!attachedImages.length || !!attachedFiles.length) && (
        <div className="composer-chips">
          {attachedImages.map((img) => (
            <span key={img.id} className="img-chip" title={img.name}>
              <img src={img.previewUrl} alt={img.name} className="img-chip-thumb" />
              <button
                type="button"
                className="mem-chip-x"
                aria-label={`Remove ${img.name}`}
                onClick={() => onDetachImage(img.id)}
              >
                <X size={11} strokeWidth={2.5} aria-hidden="true" />
              </button>
            </span>
          ))}
          {attachedFiles.map((file) => (
            <span key={file.id} className="mem-chip file-chip" title={file.name}>
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              <span className="mem-chip-label">
                {file.name}
                {file.kind === "pdf" && file.pageCount ? ` · ${file.pageCount}p` : ""}
              </span>
              {onDetachFile && (
                <button
                  type="button"
                  className="mem-chip-x"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => onDetachFile(file.id)}
                >
                  <X size={11} strokeWidth={2.4} aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
          {attachedMemoryItems.map((memory) => (
            <span key={memory.id} className="mem-chip" title={memory.filename}>
              <FileText size={15} strokeWidth={2} aria-hidden="true" />
              <span className="mem-chip-label">{memory.title}</span>
              <button
                type="button"
                className="mem-chip-x"
                aria-label={`Remove ${memory.title}`}
                onClick={() => onDetachMemory(memory.id)}
              >
                <X size={11} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        ref={promptRef}
        className="composer-input"
        value={prompt}
        onFocus={onFocus}
        onChange={onChange}
        maxLength={6000}
        rows={1}
        placeholder="Message AI companion…"
        aria-label="Message AI companion"
        onKeyDown={onKeyDown}
      />

      <div className="composer-row">
        <div className="composer-tools">
          <button
            type="button"
            className="attach-btn"
            aria-label="Attach file, photo, or memory"
            aria-expanded={memoryPicker}
            onClick={onToggleMemoryPicker}
          >
            <Plus size={16} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`think-toggle-btn ${thinkingOn ? "is-on" : ""}`}
            aria-pressed={thinkingOn}
            aria-label="Toggle thinking"
            disabled={thinkingUnsupported}
            title={thinkingTitle}
            onClick={onToggleThinking}
          >
            <Brain size={15} strokeWidth={2} aria-hidden="true" />
          </button>

          {onStartVoice && (
            <button
              type="button"
              className="attach-btn"
              aria-label="Voice input"
              title="Voice input"
              onClick={onStartVoice}
            >
              <Mic size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          {contextUsage.showIndicator && (
            <span
              className={`ctx-usage-pill is-${contextUsage.level}`}
              title={`Estimated context usage: ~${Math.round(contextUsage.usedTokens / 1000)}k / ${Math.round(contextUsage.budgetTokens / 1000)}k tokens`}
              aria-label={`Context usage ${contextUsage.percent}%`}
            >
              {contextUsage.percent}% ctx
            </span>
          )}
        </div>

        {aiBusy ? (
          <button
            key="stop"
            type="button"
            className="send-btn"
            onClick={onStopPrompt}
            aria-label="Stop generating"
          >
            <Square size={11} fill="currentColor" strokeWidth={2} aria-hidden="true" />
          </button>
        ) : (
          <button
            key="send"
            type="submit"
            className="send-btn"
            disabled={sendDisabled}
            aria-label="Send message"
          >
            <ArrowUp size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
