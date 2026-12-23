# Daydesk

[[https://github.com/Satya24713/daydesk/actions/workflows/ci.yml/badge.svg]](https://github.com/Satya24713/daydesk/actions/workflows/ci.yml) [[https://img.shields.io/badge/License-MIT-blue.svg]](LICENSE)

Local-first Android productivity & AI companion app.

## Key Features

- **Tasks**: Swipe gestures, overdue triage, Task↔Tracker linking, and native due reminders with `Mark Done`.
- **Journal**: Markdown rendering, mood pills, 6-line collapse, and 1-tap `Extract actions`.
- **Trackers**: Recharts visualizations, time-aware Morning/Evening ritual pill, and offline cross-metric insights.
- **Multi-provider AI**: Automatic failover (`404`/`429`/`503`), request cancel, searchable model picker, Android Share Sheet (`ACTION_SEND`), and continuous native speech recognition (3D Cream Voice Orb + inline waveform).
- **Home Screen Widgets**: 3 native widgets (`Daydesk Today`, `Daydesk Quick Log`, `Daydesk AI Bar`) with two-way SQLite sync and cold-start deep links.
- **Automations & Polish**: Background scheduled AI Automations (`BOOT_COMPLETED` persistent), native O-Haptics, and physics bottom sheets.
- **Local-First Storage**: SQLite v7 with ZIP backup and restore.

## Tech Stack

- **Web SPA**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Recharts, `node --test`
- **Android Shell**: Pure Java WebView (`minSdk 24`, `targetSdk 36`)

## Project Layout

```text
spa/          # Vite SPA entrypoint (index.html, main.tsx)
components/   # React UI components
lib/          # Domain logic, validation, and transport helpers
app/          # Application views and styles
android/      # Pure Java Android shell, SQLite v7, widgets & bridge
tests/        # Node unit tests and UI preview harness
```

## Build & Install

Requires Node `>=22.13.0`, Android SDK (`compileSdk 36`), and JDK.

```bash
npm install
npm run typecheck
npm test
npm run build:spa
```

### Release Signing

Configure release signing in `.android-signing/signing.properties` (with the keystore at `.android-signing/second-brain.jks`). This directory is gitignored and must never be committed.

### Build & Deploy APK

- **Windows (build + install + launch)**: `deploy.bat` (or `deploy.bat --debug`)
- **Gradle only**: `cd android && ./gradlew :app:assembleRelease`

## License

MIT — see [LICENSE](LICENSE).
