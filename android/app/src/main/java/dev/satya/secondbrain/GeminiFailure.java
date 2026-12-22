package dev.satya.secondbrain;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** Distinguish credentials, request compatibility, quota and availability failures. */
final class GeminiFailure {
    final String message;

    private GeminiFailure(String message) {
        this.message = message;
    }

    static GeminiFailure read(int status, InputStream stream, String key) {
        StringBuilder body = new StringBuilder();
        if (stream != null) try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            char[] buffer = new char[1024];
            int count;
            while (body.length() < 16000 && (count = reader.read(buffer)) != -1) body.append(buffer, 0, count);
        } catch (Exception ignored) { }
        return parse(status, body.toString(), key);
    }

    static GeminiFailure parse(int status, String body, String key) {
        String detail = "", apiStatus = "";
        String raw = body == null ? "" : body.trim();
        try {
            JSONObject root = raw.startsWith("[")
                ? new JSONArray(raw).optJSONObject(0)
                : new JSONObject(raw);
            JSONObject error = root == null ? null : root.optJSONObject("error");
            if (error != null) {
                detail = error.optString("message", "");
                apiStatus = error.optString("status", "");
            }
        } catch (Exception ignored) { }
        if (detail.isEmpty() && !raw.isEmpty()) detail = raw;
        if (key != null && !key.isEmpty()) detail = detail.replace(key, "[redacted]");
        detail = detail.replaceAll("(AIza|nvapi-|sk-)[\\w-]+", "[redacted]").replaceAll("[\\r\\n]+", " ").trim();
        if (detail.length() > 800) detail = detail.substring(0, 800);
        String prefix = "HTTP " + status + (apiStatus.isEmpty() ? "" : " (" + apiStatus + ")");
        String message = detail.isEmpty() ? prefix : prefix + ": " + detail;
        return new GeminiFailure(message);
    }
}
