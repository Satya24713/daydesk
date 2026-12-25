@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "MODE=both"
set "SKIP_AUDIT=0"
for %%A in (%*) do (
  if /I "%%~A"=="--debug" set "MODE=debug"
  if /I "%%~A"=="--release" set "MODE=release"
  if /I "%%~A"=="--both" set "MODE=both"
  if /I "%%~A"=="--no-audit" set "SKIP_AUDIT=1"
)

if "%JAVA_HOME%"=="" (
  if exist "C:\Program Files\Android\Android Studio\jbr" (
    set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
  )
)

set "GRADLE_BIN="
if exist "%~dp0android\gradlew.bat" (
  set "GRADLE_BIN=%~dp0android\gradlew.bat"
) else if exist "%USERPROFILE%\.gradle\wrapper\dists\gradle-8.14.3-all\10utluxaxniiv4wxiphsi49nj\gradle-8.14.3\bin\gradle.bat" (
  set "GRADLE_BIN=%USERPROFILE%\.gradle\wrapper\dists\gradle-8.14.3-all\10utluxaxniiv4wxiphsi49nj\gradle-8.14.3\bin\gradle.bat"
) else (
  where gradle >nul 2>nul && set "GRADLE_BIN=gradle"
)

if "%GRADLE_BIN%"=="" (
  echo [ERROR] Could not find gradlew.bat or gradle.
  pause
  exit /b 1
)

echo [1/4] Typechecking...
call npm run typecheck
if errorlevel 1 goto :fail

echo [2/4] Building SPA...
call npm run build:spa
if errorlevel 1 goto :fail

set "RELEASE_APK=android\app\build\outputs\apk\release\app-release.apk"
set "RELEASE_PKG=dev.satya.secondbrain"
set "DEBUG_APK=android\app\build\outputs\apk\debug\app-debug.apk"
set "DEBUG_PKG=dev.satya.secondbrain.debug"

if /I "%MODE%"=="debug" (
  set "TASKS=:app:assembleDebug"
  set "AUDIT_PKG=%DEBUG_PKG%"
) else if /I "%MODE%"=="release" (
  set "TASKS=:app:assembleRelease"
  set "AUDIT_PKG=%RELEASE_PKG%"
) else (
  set "TASKS=:app:assembleRelease :app:assembleDebug"
  set "AUDIT_PKG=%RELEASE_PKG%"
)

echo [3/4] Building %MODE% APK^(s^)...
pushd android
call "%GRADLE_BIN%" %TASKS%
set "ERR=%ERRORLEVEL%"
popd
if not "%ERR%"=="0" goto :fail

echo [4/4] Installing APK^(s^) on connected device...
if /I not "%MODE%"=="debug" (
  echo   Installing signed release APK ^(%RELEASE_PKG%^)...
  adb install -r "%RELEASE_APK%"
  if errorlevel 1 goto :fail
)
if /I not "%MODE%"=="release" (
  echo   Installing debug APK ^(%DEBUG_PKG%^)...
  adb install -r "%DEBUG_APK%"
  if errorlevel 1 goto :fail
)

echo Launching %AUDIT_PKG%...
adb shell monkey -p %AUDIT_PKG% -c android.intent.category.LAUNCHER 1 >nul 2>&1



if "%SKIP_AUDIT%"=="0" (
  if exist "%~dp0scripts\perf_audit.py" (
    echo.
    echo [5/5] Running perf audit and comparing with previous build...
    timeout /t 2 /nobreak >nul
    python "%~dp0scripts\perf_audit.py" --pkg %AUDIT_PKG%
  )
)

echo.
if /I "%MODE%"=="both" (
  echo [OK] Done! Both signed release and debug APKs installed, %AUDIT_PKG% launched and audited.
) else (
  echo [OK] Done! Updated app installed, launched, and audited.
)
pause
exit /b 0

:fail
echo.
echo [FAILED] Build or install stopped with an error.
pause
exit /b 1
