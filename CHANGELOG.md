# Changelog

All notable changes to Daydesk are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
