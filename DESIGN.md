# Daydesk — Design & Architecture

## Product Direction

A calm, task-first personal workspace built for mobile and desktop in **Espresso & Linen** (light) and warm **Walnut-Espresso** (dark, with System sync): `#f4eee4` / `#fffcf7` daylight surfaces (`#1b1612` / `#251e19` in dark mode), amber (`#b45309`) primary accents, editorial `Instrument Serif` headings, `Inter` UI controls (both bundled locally under `public/fonts/`), subtle tonal borders (`#d9cebd`), and a shared task row and editor everywhere. On wide screens (`>1050px`), the assistant sits in a persistent side panel beside the main workspace; on tablets and phones, it opens in an accessible modal sheet (`MobileAssistant`) alongside a labelled bottom navigation bar with a concentric AI orb notch (`Today`, `Upcoming`, central AI chat trigger, `Tracker`, `Journal`).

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
  - `SettingsSheet`, `SettingsAppTab`, `SettingsModelTab`, `SettingsVoiceTab`, `SettingsAutonomyTab`, `SettingsSemanticBrainTab`: grouped subpage navigation with predictive back support for AI providers (explicit model selection), Voice Input (Groq Whisper + offline `sherpa-onnx`), AI Autonomy, Automations, Brain, Semantic Brain (EmbeddingGemma 2), `Profile.md` + timezone (`SheetSelect`), Appearance (Light/Dark/System), Backup/Restore, and App Tour.
  - `MemoryManager` (Brain: Notes & Solutions, `[[wikilinks]]`, backlinks, Brain Health), `RemindersPanel`, `SearchSheet`, `QuickHabitsStrip`, `RulerSlider`, `AppTourSheet`, and `WorkspaceErrorBoundary`.
- **Shared Core Modules (`lib/`)**:
  - `theme.ts` & `brain-links.ts`: Light/Dark/System theme persistence & native bar sync (`setSystemTheme`), and `[[wikilink]]` parsing/resolution helpers for Brain pages.
  - `client.ts` & `stream-channel.ts`: unified `api()` and `streamAssistant()` transport supporting native `AndroidBridge.handleApiAsync` streaming events, foreground-service lifecycle, thinking timer tracking, `AndroidBridge.handleApi` fallback, and Web `fetch` (for Vite dev / QA preview).
  - `assistant-contract.ts` & `assistant-stream.ts`: untrusted-input guards (`safeWorkspaceData`, `safeMessages`, `safeAssistantResult`, `readProposal`) and incremental SSE/JSON reply parsing (`readSSE`, `partialReply`).
  - `validation.ts` & `record-schemas.ts`: strict Zod contracts mirroring native `AssistantValidation.java` and `DatabaseHelper.java` limits across tasks, reminders, journal entries, profile, metrics, metric entries, Brain pages, and automations.
  - `profile.ts`, `attachments.ts`, `storage.ts`, `task-tracker-links.ts`, `backup.ts`: `Profile.md` template/migration/classification, text/PDF/image attachment limits & context budgeting, safe `localStorage` helpers, SQLite-backed task-tracker link hydration, and ZIP backup/restore.
  - `tracking.ts`, `tracker-config.ts`, `proactive-insights.ts`: timezone-aware aggregations, long streaks, derived ratios, exact rational `unitScales` conversion, and offline cross-metric insights.
  - `dates.ts`, `assistant-time.ts`, & `task-time-lookup.ts`: safe timezone resolution, DST-aware wall-clock conversion, local context injection, `/t` & `taskTimeReply` local shortcuts, and the `preserveRequestedTaskTime` safeguard.
- **Android Native Modules (`android/app/src/main/java/dev/satya/secondbrain/`)**:
  - `AndroidBridge.java` delegates routing (`BridgeRouteDispatcher`), persistence (`DatabaseHelper`, `AiContextQueries`, `WorkspaceSearch`, `AutomationStore`, `ProposalApplier`), AI streaming & autonomy (`GeminiStreamClient`, `OpenAiStreamClient`, `NativeToolExecutor`, `NativeToolValidation`, `AutonomyPolicy`, `SkillRegistry`, `AssistantPromptSupport`, `AttachmentSanitizer`, `ResponseParser`, `ModelCatalog`, `GeminiFailure`), Brain & semantic retrieval (`BrainEngine`, `BrainIndexer`, `HybridSearchEngine`, `Int8VectorCodec`, `LocalEmbedder`, `TextChunker`), voice (`VoiceController`, `VoiceCaptureEngine`, `VoiceTranscriber`, `GroqVoiceTranscriber`, `SherpaVoiceManager`), key custody (`KeystoreHelper`), backup ZIPs (`BackupZipHelper`), `Profile.md` (`ProfileMarkdown`), and rational unit scales (`UnitCatalog`).

## Boundaries & Trust Model

- **Offline-first ownership**: Manual tasks, recurring reminders, events, trackers, measurements, journal entries, `Profile.md`, settings, and Brain pages operate 100% locally in **SQLite v17** without network access or an AI API key. Optional EmbeddingGemma 2 and `sherpa-onnx` models run fully on-device after user-initiated download.
- **No external backend**: There is no hosted server, user account system, or cloud sync. Data lives on the user's device in `second_brain.db` (`android:allowBackup="false"`).
- **Local key custody**: User-supplied API keys (Gemini, OpenAI-compatible, and Groq voice) are encrypted locally with **Android Keystore AES-256-GCM** (`AES/GCM/NoPadding`) in `KeystoreHelper.java`. They are never written to WebView `localStorage`, returned to JS, or bundled into source code.
- **Network safety**: `android:usesCleartextTraffic="false"` is enforced in release builds; `AndroidBridge.normalizeBaseUrl` blocks SSRF loopback/IPv6 targets unless running in a `BuildConfig.DEBUG` build.
- **Configurable AI autonomy & undo**: By default, every category requires explicit approval before `ProposalApplier` commits changes in an atomic SQLite transaction. Users may opt specific categories into auto-apply (`AutonomyPolicy`), with deletes gated behind `auto_delete = true`, full-content Brain replacements and background automations forced to review-only, and persisted `undo_json` supporting one-tap atomic rollback (`POST assistant/undo`).
- **Native background scheduling & streaming durability**: Task due reminders and recurring Reminders (`AlarmScheduler` + `TaskReminderReceiver`) and scheduled AI Automations (`AutomationJobService` + `AutomationReceiver`) persist across reboots and timezone changes via `BootReceiver`. Long-running AI streams run under `AiForegroundService` (`dataSync`) with SQLite status/checkpoint recovery (`complete`, `streaming`, `stopped`, `error`).
