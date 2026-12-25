package dev.satya.secondbrain;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.WebViewAssetLoader;
import java.util.ArrayList;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private DatabaseHelper dbHelper;
    private AndroidBridge bridge;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingExportFilename;
    private String pendingExportContent;
    private final ExecutorService exportExecutor = Executors.newSingleThreadExecutor();
    private static final int PICK_MEMORY = 501;
    private static final int EXPORT_MEMORY = 502;
    private static final int EXPORT_BACKUP = 503;
    private static final int IMPORT_BACKUP = 504;
    private static final int REQUEST_RECORD_AUDIO = 505;
    private static final int REQUEST_POST_NOTIFICATIONS = 506;
    public static volatile boolean isAppInForeground = false;
    private SpeechRecognizer speechRecognizer;
    private boolean pendingVoiceStart = false;
    private boolean voiceActive = false;
    private int voiceConsecutiveErrors = 0;
    private static final int MAX_CONSECUTIVE_VOICE_ERRORS = 3;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable voiceRestartRunnable;
    private Intent voiceRecognizerIntent;
    private long lastVoiceRmsAt = 0L;
    private static final String STATE_PENDING_EXPORT_FILENAME = "pending_export_filename";
    private static final String STATE_PENDING_EXPORT_CONTENT = "pending_export_content";

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (savedInstanceState != null) {
            pendingExportFilename = savedInstanceState.getString(STATE_PENDING_EXPORT_FILENAME);
            pendingExportContent = savedInstanceState.getString(STATE_PENDING_EXPORT_CONTENT);
        }

        // Light status bar
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
            window.setStatusBarColor(Color.parseColor("#FCFCFD"));
        }

        dbHelper = DatabaseHelper.getInstance(getApplicationContext());

        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        root.setBackgroundColor(Color.parseColor("#FCFCFD"));

        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .addPathHandler("/res/", new WebViewAssetLoader.ResourcesPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return request == null ? null : assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (bridge != null) bridge.onWebViewReloaded();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request != null ? request.getUrl() : null;
                if (uri != null
                        && "https".equalsIgnoreCase(uri.getScheme())
                        && "appassets.androidplatform.net".equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                // External links (e.g. AI studio key): only open http(s) links outside the WebView.
                if (uri != null && ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(intent);
                    } catch (Exception ignored) { }
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                return openWebFileChooser(callback, params);
            }
        });

        bridge = new AndroidBridge(this, dbHelper, webView);
        webView.addJavascriptInterface(bridge, "AndroidBridge");
        handleShareIntent(getIntent());
        handleWidgetIntent(getIntent());

        // Back button support
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private long lastBackProgressAt = 0L;

            @Override
            public void handleOnBackProgressed(@NonNull BackEventCompat backEvent) {
                if (webView == null) return;
                long now = SystemClock.elapsedRealtime();
                if (now - lastBackProgressAt < 8L) return;
                lastBackProgressAt = now;
                webView.evaluateJavascript(
                        "window.__daydeskBackProgress && window.__daydeskBackProgress("
                                + backEvent.getProgress() + "," + backEvent.getSwipeEdge() + ")",
                        null
                );
            }

            @Override
            public void handleOnBackCancelled() {
                lastBackProgressAt = 0L;
                if (webView == null) return;
                webView.evaluateJavascript(
                        "window.__daydeskBackCancel && window.__daydeskBackCancel()",
                        null
                );
            }

            @Override
            public void handleOnBackPressed() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "(window.__daydeskHandleBack && window.__daydeskHandleBack()) ? '1' : '0'",
                            value -> {
                                if (isFinishing() || isDestroyed() || webView == null) return;
                                String normalized = value == null ? "" : value.replace("\"", "").trim();
                                if (!"1".equals(normalized)) {
                                    if (webView.canGoBack()) {
                                        webView.goBack();
                                    } else {
                                        finish();
                                    }
                                }
                            }
                    );
                    return;
                }
                finish();
            }
        });

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
        exportExecutor.execute(() -> AlarmScheduler.rescheduleAll(getApplicationContext()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
        handleWidgetIntent(intent);
    }

    private void handleWidgetIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION);
        if (action == null || action.trim().isEmpty()) return;
        intent.removeExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION);
        if (bridge != null) {
            bridge.handleWidgetAction(action);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        isAppInForeground = true;
        WidgetUpdater.setMutationListener(() -> runOnUiThread(() -> {
            if (isAppInForeground && !isFinishing() && !isDestroyed() && bridge != null) {
                bridge.emitRefreshEvent();
            }
        }));
        if (bridge != null) {
            bridge.onAppResumed();
            if (WidgetUpdater.consumeMutated(this)) {
                bridge.emitRefreshEvent();
            }
        }
    }

    @Override
    protected void onPause() {
        isAppInForeground = false;
        WidgetUpdater.setMutationListener(null);
        if (voiceActive) {
            stopVoiceInput();
        }
        if (!exportExecutor.isShutdown()) {
            final Context appCtx = getApplicationContext();
            exportExecutor.execute(() -> WidgetUpdater.refreshAll(appCtx));
        }
        super.onPause();
    }

    public void requestNotificationPermissionIfNeeded() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
            if (NotificationHelper.hasPermission(this)) return;
            boolean alreadyRequested = NotificationHelper.wasPermissionRequested(this);
            boolean shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                    this, Manifest.permission.POST_NOTIFICATIONS);
            if (!alreadyRequested || shouldShowRationale) {
                NotificationHelper.markPermissionRequested(this);
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQUEST_POST_NOTIFICATIONS
                );
            } else {
                try {
                    Intent settingsIntent = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                    settingsIntent.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                    startActivity(settingsIntent);
                } catch (Exception ignored) {
                    try {
                        Intent appIntent = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        appIntent.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(appIntent);
                    } catch (Exception ignored2) { }
                }
            }
        });
    }

    private void handleShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return;
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        StringBuilder combined = new StringBuilder();
        if (subject != null && !subject.trim().isEmpty()) {
            combined.append(subject.trim());
        }
        if (text != null && !text.trim().isEmpty()) {
            if (combined.length() > 0) combined.append("\n\n");
            combined.append(text.trim());
        }
        String shared = combined.toString();
        if (!shared.isEmpty() && bridge != null) {
            bridge.handleIncomingShare(shared);
        }
        intent.setAction(Intent.ACTION_MAIN);
    }

    private void cancelVoiceRestart() {
        if (voiceRestartRunnable != null) {
            mainHandler.removeCallbacks(voiceRestartRunnable);
            voiceRestartRunnable = null;
        }
    }

    private void scheduleVoiceRestart(long delayMs) {
        cancelVoiceRestart();
        voiceRestartRunnable = () -> {
            if (!voiceActive || isFinishing() || isDestroyed()
                    || speechRecognizer == null || voiceRecognizerIntent == null) {
                return;
            }
            try {
                speechRecognizer.cancel();
                speechRecognizer.startListening(voiceRecognizerIntent);
            } catch (Exception ignored) { }
        };
        mainHandler.postDelayed(voiceRestartRunnable, delayMs);
    }

    public void startVoiceInput() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                pendingVoiceStart = true;
                if (bridge != null) bridge.emitVoiceEvent("permission_needed", "");
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        REQUEST_RECORD_AUDIO
                );
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                if (bridge != null) bridge.emitVoiceEvent("error", "Speech recognition is not available on this device.");
                return;
            }
            voiceActive = true;
            voiceConsecutiveErrors = 0;
            cancelVoiceRestart();
            if (speechRecognizer == null) {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        lastVoiceRmsAt = 0L;
                        if (bridge != null) bridge.emitVoiceEvent("listening", "");
                    }
                    @Override
                    public void onBeginningOfSpeech() { }
                    @Override
                    public void onRmsChanged(float rmsdB) {
                        long now = SystemClock.elapsedRealtime();
                        if (now - lastVoiceRmsAt < 60L) return;
                        lastVoiceRmsAt = now;
                        float level = Math.max(0f, Math.min(1f, (rmsdB + 2f) / 12f));
                        if (bridge != null) bridge.emitVoiceRms(level);
                    }
                    @Override
                    public void onBufferReceived(byte[] buffer) { }
                    @Override
                    public void onEndOfSpeech() {
                        if (!voiceActive && bridge != null) bridge.emitVoiceEvent("ended", "");
                    }
                    @Override
                    public void onError(int error) {
                        if (!voiceActive) return;
                        if (error == SpeechRecognizer.ERROR_NO_MATCH
                                || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                            scheduleVoiceRestart(180L);
                            return;
                        }
                        if (error == SpeechRecognizer.ERROR_AUDIO
                                || error == SpeechRecognizer.ERROR_NETWORK
                                || error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                            voiceActive = false;
                            voiceConsecutiveErrors = 0;
                            cancelVoiceRestart();
                            String msg = error == SpeechRecognizer.ERROR_AUDIO
                                    ? "Audio recording error."
                                    : error == SpeechRecognizer.ERROR_NETWORK
                                    ? "Network error during voice input."
                                    : "Microphone permission denied.";
                            if (bridge != null) bridge.emitVoiceEvent("error", msg);
                            return;
                        }
                        voiceConsecutiveErrors++;
                        if (voiceConsecutiveErrors >= MAX_CONSECUTIVE_VOICE_ERRORS) {
                            voiceActive = false;
                            voiceConsecutiveErrors = 0;
                            cancelVoiceRestart();
                            if (bridge != null) bridge.emitVoiceEvent("error", "Voice input stopped. Try again.");
                            return;
                        }
                        scheduleVoiceRestart(180L);
                    }
                    @Override
                    public void onResults(Bundle results) {
                        voiceConsecutiveErrors = 0;
                        String text = extractTopTranscript(results);
                        if (voiceActive) {
                            if (!text.isEmpty() && bridge != null) bridge.emitVoiceEvent("segment", text);
                            scheduleVoiceRestart(120L);
                        } else {
                            if (bridge != null) bridge.emitVoiceEvent("final", text);
                        }
                    }
                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (!voiceActive) return;
                        voiceConsecutiveErrors = 0;
                        String text = extractTopTranscript(partialResults);
                        if (!text.isEmpty() && bridge != null) bridge.emitVoiceEvent("partial", text);
                    }
                    @Override
                    public void onEvent(int eventType, Bundle params) { }
                });
            }
            voiceRecognizerIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag());
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 5000L);
            voiceRecognizerIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 4000L);
            try {
                speechRecognizer.cancel();
                speechRecognizer.startListening(voiceRecognizerIntent);
                if (bridge != null) bridge.emitVoiceEvent("listening", "");
            } catch (Exception e) {
                voiceActive = false;
                cancelVoiceRestart();
                if (bridge != null) bridge.emitVoiceEvent("error", "Could not start voice input.");
            }
        });
    }

    public void stopVoiceInput() {
        runOnUiThread(() -> {
            pendingVoiceStart = false;
            voiceActive = false;
            voiceConsecutiveErrors = 0;
            cancelVoiceRestart();
            lastVoiceRmsAt = 0L;
            if (speechRecognizer != null) {
                try { speechRecognizer.stopListening(); } catch (Exception ignored) { }
                try { speechRecognizer.cancel(); } catch (Exception ignored) { }
            }
            if (bridge != null) bridge.emitVoiceEvent("cancelled", "");
        });
    }

    private static String extractTopTranscript(Bundle bundle) {
        if (bundle == null) return "";
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
            return matches.get(0).trim();
        }
        return "";
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_RECORD_AUDIO) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            boolean shouldStart = pendingVoiceStart;
            pendingVoiceStart = false;
            if (granted && shouldStart) {
                startVoiceInput();
            } else if (!granted && bridge != null) {
                bridge.emitVoiceEvent("error", "Microphone permission denied.");
            }
        } else if (requestCode == REQUEST_POST_NOTIFICATIONS) {
            if (bridge != null && !isFinishing() && !isDestroyed()) {
                bridge.emitWindowEvent("daydesk:notification-permission-result");
            }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (pendingExportFilename != null) {
            outState.putString(STATE_PENDING_EXPORT_FILENAME, pendingExportFilename);
        }
        if (pendingExportContent != null) {
            outState.putString(STATE_PENDING_EXPORT_CONTENT, pendingExportContent);
        }
    }

    public void exportMemoryFile(String filename, String content) {
        if (filename == null
                || filename.length() > 120
                || !filename.matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")
                || content == null
                || content.length() > 20000) {
            runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Could not export memory file.", Toast.LENGTH_SHORT).show());
            return;
        }
        runOnUiThread(() -> {
            pendingExportFilename = filename;
            pendingExportContent = content;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("text/markdown");
            intent.putExtra(Intent.EXTRA_TITLE, filename);
            try { startActivityForResult(intent, EXPORT_MEMORY); }
            catch (Exception e) {
                pendingExportFilename = null;
                pendingExportContent = null;
                Toast.makeText(getApplicationContext(), "Could not open file picker", Toast.LENGTH_SHORT).show();
            }
        });
    }

    public void exportBackupFile() {
        runOnUiThread(() -> {
            SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            fmt.setTimeZone(TimeZone.getDefault());
            String filename = "daydesk-backup-" + fmt.format(new Date()) + ".zip";
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/zip");
            intent.putExtra(Intent.EXTRA_TITLE, filename);
            try { startActivityForResult(intent, EXPORT_BACKUP); }
            catch (Exception e) {
                Toast.makeText(getApplicationContext(), "Could not open file picker", Toast.LENGTH_SHORT).show();
            }
        });
    }

    public void importBackupFile() {
        runOnUiThread(() -> {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/zip");
            try { startActivityForResult(intent, IMPORT_BACKUP); }
            catch (Exception e) {
                Toast.makeText(getApplicationContext(), "Could not open file picker", Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void extractDbFromBackupZip(Uri sourceUri, String dbName, File tempDb) throws IOException {
        boolean foundDb = false;
        try (InputStream rawIn = getContentResolver().openInputStream(sourceUri)) {
            if (rawIn == null) throw new IOException("No input stream");
            try (ZipInputStream zis = new ZipInputStream(rawIn)) {
                ZipEntry entry;
                final long maxBackupBytes = 256L * 1024L * 1024L;
                while ((entry = zis.getNextEntry()) != null) {
                    if (entry.getName().equals(dbName)) {
                        try (FileOutputStream fos = new FileOutputStream(tempDb)) {
                            byte[] buffer = new byte[8192];
                            long totalRead = 0L;
                            int read;
                            while ((read = zis.read(buffer)) != -1) {
                                totalRead += read;
                                if (totalRead > maxBackupBytes) {
                                    throw new IOException("Backup database exceeds maximum safe size");
                                }
                                fos.write(buffer, 0, read);
                            }
                        }
                        foundDb = true;
                        break;
                    }
                    zis.closeEntry();
                }
            }
        }
        if (!foundDb || tempDb.length() < 16) {
            throw new IOException("Backup zip does not contain " + dbName);
        }
    }

    private static void validateRestoredSqlite(File tempDb) throws IOException {
        byte[] header = new byte[16];
        try (FileInputStream check = new FileInputStream(tempDb)) {
            if (check.read(header) != 16) throw new IOException("Invalid SQLite file");
        }
        if (!"SQLite format 3\0".equals(new String(header, StandardCharsets.US_ASCII))) {
            throw new IOException("Invalid SQLite header");
        }
        SQLiteDatabase checkDb = SQLiteDatabase.openDatabase(
                tempDb.getPath(), null, SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.NO_LOCALIZED_COLLATORS);
        try {
            int backupVersion = checkDb.getVersion();
            if (backupVersion > DatabaseHelper.DATABASE_VERSION) {
                throw new IOException("Backup is from a newer app version");
            }
            try (Cursor c = checkDb.rawQuery("PRAGMA quick_check", null)) {
                if (!c.moveToFirst() || !"ok".equalsIgnoreCase(c.getString(0))) {
                    throw new IOException("Backup integrity check failed");
                }
            }
            String[] requiredTables = backupVersion >= 9
                    ? new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories", "automations", "task_tracker_links"}
                    : backupVersion >= 7
                        ? new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories", "automations"}
                        : new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories"};
            for (String table : requiredTables) {
                try (Cursor tc = checkDb.rawQuery(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=? LIMIT 1",
                        new String[]{table})) {
                    if (!tc.moveToFirst()) {
                        throw new IOException("Backup is missing required table: " + table);
                    }
                }
            }
            try (Cursor c = checkDb.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                c.moveToFirst();
            }
        } finally {
            checkDb.close();
        }
    }

    private static void moveOrCopy(File src, File dst) throws IOException {
        if (!src.renameTo(dst)) {
            copyFile(src, dst);
            src.delete();
        }
    }

    private void swapDatabaseFiles(File dbFile, File stagedDb, File backupOld) throws Exception {
        synchronized (dbHelper) {
            try (Cursor c = dbHelper.getWritableDatabase().rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                c.moveToFirst();
            }
            dbHelper.close();
            if (backupOld.exists()) backupOld.delete();
            new File(dbFile.getPath() + "-wal").delete();
            new File(dbFile.getPath() + "-shm").delete();
            boolean movedOld = false;
            if (dbFile.exists()) {
                moveOrCopy(dbFile, backupOld);
                movedOld = true;
            }
            try {
                moveOrCopy(stagedDb, dbFile);
                dbHelper.getWritableDatabase();
                if (backupOld.exists()) backupOld.delete();
            } catch (Exception e) {
                dbHelper.close();
                new File(dbFile.getPath() + "-wal").delete();
                new File(dbFile.getPath() + "-shm").delete();
                if (dbFile.exists()) dbFile.delete();
                if (movedOld && backupOld.exists()) moveOrCopy(backupOld, dbFile);
                throw e;
            } finally {
                if (stagedDb.exists()) stagedDb.delete();
            }
        }
    }

    private void restoreBackupZip(Uri sourceUri) throws Exception {
        String dbName = dbHelper.getDatabaseName();
        File tempDb = new File(getCacheDir(), "restore-" + System.currentTimeMillis() + ".db");
        try {
            extractDbFromBackupZip(sourceUri, dbName, tempDb);
            validateRestoredSqlite(tempDb);
            if (bridge != null) bridge.cancelAiRequest();

            File dbFile = getDatabasePath(dbName);
            File dbDir = dbFile.getParentFile();
            if (dbDir != null && !dbDir.exists()) dbDir.mkdirs();
            File baseDir = dbDir != null ? dbDir : getCacheDir();
            File stagedDb = new File(baseDir, dbName + ".restore-staging");
            File backupOld = new File(baseDir, dbName + ".pre-restore");
            copyFile(tempDb, stagedDb);

            AndroidBridge.ThrowingRunnable swapTask = () -> swapDatabaseFiles(dbFile, stagedDb, backupOld);
            if (bridge != null) bridge.runSerializedDbTask(swapTask);
            else swapTask.run();
        } finally {
            if (tempDb.exists()) tempDb.delete();
            new File(tempDb.getPath() + "-wal").delete();
            new File(tempDb.getPath() + "-shm").delete();
        }
    }

    private static void copyFile(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[8192];
            int read;
            while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
            }
            out.flush();
            try {
                out.getFD().sync();
            } catch (IOException ignored) { }
        }
    }

    private boolean openWebFileChooser(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = callback;
        boolean allowMultiple = params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        boolean wantsImages = acceptsImages(params);
        Intent picker = buildFilePickerIntent(wantsImages, allowMultiple);
        try {
            startActivityForResult(picker, PICK_MEMORY);
            return true;
        } catch (Exception e) {
            if (wantsImages && tryFallbackImagePicker(allowMultiple)) return true;
            fileCallback.onReceiveValue(null);
            fileCallback = null;
            return true;
        }
    }

    private static boolean acceptsImages(WebChromeClient.FileChooserParams params) {
        if (params == null || params.getAcceptTypes() == null) return false;
        boolean sawAny = false;
        for (String raw : params.getAcceptTypes()) {
            if (raw == null) continue;
            for (String part : raw.split(",")) {
                String type = part.trim().toLowerCase(java.util.Locale.US);
                if (type.isEmpty()) continue;
                sawAny = true;
                if (!type.startsWith("image/")) {
                    return false;
                }
            }
        }
        return sawAny;
    }

    private static Intent buildFilePickerIntent(boolean wantsImages, boolean allowMultiple) {
        if (wantsImages && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent picker = new Intent(MediaStore.ACTION_PICK_IMAGES);
            picker.setType("image/*");
            if (allowMultiple) picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 4);
            return picker;
        }
        Intent picker = new Intent(wantsImages ? Intent.ACTION_GET_CONTENT : Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType(wantsImages ? "image/*" : "*/*");
        if (allowMultiple) picker.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return picker;
    }

    private boolean tryFallbackImagePicker(boolean allowMultiple) {
        Intent fallback = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        fallback.addCategory(Intent.CATEGORY_OPENABLE);
        fallback.setType("image/*");
        if (allowMultiple) fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(fallback, PICK_MEMORY);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static int optArrayLen(JSONObject obj, String key) {
        JSONArray arr = obj.optJSONArray(key);
        return arr != null ? arr.length() : 0;
    }

    private static JSONObject buildBackupManifest(JSONObject workspace) throws Exception {
        JSONObject manifest = new JSONObject();
        manifest.put("app", "Daydesk");
        manifest.put("format_version", 1);
        SimpleDateFormat exportedFmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        exportedFmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        manifest.put("exported_at", exportedFmt.format(new Date()));
        manifest.put("includes_api_key", false);
        JSONObject counts = new JSONObject();
        counts.put("tasks", optArrayLen(workspace, "tasks"));
        counts.put("journal", optArrayLen(workspace, "journal"));
        counts.put("messages", optArrayLen(workspace, "messages"));
        counts.put("metrics", optArrayLen(workspace, "metrics"));
        counts.put("metric_entries", optArrayLen(workspace, "metricEntries"));
        counts.put("memories", optArrayLen(workspace, "memories"));
        manifest.put("counts", counts);
        return manifest;
    }

    private void collectBackupMemories(JSONObject workspace, ArrayList<String[]> memoryEntries) throws Exception {
        JSONArray memories = workspace.optJSONArray("memories");
        if (memories == null) return;
        for (int i = 0; i < memories.length(); i++) {
            JSONObject meta = memories.optJSONObject(i);
            if (meta == null) continue;
            String id = meta.optString("id", "");
            String name = meta.optString("filename", id + ".md");
            if (id.isEmpty() || name.contains("..") || name.contains("/")) continue;
            JSONObject full = dbHelper.getMemory(id);
            memoryEntries.add(new String[]{name, full.optString("content", "")});
        }
    }

    private void writeBackupZip(Uri targetUri) throws Exception {
        final String dbName = dbHelper.getDatabaseName();
        final File snapshotDb = new File(getCacheDir(), "backup-snap-" + System.currentTimeMillis() + ".db");
        final JSONObject[] workspaceHolder = new JSONObject[1];
        final ArrayList<String[]> memoryEntries = new ArrayList<>();
        try {
            AndroidBridge.ThrowingRunnable snapshotTask = () -> {
                synchronized (dbHelper) {
                    try (Cursor c = dbHelper.getWritableDatabase().rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                        c.moveToFirst();
                    }
                    File dbFile = getDatabasePath(dbName);
                    if (dbFile == null || !dbFile.exists()) {
                        throw new IOException("Database file not found");
                    }
                    JSONObject workspace = dbHelper.getWorkspaceData(false);
                    workspaceHolder[0] = workspace;
                    collectBackupMemories(workspace, memoryEntries);
                    copyFile(dbFile, snapshotDb);
                }
            };
            if (bridge != null) bridge.runSerializedDbTask(snapshotTask);
            else snapshotTask.run();

            JSONObject manifest = buildBackupManifest(workspaceHolder[0]);
            try (OutputStream rawOut = getContentResolver().openOutputStream(targetUri)) {
                if (rawOut == null) throw new IOException("No output stream");
                try (ZipOutputStream zos = new ZipOutputStream(rawOut)) {
                    zos.putNextEntry(new ZipEntry("manifest.json"));
                    zos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                    zos.closeEntry();

                    zos.putNextEntry(new ZipEntry(dbName));
                    try (FileInputStream fis = new FileInputStream(snapshotDb)) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = fis.read(buffer)) != -1) {
                            zos.write(buffer, 0, read);
                        }
                    }
                    zos.closeEntry();

                    JSONObject exportedProfile = workspaceHolder[0] != null ? workspaceHolder[0].optJSONObject("profile") : null;
                    String profileMd = exportedProfile != null ? exportedProfile.optString("profile_md", "") : "";
                    if (!profileMd.isEmpty()) {
                        zos.putNextEntry(new ZipEntry("Profile.md"));
                        zos.write(profileMd.getBytes(StandardCharsets.UTF_8));
                        zos.closeEntry();
                    }

                    for (String[] entry : memoryEntries) {
                        zos.putNextEntry(new ZipEntry("memories/" + entry[0]));
                        zos.write(entry[1].getBytes(StandardCharsets.UTF_8));
                        zos.closeEntry();
                    }
                }
            }
        } finally {
            if (snapshotDb.exists()) snapshotDb.delete();
        }
    }

    private static Uri[] extractPickedUris(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null) return null;
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            java.util.List<Uri> uris = new ArrayList<>(clip.getItemCount());
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
            return uris.isEmpty() ? null : uris.toArray(new Uri[0]);
        }
        return data.getData() != null ? new Uri[]{ data.getData() } : null;
    }

    private void handleExportMemoryResult(int resultCode, Intent data) {
        String content = pendingExportContent;
        pendingExportFilename = null;
        pendingExportContent = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || content == null) return;
        final Uri targetUri = data.getData();
        if (exportExecutor.isShutdown()) return;
        exportExecutor.execute(() -> {
            try (OutputStream output = getContentResolver().openOutputStream(targetUri)) {
                if (output == null) throw new IOException("No output");
                output.write(content.getBytes(StandardCharsets.UTF_8));
                runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Memory file saved", Toast.LENGTH_SHORT).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Could not save memory file", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void handleExportBackupResult(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null || data.getData() == null || exportExecutor.isShutdown()) return;
        final Uri targetUri = data.getData();
        exportExecutor.execute(() -> {
            try {
                writeBackupZip(targetUri);
                runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Backup saved", Toast.LENGTH_SHORT).show());
            } catch (Exception e) {
                android.util.Log.e("DaydeskBackup", "Backup export failed", e);
                runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Could not save backup", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void handleImportBackupResult(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null || data.getData() == null || exportExecutor.isShutdown()) return;
        final Uri sourceUri = data.getData();
        exportExecutor.execute(() -> {
            try {
                restoreBackupZip(sourceUri);
                AlarmScheduler.rescheduleAll(getApplicationContext());
                WidgetUpdater.refreshAll(this);
                runOnUiThread(() -> {
                    Toast.makeText(getApplicationContext(), "Backup restored", Toast.LENGTH_SHORT).show();
                    if (webView != null) webView.reload();
                });
            } catch (Exception e) {
                android.util.Log.e("DaydeskBackup", "Backup restore failed", e);
                runOnUiThread(() -> Toast.makeText(getApplicationContext(), "Could not restore backup", Toast.LENGTH_SHORT).show());
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_MEMORY && fileCallback != null) {
            fileCallback.onReceiveValue(extractPickedUris(resultCode, data));
            fileCallback = null;
        } else if (requestCode == EXPORT_MEMORY) {
            handleExportMemoryResult(resultCode, data);
        } else if (requestCode == EXPORT_BACKUP) {
            handleExportBackupResult(resultCode, data);
        } else if (requestCode == IMPORT_BACKUP) {
            handleImportBackupResult(resultCode, data);
        }
    }

    @Override
    protected void onDestroy() {
        voiceActive = false;
        cancelVoiceRestart();
        if (fileCallback != null) {
            try { fileCallback.onReceiveValue(null); } catch (Exception ignored) { }
            fileCallback = null;
        }
        if (speechRecognizer != null) {
            try { speechRecognizer.destroy(); } catch (Exception ignored) { }
            speechRecognizer = null;
        }
        exportExecutor.shutdownNow();
        if (bridge != null) {
            bridge.close();
            bridge = null;
        }
        if (webView != null) {
            try {
                webView.removeJavascriptInterface("AndroidBridge");
                webView.stopLoading();
                webView.setWebChromeClient(null);
                webView.setWebViewClient(new WebViewClient());
                if (webView.getParent() instanceof ViewGroup) {
                    ((ViewGroup) webView.getParent()).removeView(webView);
                }
                webView.destroy();
            } catch (Exception ignored) { }
            webView = null;
        }
        super.onDestroy();
    }
}
