# Daydesk — Design & Architecture

## Product Direction

A calm, task-first personal workspace built for mobile and desktop: a light `#FCFCFD` / `#FFFFFF` canvas, ink-blue (`#2563eb` / `#294cdd`) primary actions, editorial `Instrument Serif` headings, `Inter` UI controls (both bundled locally under `public/fonts/`), subtle `#e6e8ed` borders, and a shared task row and editor everywhere. On wide screens (`>1050px`), the assistant sits in a persistent side panel beside the main workspace; on tablets and phones, it opens in an accessible modal sheet (`MobileAssistant`) alongside a labelled bottom navigation bar with a concentric AI orb notch (`Today`, `Upcoming`, central AI chat trigger, `Tracker`, `Journal`).

## Reference Research

- [SmoothUI](https://smoothui.dev/docs/components): controlled indicator timing, shared tokens, keyboard navigation, and reduced-motion discipline.
- [Bencho](https://bencho.dev/): synchronized completion feedback and inline delete/apply confirmations without playful rotations or distracting animations.
- [Amicro](https://github.com/Subhan-code/Amicro--Micro-transitions-): inspired the `Reveal` FadeUp entrance pattern (`reveal-enter`), shortened and gated by `@media (prefers-reduced-motion: reduce)`.
- [Best Designs on X](https://bestdesignsonx.com/): typography direction research only; no showcased design was copied.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for license and attribution notices.

## Reusable Implementation

- **Views (`components/views/`)**:
  - `TodayView`, `UpcomingView` (with `UpcomingCalendar`), `JournalView`, `WorkspaceSidebar`, and `TopHeaderActions`.
- **Workspace Hooks (`components/workspace/`)**:
  - `use-workspace-task-actions.ts`, `use-workspace-chat-actions.ts`, `use-workspace-attachments.ts`, and `workspace-utils.ts` keep `components/workspace.tsx` focused on layout and top-level state.
- **Product Components (`components/product/`)**:
  - `TaskRow` & `TaskEditor`: shared task/event row and modal form using `zonedInput` / `fromZonedInput` so scheduling respects the user's planning timezone, plus swipe gestures (`SwipeableTaskRow`) and Task ↔ Tracker links.
  - `JournalReader` & `journal-mood.tsx`: full-screen Markdown journal reading, titles, mood pills, custom tags, and 1-tap `Extract actions`. (The legacy `JournalEditor` modal was removed; search note clicks open the full-screen reader directly.)
  - `TrackerPanel` + `components/product/tracker/` (`tracker-charts.tsx`, `tracker-detail-sheet.tsx`, `tracker-metric-editor.tsx`, `tracker-metric-row.tsx`): lazy-loaded analytics and logging workspace with Recharts area/bar/scatter views, calendar heatmaps, streaks, derived ratios, and rational unit conversion.
  - `ChatDrawer` + `components/product/chat/` (`chat-composer.tsx`, `chat-proposal-card.tsx`, `chat-proposal-rows.tsx`, `chat-receipts.tsx`, `chat-thinking.tsx`, `chat-user-message.tsx`, `chat-voice-bar.tsx`, `chat-drawer-parts.tsx`, `chat-formatters.ts`): streaming Markdown chat, tool-activity pills, document/PDF/image chips, voice input bar, thinking timer, interrupted-turn recovery, and diff-style proposal reviews.
  - `AutomationsSettings` + `components/product/automations/` (`automation-editor-sheet.tsx`, `automation-item-card.tsx`, `automation-helpers.ts`): scheduled background briefings and notification preference cards.
  - `SettingsSheet`, `SettingsAppTab`, `SettingsModelTab`: grouped subpage navigation with predictive back support for AI providers, Custom Instructions, Automations, Memories, `Profile.md` + timezone (`SheetSelect`), Backup/Restore, and App Tour.
  - `MemoryManager`, `SearchSheet`, `QuickHabitsStrip`, `RulerSlider`, `Reminders`, `AppTourSheet`, and `WorkspaceErrorBoundary`.
- **Shared Core Modules (`lib/`)**:
  - `client.ts` & `stream-channel.ts`: unified `api()` and `streamAssistant()` transport supporting native `AndroidBridge.handleApiAsync` streaming events, foreground-service lifecycle, thinking timer tracking, `AndroidBridge.handleApi` fallback, and Web `fetch` (for Vite dev / QA preview).
  - `assistant-contract.ts` & `assistant-stream.ts`: untrusted-input guards (`safeWorkspaceData`, `safeMessages`, `safeAssistantResult`, `readProposal`) and incremental SSE/JSON reply parsing (`readSSE`, `partialReply`).
  - `validation.ts` & `record-schemas.ts`: strict Zod contracts mirroring native `AssistantValidation.java` and `DatabaseHelper.java` limits across tasks, journal entries, profile, metrics, metric entries, memories, and automations.
  - `profile.ts`, `attachments.ts`, `storage.ts`, `task-tracker-links.ts`, `backup.ts`: `Profile.md` template/migration/classification, text/PDF/image attachment limits & context budgeting, safe `localStorage` helpers, SQLite-backed task-tracker link hydration, and ZIP backup/restore.
  - `tracking.ts`, `tracker-config.ts`, `proactive-insights.ts`: timezone-aware aggregations, long streaks, derived ratios, exact rational `unitScales` conversion, and offline cross-metric insights.
  - `dates.ts`, `assistant-time.ts`, & `task-time-lookup.ts`: safe timezone resolution, DST-aware wall-clock conversion, local context injection, `/t` & `taskTimeReply` local shortcuts, and the `preserveRequestedTaskTime` safeguard.
- **Android Native Modules (`android/app/src/main/java/dev/satya/secondbrain/`)**:
  - `AndroidBridge.java` delegates routing (`BridgeRouteDispatcher`), persistence (`DatabaseHelper`, `AiContextQueries`, `WorkspaceSearch`, `AutomationStore`, `ProposalApplier`), AI streaming (`GeminiStreamClient`, `OpenAiStreamClient`, `NativeToolExecutor`, `NativeToolValidation`, `AssistantPromptSupport`, `AttachmentSanitizer`, `ResponseParser`, `ModelCatalog`, `GeminiFailure`), key custody (`KeystoreHelper`), backup ZIPs (`BackupZipHelper`), `Profile.md` (`ProfileMarkdown`), and rational unit scales (`UnitCatalog`).

## Boundaries & Trust Model

- **Offline-first ownership**: Manual tasks, events, trackers, measurements, journal entries, `Profile.md`, settings, and Markdown memories operate 100% locally in **SQLite v13** without network access or an AI API key.
- **No external backend**: There is no hosted server, user account system, or cloud sync. Data lives on the user's device in `second_brain.db` (`android:allowBackup="false"`).
- **Local key custody**: User-supplied API keys (Gemini and OpenAI-compatible) are encrypted locally with **Android Keystore AES-256-GCM** (`AES/GCM/NoPadding`) in `KeystoreHelper.java`. They are never written to WebView `localStorage`, returned to JS, or bundled into source code.
- **Network safety**: `android:usesCleartextTraffic="false"` is enforced in release builds; `AndroidBridge.normalizeBaseUrl` blocks SSRF loopback/IPv6 targets unless running in a `BuildConfig.DEBUG` build.
- **Reviewed proposals only**: When the user sends a message (and it is not handled locally by `/t` or `taskTimeReply`), the configured provider receives bounded workspace context, `Profile.md`, memory metadata (plus recalled/read or attached documents), and may call native read/search/recap/list tools. The assistant can propose changes via `propose_workspace_changes` across tasks, journal entries, `Profile.md`, trackers/metrics, metric entries, memories (`replace`/`append`/`patch`), and automations—but nothing changes until the user clicks **Apply changes**, which executes atomically and idempotently in a single SQLite transaction via `ProposalApplier`.
- **Native background scheduling & streaming durability**: Task due reminders (`AlarmScheduler` + `TaskReminderReceiver`) and scheduled AI Automations (`AutomationJobService` + `AutomationReceiver`) persist across reboots and timezone changes via `BootReceiver`. Long-running AI streams run under `AiForegroundService` (`dataSync`) with SQLite status/checkpoint recovery (`complete`, `streaming`, `stopped`, `error`).
