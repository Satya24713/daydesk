# Daydesk

[![CI](https://github.com/Satya24713/daydesk/actions/workflows/ci.yml/badge.svg)](https://github.com/Satya24713/daydesk/actions/workflows/ci.yml)
[![Copyright](https://img.shields.io/badge/Copyright-All%20Rights%20Reserved-red.svg)](LICENSE)

Local-first Android productivity workspace and AI companion. Tasks, journal entries, habit & metric trackers, personal Markdown context, scheduled briefings, and an on-device SQLite v14 database — all running without a hosted backend, accounts, or cloud sync.

## Feature Overview

### Tasks & Calendar
- **Today & Upcoming views**: Grouped overdue triage, priority indicators, deterministic tag colors, jump-to-top scrolling, and a month calendar grid (`UpcomingCalendar`) for browsing scheduled and historical tasks by local date.
- **Swipe gestures & unified editor**: Swipeable task rows with quick complete/edit/undo wiring, timezone-aware scheduling (`zonedInput` / `fromZonedInput`), and batch mutation undo.
- **Task ↔ Tracker linking**: Link tasks directly to trackers via SQLite (`task_tracker_links` with cascading deletes and full backup parity).
- **Native reminders**: Exact `AlarmManager` due notifications with `Mark Done` actions and `BOOT_COMPLETED` / `MY_PACKAGE_REPLACED` / timezone-change rescheduling.

### Journal
- **Full-screen editor & reader**: Titles, custom `+ Tag` management, mood pills, and Markdown rendering (`JournalView` / `JournalReader`).
- **One-tap action extraction**: Send a journal entry straight to the AI assistant with `Extract actions`.
- **Search integration**: Instant client-side + SQLite FTS5/FTS4 full-text search routing notes directly into the full-screen reader.

### Trackers & Insights
- **Flexible metric types**: Numeric, `yes_no`, and `time_interval` trackers across `daily`, `weekly`, and `monthly` frequencies with exact rational unit conversions (`UnitCatalog` / `tracker-config`).
- **Visualizations**: Recharts area/bar/scatter charts (supporting negative values), calendar heatmaps, streak tracking, period selectors, and derived ratios.
- **Rituals & offline insights**: Time-aware Morning/Evening ritual pill, Quick Habits strip, and local cross-metric insights (`proactive-insights.ts`).

### Multi-Provider AI Assistant
- **Providers & model management**: Supports **Google Gemini** and any **OpenAI-compatible** endpoint with automatic failover (`404`/`429`/`503`), retry classification with `Retry-After` backoff/jitter, reasoning/thinking parameter negotiation, request cancel, and a searchable model picker.
- **Native tool calling & live UI**: Multi-round function/tool calling (up to 5 rounds) across both Gemini and OpenAI-compatible APIs with automatic JSON fallback and a 6-hour rejection cache for unsupported models. Available native tools:
  - `memory_read`
  - `tasks_query`
  - `tracker_history`
  - `workspace_search` (`all` / `task` / `journal` / `memory`)
  - `workspace_recap`
  - `automations_list`
  - `skill_read` (lazy-loads bundled or user-defined workflow instructions)
  - `propose_workspace_changes` (validates args & IDs with self-correcting error hints)
- **Workflow skills & slash commands**: Bundled Markdown workflows (`weekly-review`, `habit-audit`, `overdue-triage` in `assets/skills/`) plus user-defined overrides (`skill_*.md` memories), selectable via the chat `/` autocomplete popover or loaded on demand with `skill_read`.
- **Reviewed proposals only**: The assistant can propose changes across tasks, journal entries, `Profile.md`, trackers/metrics, metric entries, memories (including `append`/`patch` unique-match diffs), and automations (`automation`, `automation_update`, `automation_delete`). Nothing mutates your data until you review and click **Apply changes**, which runs atomically in a single SQLite transaction with applied receipts.
- **Attachments & Custom Instructions**: Attach up to 4 text/code files (200 KB max each) or PDFs (15 MB max, up to 6 rendered pages), plus compressed images and a 2,000-character Custom Instructions accordion in Settings → Model.
- **Streaming durability & foreground service**: `AiForegroundService` (`dataSync`) holds an ongoing notification with a **Stop** action during generation. Message status (`complete`, `streaming`, `stopped`, `error`) and periodic checkpoints (1.5s) are persisted in SQLite for crash recovery, interrupted badges, and Retry/Regenerate controls.
- **Voice & Share Sheet**: Continuous native Android speech recognition (3D Cream Voice Orb + inline waveform), live thinking timer and streaming Markdown inside `ThinkingBlock`, and Android Share Sheet (`ACTION_SEND` `text/plain`) intake.
- **Local shortcuts**: Instant `/t`, `/context` (live prompt & token budget breakdown), and natural-language task-time lookup handled offline without calling an AI provider.

### Profile.md & Memories
- **Structured `Profile.md`**: 2,000-character user profile stored in `users.profile_md` (separate from Memories) with a 4-section template (`About Me`, `Daily Rhythm`, `Current Focus & Goals`, `Preferences & Setup`), `Empty`/`Minimal`/`Ready` state detection, legacy field migration, and an AI-guided `profile_interview` setup flow.
- **Markdown Memories**: Pinned-first Markdown notes catalog (`memories.pinned`) with lazy content loading, derived filenames, `.md` import/export, and incremental AI edits (`append` / `patch` / `replace`).

### Automations & Settings
- **Scheduled AI Automations**: Background recurring briefings/prompts scheduled via `AlarmManager` + `AutomationJobService` (persistent across reboots and timezone changes) with retry backoff, stacked notification preference cards, and paused states. Automations can run a headless native tool loop (up to 3 rounds), attach an optional workflow skill (`skill_slug`), and opt into `allow_proposals` to stage reviewable plans in chat with a **Review change(s)** notification action (never auto-applied).
- **Grouped Settings**: Organized into `Providers & Model`, `Automations & Alerts`, `Memories`, `Profile` (with `SheetSelect` timezone picker), and `Backup & App Tour` subpages with Android predictive back support.
- **Mobile Polish**: Concentric notched bottom navigation bar, physics-driven bottom sheets (`useSheetDrag`), swipe-to-dismiss toasts, native O-Haptics (`VIBRATE`), bundled `Instrument Serif` & `Inter` fonts (`public/fonts/`), and launch splash.

### Home Screen Widgets
3 native Android widgets with two-way SQLite sync and cold-start deep links:
- **Daydesk Today**: Open/completed counts and scrollable today task list.
- **Daydesk Quick Log**: Interactive tracker quick-logging with daily streak progress.
- **Daydesk AI**: One-tap launch into AI chat.

## Local-First Storage, Privacy & Security

- **On-device SQLite v14** (`second_brain.db`): Stores `users` (including `profile_md`), `tasks`, `journal`, `messages` (with `status` and `attachments_json`), `metrics`, `metric_entries`, `memories` (with `pinned`), `automations` (including `allow_proposals` and `skill_slug`), `task_tracker_links`, and `search_fts` (FTS5 with FTS4 fallback).
- **No cloud backend or auto-backup**: `android:allowBackup="false"` and no external server or login. User-initiated `.zip` backup and restore export/import the full workspace including `Profile.md`, memories, and `task_tracker_links`.
- **Keystore-encrypted API keys**: User-supplied API keys are encrypted on-device with **Android Keystore AES-256-GCM** (`KeystoreHelper.java`). Keys are never written to WebView `localStorage`, returned to JS, or committed to git.
- **Network & URL safety**: `android:usesCleartextTraffic="false"` in release builds, SSRF loopback/IPv6 host checks (`AndroidBridge.normalizeBaseUrl`), and `BuildConfig.DEBUG`-gated localhost allowances for local development (`scripts/mock_ai_server.py`).

## Tech Stack

- **Web SPA**: React 19, TypeScript 5.9, Vite 8, Tailwind CSS 4, Radix UI, Recharts 3, React Markdown + remark-gfm, Zod 4, Sonner, Lucide React, `node --test`
- **Android Shell**: Pure Java WebView (`minSdk 24`, `targetSdk 36`, `compileSdk 36`), SQLite v14, AndroidX AppCompat/Activity/Core/WebKit, JUnit 4 + `org.json` unit tests & Android instrumentation tests

## Architecture & Project Layout

```text
spa/                    # Vite SPA entrypoint (index.html, main.tsx)
app/                    # Stylesheets & design tokens (tokens, globals, task-workspace, tracker, journal, chat, motion, splash)
components/
  views/                # Top-level views (today, upcoming, journal, sidebar, header actions)
  workspace/            # Workspace hooks & utilities (task actions, chat actions, attachments)
  product/              # Core UI modules (settings, search, memory manager, task editor/row, journal reader, reminders, tour)
    automations/        # Extracted automation card, editor sheet, and helpers
    chat/               # Extracted composer, proposal card/rows, receipts, thinking, user message, voice bar
    tracker/            # Extracted charts, detail sheet, metric editor, metric row
  ui/                   # Reusable primitives (native pickers, swipeable rows, dialog, splash, AI/voice orbs)
lib/                    # Domain logic, Zod schemas, storage, dates, tracking, backup ZIP, streaming, search, haptics
public/                 # Bundled local fonts (Instrument Serif, Inter) and static icons
android/app/src/
  main/assets/skills/   # Bundled AI workflow Markdown skills (weekly-review, habit-audit, overdue-triage)
  main/java/dev/satya/secondbrain/
    AndroidBridge.java          # WebView JS bridge facade & core orchestration
    BridgeRouteDispatcher.java  # API route dispatching
    DatabaseHelper.java         # SQLite v14 schema, migrations & CRUD
    SkillRegistry.java          # Lazy-loaded AI workflow skills & slash-command parsing
    AiContextQueries.java       # AI workspace context loaders
    WorkspaceSearch.java        # FTS5/FTS4 & LIKE workspace search
    AutomationStore.java        # Automation persistence & scheduling helpers
    ProposalApplier.java        # Atomic AI proposal transaction applier
    NativeToolExecutor.java     # Gemini & OpenAI native tool-calling loops
    NativeToolValidation.java   # Tool argument validation & retry hints
    GeminiStreamClient.java     # Gemini SSE streaming client
    OpenAiStreamClient.java     # OpenAI-compatible SSE streaming client
    AssistantPromptSupport.java # Prompt building & history formatting
    AttachmentSanitizer.java    # Document & image attachment sanitization
    ResponseParser.java         # JSON/fenced/think-block response parsing
    ModelCatalog.java           # Provider model lists & caching
    KeystoreHelper.java         # Android Keystore AES-256-GCM key custody
    BackupZipHelper.java        # Native backup ZIP export/import helpers
    ProfileMarkdown.java        # Profile.md validation, template & migration
    UnitCatalog.java            # Rational metric unit conversion catalog
    AssistantTime.java          # Timezone-aware context & time-lookup helpers
    AssistantValidation.java    # Strict action/payload validation
    GeminiFailure.java          # HTTP/transport retry & failure classification
    AiForegroundService.java    # Data-sync foreground service for streaming
    AlarmScheduler.java         # Exact alarms & JobScheduler management
    TaskReminderReceiver.java   # Task reminder notifications & Mark Done
    AutomationReceiver.java     # Scheduled automation execution
    AutomationJobService.java   # JobService wrapper for automations
    BootReceiver.java           # Boot/package/timezone reschedule receiver
    NotificationHelper.java     # Notification channel & builder utilities
    TrackerStats.java           # Shared streak & tracker calculations
    WidgetUpdater.java          # Centralized widget RemoteViews updates
    *WidgetProvider.java        # Today, Quick Log, and AI widget providers
    *WidgetService.java         # RemoteViews collection services
    WidgetActionReceiver.java   # Interactive widget action receiver
    MainActivity.java           # Activity lifecycle, SAF pickers, intents & WebView host
  test/                 # JVM unit tests (ChatPipelineRegressionTest, NativeToolValidationTest)
  androidTest/          # Instrumentation tests (UpgradeTest, RefactorParityTest, AlarmSchedulerTest, AssistantTimeTest, GeminiConnectionTest)
tests/                  # Node unit tests (*.test.mjs) and UI preview harness (ui-preview.mjs)
scripts/                # Dev & QA helpers (mock_ai_server.py, eval_ai.py, perf_audit.py)
docs/                   # Architecture diagrams (SVG / drawio)
```

## Build, Test & Deploy

### Prerequisites
- **Node.js** `>= 22.13.0` (required for native TypeScript type-stripping in `node --test`)
- **Android SDK** (`compileSdk 36`, `minSdk 24`) and **JDK** (for Android builds/tests)

### Web SPA Commands

```bash
npm install
npm run dev         # Start Vite dev server
npm run preview     # Launch the UI preview harness (tests/ui-preview.mjs)
npm run typecheck   # TypeScript type check (tsc --noEmit)
npm run lint        # ESLint
npm test            # Node unit tests (tests/*.test.mjs)
npm run build:spa   # Production SPA bundle
```

### Android Shell & Signing

Configure release signing in `.android-signing/signing.properties` with the keystore at `.android-signing/second-brain.jks`. This directory is gitignored and must never be committed.

- **Windows (build + install + launch)**: `deploy.bat` (defaults to `both` signed release & debug; supports `--release`, `--debug`, `--both`)
- **Shell script**: `./deploy.sh`
- **Gradle only**: `cd android && ./gradlew :app:assembleRelease` (or `:app:assembleDebug`)
- **JVM unit tests**: `cd android && ./gradlew :app:testDebugUnitTest`

## Further Documentation

- [DESIGN.md](DESIGN.md) — Product direction, architecture boundaries, and trust model
- [CHANGELOG.md](CHANGELOG.md) — Full version history
- [CONTRIBUTING.md](CONTRIBUTING.md) — Contribution workflow and PR guidelines
- [SECURITY.md](SECURITY.md) — Supported versions and private vulnerability reporting
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Community standards
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Attribution and font/reference licenses

## License

Copyright (c) 2026 Satya. All rights reserved. See [LICENSE](LICENSE).

Third-party UI patterns and fonts remain under their respective licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
