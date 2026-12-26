package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.util.Log;

import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineMoonshineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig;
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig;

import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Manages on-demand downloadable sherpa-onnx offline speech models + Silero VAD (~2 MB).
 * Supports Whisper Small/Tiny (Hindi/Hinglish + English), Moonshine Tiny (fastest English),
 * and Parakeet TDT 0.6B int8 (highest accuracy English with punctuation).
 */
final class SherpaVoiceManager implements VoiceTranscriber {
    private static final String TAG = "SherpaVoiceManager";
    private static final AtomicBoolean loggedMissingVad = new AtomicBoolean(false);
    static final String PREF_VOICE_MODE = "voice_mode"; // "auto" | "online" | "offline"
    static final String PREF_VOICE_CLEANUP = "voice_ai_cleanup";
    static final String PREF_OFFLINE_MODEL_ID = "voice_offline_model_id";
    static final String PREF_VAD_ENABLED = "voice_vad_enabled";

    static final String SILERO_VAD_URL =
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
    static final String SILERO_VAD_FILENAME = "silero_vad.onnx";
    private static final long IDLE_UNLOAD_MS = 150_000L;

    static final class OfflineModelSpec {
        final String id;
        final String name;
        final String family; // "whisper" | "moonshine" | "nemo_transducer"
        final String badge;
        final String sizeLabel;
        final long approxBytes;
        final String languages;
        final String exampleUse;
        final String downloadUrl;
        final boolean recommended;

        OfflineModelSpec(
                String id,
                String name,
                String family,
                String badge,
                String sizeLabel,
                long approxBytes,
                String languages,
                String exampleUse,
                String downloadUrl,
                boolean recommended) {
            this.id = id;
            this.name = name;
            this.family = family;
            this.badge = badge;
            this.sizeLabel = sizeLabel;
            this.approxBytes = approxBytes;
            this.languages = languages;
            this.exampleUse = exampleUse;
            this.downloadUrl = downloadUrl;
            this.recommended = recommended;
        }
    }

    static final List<OfflineModelSpec> MODEL_CATALOG = Arrays.asList(
            new OfflineModelSpec(
                    "whisper-small",
                    "Whisper Small (int8)",
                    "whisper",
                    "Recommended · Hinglish",
                    "~610 MB download",
                    639_387_718L,
                    "Hindi, Hinglish, English + 90 languages",
                    "Best balance for daily Hindi/Hinglish + English offline dictation",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-small.tar.bz2",
                    true),
            new OfflineModelSpec(
                    "whisper-tiny",
                    "Whisper Tiny (int8)",
                    "whisper",
                    "Fast · Multilingual",
                    "~111 MB download",
                    116_204_861L,
                    "Hindi, Hinglish, English + 90 languages",
                    "Lighter multilingual dictation for quick tasks & low storage",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2",
                    false),
            new OfflineModelSpec(
                    "moonshine-tiny-en",
                    "Moonshine Tiny (int8)",
                    "moonshine",
                    "Fastest · English",
                    "~103 MB download",
                    107_600_538L,
                    "English only",
                    "Snappiest instant English voice notes and short commands",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-moonshine-tiny-en-int8.tar.bz2",
                    false),
            new OfflineModelSpec(
                    "parakeet-tdt-0.6b",
                    "Parakeet TDT 0.6B (int8)",
                    "nemo_transducer",
                    "Most Accurate · English",
                    "~460 MB download",
                    482_423_982L,
                    "English only (auto-punctuation)",
                    "Long English notes & journal entries with built-in punctuation",
                    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
                    false)
    );

    private static volatile SherpaVoiceManager instance;

    private final Context appContext;
    private final ExecutorService engineExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-sherpa-stt");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-sherpa-dl");
        t.setDaemon(true);
        return t;
    });
    private final ScheduledExecutorService idleScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "daydesk-sherpa-idle");
        t.setDaemon(true);
        return t;
    });

    private OfflineRecognizer loadedRecognizer;
    private String loadedModelId;
    private Object loadedVad;
    private ScheduledFuture<?> pendingUnload;

    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelDownload = new AtomicBoolean(false);
    private volatile String downloadingModelId = "";
    private volatile long downloadedBytes = 0L;
    private volatile long totalBytes = 0L;
    private volatile String downloadPhase = ""; // "downloading" | "extracting"
    private volatile String lastError = "";

    static SherpaVoiceManager getInstance(Context context) {
        SherpaVoiceManager local = instance;
        if (local == null) {
            synchronized (SherpaVoiceManager.class) {
                local = instance;
                if (local == null) {
                    local = new SherpaVoiceManager(context.getApplicationContext());
                    instance = local;
                }
            }
        }
        return local;
    }

    private SherpaVoiceManager(Context appContext) {
        this.appContext = appContext;
    }

    static OfflineModelSpec findSpec(String modelId) {
        if (modelId == null) return null;
        for (OfflineModelSpec spec : MODEL_CATALOG) {
            if (spec.id.equals(modelId)) return spec;
        }
        return null;
    }

    File getVoiceModelsRoot() {
        return new File(appContext.getFilesDir(), "voice_models");
    }

    File getModelDir(String modelId) {
        return new File(getVoiceModelsRoot(), modelId);
    }

    File getSileroVadFile() {
        return new File(getVoiceModelsRoot(), SILERO_VAD_FILENAME);
    }

    static boolean isVadRuntimeAvailable() {
        try {
            Class.forName("com.k2fsa.sherpa.onnx.SileroVadModelConfig");
            Class.forName("com.k2fsa.sherpa.onnx.VadModelConfig");
            Class.forName("com.k2fsa.sherpa.onnx.Vad");
            return true;
        } catch (Throwable ignored) {
            if (loggedMissingVad.compareAndSet(false, true)) {
                Log.w(TAG, "Silero VAD Java wrappers are absent in lib-sherpa-onnx; using built-in RMS trimmer.");
            }
            return false;
        }
    }

    boolean isVadDownloaded() {
        File f = getSileroVadFile();
        return f.isFile() && f.length() > 500_000L;
    }

    boolean isModelDownloaded(String modelId) {
        if (modelId == null || modelId.trim().isEmpty()) return false;
        File dir = getModelDir(modelId);
        if (!dir.isDirectory()) return false;
        File tokens = findFileBySuffix(dir, "tokens.txt");
        File onnx = findFileBySuffix(dir, ".onnx");
        return tokens != null && onnx != null;
    }

    String getSelectedModelId(SharedPreferences prefs) {
        String saved = prefs.getString(PREF_OFFLINE_MODEL_ID, "");
        if (!saved.isEmpty() && findSpec(saved) != null) return saved;
        for (OfflineModelSpec spec : MODEL_CATALOG) {
            if (isModelDownloaded(spec.id)) return spec.id;
        }
        return "whisper-small";
    }

    boolean hasAnyDownloadedModel(SharedPreferences prefs) {
        String selected = getSelectedModelId(prefs);
        if (isModelDownloaded(selected)) return true;
        for (OfflineModelSpec spec : MODEL_CATALOG) {
            if (isModelDownloaded(spec.id)) return true;
        }
        return false;
    }

    /** Trims silence using Silero VAD when available; falls back to lightweight RMS trimming. */
    short[] trimSilenceWithVadOrRms(short[] pcm16k, SharedPreferences prefs) {
        if (pcm16k == null || pcm16k.length == 0) return new short[0];
        boolean vadEnabled = prefs == null || prefs.getBoolean(PREF_VAD_ENABLED, true);
        if (vadEnabled && isVadRuntimeAvailable() && isVadDownloaded()) {
            short[] vadTrimmed = tryTrimWithSileroVad(pcm16k);
            if (vadTrimmed != null && vadTrimmed.length > 0) {
                return vadTrimmed;
            }
        }
        return VoiceCaptureEngine.trimSilenceRms(pcm16k);
    }

    private short[] tryTrimWithSileroVad(short[] pcm16k) {
        try {
            Future<short[]> fut = engineExecutor.submit((Callable<short[]>) () -> {
                Object vad = ensureVadLoadedLocked();
                if (vad == null) return null;
                touchIdleTimer();
                float[] samples = new float[pcm16k.length];
                for (int i = 0; i < pcm16k.length; i++) {
                    samples[i] = pcm16k[i] / 32768.0f;
                }
                Method reset = findMethod(vad.getClass(), "reset");
                if (reset != null) reset.invoke(vad);
                Method accept = findMethod(vad.getClass(), "acceptWaveform", float[].class);
                Method flush = findMethod(vad.getClass(), "flush");
                Method empty = findMethod(vad.getClass(), "empty");
                Method front = findMethod(vad.getClass(), "front");
                Method pop = findMethod(vad.getClass(), "pop");
                if (accept == null || empty == null || front == null || pop == null) return null;

                int window = 512;
                for (int offset = 0; offset < samples.length; offset += window) {
                    int len = Math.min(window, samples.length - offset);
                    float[] chunk = new float[len];
                    System.arraycopy(samples, offset, chunk, 0, len);
                    accept.invoke(vad, (Object) chunk);
                }
                if (flush != null) flush.invoke(vad);

                List<float[]> segments = new ArrayList<>();
                int totalLen = 0;
                while (!Boolean.TRUE.equals(empty.invoke(vad))) {
                    Object seg = front.invoke(vad);
                    pop.invoke(vad);
                    if (seg != null) {
                        Method getSamples = findMethod(seg.getClass(), "getSamples");
                        if (getSamples != null) {
                            float[] segSamples = (float[]) getSamples.invoke(seg);
                            if (segSamples != null && segSamples.length > 0) {
                                segments.add(segSamples);
                                totalLen += segSamples.length;
                            }
                        }
                    }
                }
                if (totalLen == 0) return null;
                short[] out = new short[totalLen];
                int pos = 0;
                for (float[] seg : segments) {
                    for (float f : seg) {
                        int s = Math.round(f * 32767.0f);
                        if (s > 32767) s = 32767;
                        else if (s < -32768) s = -32768;
                        out[pos++] = (short) s;
                    }
                }
                return out;
            });
            return fut.get(6, TimeUnit.SECONDS);
        } catch (Throwable t) {
            Log.w(TAG, "Silero VAD trim failed, falling back to RMS: "
                    + LocalEmbedder.formatThrowable(t, "VAD error"), t);
            return null;
        }
    }

    @Override
    public String transcribe(short[] pcm16k, File encodedAudioOrNull) throws Exception {
        if (pcm16k == null || pcm16k.length == 0) return "";
        SharedPreferences prefs = appContext.getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE);
        String modelId = getSelectedModelId(prefs);
        if (!isModelDownloaded(modelId)) {
            for (OfflineModelSpec spec : MODEL_CATALOG) {
                if (isModelDownloaded(spec.id)) {
                    modelId = spec.id;
                    break;
                }
            }
        }
        if (!isModelDownloaded(modelId)) {
            throw new IllegalStateException("Download an offline voice model in Settings → Voice first.");
        }
        final String targetId = modelId;
        Future<String> fut = engineExecutor.submit(() -> {
            OfflineRecognizer recognizer = ensureRecognizerLoadedLocked(targetId);
            if (recognizer == null) {
                throw new IllegalStateException(lastError.isEmpty()
                        ? "Offline speech engine could not be initialized."
                        : lastError);
            }
            touchIdleTimer();
            float[] samples = new float[pcm16k.length];
            for (int i = 0; i < pcm16k.length; i++) {
                samples[i] = pcm16k[i] / 32768.0f;
            }
            OfflineStream stream = recognizer.createStream();
            try {
                stream.acceptWaveform(samples, VoiceCaptureEngine.SAMPLE_RATE);
                recognizer.decode(stream);
                OfflineRecognizerResult result = recognizer.getResult(stream);
                if (result == null) return "";
                String txt = result.getText();
                return txt == null ? "" : txt.trim();
            } finally {
                try {
                    stream.release();
                } catch (Throwable ignored) { }
            }
        });
        return fut.get(60, TimeUnit.SECONDS);
    }

    private OfflineRecognizer ensureRecognizerLoadedLocked(String modelId) {
        if (loadedRecognizer != null && modelId.equals(loadedModelId)) {
            return loadedRecognizer;
        }
        releaseRecognizerLocked();
        OfflineModelSpec spec = findSpec(modelId);
        if (spec == null) return null;
        File dir = getModelDir(modelId);
        File tokens = findFileBySuffix(dir, "tokens.txt");
        if (tokens == null) {
            lastError = "Offline model files incomplete. Re-download in Settings → Voice.";
            Log.e(TAG, lastError + " (dir=" + dir.getAbsolutePath() + ")");
            return null;
        }
        try {
            OfflineModelConfig modelCfg = new OfflineModelConfig();
            modelCfg.setTokens(tokens.getAbsolutePath());
            modelCfg.setNumThreads(2);
            modelCfg.setProvider("cpu");

            if ("whisper".equals(spec.family)) {
                File enc = findFileMatching(dir, "encoder", ".onnx");
                File dec = findFileMatching(dir, "decoder", ".onnx");
                if (enc == null || dec == null) throw new IllegalStateException("Missing Whisper encoder/decoder.");
                OfflineWhisperModelConfig wCfg = new OfflineWhisperModelConfig();
                wCfg.setEncoder(enc.getAbsolutePath());
                wCfg.setDecoder(dec.getAbsolutePath());
                wCfg.setLanguage("");
                wCfg.setTask("transcribe");
                modelCfg.setWhisper(wCfg);
            } else if ("moonshine".equals(spec.family)) {
                File prep = findFileMatching(dir, "preprocess", ".onnx");
                File enc = findFileMatching(dir, "encode", ".onnx");
                File uncached = findFileMatching(dir, "uncached_decode", ".onnx");
                File cached = findFileMatching(dir, "cached_decode", ".onnx");
                if (prep == null || enc == null || uncached == null || cached == null) {
                    throw new IllegalStateException("Missing Moonshine ONNX files.");
                }
                OfflineMoonshineModelConfig mCfg = new OfflineMoonshineModelConfig();
                mCfg.setPreprocessor(prep.getAbsolutePath());
                mCfg.setEncoder(enc.getAbsolutePath());
                mCfg.setUncachedDecoder(uncached.getAbsolutePath());
                mCfg.setCachedDecoder(cached.getAbsolutePath());
                modelCfg.setMoonshine(mCfg);
            } else if ("nemo_transducer".equals(spec.family)) {
                File enc = findFileMatching(dir, "encoder", ".onnx");
                File dec = findFileMatching(dir, "decoder", ".onnx");
                File join = findFileMatching(dir, "joiner", ".onnx");
                if (enc == null || dec == null || join == null) {
                    throw new IllegalStateException("Missing Parakeet transducer ONNX files.");
                }
                OfflineTransducerModelConfig tCfg = new OfflineTransducerModelConfig();
                tCfg.setEncoder(enc.getAbsolutePath());
                tCfg.setDecoder(dec.getAbsolutePath());
                tCfg.setJoiner(join.getAbsolutePath());
                modelCfg.setTransducer(tCfg);
                modelCfg.setModelType("nemo_transducer");
            }

            FeatureConfig featCfg = new FeatureConfig();
            featCfg.setSampleRate(VoiceCaptureEngine.SAMPLE_RATE);
            featCfg.setFeatureDim(80);

            OfflineRecognizerConfig recCfg = new OfflineRecognizerConfig();
            recCfg.setFeatConfig(featCfg);
            recCfg.setModelConfig(modelCfg);
            recCfg.setDecodingMethod("greedy_search");

            loadedRecognizer = new OfflineRecognizer(null, recCfg);
            loadedModelId = modelId;
            lastError = "";
            touchIdleTimer();
            Log.i(TAG, "Loaded offline voice model " + modelId + " (" + spec.family + ")");
            return loadedRecognizer;
        } catch (Throwable t) {
            lastError = LocalEmbedder.formatThrowable(t, "Could not load offline voice model.");
            Log.e(TAG, "Failed to load offline voice model " + modelId + ": " + lastError, t);
            loadedRecognizer = null;
            loadedModelId = null;
            return null;
        }
    }

    private Object ensureVadLoadedLocked() {
        if (loadedVad != null) return loadedVad;
        File vadFile = getSileroVadFile();
        if (!vadFile.isFile()) return null;
        try {
            Class<?> sileroCls = Class.forName("com.k2fsa.sherpa.onnx.SileroVadModelConfig");
            Object sileroCfg = sileroCls.getDeclaredConstructor().newInstance();
            invokeSetter(sileroCfg, "setModel", vadFile.getAbsolutePath());
            invokeSetter(sileroCfg, "setThreshold", 0.45f);
            invokeSetter(sileroCfg, "setMinSilenceDuration", 0.35f);
            invokeSetter(sileroCfg, "setMinSpeechDuration", 0.20f);
            invokeSetter(sileroCfg, "setWindowSize", 512);

            Class<?> vadCfgCls = Class.forName("com.k2fsa.sherpa.onnx.VadModelConfig");
            Object vadCfg = vadCfgCls.getDeclaredConstructor().newInstance();
            invokeSetter(vadCfg, "setSileroVadModelConfig", sileroCfg);
            invokeSetter(vadCfg, "setSampleRate", VoiceCaptureEngine.SAMPLE_RATE);
            invokeSetter(vadCfg, "setNumThreads", 1);

            Class<?> vadCls = Class.forName("com.k2fsa.sherpa.onnx.Vad");
            Constructor<?> ctor = vadCls.getDeclaredConstructor(AssetManager.class, vadCfgCls);
            loadedVad = ctor.newInstance(null, vadCfg);
            return loadedVad;
        } catch (Throwable t) {
            Log.w(TAG, "Could not load Silero VAD: "
                    + LocalEmbedder.formatThrowable(t, "VAD init failed"), t);
            loadedVad = null;
            return null;
        }
    }

    private void releaseRecognizerLocked() {
        if (loadedRecognizer != null) {
            try {
                loadedRecognizer.release();
            } catch (Throwable ignored) { }
            loadedRecognizer = null;
            loadedModelId = null;
        }
    }

    private synchronized void touchIdleTimer() {
        if (pendingUnload != null) pendingUnload.cancel(false);
        pendingUnload = idleScheduler.schedule(this::scheduleUnloadNow, IDLE_UNLOAD_MS, TimeUnit.MILLISECONDS);
    }

    void scheduleUnloadNow() {
        engineExecutor.execute(() -> {
            releaseRecognizerLocked();
            if (loadedVad != null) {
                Method release = findMethod(loadedVad.getClass(), "release");
                if (release != null) {
                    try { release.invoke(loadedVad); } catch (Throwable ignored) { }
                }
                loadedVad = null;
            }
        });
    }

    boolean startDownloadModel(String modelId, SharedPreferences prefs) {
        OfflineModelSpec spec = findSpec(modelId);
        if (spec == null) return false;
        if (!downloading.compareAndSet(false, true)) return true;

        cancelDownload.set(false);
        downloadingModelId = modelId;
        downloadedBytes = 0L;
        totalBytes = spec.approxBytes;
        downloadPhase = "downloading";
        lastError = "";

        downloadExecutor.execute(() -> {
            File root = getVoiceModelsRoot();
            if (!root.exists()) root.mkdirs();
            File archiveTmp = new File(root, modelId + ".tar.bz2.part");
            File targetDir = getModelDir(modelId);
            File extractTmp = new File(root, modelId + ".extracting");
            try {
                // Only fetch Silero VAD when the bundled sherpa-onnx AAR exposes Vad Java wrappers
                if (isVadRuntimeAvailable() && !isVadDownloaded()) {
                    downloadDirectFile(SILERO_VAD_URL, getSileroVadFile());
                }
                downloadFileWithProgress(spec.downloadUrl, archiveTmp);
                downloadPhase = "extracting";
                deleteRecursive(extractTmp);
                extractTmp.mkdirs();
                extractTarBz2(archiveTmp, extractTmp);
                archiveTmp.delete();

                deleteRecursive(targetDir);
                if (!extractTmp.renameTo(targetDir)) {
                    throw new Exception("Could not finalize offline model directory.");
                }
                if (prefs != null) {
                    prefs.edit().putString(PREF_OFFLINE_MODEL_ID, modelId).apply();
                }
                lastError = "";
            } catch (Throwable t) {
                if (archiveTmp.exists()) archiveTmp.delete();
                deleteRecursive(extractTmp);
                lastError = LocalEmbedder.formatThrowable(t, "Offline model download failed.");
                Log.e(TAG, "Offline voice model download failed (" + modelId + "): " + lastError, t);
            } finally {
                downloading.set(false);
                downloadingModelId = "";
                downloadPhase = "";
            }
        });
        return true;
    }

    void cancelDownload() {
        cancelDownload.set(true);
    }

    boolean deleteModel(String modelId) {
        if (modelId == null || modelId.trim().isEmpty()) return false;
        if (modelId.equals(downloadingModelId)) {
            cancelDownload.set(true);
        }
        if (modelId.equals(loadedModelId)) {
            scheduleUnloadNow();
        }
        deleteRecursive(getModelDir(modelId));
        return true;
    }

    private void downloadDirectFile(String urlStr, File dest) throws Exception {
        File tmp = new File(dest.getParentFile(), dest.getName() + ".part");
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(30_000);
        conn.setRequestProperty("User-Agent", "Daydesk-Android/2.11");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[32 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (cancelDownload.get()) throw new Exception("Download canceled.");
                    out.write(buf, 0, n);
                }
            }
            if (dest.exists()) dest.delete();
            tmp.renameTo(dest);
        } finally {
            if (tmp.exists()) tmp.delete();
            conn.disconnect();
        }
    }

    private void downloadFileWithProgress(String urlStr, File dest) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(20_000);
        conn.setReadTimeout(60_000);
        conn.setRequestProperty("User-Agent", "Daydesk-Android/2.11");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("Download failed (HTTP " + code + ").");
            }
            long len = conn.getContentLengthLong();
            if (len > 0) totalBytes = len;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                long sum = 0L;
                while ((n = in.read(buf)) != -1) {
                    if (cancelDownload.get()) throw new Exception("Download canceled.");
                    out.write(buf, 0, n);
                    sum += n;
                    downloadedBytes = sum;
                }
                out.getFD().sync();
            }
        } finally {
            conn.disconnect();
        }
    }

    private void extractTarBz2(File archive, File targetDir) throws Exception {
        String targetCanonical = targetDir.getCanonicalPath() + File.separator;
        try (InputStream fis = new FileInputStream(archive);
             BufferedInputStream bis = new BufferedInputStream(fis);
             BZip2CompressorInputStream bzis = new BZip2CompressorInputStream(bis);
             TarArchiveInputStream tis = new TarArchiveInputStream(bzis)) {
            TarArchiveEntry entry;
            byte[] buf = new byte[32 * 1024];
            while ((entry = tis.getNextEntry()) != null) {
                if (cancelDownload.get()) throw new Exception("Download canceled.");
                if (entry.isDirectory()) continue;
                String name = entry.getName();
                int slash = name.indexOf('/');
                String rel = slash >= 0 ? name.substring(slash + 1) : name;
                if (rel.isEmpty() || rel.contains("..")) continue;
                File outFile = new File(targetDir, rel);
                if (!outFile.getCanonicalPath().startsWith(targetCanonical)) continue;
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    int n;
                    while ((n = tis.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    JSONObject getVoiceSettingsJson(SharedPreferences prefs) {
        JSONObject out = new JSONObject();
        try {
            String groqKey = KeystoreHelper.getGroqKey(prefs);
            boolean hasGroq = groqKey != null && !groqKey.isEmpty();
            String mode = prefs.getString(PREF_VOICE_MODE, "auto");
            if (!"online".equals(mode) && !"offline".equals(mode)) mode = "auto";
            boolean cleanup = prefs.getBoolean(PREF_VOICE_CLEANUP, true);
            boolean vadEnabled = prefs.getBoolean(PREF_VAD_ENABLED, true);
            String selectedId = getSelectedModelId(prefs);

            out.put("groqConfigured", hasGroq);
            out.put("mode", mode);
            out.put("aiCleanup", cleanup);
            out.put("vadEnabled", vadEnabled);
            out.put("vadDownloaded", isVadDownloaded());
            out.put("vadSupported", isVadRuntimeAvailable());
            out.put("selectedOfflineModel", selectedId);
            out.put("downloadingModelId", downloading.get() ? downloadingModelId : "");
            out.put("downloadPhase", downloading.get() ? downloadPhase : "");
            int pct = 0;
            if (downloading.get() && totalBytes > 0) {
                pct = (int) Math.min(99, (downloadedBytes * 100L) / totalBytes);
            }
            out.put("downloadPercent", pct);
            out.put("error", lastError);

            JSONArray models = new JSONArray();
            for (OfflineModelSpec spec : MODEL_CATALOG) {
                boolean downloaded = isModelDownloaded(spec.id);
                models.put(new JSONObject()
                        .put("id", spec.id)
                        .put("name", spec.name)
                        .put("family", spec.family)
                        .put("badge", spec.badge)
                        .put("sizeLabel", spec.sizeLabel)
                        .put("languages", spec.languages)
                        .put("exampleUse", spec.exampleUse)
                        .put("recommended", spec.recommended)
                        .put("downloaded", downloaded)
                        .put("selected", spec.id.equals(selectedId)));
            }
            out.put("offlineModels", models);
        } catch (Exception ignored) { }
        return out;
    }

    private static File findFileBySuffix(File dir, String suffix) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        for (File f : files) {
            if (f.isFile() && f.getName().toLowerCase(Locale.US).endsWith(suffix)) return f;
            if (f.isDirectory()) {
                File nested = findFileBySuffix(f, suffix);
                if (nested != null) return nested;
            }
        }
        return null;
    }

    private static File findFileMatching(File dir, String containsLower, String suffixLower) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        File fallback = null;
        for (File f : files) {
            if (f.isFile()) {
                String n = f.getName().toLowerCase(Locale.US);
                if (n.contains(containsLower) && n.endsWith(suffixLower)) {
                    if (n.contains("int8")) return f;
                    fallback = f;
                }
            } else if (f.isDirectory()) {
                File nested = findFileMatching(f, containsLower, suffixLower);
                if (nested != null) return nested;
            }
        }
        return fallback;
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    private static Method findMethod(Class<?> cls, String name, Class<?>... params) {
        try {
            return cls.getMethod(name, params);
        } catch (NoSuchMethodException e) {
            for (Method m : cls.getMethods()) {
                if (m.getName().equals(name) && m.getParameterCount() == params.length) {
                    return m;
                }
            }
            return null;
        }
    }

    private static void invokeSetter(Object target, String setterName, Object value) throws Exception {
        for (Method m : target.getClass().getMethods()) {
            if (m.getName().equals(setterName) && m.getParameterCount() == 1) {
                m.invoke(target, value);
                return;
            }
        }
    }
}
