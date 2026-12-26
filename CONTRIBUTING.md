# Contributing to Daydesk

Thank you for your interest in contributing to **Daydesk** — a local-first Android productivity & AI companion app built with React 19, TypeScript, Vite, and a pure Java Android WebView + SQLite shell.

Please note that this project follows a [Code of Conduct](CODE_OF_CONDUCT.md). By participating, you agree to uphold it.

## Ways to Contribute

- **Report bugs**: Open a **Bug Report** in the repository's **Issues** tab with reproduction steps, app version, and Android device details.
- **Suggest features**: Open a **Feature Request** in the **Issues** tab explaining the use case and how it fits Daydesk's local-first design.
- **Submit pull requests**: Fix bugs, improve tests, refine UI/UX, or add features. For larger changes, open an issue first to align on the design.

## Development Setup

### Prerequisites

- **Node.js** `>= 22.13.0` (required for native TypeScript type-stripping in `node --test`)
- **Android SDK** (`compileSdk 36`, `minSdk 28`, `arm64-v8a`) and **JDK** (only required when building or testing the Android shell)

### Install & Run

```bash
git clone https://github.com/Satya24713/daydesk
cd daydesk
npm install
```

Useful scripts:

```bash
npm run dev         # Start Vite dev server for the web SPA
npm run preview     # Launch the UI preview harness (tests/ui-preview.mjs)
npm run typecheck   # Run TypeScript type checking (tsc --noEmit)
npm run lint        # Run ESLint across the repository
npm test            # Run unit tests via Node's built-in test runner
npm run build:spa   # Build the production SPA bundle
```

### Android Shell Builds

When modifying files under `android/`:

```bash
cd android
./gradlew :app:assembleDebug
```

> **Never commit secrets or signing keys.** `.env*`, `.dev.vars*`, `.android-signing/`, `signing.properties`, and `*.jks` / `*.keystore` files are gitignored and must remain local.

## Project Layout

```text
spa/          # Vite SPA entrypoint (index.html, main.tsx)
app/          # Stylesheets and design tokens (*.css)
components/   # React views (views/), workspace hooks (workspace/), product modules (product/), and UI primitives (ui/)
lib/          # Domain logic, validation, and transport helpers
android/      # Pure Java Android shell, SQLite v17, AI bridge, Semantic Brain, Voice, widgets, and services
tests/        # Node unit tests (*.test.mjs) and UI preview harness
scripts/      # Mock AI server and performance audit helpers
docs/         # Architecture and reference documentation
```

## Pull Request Guidelines

1. **Fork and branch** from `main` using a descriptive branch name (e.g., `fix/sqlite-restore-lock`, `feat/journal-export`).
2. **Keep changes focused**: One bug fix or logical feature per PR.
3. **Follow commit conventions**: Use clear, Conventional Commit-style messages (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`).
4. **Add or update tests**: Cover domain logic and edge cases under `tests/` whenever applicable.
5. **Run all checks locally** before opening your PR:
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build:spa
   ```
6. **Fill out the PR template** completely, including screenshots or screen recordings for UI changes.

## Security Issues

Please **do not** report security vulnerabilities in public GitHub issues. See [SECURITY.md](SECURITY.md) for responsible disclosure instructions.
