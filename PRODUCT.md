# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

- **Personal daily driver (primary):** Individual using Daydesk as a private, everyday workspace (potentially shared lightly with others).
- **Habit-tracking & journaling enthusiasts:** People who track metrics and habits closely, keep daily journal notes, and want AI help spotting patterns and turning entries into actions.
- **Everyday Android productivity users:** People looking for a unified place for tasks, calendar, notes, reminders, and habit tracking on Android.

## Product Purpose

Daydesk is a local-first Android productivity workspace and AI companion that brings tasks, calendar scheduling, Markdown journal entries, habit and metric trackers, personal Markdown context (`Profile.md` and Memories), scheduled briefings, and home screen widgets into one calm app — without requiring a hosted backend, user accounts, or cloud sync.

## Positioning

All user data stays on-device in SQLite (`second_brain.db`), and every core daily workflow (tasks, calendar, journal, trackers, reminders, memories, search, and local shortcuts like `/t` and `/context`) runs fast and offline with no account or AI API key required. Optional multi-provider AI (Google Gemini and OpenAI-compatible endpoints) uses Keystore-encrypted user-supplied keys directly from the device and stages changes through reviewed proposals applied atomically in a single SQLite transaction.

## Operating Context

- Daily mobile use on Android phones (WebView workspace, Home Screen widgets, exact `AlarmManager` notifications, and Share Sheet intake), plus wider tablet/desktop layouts where the AI assistant sits in a persistent side panel.
- Works offline for manual planning, logging, journaling, and local search; connects directly to user-configured AI providers only when invoking AI chat or scheduled automations.
- User-initiated `.zip` backup and restore carry the full workspace (`Profile.md`, memories, tasks, journal, trackers, links, and automations).

## Capabilities and Constraints

- **Protected promises:** Keep all data local-first on the device with no cloud sync or account requirement, and keep daily use fast and calm even without AI or internet access.
- **Hybrid architecture:** Main workspace UI is a React 19 / TypeScript / Vite 8 / Tailwind CSS 4 Web SPA hosted inside a pure Java Android WebView shell (`minSdk 28`, `targetSdk 36`, `compileSdk 36`, `arm64-v8a`), paired with 3 native Android Home Screen widgets (`Daydesk Today`, `Daydesk Quick Log`, `Daydesk AI`), exact `AlarmManager` reminders, `AutomationJobService` briefings, `AiForegroundService`, and predictive Back support.
- **Platform guidance:** Apply Android platform guidelines (`android.md`) for widgets, alerts, window insets, touch targets, predictive Back, font scaling, and phone behavior alongside web SPA checks for the WebView-hosted workspace screens.
- **Privacy and security boundaries:** On-device SQLite (`second_brain.db`, currently schema v17), `android:allowBackup="false"`, Keystore AES-256-GCM encryption for user-supplied API keys, `android:usesCleartextTraffic="false"` in release builds, and SSRF loopback/IPv6 checks (`BuildConfig.DEBUG`-gated localhost allowances).
- **Current AI safety model:** Proposed workspace mutations (tasks, journal, `Profile.md`, trackers, metric entries, memories, automations) are reviewed and applied atomically in SQLite only on explicit user confirmation (`ProposalApplier`).
- **Undecided:** Public distribution plans beyond personal/light sharing and any monetization model are not decided.

## Brand Commitments

- **Name:** Daydesk.
- **License:** All rights reserved (`LICENSE`).
- **Existing visual record:** Maintained separately in `DESIGN.md`.

## Evidence on Hand

- Product and architecture documentation: `README.md`, `DESIGN.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `docs/`.
- Local assets: `public/fonts/`, `android/app/src/main/assets/skills/`.
- Automated verification: `tests/`, `android/app/src/test/`, `android/app/src/androidTest/`.
- Absences not to fabricate: no published customer testimonials, pricing tiers, benchmarks, or cloud uptime/SLA claims.

## Product Principles

1. **Local-first by default:** User data lives on the device with no required account, hosted backend, or cloud sync.
2. **Fast, calm, offline-ready daily use:** Core task, journal, and tracker flows must stay immediate and dependable with no internet or AI key.
3. **One connected workspace:** Tasks, journal notes, trackers, memories, and AI tools share a single consistent data model rather than disconnected apps.
4. **Cohesive Android experience:** Home screen widgets, notifications, system Back, insets, and the main WebView workspace feel like one product.

## Accessibility & Inclusion

- No formal compliance standard is specified yet; preserve existing keyboard navigation, accessible modal/sheet patterns, and reduced-motion discipline noted in `DESIGN.md`.
