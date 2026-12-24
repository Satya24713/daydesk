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
    static final int MAX_SAME_MODEL_ATTEMPTS = 3;
    private static final long MAX_RETRY_AFTER_MS = 30_000L;

    private static final String[] PERMANENT_ERROR_TOKENS = new String[] {
        "insufficient_quota", "quota_exhausted", "exhausted_quota",
        "insufficient_balance", "insufficient_funds", "insufficient_credit", "insufficient_credits",
        "credit_balance_too_low", "credits_exhausted", "billing_hard_limit", "billing_not_active",
        "usage_limit_reached", "spend_limit_reached",
        "insufficient quota", "quota exhausted", "exceeded your current quota", "exceeded your monthly quota",
        "insufficient balance", "insufficient funds", "out of credits", "billing limit reached",
        "invalid_api_key", "invalid api key", "incorrect api key",
        "authentication_error", "unauthenticated", "invalid authentication", "authentication failed",
        "permission_denied", "permission_error", "permission denied", "unauthorized", "forbidden",
        "context_length_exceeded", "context length exceeded", "maximum context length",
        "model_not_found", "model not found", "content_policy_violation", "content policy violation"
    };

    private static final String[] TRANSIENT_UPSTREAM_TOKENS = new String[] {
        "rate limit", "rate_limit", "too many requests", "overloaded",
        "temporarily unavailable", "failed to generate",
        "the server response could not be read", "unexpected end of stream",
        "unexpected end of file", "resource_exhausted", "internal_error"
    };

    private static final String[] REASONING_PARAM_NAMES = new String[] {
        "reasoning_effort", "reasoning.effort", "reasoning effort",
        "\"reasoning\"", "'reasoning'", "reasoning",
        "thinking_budget", "thinkingbudget", "thinkinglevel", "thinkingconfig",
        "chat_template_kwargs", "enable_thinking"
    };

    private static final String[] REASONING_REJECTION_CUES = new String[] {
        "not enabled", "not supported", "does not support", "unsupported",
        "unknown parameter", "unknown name", "not allowed", "invalid",
        "unrecognized", "extra inputs are not permitted", "unexpected"
    };

    final int statusCode;
    final String message;
    final String rawBody;

    private GeminiFailure(int statusCode, String message, String rawBody) {
        this.statusCode = statusCode;
        this.message = message;
        this.rawBody = rawBody;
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
            if (root != null) {
                JSONObject error = root.optJSONObject("error");
                if (error != null) {
                    detail = error.optString("message", "");
                    apiStatus = error.optString("status", "");
                    if (apiStatus.isEmpty()) apiStatus = error.optString("code", "");
                    if (apiStatus.isEmpty()) apiStatus = error.optString("type", "");
                    if (detail.isEmpty()) detail = error.optString("detail", "");
                } else if (root.opt("error") instanceof String) {
                    detail = root.optString("error", "");
                }
                if (detail.isEmpty()) detail = root.optString("message", "");
                if (detail.isEmpty()) detail = root.optString("detail", "");
            }
        } catch (Exception ignored) { }
        if (detail.isEmpty() && !raw.isEmpty()) detail = raw;
        if (key != null && !key.isEmpty()) detail = detail.replace(key, "[redacted]");
        detail = detail
                .replaceAll("(?i)Bearer\\s+[\\w.\\-]+", "Bearer [redacted]")
                .replaceAll("(AIza|nvapi-|sk-)[\\w\\-]+", "[redacted]")
                .replaceAll("[\\r\\n\\t]+", " ")
                .replaceAll("\\s{2,}", " ")
                .trim();
        if (detail.length() > 180) detail = detail.substring(0, 179).trim() + "…";
        String prefix = "HTTP " + status + (apiStatus.isEmpty() ? "" : " (" + apiStatus + ")");
        String message = detail.isEmpty() ? prefix : prefix + ": " + detail;
        return new GeminiFailure(status, message, raw);
    }

    static boolean isPermanentAccountOrContextError(String body) {
        String lower = body == null ? "" : body.toLowerCase(Locale.US);
        for (String token : PERMANENT_ERROR_TOKENS) {
            if (lower.contains(token)) return true;
        }
        return false;
    }

    static boolean isPermanentHttpFailure(int statusCode, String body) {
        if (statusCode == 401 || statusCode == 403) return true;
        String lower = body == null ? "" : body.toLowerCase(Locale.US);
        for (String token : PERMANENT_ERROR_TOKENS) {
            if (lower.contains(token)) return true;
        }
        return statusCode >= 400 && statusCode < 500
                && statusCode != 408 && statusCode != 425 && statusCode != 429;
    }

    static boolean shouldRetryHttpStatus(int statusCode, String body) {
        if (isPermanentHttpFailure(statusCode, body)) return false;
        if (statusCode == 408 || statusCode == 425 || statusCode == 429
                || statusCode == 500 || statusCode == 502 || statusCode == 503
                || statusCode == 504 || statusCode == 529) {
            return true;
        }
        if (statusCode < 400 || statusCode >= 500) {
            String lower = body == null ? "" : body.toLowerCase(Locale.US);
            for (String token : TRANSIENT_UPSTREAM_TOKENS) {
                if (lower.contains(token)) return true;
            }
        }
        return false;
    }

    static boolean rejectsReasoningParameters(int statusCode, String body) {
        if (statusCode != 400 && statusCode != 422) return false;
        String lower = body == null ? "" : body.toLowerCase(Locale.US);
        if (lower.isEmpty()) return false;
        boolean mentionsParam = false;
        for (String name : REASONING_PARAM_NAMES) {
            if (lower.contains(name)) {
                mentionsParam = true;
                break;
            }
        }
        if (!mentionsParam) return false;
        for (String cue : REASONING_REJECTION_CUES) {
            if (lower.contains(cue)) return true;
        }
        return false;
    }

    static long parseRetryAfterMillis(String headerValue) {
        if (headerValue == null) return 0L;
        String trimmed = headerValue.trim();
        if (trimmed.isEmpty()) return 0L;
        try {
            long seconds = Long.parseLong(trimmed);
            if (seconds <= 0L) return 0L;
            return Math.min(seconds * 1000L, MAX_RETRY_AFTER_MS);
        } catch (NumberFormatException ignored) { }
        try {
            java.text.SimpleDateFormat rfc1123 = new java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US);
            java.util.Date parsed = rfc1123.parse(trimmed);
            if (parsed != null) {
                long delta = parsed.getTime() - System.currentTimeMillis();
                if (delta > 0L) return Math.min(delta, MAX_RETRY_AFTER_MS);
            }
        } catch (Exception ignored) { }
        return 0L;
    }

    static long computeRetryDelayMillis(int attemptNumber, String retryAfterHeader, long nowMs, long deadlineAt) {
        int exp = Math.max(0, Math.min(attemptNumber - 1, 4));
        long baseDelay = 750L * (1L << exp);
        long jitter = (long) (Math.random() * 350.0);
        long retryAfter = parseRetryAfterMillis(retryAfterHeader);
        long desired = Math.max(baseDelay + jitter, retryAfter);
        long remaining = deadlineAt - nowMs - 2000L;
        if (remaining <= 0L) return 0L;
        return Math.min(desired, Math.min(remaining, MAX_RETRY_AFTER_MS));
    }

    static boolean isTransientTransportError(Throwable error) {
        if (error == null) return false;
        return error instanceof java.net.SocketTimeoutException
                || error instanceof java.io.EOFException
                || error instanceof java.net.SocketException
                || error instanceof java.net.ConnectException
                || error instanceof java.net.UnknownHostException
                || error instanceof javax.net.ssl.SSLException;
    }
}
