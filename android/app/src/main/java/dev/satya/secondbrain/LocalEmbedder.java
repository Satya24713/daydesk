package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.EmbeddingEngine;
import com.google.ai.edge.litertlm.EmbeddingEngineConfig;
import com.google.ai.edge.litertlm.EmbeddingOptions;
import com.google.ai.edge.litertlm.EmbeddingResponse;
import com.google.ai.edge.litertlm.InputData;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Single-owner on-device EmbeddingGemma 2 wrapper backed directly by LiteRT-LM (EmbeddingEngine).
 *
 * Key invariants:
 * - Model is downloaded on demand to context.getFilesDir()/models/embeddinggemma-2-text-270m.litertlm (~165 MB).
 * - All engine creation, inference, and close() run on one dedicated background thread.
 * - Unloads automatically after 150 seconds of inactivity to release ~191 MB active RAM.
 * - Gracefully returns null whenever the model is absent or disabled so callers fall back to FTS5.
 */
final class LocalEmbedder {
    private static final String TAG = "LocalEmbedder";
    static final String MODEL_FILENAME = "embeddinggemma-2-text-270m.litertlm";
    static final String MODEL_VERSION = "embeddinggemma-2-270m-i8";
    static final String MODEL_DOWNLOAD_URL =
            "https://huggingface.co/litert-community/embeddinggemma-2-text-270m-litert-lm/resolve/main/embeddinggemma-2-text-270m.litertlm";
    private static final long IDLE_UNLOAD_MS = 150_000L;
    private static final long MIN_VALID_MODEL_BYTES = 20L * 1024L * 1024L;
    private static final String PREF_ENABLED = "local_embeddings_enabled";

    interface VectorProvider {
        boolean isAvailable();
        float[] embedDocument(String title, String text);
        float[] embedQuery(String query);
        float[] embedSimilarity(String text);
    }

    private static volatile LocalEmbedder instance;

    private final Context appContext;
    private final ExecutorService engineExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-embedder");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-embed-dl");
        t.setDaemon(true);
        return t;
    });
    private final ScheduledExecutorService idleScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "daydesk-embed-idle");
        t.setDaemon(true);
        return t;
    });

    private EmbeddingEngine embedder;
    private ScheduledFuture<?> pendingUnload;

    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelDownload = new AtomicBoolean(false);
    private volatile long downloadedBytes = 0L;
    private volatile long totalBytes = 165L * 1024L * 1024L;
    private volatile String lastError = "";
    private volatile VectorProvider testProvider;

    static LocalEmbedder getInstance(Context context) {
        LocalEmbedder local = instance;
        if (local == null) {
            synchronized (LocalEmbedder.class) {
                local = instance;
                if (local == null) {
                    local = new LocalEmbedder(context.getApplicationContext());
                    instance = local;
                }
            }
        }
        return local;
    }

    LocalEmbedder(Context appContext) {
        this.appContext = appContext;
    }

    /** Test-only constructor without Android Context. */
    LocalEmbedder(VectorProvider provider) {
        this.appContext = null;
        this.testProvider = provider;
    }

    File getModelFile() {
        if (appContext == null) return null;
        File dir = new File(appContext.getFilesDir(), "models");
        return new File(dir, MODEL_FILENAME);
    }

    boolean isModelDownloaded() {
        if (testProvider != null) return testProvider.isAvailable();
        File f = getModelFile();
        return f != null && f.isFile() && f.length() >= MIN_VALID_MODEL_BYTES;
    }

    boolean isEnabled() {
        if (testProvider != null) return testProvider.isAvailable();
        if (appContext == null) return false;
        SharedPreferences prefs = appContext.getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(PREF_ENABLED, true);
    }

    void setEnabled(boolean enabled) {
        if (appContext == null) return;
        SharedPreferences prefs = appContext.getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(PREF_ENABLED, enabled).apply();
        if (!enabled) {
            scheduleUnloadNow();
        }
    }

    boolean isReady() {
        if (testProvider != null) return testProvider.isAvailable();
        return isEnabled() && isModelDownloaded();
    }

    float[] embedDocument(String title, String text) {
        if (testProvider != null) return testProvider.embedDocument(title, text);
        if (!isReady() || text == null || text.trim().isEmpty()) return null;
        String cleanTitle = title == null ? "" : title.trim();
        String prefixed = "title: " + (cleanTitle.isEmpty() ? "none" : cleanTitle) + " | text: " + text.trim();
        return runEmbedding(prefixed);
    }

    float[] embedQuery(String query) {
        if (testProvider != null) return testProvider.embedQuery(query);
        if (!isReady() || query == null || query.trim().isEmpty()) return null;
        String prefixed = "task: search result | query: " + query.trim();
        return runEmbedding(prefixed);
    }

    float[] embedSimilarity(String text) {
        if (testProvider != null) return testProvider.embedSimilarity(text);
        if (!isReady() || text == null || text.trim().isEmpty()) return null;
        String prefixed = "task: sentence similarity | query: " + text.trim();
        return runEmbedding(prefixed);
    }

    private float[] runEmbedding(String input) {
        try {
            Future<float[]> fut = engineExecutor.submit((Callable<float[]>) () -> {
                EmbeddingEngine engine = ensureLoadedLocked();
                if (engine == null) return null;
                touchIdleTimer();
                EmbeddingOptions options = new EmbeddingOptions(Boolean.TRUE);
                EmbeddingResponse res = engine.computeEmbedding(
                        Collections.singletonList(new InputData.Text(input)),
                        options
                );
                if (res == null) return null;
                float[] raw = res.getEmbedding();
                return (raw != null && raw.length > 0) ? raw : null;
            });
            return fut.get(20, TimeUnit.SECONDS);
        } catch (Throwable t) {
            lastError = formatThrowable(t, "Embedding inference failed.");
            Log.e(TAG, "Embedding inference failed: " + lastError, t);
            return null;
        }
    }

    private EmbeddingEngine ensureLoadedLocked() {
        if (embedder != null && embedder.isInitialized()) return embedder;
        File model = getModelFile();
        if (model == null || !model.isFile() || model.length() < MIN_VALID_MODEL_BYTES) {
            return null;
        }
        cleanupOrphanedPartFile(model);
        EmbeddingEngine candidate = null;
        try {
            File cache = appContext.getCacheDir();
            String cacheDir = cache != null ? cache.getAbsolutePath() : "";
            EmbeddingEngineConfig config = new EmbeddingEngineConfig(
                    model.getAbsolutePath(),
                    new Backend.CPU(),
                    null,
                    null,
                    cacheDir,
                    null,
                    null,
                    null
            );
            candidate = new EmbeddingEngine(config);
            candidate.initialize();
            embedder = candidate;
            lastError = "";
            touchIdleTimer();
            Log.i(TAG, "Loaded EmbeddingGemma 2 from " + model.getAbsolutePath() + " (" + model.length() + " bytes)");
            return embedder;
        } catch (Throwable t) {
            if (candidate != null && candidate.isInitialized()) {
                try {
                    candidate.close();
                } catch (Throwable ignored) { }
            }
            embedder = null;
            lastError = formatThrowable(t, "Could not load EmbeddingGemma 2 model.");
            Log.e(TAG, "Failed to load EmbeddingGemma 2 model: " + lastError, t);
            return null;
        }
    }

    static String formatThrowable(Throwable t, String fallback) {
        if (t == null) return fallback;
        Throwable root = t;
        while (root.getCause() != null && root.getCause() != root) {
            if (root instanceof ExecutionException
                    || root.getMessage() == null
                    || root.getMessage().trim().isEmpty()) {
                root = root.getCause();
            } else {
                break;
            }
        }
        String msg = root.getMessage();
        String cls = root.getClass().getSimpleName();
        if (msg == null || msg.trim().isEmpty()) {
            return cls.isEmpty() ? fallback : cls + ": " + fallback;
        }
        msg = msg.trim();
        return cls.isEmpty() ? msg : cls + ": " + msg;
    }

    private void cleanupOrphanedPartFile(File target) {
        if (target == null || downloading.get()) return;
        File part = new File(target.getParentFile(), MODEL_FILENAME + ".part");
        if (part.exists()) {
            part.delete();
        }
    }

    private synchronized void touchIdleTimer() {
        if (pendingUnload != null) {
            pendingUnload.cancel(false);
        }
        pendingUnload = idleScheduler.schedule(this::scheduleUnloadNow, IDLE_UNLOAD_MS, TimeUnit.MILLISECONDS);
    }

    void scheduleUnloadNow() {
        engineExecutor.execute(() -> {
            if (embedder != null && embedder.isInitialized()) {
                try {
                    embedder.close();
                } catch (Throwable ignored) { }
                embedder = null;
            }
        });
    }

    boolean startDownload(Runnable onComplete) {
        if (appContext == null) return false;
        if (isModelDownloaded()) {
            if (onComplete != null) onComplete.run();
            return true;
        }
        if (!downloading.compareAndSet(false, true)) {
            return true;
        }
        cancelDownload.set(false);
        lastError = "";
        downloadedBytes = 0L;
        totalBytes = 165L * 1024L * 1024L;

        downloadExecutor.execute(() -> {
            File target = getModelFile();
            if (target == null) {
                downloading.set(false);
                return;
            }
            File parent = target.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            File tmp = new File(parent, MODEL_FILENAME + ".part");
            HttpURLConnection conn = null;
            try {
                URL url = new URL(MODEL_DOWNLOAD_URL);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20_000);
                conn.setReadTimeout(60_000);
                conn.setRequestProperty("User-Agent", "Daydesk-Android/2.11");
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new Exception("Download failed (HTTP " + code + ")");
                }
                long contentLen = conn.getContentLengthLong();
                if (contentLen > 0) totalBytes = contentLen;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    long sum = 0L;
                    while ((n = in.read(buf)) != -1) {
                        if (cancelDownload.get()) {
                            throw new Exception("Download canceled.");
                        }
                        out.write(buf, 0, n);
                        sum += n;
                        downloadedBytes = sum;
                    }
                    out.getFD().sync();
                }

                if (tmp.length() < MIN_VALID_MODEL_BYTES) {
                    tmp.delete();
                    throw new Exception("Downloaded model file is incomplete.");
                }
                if (target.exists()) target.delete();
                if (!tmp.renameTo(target)) {
                    throw new Exception("Could not save model file.");
                }
                lastError = "";
                setEnabled(true);
                if (onComplete != null) onComplete.run();
            } catch (Throwable t) {
                if (tmp.exists()) tmp.delete();
                lastError = formatThrowable(t, "Download failed.");
                Log.e(TAG, "Model download failed: " + lastError, t);
            } finally {
                if (!isModelDownloaded() && tmp.exists()) tmp.delete();
                if (conn != null) conn.disconnect();
                downloading.set(false);
            }
        });
        return true;
    }

    void cancelDownload() {
        cancelDownload.set(true);
    }

    boolean deleteModel() {
        cancelDownload.set(true);
        scheduleUnloadNow();
        File f = getModelFile();
        boolean deleted = f == null || !f.exists() || f.delete();
        File part = f == null ? null : new File(f.getParentFile(), MODEL_FILENAME + ".part");
        if (part != null && part.exists()) part.delete();
        downloadedBytes = 0L;
        lastError = "";
        return deleted;
    }

    JSONObject getStatusJson(DatabaseHelper dbHelper, BrainIndexer indexer) {
        JSONObject out = new JSONObject();
        try {
            boolean downloaded = isModelDownloaded();
            boolean dl = downloading.get();
            File f = getModelFile();
            long fileBytes = (f != null && f.isFile()) ? f.length() : 0L;
            long effectiveTotalBytes = (downloaded && fileBytes > 0L) ? fileBytes : totalBytes;
            int modelSizeMb = effectiveTotalBytes > 0L
                    ? (int) Math.round(effectiveTotalBytes / (1024.0 * 1024.0))
                    : 165;
            String state = dl ? "downloading" : (downloaded ? "ready" : (!lastError.isEmpty() ? "error" : "not_downloaded"));
            int pct = 0;
            if (downloaded) pct = 100;
            else if (dl && totalBytes > 0) pct = (int) Math.min(99, (downloadedBytes * 100L) / totalBytes);

            JSONObject stats = dbHelper != null ? dbHelper.getVectorIndexStats() : null;
            int indexedChunks = stats != null ? stats.optInt("chunkCount", 0) : 0;
            int indexedMemories = stats != null ? stats.optInt("indexedMemories", 0) : 0;
            int indexedJournal = stats != null ? stats.optInt("indexedJournal", 0) : 0;
            boolean indexing = indexer != null && indexer.isIndexing();
            boolean loaded = embedder != null && embedder.isInitialized();

            out.put("supported", true);
            out.put("enabled", isEnabled());
            out.put("downloaded", downloaded);
            out.put("downloading", dl);
            out.put("downloadedBytes", downloaded ? fileBytes : downloadedBytes);
            out.put("totalBytes", effectiveTotalBytes);
            out.put("downloadPercent", pct);
            out.put("modelSizeMb", modelSizeMb);
            out.put("error", lastError == null ? "" : lastError);
            out.put("indexedChunks", indexedChunks);
            out.put("indexedMemories", indexedMemories);
            out.put("indexedJournal", indexedJournal);
            out.put("indexing", indexing);
            out.put("modelLoaded", loaded);
            out.put("state", state);
            out.put("modelName", "EmbeddingGemma 2 (270M)");
            out.put("modelFilename", MODEL_FILENAME);
            out.put("dim", Int8VectorCodec.TARGET_DIM);
            out.put("quantization", "int8");
            if (indexer != null) {
                out.put("indexProcessed", indexer.getProcessedCount());
                out.put("indexTotal", indexer.getTotalCount());
            }
        } catch (Exception ignored) { }
        return out;
    }
}
