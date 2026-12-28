# Changelog

All notable changes to Daydesk are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.0.1] - 2026-12-29

**Subtasks (SQLite v18–v19), smart note-link chips, swipe-to-strike tasks & subtasks, inline sheet pickers, per-tracker colors, Settings & motion polish, and prompt/reliability fixes.**

### Added
- **Subtasks (SQLite v18–v19)**: Added `tasks.subtasks_json` (max 30 per task, auto-migrated from Markdown `- [ ]` note checklists), expandable task cards with subtask checklists, swipe-to-strike completion for both tasks and subtasks, auto-complete/reopen syncing, editor subtask management, and AI `subtasks` / `add_subtasks` validation and context support.
- **Smart note-link chips (`lib/note-links.ts`, `NoteLinkChip`)**: Auto-detects URLs and Markdown links in task notes with site-aware labels, favicons, monograms, tracking-parameter stripping, and an inline link composer in `TaskEditor`.
- **UI & Tracker polish**: Animated bottom-nav icons (`NavTabIcon`), cold-start `TodaySkeleton`, deterministic unique per-tracker HSL hues (`computeTrackerHueMap`), month-grouped collapsible tracker entries, and Motion & Haptics toggles in Settings → Appearance & App.
- **Inline Step-2 sheet pickers**: Added `SheetStepProvider` / `SheetStepRoot` / `SheetStepSlot` with calendar month-slide transitions inside Task, Entry, Metric editors and Tracker Detail.
- **Tests**: Added `tests/note-links.test.mjs` and subtask/prompt-contract assertions in `ChatPipelineRegressionTest` and `tests/assistant-contract.test.mjs`.

### Changed
- **Shared AI prompt action-schema module**: Extracted `AssistantPromptSupport.buildActionSchemasBlock`, `CORE_ACTION_TYPES`, and `ALL_ACTION_TYPES` so `STATIC_SYSTEM_PROMPT`, `NATIVE_TOOLS_SYSTEM_PROMPT`, and `DEBUG_WEB_PROXY_SYSTEM_PROMPT` share a single source of truth.
- **Strike-swipe hook consolidation**: Extracted shared `useStrikeSwipe` hook in `components/ui/swipeable-task-row.tsx` for both task and subtask rows.
- **Visual & Settings refresh**: Refined Espresso & Linen light/dark styling across `app/*.css`, Profile Read/Edit hero view, grouped Settings cards, progressive disclosure in Voice, Semantic Brain, and Autonomy tabs, Memory card action menu, compact Upcoming controls, and Search cards.
- **Android shell**: Switched `MainActivity` to explicit window insets with `navBarScrimView`, display-cutout handling, and high refresh-rate preference.
- **Auto-apply sync**: Synced auto-applied `linkedTrackers`, undo snapshots, and workspace refresh after native auto-apply responses.

### Fixed
- **Note-link `URIError` crash**: Guarded `decodeURIComponent` with `safeDecodeURIComponent` for malformed `%`-encoded Wikipedia/PDF URLs and slugs.
- **Inline picker Escape & Back navigation**: Added `closeActiveSheetStep()` and capture-phase Escape handling so backing out of inline Step-2 pickers returns to Step 1 instead of closing the parent sheet.
- **Subtask toggle race condition**: Switched non-completing `updateSubtasks` patches to functional state updates with per-task revision guards so late failures don't roll back newer toggles.
- **Invalid timezone crash in Tracker Detail**: Used `safeTimeZone(timezone)` in `groupEntriesByMonth`.
- **Subtask limits & boolean coercion**: Enforced the 30-subtask cap in `TaskEditor` and added `DatabaseHelper.parseSubtaskDone` to accept string booleans (`"true"`, `"1"`, `"yes"`).
- **Android test & ESLint config**: Updated `ChatPipelineRegressionTest` for SQLite v19 and ignored local tool directories (`.agent/`, `.agents/`, `.serena/`, `.skylos/`, `.fallow/`, `.impeccable/`) in `eslint.config.mjs`.

## [3.0.0] - 2026-12-26

**Espresso & Linen light/dark redesign, on-device Semantic Brain (EmbeddingGemma 2), Brain Notes & Solutions with wiki-links, Groq + offline sherpa-onnx voice pipeline, dedicated Reminders, granular AI Autonomy with Undo (SQLite v15–v17), and Android 9+ / arm64-v8a baseline.**

### Breaking Changes
- **Android baseline raised to `minSdk 28` (Android 9) & `arm64-v8a` only**: Updated `android/app/build.gradle` to support LiteRT-LM on-device embeddings and `sherpa-onnx` speech engines.
- **Explicit model selection**: Removed the legacy `auto` model entry in Settings → Model; users now choose their exact default model for chat and tools.

### Added
- **Espresso & Linen + Dark Mode**: New warm daylight (`#f4eee4` / `#fffcf7`) and Walnut-Espresso dark (`#1b1612` / `#251e19`) themes with Light / Dark / System selector (`app/theme.css`, `lib/theme.ts`), pre-paint theme bootstrapping (`spa/main.tsx`, `spa/index.html`), and native Android status/navigation bar sync (`setSystemTheme`).
- **On-device Semantic Brain (SQLite v16, `vector_chunks`)**: Optional, user-downloaded **EmbeddingGemma 2** (`270M`, LiteRT-LM) with 256-dim int8 Matryoshka vectors (`Int8VectorCodec`), heading-aware SHA-256 incremental chunk indexing (`TextChunker`, `BrainIndexer`), FTS5 + vector Reciprocal Rank Fusion (`HybridSearchEngine`), semantic duplicate detection, 150s idle unload, and `SettingsSemanticBrainTab`.
- **Brain Notes & Solutions + Health Audit (SQLite v15)**: Added `memories.area` (`note` | `solution`), Read/Edit toggle, `[[wikilink]]` parsing and backlinks (`lib/brain-links.ts`, `BrainEngine`), `brain/health` & `brain/lint` routes, the `brain_lint` native tool, and Solution-boosted local auto-recall.
- **Dedicated Reminders (SQLite v15, `reminders`)**: First-class `reminders` table with FTS triggers, custom sections (`Birthdays`, `Bills`, `Health`, `General`), `once`/`daily`/`weekly`/`monthly`/`yearly` repeats, lead-time alerts (`AlarmScheduler.scheduleReminder`, `TaskReminderReceiver`), `RemindersPanel` under Upcoming, `reminders_query` tool, `reminder`/`reminder_update`/`reminder_delete` actions, and backup ZIP validation parity (`BackupZipHelper`).
- **Granular AI Autonomy & Undo (SQLite v17)**: Added `AutonomyPolicy` and `SettingsAutonomyTab` (all categories default to ask-before-applying; deletes require explicit `auto_delete = true`; full-content Brain replacements and background automations always wait for approval), `require_approval` override, persisted `tool_trace_json`/`auto_applied`/`undo_json` columns, and one-tap atomic rollback (`POST assistant/undo`).
- **Groq Whisper & Offline `sherpa-onnx` Voice Pipeline**: Replaced legacy `SpeechRecognizer` with `VoiceController` and `VoiceCaptureEngine` (16 kHz mono PCM + RMS metering), online Groq `whisper-large-v3-turbo` (+ optional `llama-3.1-8b-instant` cleanup, Keystore-encrypted Groq key), downloadable offline `sherpa-onnx` models with Silero VAD (`SherpaVoiceManager`), and `SettingsVoiceTab`.
- **Test coverage**: Added `AutonomyPolicyAndPhase1Test`, `BrainEngineTest`, `HybridSearchEngineTest`, `VectorFoundationTest`, `VoicePipelineTest`, `tests/phase1-brain-reminders-autonomy.test.mjs`, and `tests/phase2-brain-engine.test.mjs`, plus expanded `ChatPipelineRegressionTest`, `assistant-contract`, `search-fts-window`, and `stream-channel` tests.

### Changed
- **UI, Settings & Widgets**: Harmonized CSS tokens, stylesheets (`tokens.css`, `task-workspace.css`, `chat.css`, `globals.css`, `journal.css`, `motion.css`, `tracker.css`), and Home Screen widget layouts for Espresso & Linen and dark mode; reorganized Settings into `Providers & Model`, `Voice Input`, `AI Autonomy`, `Automations & Alerts`, `Brain`, `Semantic Brain`, `Profile`, and `Appearance & App`.
- **AI tool surface & receipts**: Expanded native tools to 10 (adding `brain_lint`, `reminders_query`, `reminder` scope in `workspace_search`, and `require_approval` in `propose_workspace_changes`), suppressed internal UUIDs in replies, and added expandable auto-applied undo receipts (`chat-receipts.tsx`, `chat-proposal-rows.tsx`).
- **Packaging & ProGuard**: Added LiteRT-LM and `sherpa-onnx` keep rules and Apache Commons Compress `-dontwarn` in `proguard-rules.pro`.
- **Docs**: Updated `README.md`, `DESIGN.md`, `SECURITY.md`, `CONTRIBUTING.md`, and `PRODUCT.md` for v3.0.0, SQLite v17, `minSdk 28`, and `arm64-v8a`.

## [2.11.0] - 2026-12-26

﻿**AI workflow skills, offline `/context` budget command, interactive automation proposals, and tighter tool-loop reliability (SQLite v14).**

### Added
- **Lazy-loaded AI workflow skills**: New `SkillRegistry` with bundled Markdown workflows (`weekly-review`, `habit-audit`, `overdue-triage` under `assets/skills/`), user-defined override memories prefixed with `skill_*.md`, a `GET skills` bridge route, and the `skill_read` native tool.
- **Slash-command autocomplete in chat**: Typing `/` opens a `SlashSkillPopover` listing available workflows plus built-in `/t` and `/context` shortcuts.
- **Offline `/context` budget command**: Inspects estimated token usage across the system prompt, custom instructions, tool schemas, `Profile.md`, active/pinned memories, workspace snapshot, skills, and retained conversation history without calling an AI provider.
- **Automation proposals & workflow binding (SQLite v14)**: Adds `allow_proposals` and `skill_slug` columns to `automations` with editor UI toggles/picker, Zod schema & cache parity, a headless native tool loop (`runHeadlessAutomationLoop`, up to 3 rounds), and a **Review change(s)** notification action button (staged plans always wait in chat and never auto-apply).
- **AI evaluation harness**: Adds `scripts/eval_ai.py` to score tool selection, retrieval completeness, unnecessary calls, argument accuracy, answer grounding, and mutation accuracy.

### Changed
- **Tool orchestration & prompt discipline**: Refined `NATIVE_TOOLS_SYSTEM_PROMPT` with an evidence hierarchy, silent tool-call rule, read-before-write barrier, parallel batching guidance, and a leaner `<user_profile_context>` wrapper.
- **License**: Replaced the MIT license with All Rights Reserved copyright (`THIRD_PARTY_NOTICES.md` retains third-party attributions).
- **Docs**: Updated `README.md` for SQLite v14, workflow skills, `/context`, `skill_read`, automation proposals, and `scripts/eval_ai.py`.

### Fixed
- **Duplicate failing tool calls & truncation visibility**: `NativeToolExecutor` now suppresses repeated identical failing calls with self-correcting guidance, and `AiContextQueries` reports `truncated`, `total_matched`, and `entries_truncated` flags so the model knows when results hit caps.

## [2.10.1] - 2026-12-26

**Decomposes Android and SPA monoliths into cohesive single-responsibility modules, removes legacy dead code, consolidates shared helpers, and updates documentation to reflect the complete SQLite v13 app architecture.**

### Added
- **Shared browser storage helper (`lib/storage.ts`):** Added `readStorage`, `writeStorage`, and `removeStorage` wrappers reused across `action-snapshots.ts`, `search-sheet.tsx`, `task-tracker-links.ts`, `tracker-config.ts`, and `workspace-helpers.ts`.

### Changed
- **Android decomposition:** Extracted 16 focused classes out of `AndroidBridge.java`, `DatabaseHelper.java`, and `MainActivity.java`: `BridgeRouteDispatcher`, `GeminiStreamClient`, `OpenAiStreamClient`, `NativeToolExecutor`, `AssistantPromptSupport`, `AttachmentSanitizer`, `ResponseParser`, `ModelCatalog`, `KeystoreHelper`, `BackupZipHelper`, `AiContextQueries`, `WorkspaceSearch`, `AutomationStore`, `ProposalApplier`, `ProfileMarkdown`, and `UnitCatalog`.
- **Shared timestamp & formatting helpers:** Consolidated UTC parsing/formatting onto `DatabaseHelper.parseUtcMillis` / `formatUtc` and `AssistantTime.formatLongDayAndClock`, reusing them across `AndroidBridge`, `AssistantTime`, `TrackerStats`, and `WidgetUpdater`; moved `pad2`, `formatClock`, and `formatShortDue` into `lib/dates.ts` and reused `copyTextToClipboard` in `assistant-markdown.tsx`.
- **SPA decomposition:** Split `chat-drawer.tsx` (`components/product/chat/`), `tracker-panel.tsx` (`components/product/tracker/`), `automations-settings.tsx` (`components/product/automations/`), and `workspace.tsx` hooks/helpers (`components/workspace/`) into smaller focused modules.
- **Dead-code removal & export tightening:** Removed unused `components/product/journal-editor.tsx`, legacy `Modal` in `primitives.tsx`, `JournalEntryBody` in `journal-mood.tsx`, `filterJournalEntries` in `workspace-helpers.ts`, `daysAway` in `dates.ts`, redundant JSX comments in `components/ui/`, and narrowed internal exports across `lib/`.
- **Test updates:** Updated `RefactorParityTest.java` to explicitly verify `AndroidBridge.normalizeBaseUrl` loopback handling for both non-debug and debug flags, and adjusted the invalid metric tag case in `UpgradeTest.java`.
- **Documentation overhaul:** Rewrote `README.md` with a complete current picture of Daydesk (features, 7 native AI tools, `Profile.md`, Memories, Automations, widgets, SQLite v13, security/trust model, module layout, and build/deploy instructions) and fixed badge links; updated `DESIGN.md`, `CONTRIBUTING.md`, and `SECURITY.md` to match v2.10.x and SQLite v13.

## [2.10.0] - 2026-12-25

**Adds Markdown `Profile.md` with AI interview setup (SQLite schema v13), cross-workspace AI tools (`workspace_search`, `workspace_recap`, `automations_list`), automation proposal actions, self-correcting tool validation, and a multi-round UI polish pass across Settings, Journal, Upcoming, Chat, Voice, and Navigation.**

### Added
- **Markdown `Profile.md` & Build with AI (SQLite v13):** Store a 2,000-character structured `Profile.md` in `users.profile_md` (separate from Memories) with zero-loss migration of legacy `role`/`context`/`goals` into the 4-section starter template (`lib/profile.ts`), `Empty`/`Minimal`/`Ready` classification, `Profile.md` backup ZIP export/restore, `profile_interview` chat flow, and `profile` action modes (`patch`, `append_section`, `replace`).
- **Expanded native AI tools & validation (`NativeToolValidation`):** Replace `journal_search` with cross-workspace `workspace_search` (`all`/`task`/`journal`/`memory`), add `workspace_recap` and `automations_list`, raise `MAX_NATIVE_TOOL_ROUNDS` from 4 to 5, and validate tool arguments with self-correcting error hints and retry examples (covered by `NativeToolValidationTest`).
- **AI automation proposal actions:** Support `automation`, `automation_update`, and `automation_delete` actions in `AssistantValidation`, `DatabaseHelper`, `lib/validation.ts`, `lib/types.ts`, and `lib/action-snapshots.ts` with alias normalization (`create_automation`, `update_automation`, `delete_automation`).
- **Persistent AI thinking timer & clear confirmation:** Track `thinkingStartedAt` and `getThinkingDurationSec` in `lib/stream-channel.ts`, render live streaming Markdown with `ToolActivityPills` inside `ThinkingBlock`, and add an inline `clear-confirm-bar` in `chat-drawer.tsx`.
- **Journal titles, custom tags & tests:** Add `jn-title-input` and `+ Tag` custom tag management (`collectJournalTags`, `normalizeJournalTag`) in `journal-view.tsx` and `journal-reader.tsx`, plus `tests/profile-md.test.mjs`, `tests/ui-polish-regressions.test.mjs`, and new `action-snapshots` coverage in `tests/ui-fixes.test.mjs`.

### Changed
- **Settings architecture & Model tab:** Reorganize Settings into grouped `SETTINGS_SECTIONS` with `st-page-overlay` subpages and `window.__daydeskCloseSettingsStep` back-button support, switch timezone selection to `SheetSelect` (with `India (IST)` label), and replace styled info boxes with neutral provider icon/footer cards (`GoogleProviderIcon`, `OpenAiProviderIcon`, `ProviderFooterActions`) and `Default Model` heading.
- **Navigation, Upcoming, Voice & Splash polish:** Use a concentric bottom-nav notch SVG (`viewBox="0 0 116 48"`), enable left/right/bottom swipe-to-dismiss on toasts, route Search note clicks directly to the full-screen `JournalView` reader, make the Voice Done button compact icon-only, add past-date prefill guard / `Order:` label / jump-to-top scrolling in `upcoming-view.tsx`, and simplify the launch splash greeting.
- **Memory & Automations cards:** Derive memory filenames automatically via `deriveMemoryFilename` with a dedicated `st-mem-editor-footer`, stack notification preference cards (`auto-notif-stack`) with paused styling, and refine typography tokens and empty-state/journal tag row CSS (`app/tokens.css`, `app/globals.css`, `app/journal.css`, `app/task-workspace.css`, `app/chat.css`, `app/splash.css`, `app/motion.css`).
- **Build & deploy script (`deploy.bat`):** Default `MODE` to `both` with `--release` and `--both` flags to build and install both signed release and debug APKs while launching and auditing the target package.

### Fixed
- **Action snapshot receipts (`lib/action-snapshots.ts`):** Avoid duplicate unit labels on metric goals via `sanitizeReceiptDetail` and derive `time_interval` durations from `recorded_at`/`end_at` via `deriveIntervalValue` (handling minutes, seconds, hours, and invalid ranges).

## [2.9.0] - 2026-12-24

**Adds native AI tool calling with live activity pills, document/PDF chat attachments, custom instructions, foreground-service streaming durability with crash recovery, memory pinning/incremental edits, and retry/context-budget hardening (SQLite schema v10–v12).**

### Added
- **Native AI tool calling & live activity UI:** Multi-turn function/tool calling for Gemini and OpenAI-compatible providers (`memory_read`, `tasks_query`, `tracker_history`, `journal_search`, and `propose_workspace_changes`) with automatic fallback and a 6-hour cache when a model rejects tools, compact native-tool context mode, streaming `phase`/`retrying` events, and expandable `ToolActivityPills` in `chat-drawer.tsx`.
- **Document & PDF attachments (`lib/attachments.ts`, schema v12):** Attach up to 4 text/code files (200 KB each) and PDFs (15 MB max, rendered up to 6 pages via `renderPdfAttachment`) in AI chat; wrap content in `<attached_document>` tags and persist metadata in `messages.attachments_json`.
- **Custom Instructions:** Add a Custom Instructions accordion card in Settings → Model (`ai_custom_instructions`, up to 2,000 chars) injected into the system prompt inside `<user_custom_instructions>`.
- **Foreground service (`AiForegroundService`):** Hold a `dataSync` foreground-service lease with an ongoing notification and Stop action while Daydesk AI is generating, degrading gracefully if backgrounded or restricted by the OS; declare `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_DATA_SYNC` permissions in `AndroidManifest.xml`.
- **Streaming durability & recovery (schema v11):** Track message `status` (`complete`, `streaming`, `stopped`, `error`) in SQLite, checkpoint partial replies periodically (1.5s), exclude active streaming placeholders when busy, recover interrupted turns, roll back empty error turns, and show interrupted badges with Retry/Regenerate controls.
- **Memory pinning & incremental edits (schema v10):** Support `pinned` memories sorted first (`memories.pinned`) and `append`/`patch` (`old_string`/`new_string` unique-match) modes for `memory_update` with diff-style previews in `MemoryProposalRow`.
- **Testing & debug tooling:** Enable `buildConfig` and add JUnit/org.json unit tests (`ChatPipelineRegressionTest.java`), `tests/p2-durability-attachments.test.mjs`, expanded `RefactorParityTest.java` and stream/contract/thinking tests, debug-only `network_security_config.xml` + `BuildConfig.DEBUG` localhost URL allowance, and `scripts/mock_ai_server.py`.

### Changed
- **Retry, fallback & timeouts (`GeminiFailure`, `AndroidBridge`):** Add HTTP/transport retry classification (`shouldRetryHttpStatus`, `isPermanentHttpFailure`, `isTransientTransportError`), `Retry-After` parsing with exponential backoff and jitter, automatic stripping of rejected reasoning/thinking parameters, `AI_STALL_TIMEOUT_MS` increase (45s → 120s), and `AI_POST_FINISH_GRACE_MS = 2500`.
- **Context budgeting & UI polish:** Add token estimation and history trimming to model context ceilings (`estimateModelContextCeiling`, `trimHistoryToBudget`), `validateEncodedImageAttachment` checks in `workspace.tsx`, `app/chat.css` styles for tool activity/file chips/interrupted rows/memory diffs, and remove the streaming halo animation on the chat header sparkle icon in `app/motion.css`.

### Fixed
- **Timestamps & task validation:** Normalize space-separated zoned timestamps and optional seconds in `AssistantTime`, and add `scheduled_at`, `due_date`, `start_at`, and `datetime` aliases for `due_at` in `AssistantValidation`.
- **File picker filtering:** Require all comma-separated MIME types to be `image/*` in `MainActivity.acceptsImages` so mixed document pickers are not restricted to photos.
- **Duplicate/orphan turn cleanup:** Detect and replace trailing empty stopped turns on resend via `findTrailingEmptyStoppedTurn` in `lib/stream-channel.ts`.

## [2.8.2] - 2026-12-24

﻿**Hardens CI workflows, upgrades `zod` and `vite`, decomposes Android/SPA/library helpers, and adds debug logging and Skylos configuration.**

### Added
- **Static analysis config:** Add `skylos.toml` excluding build, signing, and vendor directories with `test_command = "npm test"`.

### Changed
- **CI & dependencies:** Pin `actions/checkout` and `actions/setup-node` to commit SHAs (`# v4`) and use `npm ci --ignore-scripts` in `.github/workflows/ci.yml`; upgrade `zod` (`^3.25.76` -> `^4.6.7`) and `vite` (`8.0.13` -> `^8.4.6`).
- **Android decomposition:** Extract `isRetryableGeminiStatus`, `readGeminiModelStream`, `stripThinkBlocks`, `extractFencedJson`, and `parseJsonPlanSlice` in `AndroidBridge`; replace regex unit-scale checks with a `UNIT_SCALES` map and extract `FtsQuerySpec`/`FtsBuckets`/`runFtsBuckets`, `collectFtsTypeIds`, and AI context loader helpers (`loadAiProfile`, `loadAiTasks`, `loadAiOpenTasks`, `loadAiJournal`, `loadAiHistory`, `loadAiMetricEntryTotals`) in `DatabaseHelper`.
- **SPA & shared libraries:** Extract `compressImageDataUrl`, `compressAttachedImageFile`, and `buildOptimisticChatTurn` in `workspace.tsx`; decompose JSON escape/scanning helpers in `lib/assistant-stream.ts`; extract `isPeriodGoalMet`, `computeGoalEvaluation`, and `computePercentChange` in `lib/tracking.ts`; extract `parseWidgetActionPayload` in `lib/use-native-events.ts`; decompose gesture and input-block checks and make `prefer_debug` keyword-only in `scripts/perf_audit.py`.
- **Diagnostics & test hygiene:** Add `console.debug` logging for fallback/deferred catch paths in `automations-settings.tsx`, `workspace.tsx`, `lib/use-native-events.ts`, and `lib/workspace-helpers.ts`; mark fire-and-forget `save()` with `void` in `journal-editor.tsx`; split the synthetic test API key literal in `UpgradeTest.java`.

## [2.8.1] - 2026-12-24

**Major internal refactoring across Android native, SPA components, shared libraries, and stylesheets, plus unused CSS removal and new parity tests.**

### Added
- **Parity test suites:** Add `RefactorParityTest.java` (device instrumentation tests covering FTS search/scope filtering, automation save/context, and refactored `DatabaseHelper`/`AndroidBridge` helpers) and `tests/refactored-modules.test.mjs` (unit tests for `search-index`, `tracker-entry-controls`, and ZIP roundtrip/validation in `backup.ts`).

### Changed
- **Android decomposition:** Extract focused helpers across `AndroidBridge` (network-bound routing, async request execution, chunk listener, recall rounds, shared `handleStreamIoError` / `cleanupStreamConnection`), `DatabaseHelper` (workspace readers, FTS/LIKE queries, metric/task/entry mutation helpers, proposal execution, automation context builders), `MainActivity` (backup extraction/swap/collection, SAF result handlers, file chooser fallback), `TaskReminderReceiver`, and `TrackerStats`; format `AlarmScheduler`, `AssistantTime`, `AssistantValidation`, and `UpgradeTest`.
- **SPA modularity:** Split `settings-sheet.tsx` into `settings-app-tab.tsx` and `settings-model-tab.tsx`, extract `top-header-actions.tsx`, and decompose `chat-drawer.tsx`, `tracker-panel.tsx`, `automations-settings.tsx`, `search-sheet.tsx`, `journal-reader.tsx`, `task-editor.tsx`, `task-row.tsx`, `tracker-entry-editor.tsx`, `tracker-icon-picker.tsx`, `journal-view.tsx`, `today-view.tsx`, `upcoming-view.tsx`, and `workspace.tsx` into smaller, single-responsibility components and helpers.
- **Shared libraries & cleanup:** Refactor `lib/assistant-contract.ts`, `lib/assistant-stream.ts`, `lib/backup.ts`, `lib/client.ts`, `lib/proactive-insights.ts`, `lib/search-index.ts`, `lib/tracker-config.ts`, `lib/tracker-entry-controls.ts`, `lib/tracking.ts`, `lib/use-sheet-drag.ts`, and `lib/use-voice-session.ts`; remove unused legacy CSS rules in `app/globals.css`, `app/tracker.css`, `app/task-workspace.css`, and `app/motion.css`.
- **Tooling & preview server:** Decompose API/asset route handlers in `tests/ui-preview.mjs`, simplify the server reachability check in `tests/backup-roundtrip.test.mjs`, and narrow exception handling with warning logs in `scripts/perf_audit.py`.

## [2.8.0] - 2026-12-24

**Migrates task-tracker links to SQLite schema v9 for full backup parity, streamlines Android widget/bridge/alarm internals, and strengthens validation and SPA modularity with expanded test coverage.**

### Added
- **SQLite schema v9 (`task_tracker_links`):** Persist task-to-tracker links in SQLite with `ON DELETE CASCADE` foreign keys and a `(user_id, metric_id)` index (`DatabaseHelper.DATABASE_VERSION = 9`), hydrate them in workspace payloads, and migrate legacy `localStorage` links automatically.
- **Native task-tracker link API:** Add `task-tracker-links` (`GET`), `task-tracker-links/:taskId` (`PUT`), `task-tracker-links/replace` (`POST`), and `task-tracker-links/merge` (`POST`) routes in `AndroidBridge` with matching client helpers in `lib/client.ts`.
- **Backup validation & parity:** Require `task_tracker_links` when validating v9 SQLite backups in `MainActivity` and persist restored links through SQLite in `importWorkspaceBackup`.
- **Test coverage:** Add `AlarmSchedulerTest` plus new regression and contract suites in `tests/task-tracker-links.test.mjs`, `tests/tracking.test.mjs`, `tests/assistant-contract.test.mjs`, and `tests/assistant-stream.test.mjs`, and expand `UpgradeTest` for schema v9 link integrity and cascades.

### Changed
- **Android internals & widgets:** Extract shared streak calculation into `TrackerStats`, simplify `AssistantTime.addContext`, centralize widget `RemoteViews` binding in `WidgetUpdater`, collapse the Today widget count query, resolve timezone once in `AlarmScheduler.rescheduleAll`, and tighten automation, task validation, and WebView event boundaries.
- **Bridge & validation:** Route automations and notification settings through `handleApiAsync`, decompose `AssistantValidation` and align TypeScript action invariants, and unify `Metric` / `MetricEntry` schemas in `lib/record-schemas.ts`.
- **SPA maintainability:** Decompose `PendingProposalCard` row rendering in `chat-drawer.tsx`, deduplicate task batch mutation and undo wiring in `workspace.tsx`, decompose `buildActionSnapshot`, isolate backup restore and simplify tracker chart scaling, and remove unused UI modules (`components/ui/dialog.tsx`, `components/ui/tab-pager.tsx`).

### Fixed
- **Widget refresh:** Remove redundant pre-broadcast `notifyAppWidgetViewDataChanged` calls in `WidgetUpdater`.

## [2.7.8] - 2026-12-24

**Bug fixes across Android assistant context, automations, widgets, database precision, backup restore, tracker charts, and calendar touch handling.**

### Fixed
- **Assistant context & SSE parsing:** Clone caller context in `AssistantTime.addContext` so `open_tasks` and `metricEntryTotals` survive multi-round calls, exclude them from `compactPromptContext`, and treat JSON `null` `finishReason` as incomplete (`""`) in `AndroidBridge.consumeEvent`.
- **Android vibrate permission:** Declare `android.permission.VIBRATE` in `AndroidManifest.xml`.
- **Automation scheduling & cancellation:** Pass `fromAlarm = true` from `AutomationJobService` so scheduled runs respect enabled state and reschedule their next occurrence, and cancel the matching `JobScheduler` job alongside the `AlarmManager` broadcast in `AlarmScheduler.cancelAutomation`.
- **Notification permission sync:** Emit `daydesk:notification-permission-result` from `MainActivity.onRequestPermissionsResult` and listen for it in `AutomationsSettings` instead of polling on a 900 ms timer.
- **Widgets:** Compute daily streaks in `QuickTrackersWidgetService` for `streak`-aggregated trackers (with `day`/`days` fallback unit and progress), and prioritize `completed_at` over `due_at` when counting tasks completed today in `TodayMomentumWidgetProvider`.
- **Database ordering, conversions & task rollback:** Add `id DESC` tie-breaking to journal queries, compute unit conversions with `BigDecimal` (`MathContext(12)`) and finiteness/zero guards in `DatabaseHelper`, honor a provided valid `completed_at` when marking a task done, and send `previousCompletedAt` when rolling back a snoozed completed task in `workspace.tsx`.
- **Backup restore:** Include `taskTrackerLinks` in exported `workspace.json` backups and restore them via `replaceTaskTrackerLinks` in `SettingsSheet`.
- **Tracker charts & calendar swipe:** Support negative values in `computeChartYDomain` and `TrackerHeatmap` (red intensity scale for negatives), and add `data-no-pager` to `UpcomingCalendar` so calendar swipes do not trigger the outer pager.

### Changed
- **Android tests:** Add regression tests in `AssistantTimeTest` and `GeminiConnectionTest`, isolate `getApplicationContext()` in `UpgradeTest`, and align malformed-tool and `GeminiFailure` assertions with current validation and error output.

## [2.7.7] - 2026-12-24

﻿**Bug fixes and reliability improvements across native alarms, AI chat, automations, search, backup restore, and timezone handling.**

### Fixed
- **Native alarms & reminders:** Cancel task notifications when a task is deleted or has an empty `due_at`, guard `TaskReminderReceiver` against cleared or rescheduled future due dates, and sync alarms for all tasks affected when applying an AI proposal.
- **Automation retries:** Retry transient network and HTTP errors (timeouts, 429, 502–504, `IOException`) with exponential backoff instead of using a 15s override deadline, while skipping retries when no AI provider is configured.
- **SSRF host check:** Unbracket IPv6 literals and block the full `127.*` loopback range and expanded `0:0:0:0:0:0:0:1` loopback address in `AndroidBridge`.
- **AI chat & proposals:** Merge consecutive user turns when images are attached, ignore null SSE deltas, block Enter-to-send when images are blocked, restore attached images and memories on cancel, preserve accurate `is_first_message` after edit/resend truncation, resolve `metric_ref` against the full original proposal for partial applies, and fall back to `refMetric.metric_type` for `yes_no` proposal labels.
- **Assistant metric context:** Compute daily, weekly, and monthly streaks when summarizing `streak`-aggregated metrics in `AssistantTime`.
- **Search tokenization:** Support Unicode letters/numbers and strip combining diacritics so accented and non-Latin queries match properly.
- **Backup restore:** Skip ZIP directory entries ending in `/` or `\` before `safeEntryName` validation so OS-generated directory entries do not fail restore.
- **Journal & trackers:** Reserve mood metadata length in journal editor `maxLength`, reset tracker full-history hydration state when refreshed props cover the current view, clear the archived task count badge after archive hydration completes, and guard `entryTime` and `groupUpcomingTasks` against malformed timestamps.
- **Voice, splash & cache:** Clear `voiceSurface` when voice resets to idle or hits the 6s processing timeout, compute the splash greeting hour in the profile timezone, and deep-clone `memory_ids` in `lib/automations-cache.ts`.

### Changed
- **Tests & deploy script:** Update `UpgradeTest.java` to match `callGeminiAssistant` and `DatabaseHelper.DATABASE_VERSION` (and verify omit-preserves / empty-clears journal summary behavior), add regression tests in `tests/audit-fixes.test.mjs`, and allow `--debug` and `--no-audit` flags in any order in `deploy.bat`.

## [2.7.6] - 2026-12-24

**Stability, security, React correctness, and native sync fixes across Android bridge, widgets, search, voice, journal, and trackers.**

### Changed
- Tightened `AndroidBridge` custom base URL error copy to require `https://` and added `--text-display`, `--border-muted`, and 4px spacing scale tokens (`--space-1` through `--space-6`) in `app/tokens.css`.
- Refactored `SearchSheet`, `JournalReaderOverlay`, `Reminders`, `AutomationsSettings`, `SettingsSheet`, `ChatDrawer`, `Workspace`, and `useSheetDrag` to eliminate synchronous ref/state updates inside render or effects and remove unused props/imports (`UpcomingCalendar`, `Sparkles`, `isLastAssistant`, `voiceState`).
- Updated `deploy.sh` to use `$HOME` instead of a hardcoded user path for the fallback Gradle binary and anchored `scripts/perf_audit.py`'s `REPORT_DIR` relative to the script directory.
- Added `/.serena/` to `.gitignore` so local tool state is excluded from version control.

### Fixed
- Prevented bearer API keys from being forwarded across origins during HTTP redirects in `AndroidBridge.openGetWithRedirects`.
- Checked cached `/models` `supportsImages` metadata before falling back to heuristic matching when validating image attachments, and preserved `PlanValidationException` instead of swallowing it as generic invalid JSON.
- Handled explicit JSON `null` values safely in `DatabaseHelper` for metric types and automation IDs, and allowed restoring pre-v7 SQLite backups without requiring the `automations` table.
- Added a live foreground mutation listener in `WidgetUpdater` / `MainActivity` so home-screen widget edits emit `daydesk:refresh` immediately while the app is open.
- Fixed `cancelActiveAssistant()` to invoke the active request's cancel handler (cleaning up timers/listeners and rejecting with `AbortError`) instead of leaving promises hanging.
- Fixed `useVoiceSession` getting stuck in `"processing"` when the final transcript is empty.
- Fixed conditional hook execution in `TrackerEntryEditor`'s `RulerInput`, rendered the metric input as a proper JSX component, and re-hydrated full tracker history when `propEntries` updates.
- Disabled quick-day chips earlier than `minYmd` in `DateTimeSheetPicker` and refreshed `todayYmd` when opening the picker.
- Wired Android back handling (`__daydeskCloseJournalReader`) to close the Journal reader overlay, computed `yesterdayIso` timezone-safely via `shiftDay`, and surfaced error toasts when loading older journal entries fails.
- Called `beginWorkspaceLoad()` before assistant truncate/edit/retry requests to avoid stale concurrent refreshes.

## [2.7.5] - 2026-12-24

﻿**Tactile editorial Paper & Ink visual overhaul, AI orb nav redesign, polished task/tab motion, widget refinements, and repository CI & health files.**

### Added
- `AiOrbLogo` SVG component used in the mobile bottom navigation bar, workspace sidebar, and AI chat drawer header/empty state.
- Notched SVG backdrop for the floating mobile bottom nav bar framing the central AI orb button.
- Quick-add (`+`) header button on the Upcoming view and `Add task` / `Clear filter` action buttons inside Today and Upcoming empty states.
- Repository CI workflow (`.github/workflows/ci.yml`), issue/PR templates, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.gitattributes`, and README badges.

### Changed
- Updated global CSS design tokens (`app/tokens.css`, `app/task-workspace.css`, `app/tracker.css`, `app/journal.css`, `app/globals.css`) to the warm Paper & Ink palette (`#f7f5f0` canvas, `#18181b` ink, `#e5e0d8` borders) with expanded elevation and z-index ladders; aligned `resources.xml` and `spa/index.html` boot shell.
- Refreshed launch splash styling (`app/splash.css`) with the warm canvas, editorial serif wordmark, and transparent container background.
- Enhanced task check/reopen animations (`app/motion.css`, `components/product/task-row.tsx`) with staged completion/reopening phases, green check pop & ink burst, strikethrough transition, reopen lift, and haptic feedback.
- Switched the Settings sheet tab indicator thumb to dynamic width/offset measurement via `ResizeObserver` and hid the Memories count badge when zero.
- Enlarged AI chat drawer attach and send buttons (`38px`) and simplified ISO timestamps in thinking blocks to `HH:MM`.
- Compacted Today's momentum card when no tasks are open or overdue.
- Refined Android home-screen widgets (`widget_today.xml`, `widget_quick_log.xml`) with roomier padding, stronger contrast, clearer empty-state hints, and a concise `+ Add` button.

### Fixed
- Prevented Search sheet from flashing the empty state while native Android FTS queries are still pending.
- Removed duplicate toast on native Android backup exports where `MainActivity` already reports completion after SAF finishes.
- Removed root HTML mockups from tracking and ignored local PDF/patch artifacts in `.gitignore`.

## [2.7.0] - 2026-12-24

﻿**AI reliability overhaul, ChatGPT-grade Markdown rendering in chat, generic OpenAI-compatible provider setup, and unified serif empty states.**

### Added
- 1-shot validation and referential-integrity self-correction loop (`findMissingActionIds` + `PlanValidationException`) for AI action plans, plus `reset_stream` events for clean live Round 2/3 streaming after memory recall.
- 1-round memory recall support for background automations and clearer logging when an automation returns an empty reply.
- Live inline `<think>` tag streaming for reasoning models, increased reasoning token budgets, and provider-aware OpenAI-compatible thinking payloads (`openAiThinkingPayload`).
- Full Markdown rendering in chat via `react-markdown` + `remark-gfm` (`assistant-markdown.tsx`) with headings, nested lists, task checkboxes, dark-slate code blocks with language headers and Copy buttons, horizontally scrollable tables, XSS-safe links, and streaming-safe code fences.
- Safe HTTPS redirect handling (up to 4 hops), `User-Agent` header, flexible JSON parsing, and `supportsThinking` metadata for `/models` fetching.

### Changed
- Rewrote the assistant system prompt into a static, cache-friendly, contradiction-free format and moved dynamic workspace context (`<workspace_context>`) into the final user turn with deduplicated tasks/trackers and capped raw entries.
- Removed NVIDIA NIM defaults, links, and presets in favor of a clean generic OpenAI-compatible configuration and updated the Settings guide.
- Disabled the chat thinking toggle on models reporting `supportsThinking: false` and auto-collapsed finished thought blocks.
- Unified Journal editorial serif empty-state typography (`--font-empty-serif`) across Today, Upcoming, and Tracker empty states.

### Fixed
- Gemini 3.x/4.x off-state thinking now sends `MINIMAL` instead of `LOW`.
- `/models` no longer caches empty model lists and refreshes automatically when opening Settings.
- Stored proposal validation now respects the user profile timezone, and `time_interval` metric entries allow omitted/null values when `end_at` is provided.

## [2.6.1] - 2026-12-23

**Stability, security, and performance hardening across Android backup/search, voice sessions, tracking insights, and UI overlays.**

### Changed
- **Workspace overlays**: Wrap lazy-loaded editors and sheets (`TaskEditor`, `SearchSheet`, `EntryEditor`, `JournalEditor`, `SettingsSheet`, `AppTourSheet`, `VoiceOrbOverlay`) in `PanelErrorBoundary` and compute search tag counts in a single `Map` pass.
- **Performance**: Bucket tracker entries and cache per-metric stats in `proactive-insights`, reuse `Int32Array` scratch buffers for fuzzy search distance checks, and count date ranges without allocating intermediate arrays in `tracking`.
- **Voice session updates**: Throttle and quantize voice RMS meter updates to reduce re-renders.

### Fixed
- **Backup & restore safety**: Validate `memories` and `automations` tables on SQLite restore, swap staged DB files with rollback verification and `fsync`, reject duplicate/size-mismatched ZIP entries, and strip unsafe prototype keys (`__proto__`, `constructor`, `prototype`) from backups and action snapshots.
- **Search & FTS reliability**: Wrap FTS migration in a transaction, verify all FTS triggers on open, rank FTS5 hits with `bm25()` (with FTS4 fallback), preserve match order, and escape `%`, `_`, and `\` wildcards in `LIKE` fallback queries.
- **Android bridge & scheduling**: Restrict custom URLs to HTTPS non-local hosts, surface JSON error messages from non-SSE OpenAI-compatible responses, schedule automations using the user's configured timezone, and prevent notification ID/`PendingIntent` collisions with `Math.floorMod` and bit-masked request codes.
- **Voice, streaming & state guards**: Prevent stuck voice "Processing..." states with a 6-second fallback timer and safe native stop handling, cancel pending animation frames when streamed chat text shrinks, guard tracker refreshes against unmount/out-of-order responses, revoke only `blob:` preview URLs, retry snapshot `localStorage` writes on quota errors, defensively clone automations cache entries, and validate finite parsed dates in schemas.

## [2.6.0] - 2026-12-23

**Production Security Hardening, Singleton SQLite Concurrency, DSA & Streaming Optimization, and UI Reliability.**

### Security
- **Non-exported widget actions (`WidgetActionReceiver`)**: Moved mutating home-screen widget actions (`ACTION_TOGGLE_TASK`, `ACTION_ITEM_CLICK`, `ACTION_LOG_QUICK_METRIC`) out of exported `AppWidgetProvider` receivers into an internal `android:exported="false"` `WidgetActionReceiver`.
- **Zip Slip & Zip Bomb hardening**: Replaced single-pass path sanitization in `lib/backup.ts` with iterative segment filtering, EOCD bounds checks, CRC-32 validation, and bounded deflate decompression (`50 MB` entry / `100 MB` total / `2000` entries); added a `256 MB` cap and required-table schema verification in `MainActivity.restoreBackupZip`.
- **AI endpoint & SSRF hardening (`AndroidBridge`)**: Enforced same-origin checks before reusing stored API keys, disabled HTTP redirects on OpenAI requests, bounded `/models` responses to `2 MB`, and added model-ID allowlist validation + URI encoding on Gemini requests.

### Performance & Architecture
- **Process-wide `DatabaseHelper` singleton & SQLite tuning**: Converted `DatabaseHelper` to an application-context singleton across `MainActivity`, `AndroidBridge`, widgets, alarms, and receivers (eliminating cross-thread `close()` races), enabled `PRAGMA synchronous=NORMAL` and `temp_store=MEMORY`, added `ThreadLocal<SimpleDateFormat>` UTC formatters, replaced tracker-starving `LIMIT 1000` queries with indexed per-metric queries, and eliminated N+1 memory lookups in `getAutomationContext`.
- **$O(N)$ incremental AI stream parser (`lib/assistant-stream.ts`)**: Replaced $O(N^2)$ full-rescan streaming with `createReplyStreamParser()` (strict `\uXXXX` handling + surrogate buffering) and guarded SSE JSON parsing in `lib/client.ts`.
- **Search, tag colors & analytics DSA**: Upgraded `lib/search-index.ts` to true Damerau-Levenshtein (OSA) and fixed scoped Trie fallback filtering; reduced `tagColors` from $O(K^3)$ to cached single-pass $O(K \log K + K^2)$; switched `buildDistribution` to single-pass `Int32Array`, `filterAndSortTasks` to single-pass epoch-ms bucketing, and hoisted regex `Pattern.compile` constants in `AssistantTime.java`.

### Fixed
- **Android reliability**: Fixed `NotificationHelper` `PendingIntent` request-code collision, rescheduled alarms on `TIME_SET`/`TIMEZONE_CHANGED`/exact-alarm grant in `BootReceiver`, removed ANR-prone `goAsync()` LLM fallback in `AutomationReceiver`, preserved journal `summary` on body-only updates in `DatabaseHelper.updateJournal`, added full WebView/executor cleanup in `MainActivity.onDestroy`, reduced `AndroidBridge.close()` wait from 20 min to 5s, and narrowed `proguard-rules.pro` so R8 optimizes app classes.
- **UI & accessibility**: Wrapped main views and `ChatDrawer` in isolated `PanelErrorBoundary` instances, added `Promise.allSettled` partial rollback in `triageOverdueToToday`, stabilized `applyProposal`/`useNativeEvents`/`Reminders` via refs, guarded `JournalReader` active edits against background refreshes, switched `InlineVoiceBar` waveform to GPU `scaleY`, guarded `RulerSlider` smooth-scroll + cached `Intl.NumberFormat`, fixed `AnimatedNumber` decimal truncation, fixed `TrackerPanel` duplicate hydration, restored pinch-zoom in `spa/index.html`, and removed invalid `aria-pressed` on `role="tab"` in `UpcomingView`.

### Changed
- Bumped app version to `2.6.0` (`versionCode 21`, `versionName 2.6.0`) in `package.json` and `android/app/build.gradle`.

## [2.5.2] - 2026-12-23

**Isolate chat retry/edit resends from composer state and show tracker unlink cue in pending proposals.**

### Fixed
- **Chat resend isolation:** Retry/regenerate and edited message resends now pass `isResend: true` so they no longer pick up or clear unrelated composer draft text, attached images, or attached memories.
- **Pending proposal unlink cue:** `PendingProposalCard` now displays `Unlink tracker` when a `task_update` proposal clears `metric_id` (`""`).

## [2.5.1] - 2026-12-23

### Fixed
- **Tracker unlink validation**: Removed `.min(1)` on `metric_id` in `task_update` (`lib/validation.ts`) so empty strings can unlink a linked tracker without triggering an invalid-plan error.
- **Attachment recovery on failed send**: Snapshotted `attachedImages` and `attachedMemories` before clearing on send (`components/workspace.tsx`) and restored them on non-abort request errors.
- **Malformed XML `<tool_call>` handling**: Caught JSON parse errors inside `<tool_call>{...}</tool_call>` blocks in `AndroidBridge.parseXmlToolCalls`, logging a warning and throwing `AssistantValidation.INVALID_PLAN`.
- **Edit/Retry race & memory preservation**: Added a `truncatingRef` guard to prevent double-tap `assistant/truncate` calls and forwarded original `memoryIds` on Retry/Edit resends.
- **Assistant message memory hygiene**: Constructed `optimisticReply` without spreading `optimisticUser` so assistant replies no longer retain duplicate base64 image previews or memory lists.
- **Composer chip badge clearance**: Increased `.composer-chips` padding (`8px 8px 4px 2px`) in `app/chat.css` to prevent corner dismiss badge/shadow clipping.

### Changed
- Bumped app version to `2.5.1` (`versionCode 19`, `versionName 2.5.1`) in `package.json` and `android/app/build.gradle`.

## [2.5.0] - 2026-12-23

**Chat UX Overhaul, In-Place Edit/Retry, Smart Tracker Linking, Hardened Multi-Model Parser & Native Photo Picker**

### Added
- **In-place Copy, Edit & Retry (`assistant/truncate`)**: Added native `POST assistant/truncate` in `AndroidBridge` backed by `DatabaseHelper.truncateMessagesFrom(messageId)` (deletes the target message and all subsequent turns by `created_at`/`rowid`). Sent user messages now include Copy and inline Edit actions (Escape cancels; `Cmd/Ctrl+Enter` or `Send` truncates and re-sends), and every assistant reply with a preceding user turn (not only the latest reply) supports in-place Retry/Regenerate via `previousUserId` without duplicating the prompt.
- **Smart AI task-to-tracker linking (`metric_id`)**: Added optional `metric_id` support across the AI system prompt (`AndroidBridge`), `AssistantValidation` (aliasing `linked_metric_id`/`tracker_id`), frontend Zod schemas (`lib/validation.ts`), `DatabaseHelper.applyProposal` (returns `linkedTrackers`), `Workspace.applyProposal` (persists via `setLinkedTrackerId`), and `PendingProposalCard` (renders linked tracker badge with `Link2` icon).
- **Native Android Photo Picker**: Updated `MainActivity.onShowFileChooser` to detect `image/*` requests and launch `MediaStore.ACTION_PICK_IMAGES` on Android 13+ (with `EXTRA_PICK_IMAGES_MAX = 4` for multi-select), `ACTION_GET_CONTENT` on older Android, and an `ACTION_OPEN_DOCUMENT` fallback if the system Photo Picker is unavailable; updated `onActivityResult` to collect multi-select `ClipData` URIs.
- **Image auto-compression & sent attachment tiles**: Added `images` and `memories` metadata fields on `Message` (`lib/types.ts`) so sent user turns display attached photos and memories above the user bubble in matching `78×78px` square tiles (`12px` radius). Raised image upload limit from 4 MB to 20 MB and added canvas downscaling (`maxDim = 1600`, JPEG quality `0.82`) for non-GIF images over 1.5 MB, storing data URLs so previews remain valid after clearing the composer.
- **Expanded chat Markdown rendering**: Upgraded `renderFormattedMessage` and `renderInlineMarkdown` in `ChatDrawer` to parse line-by-line without requiring blank lines between blocks, supporting `###`/`####` headings (`#`–`###` → `h3`, `####` → `h4`), unordered (`-`/`*`/`•`) and ordered (`1.`) lists, `>` blockquotes, and inline `*italic*` alongside `**bold**` and `` `code` ``.

### Changed
- Bumped app version to `2.5.0` (`versionCode 18`, `versionName 2.5.0`) in `package.json` and `android/app/build.gradle`.
- **Hardened multi-model AI parser**:
  - `AndroidBridge.stripTrailingJsonCommas`: String-aware removal of trailing commas before `}`/`]`.
  - `AndroidBridge.parseXmlToolCalls`: Parses XML `<tool_call>` blocks (JSON payloads or `<arg_key>`/`<arg_value>` pairs with `null`/`true`/`false` coercion) when emitted by weaker models.
  - `AndroidBridge.parseModelJson`: Extracts fenced ```` ``` ```` JSON blocks even when prefixed by conversational prose.
  - `AssistantValidation`: Maps `action`/`tool`/`name`/`op` → `type`, unwraps nested wrappers (`data`, `parameters`, `arguments`, `fields`, `payload`, entity names), normalizes common action aliases (e.g., `create_task`, `update_task`, `create_tracker`, `log_metric`) and field aliases (`dueDate`/`due`, `description`, `linked_metric_id`/`tracker_id`), coerces stringified booleans (`done`, `pinned`) and numbers, maps priority aliases (`medium`/`med`/`default` → `normal`, `urgent`/`critical` → `high`) with fallback defaults on create, strips unexpected `id`/`done` on creates, clamps >12 actions via `Math.min(raw.length(), 12)`, defaults missing `actions`/`reply`, and synthesizes `"Prepared N change(s) for review."` when actions are returned without reply text.
- **Compact horizontal attachment strip & memory popover**: Replaced vertically wrapping composer chips with a single-row horizontally scrollable `.composer-chips` strip using matching `52×52px` square tiles (`12px` radius) and floating circular remove badges for both photos and memories. Widened `.mem-pop` to `min(340px, calc(100vw - 24px))` with `overflow-x: hidden` and single-line ellipsis on filenames.
- **Upcoming Tags popover**: Widened `.up-tag-popover` from `min(300px, calc(100vw - 28px))` to `min(390px, calc(100vw - 24px))` and increased `.up-tag-pop-list` `max-height` from `220px` to `min(60vh, 420px)`.

### Fixed
- **Bottom navigation indicator**: Replaced CSS `clamp(...)` math on `--pager-progress` with an explicit 5-column `--pager-slot` mapping (`Today=0`, `Upcoming=1`, `Tracker=3`, `Journal=4`, skipping the center column) updated dynamically in `TabPager.setNavProgress` and statically from `view` on `<nav className="mobile-nav">` in `Workspace`.
- **Chat composer clear-on-send**: Moved clearing of `attachedImages` and `attachedMemories` to happen immediately on send in `Workspace` instead of waiting for the AI response (and guarded `URL.revokeObjectURL` to `blob:` URLs in `handleDetachImage`).
- **Calendar archive re-hydration & retry**: Hoisted `loadAllArchivedTasks` above `load` with `archivedTaskCountRef` so workspace refreshes re-hydrate archived tasks when `archiveDoneRef` was already set and `archivedTaskCount > 0`. Removed `archiveRequestedRef` from `UpcomingCalendar` so failed loads can retry, and broadened hydration to run whenever viewing or selecting `month <= todayMonth` (including the current month).
- **Daily ritual pill dismissal**: Called `dismissRitual()` in `Workspace` when launching the morning brief or evening wind-down prompt so the pill clears once triggered for the day.

## [2.2.2] - 2026-12-23

**Database, Native Reliability, AI Cancellation & Frontend Fixes**

### Changed
- Bumped app version to `2.2.2` (`versionCode 17`, `versionName 2.2.2`).
- **Database, search & calendar history**: Updated `DatabaseHelper.onOpen` to always re-check `search_fts` table presence, switched `searchWorkspaceFts` to per-entity FTS queries ordered by `created_at DESC` for tasks, updated AI/automation task context ordering so completed tasks sort newest-first, switched metric entry window queries to `COALESCE(end_at, recorded_at)` for time-interval entries, and added lazy archive hydration (`loadAllArchivedTasks`) in `UpcomingCalendar` / `UpcomingView` / `Workspace` when navigating to or selecting past months.
- **Android native reliability**: Offloaded `TaskReminderReceiver`, `QuickHabitWidgetProvider`, `TodayMomentumWidgetProvider`, and `MainActivity.onPause` widget refreshes onto background executors using `goAsync()` where applicable.

### Fixed
- **Backup manifest timestamp**: Formatted `exported_at` in `manifest.json` explicitly in UTC (`MainActivity.writeBackupZip`).
- **Alarms, timezone & lifecycle**: Added robust `readBool` parsing in `AlarmScheduler.AutomationRecord.fromJson`, exposed and reused `AlarmScheduler.autoRequestCode` in `AutomationReceiver` for job ID consistency, rescheduled alarms and refreshed widgets when `profile` updates `timezone` in `AndroidBridge`, stopped active voice recognition in `MainActivity.onPause`, ignored stale partial voice transcripts when `!voiceActive`, and guarded the `onBackPressed` `evaluateJavascript` callback against finishing/destroyed activities or null `WebView`.
- **AI streaming & cancellation safety**: Checked `expectedAssistantGen != assistantGeneration.get()` before saving `/t`, task-time lookup, and assistant replies in `AndroidBridge`; cancelled active native AI requests on JS chat timeout in `lib/client.ts`; rejected truncated OpenAI SSE streams missing `[DONE]` and `finish_reason: "stop"`; rejected malformed/truncated `{`-prefixed JSON instead of falling back to plain text; and decoupled weekly tracker `week_goal_met` from `todayVal != null` in `AssistantTime`.
- **Frontend & UX**: Synced journal reader and editor edits/deletes directly into workspace state (`handleJournalUpdated` / `handleJournalDeleted`, updating `totalJournalCount`), anchored `TrackerPanel` hydration cutoff to the oldest loaded `propEntries` timestamp before falling back to 35 days, cleared `thinkingByMessageId` and `attachedMemories` on chat clear, stopped inline voice surfaces on hardware back (`voice.voiceSurface`), cleared warm-launch pending share/widget slots on native events, preserved the untouched notification toggle's state as fallback in `AutomationsSettings`, grouped upcoming tasks by ISO date with year-aware labels and `safeTimeZone` formatting across `workspace-helpers.ts`, `action-snapshots.ts`, `search-index.ts`, and `chat-drawer.tsx`, fixed the lower-average correlation copy in `proactive-insights.ts`, changed the refresh journal preservation filter in `workspace.tsx` to `<= oldestNext` to retain same-millisecond paginated entries, used `Math.abs(base)` for ruler step scaling on negative latest values in `tracker-entry-controls.ts`, and computed `currentTodayYmd` when opening `DateTimeSheetPicker` so dates stay accurate past midnight.

## [2.2.1] - 2026-12-23

**Backup Safety, Background Automations & Windowed State Fixes**

### Changed
- Bumped app version to `2.2.1` (`versionCode 16`, `versionName 2.2.1`).
- **Background automations**: Added `AutomationJobService` (`BIND_JOB_SERVICE`) to execute automation LLM runs outside `BroadcastReceiver.goAsync()`; `AutomationReceiver.onReceive` now immediately reschedules recurring alarms before scheduling the job (with direct fallback only when `JobScheduler` fails).
- **Backup stat pills**: Updated Settings backup counts to use `windowMeta` totals (`archivedTaskCount`, `totalMetricEntryCount`, `totalJournalCount`).

### Fixed
- **Backup & SQLite WAL integrity**: Serialized backup/restore against `AndroidBridge.dbExecutor` (`runSerializedDbTask`) + `synchronized (dbHelper)`, executed `PRAGMA wal_checkpoint(TRUNCATE)` on export and live DB pre-swap, snapshotted DB before streaming zip output, and removed `LIMIT 40` from non-windowed `getWorkspaceData(false)` so `manifest.json` reports full message counts.
- **Restore validation & rollback**: Validated backup zips before touching the live DB (rejecting newer schema versions and non-`"ok"` `PRAGMA quick_check`), opened `tempDb` with `OPEN_READWRITE | NO_LOCALIZED_COLLATORS` for WAL-mode compatibility, checkpointed `tempDb`, cleaned up temp `-wal`/`-shm` files, logged export/restore errors (`DaydeskBackup`), cancelled active AI requests before swapping, and rescheduled alarms/refreshed widgets before reloading the WebView.
- **Database `onOpen` DDL**: Replaced DDL and `seedDefaultAutomationsIfEmpty` calls in `DatabaseHelper.onOpen` with a read-only `sqlite_master` check for `search_fts`.
- **Widget task completion**: Cancelled task reminders and notifications when completing tasks from `TodayMomentumWidgetProvider`.
- **Windowed state, pagination & FTS search**: Added `beforeId` tie-breaking to `listJournalPage` / `journal/page`, clamped `totalJournalCount` when no older entries remain, preserved paginated older journal entries on refresh, reset `fullHydratingRef` on cleanup and filtered `hydratedEntries` outside the 35-day window in `TrackerPanel`, deduplicated chat messages by `id` in `sendPromptText`, and cleared stale FTS results immediately on query change in `SearchSheet`.

## [2.2.0] - 2026-12-23

**120Hz Fluidity & Instant Engine**

### Added
- **Launch splash screen**: Added animated opening splash (`components/ui/launch-splash.tsx`, `app/splash.css`).
- **Spring & shared-transition engine**: Added spring physics (`lib/spring.ts`), shared-element transitions (`lib/shared-transition.ts`), horizontal swipeable `TabPager` (`components/ui/tab-pager.tsx`), and unit tests (`tests/spring-and-morph.test.mjs`).
- **SQLite v8 & FTS5 search**: Added FTS5-backed windowed search in `DatabaseHelper.java`, `AndroidBridge.java`, `lib/search-index.ts`, and `components/product/search-sheet.tsx`, with tests (`tests/search-fts-window.test.mjs`).
- **Design tokens**: Added centralized `app/tokens.css` imported from `spa/main.tsx`.
- **Automations cache & perf audit script**: Added `lib/automations-cache.ts` and `scripts/perf_audit.py`.

### Changed
- Bumped app version to `2.2.0` (`versionCode 14`, `versionName 2.2.0`).
- **Workspace view decomposition**: Extracted `today-view.tsx`, `upcoming-view.tsx`, `journal-view.tsx`, `workspace-sidebar.tsx`, and `view-types.ts` under `components/views/` from `components/workspace.tsx`.
- **Motion & gesture polish**: Updated `app/motion.css`, `lib/use-sheet-drag.ts`, `components/ui/swipeable-task-row.tsx`, `components/product/task-row.tsx`, `components/product/task-editor.tsx`, `components/product/tracker-panel.tsx`, `components/product/automations-settings.tsx`, and `components/product/settings-sheet.tsx`.
- **Native integration & deploy**: Updated `MainActivity.java`, `lib/use-native-events.ts`, `lib/assistant-contract.ts`, `lib/client.ts`, `lib/types.ts`, and `deploy.bat`.
- Updated `.gitignore` to ignore `Daydesk-*.apk` alongside `perf-reports/`.

## [2.1.5] - 2026-12-22

### Changed
- Bumped app version to `2.1.5` (`versionCode 13`, `versionName 2.1.5`).
- Redesigned the **Journal** section with an editorial quiet-stream layout inspired by `journal.html`: serif header, expandable search drawer with active filter indicator, borderless auto-expanding composer card with mood pills, date-grouped daily sheets (`Today`, `Yesterday`, local dates), AI summary indicator, and a full-height Reader & distraction-free Editor overlay (`Reflect`, `Extract actions`, inline mood editing, and 2-step delete).
- Removed the inline "Add a task or event…" composer from the **Upcoming** tab.
- Removed the **Ask AI** button from the **Tracker** insights strip.

### Fixed
- **Stop/Cancel & overlapping sends**: Fixed stale `assistantGeneration` checks in `AndroidBridge`, disconnected cancelled HTTP requests immediately on a dedicated thread, checked cancellation inside `readGeminiReply`/`readOpenAiReply`, guarded `sendPromptText` callbacks/cleanup per request with synchronous `aiBusyRef`, blocked Enter submits while `aiBusy`, and keyed the Send/Stop button separately so React never reuses the DOM element mid-tap.
- **Smart stream timeouts & thinking budget**: Replaced the rigid 3-minute timeout with a 45s stall/first-chunk timeout (`AI_STALL_TIMEOUT_MS`, resetting on every chunk/thought/progress line with failover before first data) and a 300s active-stream ceiling (`AI_STREAM_CEILING_MS`). Capped Gemini 2.5 `thinkingBudget` at `2048` when thinking is enabled (`0` when off).
- **Action-claim guard**: Added an explicit hard rule to the AI system prompt forbidding claiming mutations when `actions[]` is empty, plus a subtle inline notice (`"No changes were queued — tap Retry or ask to apply"`) via `hasUnbackedMutationClaim()`.
- **App-switch resilience**: Kept active AI HTTP calls running across `onPause()`, buffered final `done`/`error` events while backgrounded, and flushed them cleanly on `onResume()` and `visibilitychange`.
- **Settings tab badge overlap**: Fixed `.st-tab` sizing, truncation, and compact `.st-tab-count` spacing so the `Memories` count badge never overlaps `Automations`.

## [2.1.0] - 2026-12-22

### Added
- Lazy-loaded 5-card Interactive App Tour (`Settings → App` + auto-open once on fresh empty installs).
- Collapsible Gemini & NVIDIA NIM API key setup guides with official docs links & quick NVIDIA URL preset.
- Recent 5 searches in SearchSheet.
- 5s Undo toast for bulk overdue triage.

### Performance
- Vite vendor chunk splitting, lazy-loaded overlays/sheets, and frame-1 static shell.
- SQLite composite indexes (`tasks(user_id, done)`, `tasks(user_id, done, due_at)`, `metrics(user_id, created_at)`).
- `React.memo` view isolation, O(N²) → O(N) chat thread scan fix, cached `Intl` formatters, and hoisted Recharts configs.

### UX & Fixes
- Android Back gesture now dismisses open sheets/drawers/tour cleanly.
- Confirmation guard before Android ZIP backup restore.
- Duplicate tracker name guard & past-due reminder notice.
- Collapsible Model provider cards and zero-shift ~44×44px invisible Fitts touch targets.
- Fixed `SpeechRecognizer` infinite error-restart loop, stuck `"processing"` voice cancel state, and `AlarmScheduler` PendingIntent hash collisions.

## [2.0.0] - 2026-12-22

### Changed
- Rebranded project and app documentation to **Daydesk** (`versionCode 11`, `versionName 2.0.0`).
- Streamlined repository layout to an APK-only setup.

### Added
- **MIT License**: Added root `LICENSE` (`Copyright (c) 2026 Satya`).
- **Multi-Provider AI**: Automatic failover on `404`/`429`/`503`, in-flight request cancellation, and searchable model picker.
- **Voice & Share Sheet**: Continuous native speech recognition with 3D Cream Voice Orb and inline waveform, plus Android Share Sheet (`ACTION_SEND`) capture.
- **Home Screen Widgets**: 3 native widgets (`Daydesk Today`, `Daydesk Quick Log`, `Daydesk AI Bar`) with two-way SQLite sync and cold-start deep links.
- **Automations & Notifications**: Background scheduled AI Automations persistent across `BOOT_COMPLETED`, plus native due task reminders with `Mark Done`.
- **Trackers & Rituals**: Recharts visualizations, time-aware Morning/Evening ritual pill, offline cross-metric insights, and Task↔Tracker linking.
- **Journal**: Markdown rendering, mood pills, 6-line entry collapse, and 1-tap `Extract actions`.
- **Native Polish**: O-Haptics feedback, physics-based bottom sheets, task swipe gestures, and overdue triage.
- **Storage**: Local-first SQLite v7 schema with ZIP backup/restore.

## [1.2.5]

### Baseline
- Prior local-first Android WebView baseline (`versionCode 10`) with tasks, journal, configurable trackers, Markdown memory files, and Gemini-assisted planning backed by local SQLite.
