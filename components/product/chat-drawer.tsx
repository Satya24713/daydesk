"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type RefObject,
  type UIEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Link2,
  PanelRightClose,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { dayKey, formatDue } from "@/lib/dates";
import { hasNativeBridge, listSkillsApi, type AiModelOption } from "@/lib/client";
import { smoothRevealIndex, type StreamChannel, type ToolActivityEvent } from "@/lib/stream-channel";
import { type AppliedActionSnapshot } from "@/lib/action-snapshots";
import { hasUnbackedMutationClaim } from "@/lib/assistant-contract";
import {
  DOCUMENT_FILE_ACCEPT,
  estimateComposerContextUsage,
  type AttachedFileItem,
} from "@/lib/attachments";
import type { AppData, AutonomyPolicy, Message, SkillCatalogItem } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";
import { AssistantMarkdown } from "./assistant-markdown";
import {
  VIEW_LABELS,
  buildThreadRows,
  computeOpenCountLabel,
  formatClock,
  formatSessionDate,
  useDismissOnOutsideOrEscape,
  type AttachedImage,
  type TagColors,
  type View,
} from "./chat/chat-formatters";
import { AiThinkingIndicator } from "./chat/chat-receipts";
import { ThinkingBlock } from "./chat/chat-thinking";
import { UserMessageItem, type ChatMessageItemProps } from "./chat/chat-user-message";
import {
  ChatComposer,
  ChatEmptyState,
  MemoryAttachPopover,
  SlashSkillPopover,
  STARTER_ITEMS_BY_VIEW,
} from "./chat/chat-composer";
import { InlineVoiceBar } from "./chat/chat-voice-bar";
import { AssistantProposalSection, ModelPickerPopover } from "./chat/chat-drawer-parts";

export type { AttachedImage };

function describeAutonomyFooter(policy?: AutonomyPolicy): string {
  if (!policy) return "Suggested changes wait for your review before applying";
  const anyCategory =
    policy.brain ||
    policy.tasks ||
    policy.reminders ||
    policy.trackers ||
    policy.journal ||
    policy.profile ||
    policy.automations;
  if (!anyCategory) return "Suggested changes wait for your review before applying";
  return policy.auto_delete
    ? "Auto-apply is on (all actions)"
    : "Auto-apply is on (deletes ask first)";
}

function AssistantMessageItem(props: ChatMessageItemProps & { timeLabel: string }) {
  const {
    message: m,
    timeLabel,
    previousUserContent,
    previousUserId,
    isStreaming,
    aiBusy,
    aiConfigured,
    animateEnter,
    isCopied,
    isRegenerating,
    onCopy,
    onRegenerate,
  } = props;
  const isInterrupted = !isStreaming && (m.status === "stopped" || m.status === "error");
  const showInterruptedRow = isInterrupted || (!isStreaming && !m.content);
  const formattedContent = m.content ? (
    <AssistantMarkdown content={m.content} streaming={isStreaming} />
  ) : null;
  const canShowActions = !isStreaming && !!m.content;
  const canRetry = !isStreaming && !!previousUserContent && aiConfigured;
  const showRegenerate = canShowActions && canRetry;
  const showClaimGuard =
    !showInterruptedRow && !m.proposal_error && hasUnbackedMutationClaim(m.content, m.proposal);

  return (
    <article className={`turn ${animateEnter ? "ai-msg-enter" : ""}`}>
      <div className="msg-assistant">
        <div className="prose">
          {formattedContent ?? <p>Reply interrupted. Tap Retry to try again.</p>}
        </div>

        {showInterruptedRow && (
          <div className="msg-interrupted-row" role="status">
            <span className="msg-interrupted-badge">
              <AlertCircle size={12} aria-hidden="true" />
              <span>{m.status === "error" ? "Interrupted (error)" : "Interrupted"}</span>
            </span>
            {canRetry && (
              <button
                type="button"
                className="stub-restore"
                disabled={aiBusy}
                onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
              >
                <RotateCcw size={11.5} strokeWidth={2.2} aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {m.proposal_error && (
          <div className="error-row" role="alert">
            <div className="error-row-msg">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{m.proposal_error}</span>
            </div>
          </div>
        )}

        {showClaimGuard && (
          <div className="claim-guard-notice" role="status">
            <div className="claim-guard-notice-msg">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>No changes were queued — tap Retry or ask to apply</span>
            </div>
            {showRegenerate && (
              <button
                type="button"
                className="stub-restore"
                disabled={aiBusy}
                onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
              >
                Retry
              </button>
            )}
          </div>
        )}

        <AssistantProposalSection {...props} />

        <div className="msg-footer">
          <time className="msg-time tabular" dateTime={m.created_at}>
            {timeLabel}
          </time>
          {canShowActions && (
            <div
              className={`msg-actions ${showRegenerate || isCopied ? "is-visible" : ""}`}
              role="group"
              aria-label="Reply actions"
            >
              <button
                type="button"
                className={`icon-action ${isCopied ? "is-done" : ""}`}
                aria-label={isCopied ? "Copied" : "Copy response"}
                title={isCopied ? "Copied" : "Copy response"}
                onClick={() => onCopy(m.id, m.content)}
              >
                {isCopied ? (
                  <Check size={13.5} strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Copy size={14} strokeWidth={1.9} aria-hidden="true" />
                )}
              </button>
              {showRegenerate && (
                <button
                  type="button"
                  className="icon-action"
                  disabled={aiBusy}
                  aria-label="Regenerate response"
                  title="Regenerate response"
                  onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
                >
                  <RefreshCw
                    size={13.5}
                    strokeWidth={1.9}
                    className={isRegenerating ? "ai-icon-spin-once" : undefined}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

const ChatMessageItem = memo(function ChatMessageItem(props: ChatMessageItemProps) {
  const timeLabel =
    formatClock(props.message.created_at, props.tz) ||
    formatDue(props.message.created_at, props.tz);

  if (props.message.role === "user") {
    return (
      <UserMessageItem
        message={props.message}
        timeLabel={timeLabel}
        aiBusy={props.aiBusy}
        aiConfigured={props.aiConfigured}
        animateEnter={props.animateEnter}
        isCopied={props.isCopied}
        onCopy={props.onCopy}
        onEditMessage={props.onEditMessage}
      />
    );
  }
  return <AssistantMessageItem {...props} timeLabel={timeLabel} />;
});

const ChatThreadRow = memo(function ChatThreadRow(
  props: ChatMessageItemProps & {
    thinkingText?: string;
    toolEvents?: ToolActivityEvent[];
    thinkingDurationSec?: number;
  },
) {
  const { thinkingText, toolEvents, thinkingDurationSec, ...itemProps } = props;
  const hasActivity = Boolean(thinkingText) || Boolean(toolEvents && toolEvents.length > 0);
  return (
    <div className="msg-group-wrap">
      {hasActivity && (
        <ThinkingBlock
          text={thinkingText}
          toolEvents={toolEvents}
          durationSec={thinkingDurationSec}
        />
      )}
      <ChatMessageItem {...itemProps} />
    </div>
  );
});

export type ChatDrawerProps = {
  closing: boolean;
  data: AppData | null;
  view: View;
  tag: string;
  calendarDate: string;
  pending: number;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  now: Date;
  recovery: boolean;
  chatMessages: Message[];
  pendingChat: Message[];
  lastAssistantId: string | null;
  streamingReplyId: string | null;
  aiBusy: boolean;
  aiProgress: boolean;
  aiError: string;
  clearingAi: boolean;
  confirmClear: boolean;
  prompt: string;
  attachedMemories: string[];
  attachedImages: AttachedImage[];
  attachedFiles?: AttachedFileItem[];
  models: AiModelOption[];
  selectedModel: string;
  thinkingEnabled: boolean;
  thinkingByMessageId: Record<string, string>;
  toolEventsByMessageId?: Record<string, ToolActivityEvent[]>;
  thinkingDurationByMessageId?: Record<string, number>;
  streamChannel: StreamChannel;
  busyIds: Set<string>;
  liveMessageIds: Set<string>;
  liveProposalIds: Set<string>;
  copiedId: string | null;
  regenId: string | null;
  dismissedProposals: Set<string>;
  deselectedActions: Record<string, Set<number>>;
  appliedSnapshots: Record<string, AppliedActionSnapshot[]>;
  followChatRef: MutableRefObject<boolean>;
  chatScrollRef: RefObject<HTMLDivElement | null>;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  bottomRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onOpenSettings: (tab?: "memories" | "autonomy" | "profile" | "model" | "app") => void;
  onPromptChange: (value: string) => void;
  onSendPrompt: (e?: FormEvent) => void;
  onStopPrompt?: () => void;
  voiceState?: "idle" | "listening" | "permission_needed";
  voiceSurface?: "orb" | "inline" | null;
  voiceMode?: "idle" | "listening" | "processing";
  voiceTranscript?: string;
  voiceRms?: number;
  onStartVoice?: () => void;
  onStopVoice?: () => void;
  onVoiceDone?: () => void;
  onVoiceSend?: () => void;
  onRetryPrompt: () => void;
  onStartPrompt: (value: string) => void;
  onClearAsk: () => void;
  onClearCancel: () => void;
  onClearConfirm: () => void;
  onToggleMemory: (id: string) => void;
  onDetachMemory: (id: string) => void;
  onAddImages: (files: FileList) => void;
  onDetachImage: (id: string) => void;
  onAddFiles?: (files: FileList) => void;
  onDetachFile?: (id: string) => void;
  onSelectModel: (modelId: string) => void;
  onToggleThinking: () => void;
  onCopy: (id: string, text: string) => void;
  onRegenerate: (id: string, userText: string, userMessageId?: string | null) => void;
  onEditMessage: (id: string, nextText: string) => void;
  onApplyProposal: (id: string, selectedIndices?: number[]) => void;
  onUndoProposal?: (id: string) => void;
  onToggleActionIndex: (messageId: string, idx: number) => void;
  onToggleDismissProposal: (id: string) => void;
};

// Smoothly reveals incoming text at ~100 chars/sec with adaptive catch-up and subtle fade-in.
function FluidStreamingText({
  text,
  showCursor,
}: {
  text: string;
  showCursor: boolean;
}) {
  const [shown, setShown] = useState(text.length);
  const targetRef = useRef(text);
  const shownRef = useRef(text.length);
  const lastFrameRef = useRef(0);
  const lastCommitRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = text;
    if (text.length < shownRef.current) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      shownRef.current = text.length;
      const resetTimer = window.setTimeout(() => setShown(text.length), 0);
      return () => window.clearTimeout(resetTimer);
    }
    if (rafRef.current !== null) return;
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(8, now - lastFrameRef.current));
      lastFrameRef.current = now;
      const target = targetRef.current;
      const current = shownRef.current;
      if (current < target.length) {
        const next = smoothRevealIndex(current, target.length, dt, target, 100);
        const wholeNext = Math.floor(next);
        shownRef.current = next;
        if (wholeNext >= target.length || now - lastCommitRef.current >= 50) {
          lastCommitRef.current = now;
          setShown(wholeNext);
        }
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setShown(target.length);
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [text]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const visible = text.slice(0, Math.min(shown, text.length));

  return (
    <div className="prose">
      <AssistantMarkdown content={visible} streaming={showCursor} />
    </div>
  );
}

// Isolated subscriber so token updates NEVER re-render Workspace or sibling messages.
const LiveStreamingMessage = memo(function LiveStreamingMessage({
  channel,
  fallbackLabel,
}: {
  channel: StreamChannel;
  fallbackLabel: string;
}) {
  const snap = useSyncExternalStore(
    channel.subscribe,
    () => channel.getSnapshot(),
    () => channel.getSnapshot(),
  );

  if (!snap.active) return null;

  const hasContent = snap.reply.length > 0;
  const hasThinking = snap.thinking.length > 0;
  const hasTools = snap.toolEvents.length > 0;
  const hasRunningTool = snap.toolEvents.some((ev) => ev.status === "running");
  const retryLabel = snap.retrying
    ? `Retrying (${snap.retrying.attempt}/${snap.retrying.maxAttempts})${snap.retrying.reason ? ` · ${snap.retrying.reason}` : ""}…`
    : null;
  // Stay active across multi-round tool calls until final reply tokens begin streaming.
  const isThinkingActive =
    !hasContent &&
    (snap.phase === "thinking" ||
      snap.phase === "tool_running" ||
      hasRunningTool ||
      hasThinking ||
      hasTools);

  if (!hasContent && !hasThinking && !hasTools) {
    return (
      <AiThinkingIndicator
        label={retryLabel ?? (snap.hasProgress ? "Working through your request…" : fallbackLabel)}
      />
    );
  }

  return (
    <div className="msg msg-assistant is-streaming">
      {(hasThinking || hasTools) && (
        <ThinkingBlock
          text={snap.thinking}
          toolEvents={snap.toolEvents}
          streaming={isThinkingActive}
          defaultOpen={isThinkingActive}
          startedAt={snap.thinkingStartedAt}
          endedAt={snap.thinkingEndedAt}
        />
      )}
      {retryLabel && <AiThinkingIndicator label={retryLabel} />}
      {hasContent ? (
        <FluidStreamingText text={snap.reply} showCursor={true} />
      ) : (
        !retryLabel && !isThinkingActive && !hasTools && <AiThinkingIndicator label="Thinking…" />
      )}
    </div>
  );
});

function ChatDrawerHeader({
  modelWrapRef,
  activeModelLabel,
  modelPicker,
  activeModel,
  selectedModel,
  allModelsSheetOpen,
  allModelsOptions,
  tag,
  calendarDate,
  openCountLabel,
  trackerCount,
  memoryCount,
  canClear,
  confirmClear,
  aiBusy,
  clearingAi,
  onToggleModelPicker,
  onCloseModelPicker,
  onOpenAllModels,
  onAllModelsSheetChange,
  onSelectModelChange,
  onClearConfirm,
  onClearCancel,
  onClearAsk,
  onClose,
}: {
  modelWrapRef: { current: HTMLDivElement | null };
  activeModelLabel: string;
  modelPicker: boolean;
  activeModel: AiModelOption | undefined;
  selectedModel: string;
  allModelsSheetOpen: boolean;
  allModelsOptions: { value: string; label: string; description?: string }[];
  tag: string | null;
  calendarDate: string | null;
  openCountLabel: string;
  trackerCount: number;
  memoryCount: number;
  canClear: boolean;
  confirmClear: boolean;
  aiBusy: boolean;
  clearingAi: boolean;
  onToggleModelPicker: () => void;
  onCloseModelPicker: () => void;
  onOpenAllModels: () => void;
  onAllModelsSheetChange: (open: boolean) => void;
  onSelectModelChange: (val: string) => void;
  onClearConfirm: () => void;
  onClearCancel: () => void;
  onClearAsk: () => void;
  onClose: () => void;
}) {
  return (
    <>
    <header className="chat-header">
      <div className="header-identity">
        <div className="header-copy" ref={modelWrapRef}>
          <button
            type="button"
            id="aiDrawerTitle"
            className="model-trigger"
            disabled={aiBusy}
            aria-disabled={aiBusy}
            aria-haspopup="listbox"
            aria-expanded={modelPicker && !aiBusy}
            aria-label={`Choose AI model. Current: ${activeModelLabel}`}
            style={aiBusy ? { opacity: 0.6, cursor: "not-allowed" } : undefined}
            onClick={onToggleModelPicker}
          >
            <span className="model-trigger-label">{activeModelLabel}</span>
            <ChevronDown size={14} strokeWidth={2.2} className="model-trigger-chevron" aria-hidden="true" />
          </button>
          {modelPicker && !aiBusy && (
            <ModelPickerPopover
              activeModel={activeModel}
              selectedModel={selectedModel}
              onClose={onCloseModelPicker}
              onOpenAllModels={onOpenAllModels}
            />
          )}
          <SheetSelect
            hideTrigger
            open={allModelsSheetOpen}
            onOpenChange={onAllModelsSheetChange}
            title="AI Model"
            aria-label="AI Model"
            searchable={true}
            searchPlaceholder="Search models…"
            value={selectedModel}
            onChange={onSelectModelChange}
            options={allModelsOptions}
          />
          <p className="header-context tabular">
            {openCountLabel}
            <span className="sep">·</span>
            {trackerCount} {trackerCount === 1 ? "tracker" : "trackers"}
            {memoryCount > 0 && (
              <>
                <span className="sep">·</span>
                {memoryCount} {memoryCount === 1 ? "memory" : "memories"}
              </>
            )}
            {tag && (
              <>
                <span className="sep">·</span>#{tag}
              </>
            )}
            {calendarDate && (
              <>
                <span className="sep">·</span>
                {calendarDate}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="header-actions">
        {canClear && (
          <button
            type="button"
            className={`header-btn ${confirmClear ? "is-confirm" : ""}`}
            disabled={aiBusy || clearingAi}
            aria-label="Clear conversation"
            aria-expanded={confirmClear}
            onClick={confirmClear ? onClearCancel : onClearAsk}
          >
            <RotateCcw size={13.5} strokeWidth={2} aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
        <button
          type="button"
          className="header-btn is-icon"
          aria-label="Close AI companion"
          onClick={onClose}
        >
          <PanelRightClose size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
    {canClear && confirmClear && (
      <div className="clear-confirm-bar" role="region" aria-label="Confirm clear conversation">
        <span className="clear-confirm-copy">Clear this conversation?</span>
        <div className="clear-confirm">
          <button
            type="button"
            className="header-btn"
            disabled={clearingAi}
            onClick={onClearCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="header-btn is-confirm"
            disabled={aiBusy || clearingAi}
            onClick={onClearConfirm}
          >
            {clearingAi ? "Clearing…" : "Clear chat"}
          </button>
        </div>
      </div>
    )}
    </>
  );
}

export function ChatDrawer({
  closing,
  data,
  view,
  tag,
  calendarDate,
  pending,
  tagColorMap,
  tz,
  now,
  recovery,
  chatMessages,
  lastAssistantId,
  streamingReplyId,
  aiBusy,
  aiProgress,
  aiError,
  clearingAi,
  confirmClear,
  prompt,
  attachedMemories,
  attachedImages,
  attachedFiles = [],
  models,
  selectedModel,
  thinkingEnabled,
  thinkingByMessageId,
  toolEventsByMessageId,
  thinkingDurationByMessageId,
  streamChannel,
  busyIds,
  liveMessageIds,
  liveProposalIds,
  copiedId,
  regenId,
  dismissedProposals,
  deselectedActions,
  appliedSnapshots,
  followChatRef,
  chatScrollRef,
  promptRef,
  bottomRef,
  onClose,
  onOpenSettings,
  onPromptChange,
  onSendPrompt,
  onStopPrompt,
  voiceSurface = null,
  voiceMode = "idle",
  voiceTranscript = "",
  voiceRms = 0,
  onStartVoice,
  onStopVoice,
  onVoiceDone,
  onVoiceSend,
  onRetryPrompt,
  onStartPrompt,
  onClearAsk,
  onClearCancel,
  onClearConfirm,
  onToggleMemory,
  onDetachMemory,
  onAddImages,
  onDetachImage,
  onAddFiles,
  onDetachFile,
  onSelectModel,
  onToggleThinking,
  onCopy,
  onRegenerate,
  onEditMessage,
  onApplyProposal,
  onUndoProposal,
  onToggleActionIndex,
  onToggleDismissProposal,
}: ChatDrawerProps) {
  const [memoryPicker, setMemoryPicker] = useState(false);
  const [modelPicker, setModelPicker] = useState(false);
  const [skills, setSkills] = useState<SkillCatalogItem[]>([]);
  const [allModelsSheetOpen, setAllModelsSheetOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModel),
    [models, selectedModel],
  );
  const activeModelLabel = activeModel ? activeModel.name : selectedModel;
  const supportsImages = useMemo(
    () =>
      activeModel
        ? activeModel.supportsImages
        : models.length === 0 || models.some((m) => m.supportsImages),
    [models, activeModel],
  );
  const imagesBlocked = attachedImages.length > 0 && !supportsImages;

  const allModelsOptions = useMemo(
    () => [
      ...(selectedModel && !models.some((m) => m.id === selectedModel)
        ? [{ value: selectedModel, label: selectedModel }]
        : []),
      ...models.map((m) => ({
        value: m.id,
        label: `${m.name} (${m.supportsImages ? "Vision" : "Text"})`,
        description: m.id,
      })),
    ],
    [models, selectedModel],
  );

  const attachedMemoryIdSet = useMemo(
    () => new Set(attachedMemories),
    [attachedMemories],
  );
  const attachedMemoryItems = useMemo(
    () =>
      data?.memories?.filter((memory) => attachedMemoryIdSet.has(memory.id)) || [],
    [data?.memories, attachedMemoryIdSet],
  );

  const handleBackdropClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );
  const handleChatScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const node = e.currentTarget;
      followChatRef.current =
        node.scrollHeight - node.scrollTop - node.clientHeight < 90;
    },
    [followChatRef],
  );
  const handleToggleModelPicker = useCallback(() => {
    if (aiBusy) return;
    setModelPicker((open) => !open);
  }, [aiBusy]);
  const handleCloseModelPicker = useCallback(() => setModelPicker(false), []);
  const handleCloseMemoryPicker = useCallback(() => setMemoryPicker(false), []);

  const handleOpenAllModels = useCallback(() => {
    setModelPicker(false);
    setAllModelsSheetOpen(true);
  }, []);
  const handleSelectModelChange = useCallback(
    (val: string) => onSelectModel(val),
    [onSelectModel],
  );
  const handleOpenModelSettings = useCallback(
    () => onOpenSettings("model"),
    [onOpenSettings],
  );
  const handleOpenMemoriesSettings = useCallback(() => {
    setMemoryPicker(false);
    onOpenSettings("memories");
  }, [onOpenSettings]);
  const handleToggleMemoryPicker = useCallback(
    () => setMemoryPicker((open) => !open),
    [],
  );
  const handleAddPhotoClick = useCallback(() => {
    setMemoryPicker(false);
    imageInputRef.current?.click();
  }, []);
  const handleAddFileClick = useCallback(() => {
    setMemoryPicker(false);
    fileInputRef.current?.click();
  }, []);
  const handleComposerChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      setMemoryPicker(false);
      onPromptChange(e.target.value);
    },
    [onPromptChange],
  );
  const handleComposerKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.nativeEvent.isComposing
      ) {
        e.preventDefault();
        if (aiBusy || imagesBlocked) return;
        onSendPrompt();
      }
    },
    [aiBusy, imagesBlocked, onSendPrompt],
  );
  const handleImageInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length) onAddImages(e.target.files);
      e.target.value = "";
    },
    [onAddImages],
  );
  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length && onAddFiles) onAddFiles(e.target.files);
      e.target.value = "";
    },
    [onAddFiles],
  );
  const contextUsage = useMemo(
    () =>
      estimateComposerContextUsage({
        modelId: activeModel?.id || selectedModel,
        messages: data?.messages,
        prompt,
        attachedImagesCount: attachedImages.length,
        attachedFiles,
        attachedMemoriesCount: attachedMemories.length,
        customInstructions: data?.customInstructions,
      }),
    [
      activeModel?.id,
      selectedModel,
      data?.messages,
      data?.customInstructions,
      prompt,
      attachedImages.length,
      attachedFiles,
      attachedMemories.length,
    ],
  );
  const handleStopPrompt = useCallback(() => onStopPrompt?.(), [onStopPrompt]);

  useDismissOnOutsideOrEscape(modelPicker, modelWrapRef, handleCloseModelPicker);
  useDismissOnOutsideOrEscape(memoryPicker, shellRef, handleCloseMemoryPicker);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !modelPicker &&
        !memoryPicker &&
        !allModelsSheetOpen
      ) {
        if (document.querySelectorAll('[role="dialog"]').length > 1) return;
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modelPicker, memoryPicker, allModelsSheetOpen, onClose]);

  useEffect(() => {
    if (!hasNativeBridge()) return;
    let active = true;
    void listSkillsApi()
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        setSkills(
          list
            .filter((s) => s && typeof s.slug === "string")
            .map((s) => ({
              slug: s.slug,
              title: s.title || s.slug,
              description: s.description || "",
              source: s.source === "user" ? "user" : "builtin",
            })),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const slashMatch = useMemo(() => {
    if (memoryPicker || aiBusy) return null;
    const match = /^\/([a-zA-Z0-9_-]*)$/.exec(prompt);
    return match ? match[1] : null;
  }, [memoryPicker, aiBusy, prompt]);

  const handleSelectSlashCommand = useCallback(
    (commandText: string) => {
      onPromptChange(commandText);
      promptRef.current?.focus();
    },
    [onPromptChange, promptRef],
  );

  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [prompt, promptRef]);

  const todayIso = useMemo(() => dayKey(now, tz), [now, tz]);
  const viewLabel = VIEW_LABELS[view];
  const trackerCount = data?.metrics?.length || 0;
  const memoryCount = data?.memories?.length || 0;
  const openCountLabel = useMemo(
    () => computeOpenCountLabel(view, pending, data?.tasks, tz, calendarDate, todayIso),
    [view, pending, data?.tasks, tz, calendarDate, todayIso],
  );
  const sessionDateLabel = useMemo(() => formatSessionDate(now, tz), [now, tz]);
  const threadRows = useMemo(
    () => buildThreadRows(chatMessages, aiBusy, streamingReplyId),
    [chatMessages, aiBusy, streamingReplyId],
  );
  const starterItems = STARTER_ITEMS_BY_VIEW[view];
  const aiConfigured = Boolean(data?.aiConfigured);

  return (
    <div
      className={`ai-drawer-backdrop ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="aiDrawerTitle"
      data-closing={closing ? "true" : undefined}
      onClick={handleBackdropClick}
    >
      <aside
        className="ai-drawer"
        aria-label="AI companion"
        data-busy={aiBusy ? "true" : undefined}
      >
        <ChatDrawerHeader
          modelWrapRef={modelWrapRef}
          activeModelLabel={activeModelLabel}
          modelPicker={modelPicker}
          activeModel={activeModel}
          selectedModel={selectedModel}
          allModelsSheetOpen={allModelsSheetOpen}
          allModelsOptions={allModelsOptions}
          tag={tag}
          calendarDate={calendarDate}
          openCountLabel={openCountLabel}
          trackerCount={trackerCount}
          memoryCount={memoryCount}
          canClear={!recovery && Boolean(data?.messages?.length)}
          confirmClear={confirmClear}
          aiBusy={aiBusy}
          clearingAi={clearingAi}
          onToggleModelPicker={handleToggleModelPicker}
          onCloseModelPicker={handleCloseModelPicker}
          onOpenAllModels={handleOpenAllModels}
          onAllModelsSheetChange={setAllModelsSheetOpen}
          onSelectModelChange={handleSelectModelChange}
          onClearConfirm={onClearConfirm}
          onClearCancel={onClearCancel}
          onClearAsk={onClearAsk}
          onClose={onClose}
        />

        <div
          className="chat-main"
          ref={chatScrollRef}
          onScroll={handleChatScroll}
        >
          {!chatMessages.length ? (
            <ChatEmptyState
              viewLabel={viewLabel}
              trackerCount={trackerCount}
              memoryCount={memoryCount}
              starterItems={starterItems}
              onStartPrompt={onStartPrompt}
            />
          ) : (
            <>
              <div className="session-divider tabular">
                {sessionDateLabel}
              </div>
              <div className="thread">
                {threadRows.map(({ message: m, previousUserContent, previousUserId }) => (
                  <ChatThreadRow
                    key={m.id}
                    thinkingText={
                      m.role === "assistant"
                        ? m.thinking || thinkingByMessageId[m.id] || undefined
                        : undefined
                    }
                    toolEvents={
                      m.role === "assistant"
                        ? (toolEventsByMessageId?.[m.id]?.length
                            ? toolEventsByMessageId[m.id]
                            : m.tool_trace)
                        : undefined
                    }
                    thinkingDurationSec={
                      m.role === "assistant"
                        ? thinkingDurationByMessageId?.[m.id]
                        : undefined
                    }
                    message={m}
                    previousUserContent={previousUserContent}
                    previousUserId={previousUserId}
                    data={m.proposal?.length ? data : null}
                    tagColorMap={tagColorMap}
                    tz={tz}
                    todayIso={todayIso}
                    isStreaming={false}
                    isApplying={busyIds.has(m.id)}
                    isLastAssistant={m.id === lastAssistantId}
                    aiBusy={aiBusy}
                    aiConfigured={aiConfigured}
                    animateEnter={liveMessageIds.has(m.id)}
                    animateProposal={liveProposalIds.has(m.id)}
                    isCopied={copiedId === m.id}
                    isRegenerating={regenId === m.id}
                    isDismissed={dismissedProposals.has(m.id)}
                    deselectedIndices={deselectedActions[m.id]}
                    actionSnapshots={appliedSnapshots[m.id]}
                    onCopy={onCopy}
                    onRegenerate={onRegenerate}
                    onEditMessage={onEditMessage}
                    onApplyProposal={onApplyProposal}
                    onUndoProposal={onUndoProposal}
                    onToggleActionIndex={onToggleActionIndex}
                    onToggleDismissProposal={onToggleDismissProposal}
                  />
                ))}
              </div>
            </>
          )}
          {aiBusy && (
            <LiveStreamingMessage
              channel={streamChannel}
              fallbackLabel={
                aiProgress ? "Working through your request…" : "Waiting for model…"
              }
            />
          )}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={onSendPrompt} className="chat-footer">
          <div className="composer-shell" ref={shellRef}>
            {!aiConfigured && (
              <button
                type="button"
                className="connect-notice"
                style={{ marginBottom: "4px" }}
                onClick={handleOpenModelSettings}
              >
                <Link2 size={15} />
                <span>Connect Gemini to start planning</span>
                <ChevronRight size={15} />
              </button>
            )}

            {aiError && (
              <div className="error-row" role="alert">
                <div className="error-row-msg">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>{aiError}</span>
                </div>
                {!aiBusy && prompt.trim() && aiConfigured && (
                  <button
                    type="button"
                    className="btn-retry"
                    onClick={onRetryPrompt}
                  >
                    <RotateCcw size={12.5} strokeWidth={2.2} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            {slashMatch !== null && (
              <SlashSkillPopover
                query={slashMatch}
                skills={skills}
                onSelectCommand={handleSelectSlashCommand}
              />
            )}

            {memoryPicker && (
              <MemoryAttachPopover
                supportsImages={supportsImages}
                activeModelLabel={activeModelLabel}
                attachedImagesCount={attachedImages.length}
                attachedFilesCount={attachedFiles.length}
                memories={data?.memories}
                attachedMemoryIdSet={attachedMemoryIdSet}
                attachedMemoriesCount={attachedMemories.length}
                onAddPhotoClick={handleAddPhotoClick}
                onAddFileClick={onAddFiles ? handleAddFileClick : undefined}
                onOpenMemoriesSettings={handleOpenMemoriesSettings}
                onToggleMemory={onToggleMemory}
              />
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              aria-label="Choose photos to attach"
              onChange={handleImageInputChange}
            />

            <input
              ref={fileInputRef}
              type="file"
              accept={DOCUMENT_FILE_ACCEPT}
              multiple
              className="sr-only"
              aria-label="Choose documents or PDFs to attach"
              onChange={handleFileInputChange}
            />

            {voiceSurface === "inline" ? (
              <InlineVoiceBar
                transcript={voiceTranscript}
                rms={voiceRms}
                mode={voiceMode}
                onCancel={onStopVoice}
                onDone={onVoiceDone}
                onSend={onVoiceSend}
              />
            ) : (
              <ChatComposer
                attachedImages={attachedImages}
                attachedFiles={attachedFiles}
                attachedMemoryItems={attachedMemoryItems}
                contextUsage={contextUsage}
                promptRef={promptRef}
                prompt={prompt}
                memoryPicker={memoryPicker}
                thinkingEnabled={thinkingEnabled}
                activeModel={activeModel}
                aiBusy={aiBusy}
                imagesBlocked={imagesBlocked}
                clearingAi={clearingAi}
                aiConfigured={aiConfigured}
                onDetachImage={onDetachImage}
                onDetachFile={onDetachFile}
                onDetachMemory={onDetachMemory}
                onFocus={handleCloseMemoryPicker}
                onChange={handleComposerChange}
                onKeyDown={handleComposerKeyDown}
                onToggleMemoryPicker={handleToggleMemoryPicker}
                onToggleThinking={onToggleThinking}
                onStartVoice={onStartVoice}
                onStopPrompt={handleStopPrompt}
              />
            )}

            {imagesBlocked ? (
              <p className="composer-hint">
                Remove photos or switch to a Vision model to send
              </p>
            ) : (
              <button
                type="button"
                className="composer-hint composer-hint-btn"
                onClick={() => onOpenSettings("autonomy")}
              >
                {describeAutonomyFooter(data?.autonomyPolicy)}
              </button>
            )}
          </div>
        </form>
      </aside>
    </div>
  );
}
