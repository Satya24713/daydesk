# Daydesk for Android

The Android app (`dev.satya.secondbrain`, `versionName '1.2.5'`, `versionCode 10`) wraps the local Vite React SPA (`vite.spa.config.ts`) in a locked-down Android `WebView` (`WebViewAssetLoader`, `allowFileAccess=false`, `mixedContentMode=NEVER_ALLOW`, `allowBackup=false`) and stores all data locally in SQLite v3 (`second_brain.db`).

## Native Architecture

- **`MainActivity.java`**: Serves bundled static assets from `android/app/src/main/assets/www/` at `https://appassets.androidplatform.net/assets/www/index.html`, routes external `http(s)` links out to the system browser, and handles Android SAF file pickers for importing (`ACTION_OPEN_DOCUMENT`) and exporting (`ACTION_CREATE_DOCUMENT`) `.md` memory files.
- **`DatabaseHelper.java` (SQLite v3)**:
  - Stores `users`, `tasks`, `journal`, `messages`, `metrics`, `metric_entries` (with `FOREIGN KEY(metric_id) REFERENCES metrics(id) ON DELETE CASCADE`), and `memories` (with `UNIQUE` index on `(user_id, filename)`).
  - `upgradeToV3` migrates legacy v1/v2 installs safely: deduplicates memory filenames, removes orphaned metric entries, migrates open (`done = 0`) rows from the retired `trackers` table into `tasks` tagged `"check-in"`, drops `trackers`, rebuilds `metric_entries` with cascade delete, and creates v3 indexes.
  - `getWorkspaceData` returns memory metadata only (`id`, `filename`, `title`, `summary`, `created_at`, `updated_at`) without `content`; `getMemory(id)` loads full content on demand (`GET memories/:id`).
  - Enforces unified length limits (`240` title, `40` unit, `120` category, `500` tags, `5000` notes), rational unit/goal conversions matching `lib/tracker-config.ts`, and atomic, idempotent `applyProposal` transactions (supporting `metric_ref` forward references and preserving read/apply compatibility for historical stored `"tracker"` actions while rejecting `"tracker"` in new AI proposals).
- **`AndroidBridge.java`**, **`AssistantTime.java`**, **`AssistantValidation.java`**, **`GeminiFailure.java`**:
  - Exposes `handleApiAsync` (background `dbExecutor` / `networkExecutor`, reload-safe `bridgeGeneration` cancellation, streaming `chunk` / `progress` / `done` / `error` events via `window.onAndroidApiEvent`), `handleApi` fallback, and `exportMemoryFile`.
  - Encrypts the user's Gemini API key locally using **Android Keystore AES-256-GCM** (`AndroidKeyStore`, `AES/GCM/NoPadding`, alias `second_brain_gemini_key_v1`, stored in `second_brain_prefs` under `gemini_api_key_enc`), migrating any legacy plaintext key automatically and redacting secrets in `GeminiFailure`.
  - Handles `/t` (current local date/time) and simple exact-title pending task timing queries (`AssistantTime.taskTimeReply`) directly from SQLite without calling Gemini.
  - Streams Gemini SSE responses (`gemini-3.5-flash-lite` primary with fallbacks) using JSON mode (`maxOutputTokens: 12000`, 180s request timeout), supports up to 2 memory recall rounds, applies `preserveRequestedTaskTime`, and validates every envelope and action via `AssistantValidation` before saving the user/assistant message pair.

## Building & Installing

Build requirements: Node `>=22.13.0`, Gradle `8.14.3` (AGP `8.13.0`), JDK `21`, Android SDK `36` (`compileSdk 36`, `targetSdk 36`, `minSdk 24`).

1. Build the SPA assets from the repository root so `android/app/src/main/assets/www/` is up to date:
   ```sh
   npm run build:spa
   ```
2. Configure `android/local.properties` (`sdk.dir=...`, ignored by git) and ensure `.android-signing/` is backed up securely if updating an existing release installation.
3. Build the signed release APK from `android/`:
   ```sh
   gradle :app:assembleRelease
   ```
4. Install or update on a connected device while preserving existing SQLite data:
   ```sh
   adb -s DEVICE_SERIAL install -r app/build/outputs/apk/release/app-release.apk
   ```

## Local UI QA

Run `npm run preview` from the repository root (executes `node tests/ui-preview.mjs`) to serve `android/app/src/main/assets/www` at `http://127.0.0.1:4173/mobile` with synthetic tasks, metrics, metadata-only workspace memories + `GET /api/memories/:id`, `PATCH /api/profile`, and a simulated assistant SSE stream. It never reads the device database or a Gemini key.

## Android Verification

The Android instrumentation suite in `android/app/src/androidTest/java/dev/satya/secondbrain/` contains **42** tests across 3 classes:

- **`UpgradeTest.java` (33 tests, offline)**: Uses an isolated cache SQLite database and isolated test preferences per test to verify UTC timestamp normalization, bridge `taskTimeReply` lookup behavior, v1→v3 and v2→v3 migrations, metric/entry CRUD & cascade delete, custom unit relabeling with/without history, interval duration & yes/no validation, unit conversion precision, interval endpoint recomputation, aggregation goal resets, unsafe change rejection, proposal unit conversion & rollback, memory catalog & lazy-load, journal validation & summary reset, multi-action proposal application/idempotency, malformed & mixed proposal rejection, timezone validation/recovery, Keystore key migration & validation, local `/t` shortcut, Gemini JSON mode config, `GeminiFailure` error classification & secret redaction, SSE terminal completion handling, buffered memory recall progress, and incomplete stream rejection.
- **`AssistantTimeTest.java` (7 tests, offline)**: Covers local send/current clock context, DST offsets, saved task time localization, prompt instructions, exact `taskTimeReply` matching & ambiguity guards, `preserveRequestedTaskTime`, and DST ambiguity non-guessing.
- **`GeminiConnectionTest.java` (2 tests, live diagnostic)**: Tests single-task and 12-task streaming replies using synthetic fixtures and the device's saved Gemini key without touching workspace records.

Run offline instrumentation tests on a connected device/emulator from `android/`:

```sh
gradle :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=dev.satya.secondbrain.UpgradeTest,dev.satya.secondbrain.AssistantTimeTest
```

Or run the full instrumentation suite (requires a saved Gemini key on-device for `GeminiConnectionTest`) with:

```sh
gradle :app:connectedDebugAndroidTest
```
