package dev.satya.secondbrain;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;

import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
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
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import java.util.ArrayList;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private FrameLayout rootLayout;
    private View navBarScrimView;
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
    private VoiceController voiceController;
    private boolean pendingVoiceStart = false;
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

        dbHelper = DatabaseHelper.getInstance(getApplicationContext());
        voiceController = new VoiceController(getApplicationContext());

        rootLayout = new FrameLayout(this);
        String savedUiTheme = getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE)
                .getString("ui_theme", "light");

        webView = new WebView(this);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        navBarScrimView = new View(this);
        FrameLayout.LayoutParams scrimParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                Gravity.BOTTOM
        );
        rootLayout.addView(navBarScrimView, scrimParams);

        applySystemBarsTheme("dark".equals(savedUiTheme) ? "dark" : "light");

        ViewCompat.setOnApplyWindowInsetsListener(rootLayout, (v, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottomInset = Math.max(sysBars.bottom, ime.bottom);
            FrameLayout.LayoutParams webParams = (FrameLayout.LayoutParams) webView.getLayoutParams();
            if (webParams.leftMargin != sysBars.left
                    || webParams.topMargin != sysBars.top
                    || webParams.rightMargin != sysBars.right
                    || webParams.bottomMargin != bottomInset) {
                webParams.setMargins(sysBars.left, sysBars.top, sysBars.right, bottomInset);
                webView.setLayoutParams(webParams);
            }
            int scrimHeight = ime.bottom > 0 ? 0 : sysBars.bottom;
            FrameLayout.LayoutParams bottomParams = (FrameLayout.LayoutParams) navBarScrimView.getLayoutParams();
            if (bottomParams.height != scrimHeight) {
                bottomParams.height = scrimHeight;
                navBarScrimView.setLayoutParams(bottomParams);
            }
            return WindowInsetsCompat.CONSUMED;
        });

        setContentView(rootLayout);
        ViewCompat.requestApplyInsets(rootLayout);
        enableHighRefreshRate();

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

    private void enableHighRefreshRate() {
        try {
            Window window = getWindow();
            if (window == null) return;
            Display display = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? getDisplay()
                    : getWindowManager().getDefaultDisplay();
            if (display == null) return;
            Display.Mode current = display.getMode();
            Display.Mode[] modes = display.getSupportedModes();
            if (current == null || modes == null || modes.length == 0) return;
            Display.Mode best = current;
            for (Display.Mode mode : modes) {
                if (mode.getPhysicalWidth() == current.getPhysicalWidth()
                        && mode.getPhysicalHeight() == current.getPhysicalHeight()
                        && mode.getRefreshRate() > best.getRefreshRate()) {
                    best = mode;
                }
            }
            WindowManager.LayoutParams lp = window.getAttributes();
            if (best.getModeId() != lp.preferredDisplayModeId) {
                lp.preferredDisplayModeId = best.getModeId();
                window.setAttributes(lp);
            }
        } catch (Exception ignored) { }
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
        if (voiceController != null && voiceController.isRecording()) {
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
            if (voiceController == null) {
                voiceController = new VoiceController(getApplicationContext());
            }
            voiceController.start(bridge);
        });
    }

    public void finishVoiceInput() {
        runOnUiThread(() -> {
            pendingVoiceStart = false;
            if (voiceController != null) {
                voiceController.finishAndTranscribe(bridge);
            } else if (bridge != null) {
                bridge.emitVoiceEvent("ended", "");
            }
        });
    }

    public void stopVoiceInput() {
        runOnUiThread(() -> {
            pendingVoiceStart = false;
            if (voiceController != null) {
                voiceController.cancel(bridge);
            } else if (bridge != null) {
                bridge.emitVoiceEvent("cancelled", "");
            }
        });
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

    private void restoreBackupZip(Uri sourceUri) throws Exception { BackupZipHelper.restoreBackupZip(this, dbHelper, bridge, sourceUri); }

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

    private void writeBackupZip(Uri targetUri) throws Exception { BackupZipHelper.writeBackupZip(this, dbHelper, bridge, targetUri); }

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

    @SuppressWarnings("deprecation")
    public void applySystemBarsTheme(String resolvedMode) {
        boolean isDark = "dark".equals(resolvedMode);
        int statusBarColor = Color.parseColor(isDark ? "#14100D" : "#EFE6D8");
        int navBarColor = Color.parseColor(isDark ? "#221B16" : "#FFFDF8");
        int bgColor = Color.parseColor(isDark ? "#14100D" : "#EFE6D8");

        Window window = getWindow();
        if (window != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                window.setStatusBarColor(statusBarColor);
                window.setNavigationBarColor(navBarColor);
            }
            WindowInsetsControllerCompat controller =
                    new WindowInsetsControllerCompat(window, window.getDecorView());
            controller.setAppearanceLightStatusBars(!isDark);
            controller.setAppearanceLightNavigationBars(!isDark);
        }
        if (rootLayout != null) {
            rootLayout.setBackgroundColor(bgColor);
        }
        if (webView != null) {
            webView.setBackgroundColor(bgColor);
        }
        if (navBarScrimView != null) {
            navBarScrimView.setBackgroundColor(navBarColor);
        }
    }

    @Override
    protected void onDestroy() {
        if (fileCallback != null) {
            try { fileCallback.onReceiveValue(null); } catch (Exception ignored) { }
            fileCallback = null;
        }
        if (voiceController != null) {
            try { voiceController.close(); } catch (Exception ignored) { }
            voiceController = null;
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
