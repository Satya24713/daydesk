package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Replaces Android's legacy SpeechRecognizer with Daydesk's Wispr Flow-style voice pipeline:
 * - Captures 16 kHz mono PCM via AudioRecord with live RMS animation
 * - Trims silence with Silero VAD (or RMS fallback)
 * - Routes to Groq whisper-large-v3-turbo (+ optional llama-3.1-8b-instant cleanup) when online
 * - Routes or auto-falls back to sherpa-onnx offline model when offline or in Offline Mode
 */
final class VoiceController {
    private final Context appContext;
    private final VoiceCaptureEngine captureEngine = new VoiceCaptureEngine();
    private final ExecutorService transcribeExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-voice-stt");
        t.setDaemon(true);
        return t;
    });

    VoiceController(Context context) {
        this.appContext = context.getApplicationContext();
    }

    boolean isRecording() {
        return captureEngine.isRecording();
    }

    void start(AndroidBridge bridge) {
        SharedPreferences prefs = appContext.getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE);
        String mode = prefs.getString(SherpaVoiceManager.PREF_VOICE_MODE, "auto");
        String groqKey = KeystoreHelper.getGroqKey(prefs);
        boolean hasGroq = groqKey != null && !groqKey.isEmpty();
        boolean hasOffline = SherpaVoiceManager.getInstance(appContext).hasAnyDownloadedModel(prefs);

        if ("offline".equals(mode) && !hasOffline) {
            if (bridge != null) {
                bridge.emitVoiceEvent("error", "Offline Voice mode is active, but no offline model is downloaded. Download one in Settings → Voice.");
            }
            return;
        }
        if ("online".equals(mode) && !hasGroq) {
            if (bridge != null) {
                bridge.emitVoiceEvent("error", "Add your Groq API key in Settings → Voice to use online dictation.");
            }
            return;
        }
        if (!hasGroq && !hasOffline) {
            if (bridge != null) {
                bridge.emitVoiceEvent("error", "Set up Voice in Settings → Voice (add a Groq API key or download an offline model).");
            }
            return;
        }

        captureEngine.start(
                level -> {
                    if (bridge != null) bridge.emitVoiceRms(level);
                },
                () -> {
                    if (bridge != null) bridge.emitVoiceEvent("listening", "");
                },
                err -> {
                    if (bridge != null) bridge.emitVoiceEvent("error", err);
                }
        );
    }

    void finishAndTranscribe(AndroidBridge bridge) {
        if (!captureEngine.isRecording()) {
            if (bridge != null) bridge.emitVoiceEvent("ended", "");
            return;
        }
        if (bridge != null) bridge.emitVoiceEvent("processing", "");

        transcribeExecutor.execute(() -> {
            File tempAudio = null;
            try {
                short[] rawPcm = captureEngine.stopAndCollectPcm();
                if (rawPcm.length < VoiceCaptureEngine.SAMPLE_RATE / 5) {
                    if (bridge != null) bridge.emitVoiceEvent("error", "No speech detected. Hold or speak a bit longer.");
                    return;
                }
                SharedPreferences prefs = appContext.getSharedPreferences(AndroidBridge.PREFS_NAME, Context.MODE_PRIVATE);
                SherpaVoiceManager sherpa = SherpaVoiceManager.getInstance(appContext);
                short[] trimmedPcm = sherpa.trimSilenceWithVadOrRms(rawPcm, prefs);
                if (trimmedPcm.length < VoiceCaptureEngine.SAMPLE_RATE / 6) {
                    if (bridge != null) bridge.emitVoiceEvent("error", "No speech detected.");
                    return;
                }

                String mode = prefs.getString(SherpaVoiceManager.PREF_VOICE_MODE, "auto");
                String groqKey = KeystoreHelper.getGroqKey(prefs);
                boolean hasGroq = groqKey != null && !groqKey.isEmpty();
                boolean hasOffline = sherpa.hasAnyDownloadedModel(prefs);
                boolean onlineNow = isNetworkAvailable();
                boolean aiCleanup = prefs.getBoolean(SherpaVoiceManager.PREF_VOICE_CLEANUP, true);

                boolean preferOffline = "offline".equals(mode)
                        || (!hasGroq && hasOffline)
                        || ("auto".equals(mode) && !onlineNow && hasOffline);

                String transcript = "";
                if (preferOffline) {
                    transcript = sherpa.transcribe(trimmedPcm, null);
                } else {
                    tempAudio = VoiceCaptureEngine.encodeForUpload(appContext, trimmedPcm);
                    try {
                        GroqVoiceTranscriber groq = new GroqVoiceTranscriber(groqKey, aiCleanup);
                        transcript = groq.transcribe(trimmedPcm, tempAudio);
                    } catch (Exception onlineErr) {
                        if ("auto".equals(mode) && hasOffline) {
                            transcript = sherpa.transcribe(trimmedPcm, null);
                        } else {
                            throw onlineErr;
                        }
                    }
                }

                if (transcript == null || transcript.trim().isEmpty()) {
                    if (bridge != null) bridge.emitVoiceEvent("error", "Could not hear any words. Try again.");
                } else {
                    if (bridge != null) bridge.emitVoiceEvent("final", transcript.trim());
                }
            } catch (Exception e) {
                String msg = e.getMessage();
                if (bridge != null) {
                    bridge.emitVoiceEvent("error", msg == null || msg.trim().isEmpty() ? "Voice transcription failed." : msg);
                }
            } finally {
                if (tempAudio != null && tempAudio.exists()) {
                    tempAudio.delete();
                }
            }
        });
    }

    void cancel(AndroidBridge bridge) {
        captureEngine.cancel();
        if (bridge != null) bridge.emitVoiceEvent("cancelled", "");
    }

    void close() {
        captureEngine.cancel();
        transcribeExecutor.shutdownNow();
    }

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception ignored) {
            return true;
        }
    }
}
