# Daydesk — Design & Architecture

## Product Direction

A calm, task-first personal workspace built for mobile and desktop: a light `#FCFCFD` / `#FFFFFF` canvas, ink-blue (`#2563eb` / `#294cdd`) primary actions, editorial `Instrument Serif` headings, `Inter` UI controls (both bundled locally under `public/fonts/`), subtle `#e6e8ed` borders, and a shared task row and editor everywhere. On wide screens (`>1050px`), the assistant sits in a persistent side panel beside the main workspace; on tablets and phones, it opens in an accessible modal sheet (`MobileAssistant`) alongside a labelled bottom navigation bar (`Today`, `Upcoming`, central AI chat trigger, `Tracker`, `Journal`).

## Reference Research

- [SmoothUI](https://smoothui.dev/docs/components): controlled indicator timing, shared tokens, keyboard navigation, and reduced-motion discipline.
- [Bencho](https://bencho.dev/): synchronized completion feedback and inline delete/apply confirmations without playful rotations or distracting animations.
- [Amicro](https://github.com/Subhan-code/Amicro--Micro-transitions-): inspired the `Reveal` FadeUp entrance pattern (`reveal-enter`), shortened and gated by `@media (prefers-reduced-motion: reduce)`.
- [Best Designs on X](https://bestdesignsonx.com/): typography direction research only; no showcased design was copied.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for license and attribution notices.

## Reusable Implementation

- **UI Components (`components/product/` & `components/ui/`)**:
  - `TaskRow`: shared task and event row with completion toggle, relative local date/overdue metadata, deterministic freeform tag colors, priority indicator, and edit trigger.
  - `TaskEditor`: unified task/event modal form using `zonedInput` and `fromZonedInput` so scheduling respects the user's planning timezone.
  - `JournalEditor`: modal editor for raw journal thoughts and safe delete confirmation.
  - `TrackerPanel`: lazy-loaded analytics and logging workspace with period range selectors, Recharts line/bar/scatter views, calendar heatmaps, category filters, derived ratios, and rational unit reconfiguration.
  - `MemoryManager`: Markdown memory catalog, lazy content loading (`GET memories/:id`), `.md` import, and native/browser export.
  - `UpcomingCalendar`: month calendar grid for browsing scheduled and historical tasks by local date.
  - `Modal`, `MobileAssistant`, `Reveal`, `Empty`, and `WorkspaceErrorBoundary`: Radix Dialog accessibility (focus restoration, scroll locking, `Escape` handling) and resilient error recovery.
  - `Reminders`: foreground toast reminders while the app is open.
- **Shared Core Modules (`lib/`)**:
  - `client.ts`: unified `api()` and `streamAssistant()` transport supporting native `AndroidBridge.handleApiAsync` streaming events, `AndroidBridge.handleApi` fallback, and Web `fetch` (for Vite dev / QA preview).
  - `assistant-contract.ts` & `assistant-stream.ts`: untrusted-input guards (`safeWorkspaceData`, `safeMessages`, `safeAssistantResult`, `readProposal`) and incremental SSE/JSON reply parsing (`readSSE`, `partialReply`).
  - `validation.ts` & `record-schemas.ts`: strict Zod contracts mirroring native `AssistantValidation.java` and `DatabaseHelper.java` limits (`240/40/120/500/5000`).
  - `tracking.ts` & `tracker-config.ts`: timezone-aware aggregations, long streaks, derived ratios, and exact rational `unitScales` conversion (`reconfiguredEntryValue`, `resolveMetricUpdate`).
  - `dates.ts`, `assistant-time.ts`, & `task-time-lookup.ts`: safe timezone resolution, DST-aware wall-clock conversion, local context injection, `/t` & `taskTimeReply` local shortcuts, and the `preserveRequestedTaskTime` safeguard.

## Boundaries & Trust Model

- **Offline-first ownership**: Manual tasks, events, trackers, measurements, journal entries, profile settings, and Markdown memories operate 100% locally in SQLite v3 without network access or a Gemini key.
- **No external backend**: There is no hosted server, user account system, or cloud sync. Data lives on the user's device in `second_brain.db` (`android:allowBackup="false"`).
- **Local key custody**: A user-supplied Gemini API key is checked against Google's API and encrypted locally with Android Keystore AES-256-GCM (`AES/GCM/NoPadding`). It is never written to WebView `localStorage`, returned to JS, or bundled into source code.
- **Reviewed proposals only**: When the user sends a message (and it is not handled locally by `/t` or `taskTimeReply`), Gemini receives bounded workspace context and memory metadata (plus recalled or explicitly attached memories). The assistant can propose up to 12 actions across tasks, journal entries, profile fields, trackers/metrics, metric entries, and memories—including updates and deletions—but nothing changes until the user clicks **Apply changes**, which executes atomically and idempotently in a single SQLite transaction.
- **Foreground reminders**: Reminders check open tasks while the app is open; closed-app background push notifications are not implemented.
