#!/usr/bin/env bash
set -euo pipefail

MODE="release"
if [[ "${1:-}" == "--debug" ]]; then
  MODE="debug"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Auto-configure Android Studio JDK on Windows if JAVA_HOME is unset.
if [[ -z "${JAVA_HOME:-}" && -d "/c/Program Files/Android/Android Studio/jbr" ]]; then
  export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr"
fi

# Resolve Gradle executable: prefer wrapper, fall back to installed Gradle 8.14.3.
GRADLE_BIN=""
if [[ -x "$SCRIPT_DIR/android/gradlew" ]]; then
  GRADLE_BIN="$SCRIPT_DIR/android/gradlew"
elif [[ -f "$SCRIPT_DIR/android/gradlew.bat" ]]; then
  GRADLE_BIN="$SCRIPT_DIR/android/gradlew.bat"
elif [[ -f "/c/Users/satya/.gradle/wrapper/dists/gradle-8.14.3-all/10utluxaxniiv4wxiphsi49nj/gradle-8.14.3/bin/gradle" ]]; then
  GRADLE_BIN="/c/Users/satya/.gradle/wrapper/dists/gradle-8.14.3-all/10utluxaxniiv4wxiphsi49nj/gradle-8.14.3/bin/gradle"
elif command -v gradle >/dev/null 2>&1; then
  GRADLE_BIN="$(command -v gradle)"
else
  echo "Error: Could not find gradlew or gradle." >&2
  exit 1
fi

echo "→ Typechecking & building SPA..."
npm run typecheck
npm run build:spa

if [[ "$MODE" == "debug" ]]; then
  TASK=":app:assembleDebug"
  APK="android/app/build/outputs/apk/debug/app-debug.apk"
  PKG="dev.satya.secondbrain.debug"
else
  TASK=":app:assembleRelease"
  APK="android/app/build/outputs/apk/release/app-release.apk"
  PKG="dev.satya.secondbrain"
fi

echo "→ Building $MODE APK..."
(cd android && "$GRADLE_BIN" "$TASK")

echo "→ Installing $APK to connected device..."
adb install -r "$APK"

echo "→ Launching $PKG..."
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
echo "✓ Done."
