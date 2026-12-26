package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Online Wispr Flow-style voice transcriber backed by Groq:
 * 1. Multipart POST of compact .m4a/.wav clip to /openai/v1/audio/transcriptions (whisper-large-v3-turbo).
 * 2. Optional fast LLM cleanup pass via /openai/v1/chat/completions (llama-3.1-8b-instant)
 *    using the exact same Groq API key to remove fillers ("um", "uh", "matlab") and fix punctuation.
 */
final class GroqVoiceTranscriber implements VoiceTranscriber {
    static final String TRANSCRIPTION_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
    static final String CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";
    static final String WHISPER_MODEL = "whisper-large-v3-turbo";
    static final String CLEANUP_MODEL = "llama-3.1-8b-instant";

    private static final String CLEANUP_SYSTEM_PROMPT =
            "You clean up voice dictation transcripts like Wispr Flow. "
                    + "Remove speech fillers (um, uh, ah, hmm, repeated stutters) and fix punctuation and capitalization. "
                    + "Strictly preserve the speaker's original language, script, meaning, names, and Hinglish/Hindi phrasing. "
                    + "Do not answer the message, do not add commentary, and do not wrap in quotes. Return ONLY the cleaned text.";

    private final String apiKey;
    private final boolean aiCleanupEnabled;

    GroqVoiceTranscriber(String apiKey, boolean aiCleanupEnabled) {
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.aiCleanupEnabled = aiCleanupEnabled;
    }

    @Override
    public String transcribe(short[] pcm16k, File encodedAudioOrNull) throws Exception {
        if (apiKey.isEmpty()) {
            throw new IllegalStateException("Add a Groq API key in Settings → Voice.");
        }
        if (encodedAudioOrNull == null || !encodedAudioOrNull.isFile() || encodedAudioOrNull.length() == 0) {
            return "";
        }
        String rawText = callWhisper(encodedAudioOrNull);
        if (rawText == null || rawText.trim().isEmpty()) {
            return "";
        }
        String trimmed = rawText.trim();
        if (!aiCleanupEnabled || countWords(trimmed) < 4) {
            return trimmed;
        }
        String cleaned = tryCleanup(trimmed);
        return (cleaned != null && !cleaned.trim().isEmpty()) ? cleaned.trim() : trimmed;
    }

    private String callWhisper(File audioFile) throws Exception {
        String boundary = "----DaydeskVoiceBoundary" + System.currentTimeMillis();
        String filename = audioFile.getName();
        String mimeType = filename.endsWith(".wav") ? "audio/wav" : "audio/mp4";

        HttpURLConnection conn = (HttpURLConnection) new URL(TRANSCRIPTION_URL).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(30_000);
        conn.setRequestProperty("Authorization", "Bearer " + apiKey);
        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

        try {
            try (OutputStream rawOut = conn.getOutputStream();
                 DataOutputStream out = new DataOutputStream(rawOut)) {
                writeFormField(out, boundary, "model", WHISPER_MODEL);
                writeFormField(out, boundary, "response_format", "json");
                writeFormField(out, boundary, "temperature", "0");

                out.writeBytes("--" + boundary + "\r\n");
                out.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"" + filename + "\"\r\n");
                out.writeBytes("Content-Type: " + mimeType + "\r\n\r\n");
                try (FileInputStream fis = new FileInputStream(audioFile)) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                }
                out.writeBytes("\r\n--" + boundary + "--\r\n");
                out.flush();
            }

            int code = conn.getResponseCode();
            String respBody = readAll(code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream());
            if (code < 200 || code >= 300) {
                throw new Exception(extractGroqError(respBody, code));
            }
            return parseWhisperResponse(respBody);
        } finally {
            conn.disconnect();
        }
    }

    private String tryCleanup(String rawTranscript) {
        HttpURLConnection conn = null;
        try {
            JSONObject payload = new JSONObject();
            payload.put("model", CLEANUP_MODEL);
            payload.put("temperature", 0.1);
            payload.put("max_tokens", Math.min(1024, Math.max(128, rawTranscript.length() * 2)));
            JSONArray messages = new JSONArray();
            messages.put(new JSONObject().put("role", "system").put("content", CLEANUP_SYSTEM_PROMPT));
            messages.put(new JSONObject().put("role", "user").put("content", rawTranscript));
            payload.put("messages", messages);

            conn = (HttpURLConnection) new URL(CHAT_COMPLETIONS_URL).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(6_000);
            conn.setReadTimeout(8_000);
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");

            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(bytes);
                out.flush();
            }
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return rawTranscript;
            String body = readAll(conn.getInputStream());
            JSONObject json = new JSONObject(body);
            JSONArray choices = json.optJSONArray("choices");
            if (choices != null && choices.length() > 0) {
                JSONObject msg = choices.getJSONObject(0).optJSONObject("message");
                if (msg != null) {
                    String content = msg.optString("content", "").trim();
                    if (!content.isEmpty()) return content;
                }
            }
        } catch (Exception ignored) {
            // Silently fall back to raw Whisper output so dictation never fails on cleanup.
        } finally {
            if (conn != null) conn.disconnect();
        }
        return rawTranscript;
    }

    static String parseWhisperResponse(String responseBody) throws Exception {
        if (responseBody == null || responseBody.trim().isEmpty()) return "";
        JSONObject obj = new JSONObject(responseBody);
        return obj.optString("text", "").trim();
    }

    static String extractGroqError(String errorBody, int httpCode) {
        try {
            JSONObject obj = new JSONObject(errorBody);
            JSONObject err = obj.optJSONObject("error");
            if (err != null && !err.optString("message", "").trim().isEmpty()) {
                return "Groq error: " + err.optString("message").trim();
            }
        } catch (Exception ignored) { }
        if (httpCode == 401) return "Invalid Groq API key. Check Settings → Voice.";
        if (httpCode == 429) return "Groq rate limit reached. Try again or switch to Offline Voice.";
        return "Groq transcription failed (HTTP " + httpCode + ").";
    }

    private static void writeFormField(DataOutputStream out, String boundary, String name, String value) throws Exception {
        out.writeBytes("--" + boundary + "\r\n");
        out.writeBytes("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n");
        out.write(value.getBytes(StandardCharsets.UTF_8));
        out.writeBytes("\r\n");
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
        }
        return sb.toString();
    }

    private static int countWords(String text) {
        if (text == null || text.trim().isEmpty()) return 0;
        return text.trim().split("\\s+").length;
    }
}
