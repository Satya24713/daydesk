@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "MODE=release"
if /I "%~1"=="--debug" set "MODE=debug"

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

if /I "%MODE%"=="debug" (
  set "TASK=:app:assembleDebug"
  set "APK=android\app\build\outputs\apk\debug\app-debug.apk"
  set "PKG=dev.satya.secondbrain.debug"
) else (
  set "TASK=:app:assembleRelease"
  set "APK=android\app\build\outputs\apk\release\app-release.apk"
  set "PKG=dev.satya.secondbrain"
)

echo [3/4] Building %MODE% APK...
pushd android
call "%GRADLE_BIN%" %TASK%
set "ERR=%ERRORLEVEL%"
popd
if not "%ERR%"=="0" goto :fail

echo [4/4] Installing %APK% on connected device...
adb install -r "%APK%"
if errorlevel 1 goto :fail

echo Launching %PKG%...
adb shell monkey -p %PKG% -c android.intent.category.LAUNCHER 1 >nul 2>&1

set "SKIP_AUDIT=0"
if /I "%~1"=="--no-audit" set "SKIP_AUDIT=1"
if /I "%~2"=="--no-audit" set "SKIP_AUDIT=1"

if "%SKIP_AUDIT%"=="0" (
  if exist "%~dp0scripts\perf_audit.py" (
    echo.
    echo [5/5] Running perf audit and comparing with previous build...
    timeout /t 2 /nobreak >nul
    python "%~dp0scripts\perf_audit.py" --pkg %PKG%
  )
)

echo.
echo [OK] Done! Updated app installed, launched, and audited.
pause
exit /b 0

:fail
echo.
echo [FAILED] Build or install stopped with an error.
pause
exit /b 1
