package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Gemini HTTP/SSE streaming client and reply reader for {@link AndroidBridge}. */
final class GeminiStreamClient {
    static final class GeminiStreamTransientException extends Exception {
        GeminiStreamTransientException(String message) { super(message); }
    }

    static void logWarn(String message) {
        try {
            android.util.Log.w("DaydeskAI", message);
        } catch (Throwable ignored) {
            // Pure JVM unit tests stub android.util.Log.
        }
    }

    static void checkGeminiErrorOrBlock(JSONObject packet) throws Exception {
        if (packet == null) return;
        if (packet.has("error") && !packet.isNull("error")) {
            JSONObject err = packet.optJSONObject("error");
            int code = err != null ? err.optInt("code", 0) : 0;
            String status = err != null ? err.optString("status", "").trim() : "";
            String msg = err != null
                    ? err.optString("message", "").trim()
                    : packet.optString("error", "").trim();
            msg = msg
                    .replaceAll("(?i)Bearer\\s+[\\w.\\-]+", "Bearer [redacted]")
                    .replaceAll("(AIza|nvapi-|sk-)[\\w\\-]+", "[redacted]")
                    .replaceAll("[\\r\\n\\t]+", " ")
                    .trim();
            if (msg.length() > 220) msg = msg.substring(0, 219).trim() + "…";
            logWarn("Gemini SSE error packet: code=" + code + " status=" + status + " message=" + msg);
            String detail = !msg.isEmpty() ? msg : (!status.isEmpty() ? status : "stream error");
            String lower = (status + " " + msg).toLowerCase(Locale.US);
            if (code == 429 || "RESOURCE_EXHAUSTED".equalsIgnoreCase(status)) {
                throw new GeminiStreamTransientException("Gemini rate limit reached: " + detail);
            }
            if (code >= 500
                    || "INTERNAL".equalsIgnoreCase(status)
                    || "UNAVAILABLE".equalsIgnoreCase(status)
                    || "DEADLINE_EXCEEDED".equalsIgnoreCase(status)
                    || lower.contains("overloaded")
                    || lower.contains("temporarily unavailable")) {
                String tag = !status.isEmpty() ? status : (code > 0 ? String.valueOf(code) : "transient");
                throw new GeminiStreamTransientException("Gemini temporary error (" + tag + "): " + detail);
            }
            throw new Exception("Gemini error: " + detail);
        }
        JSONObject feedback = packet.optJSONObject("promptFeedback");
        if (feedback != null && !feedback.isNull("blockReason")) {
            String reason = feedback.optString("blockReason", "").trim();
            if (!reason.isEmpty() && !"BLOCK_REASON_UNSPECIFIED".equalsIgnoreCase(reason)) {
                logWarn("Gemini promptFeedback blockReason=" + reason);
                throw new Exception("Gemini blocked this reply (" + reason + "). Try rephrasing your message.");
            }
        }
    }
    private GeminiStreamClient() {}

    static boolean isRetryableGeminiStatus(int statusCode) {
        return statusCode == 404 || statusCode == 429 || statusCode == 503;
    }

    static JSONObject readGeminiModelStream(
            HttpURLConnection conn,
            AndroidBridge.StreamWatchdog watchdog,
            AndroidBridge.ChunkListener listener,
            String responseTimezone,
            String userPrompt,
            JSONObject contextObj,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        AndroidBridge.ChunkListener watchedListener = wrapWatchedListener(watchdog, listener);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            JSONObject result = readGeminiReply(reader, watchedListener, responseTimezone, cancelCheck, conn);
            if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
            AssistantTime.preserveRequestedTaskTime(result.getJSONArray("actions"), userPrompt, contextObj.getString("timezone"));
            return result;
        }
    }

    static JSONObject executeGeminiRequest(
            String key,
            String userPrompt,
            JSONObject contextObj,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            String requestedModel,
            JSONArray images,
            boolean thinkingEnabled,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        boolean isAuto = requestedModel == null || requestedModel.isEmpty() || "auto".equalsIgnoreCase(requestedModel);
        String[] modelsToTry = resolveGeminiModelsToTry(requestedModel, isAuto);
        int start = (isAuto && AndroidBridge.preferredModelIndex >= 0 && AndroidBridge.preferredModelIndex < modelsToTry.length) ? AndroidBridge.preferredModelIndex : 0;
        String lastError = null;
        String responseTimezone = contextObj.optString("timezone", TimeZone.getDefault().getID());
        String primaryModelHint = modelsToTry.length > 0 ? modelsToTry[start] : "gemini-2.5-flash";
        JSONObject baseRoot = AndroidBridge.assistantRequest(userPrompt, contextObj, primaryModelHint, images);
        attachGeminiImages(baseRoot, images);
        int maxAttempts = GeminiFailure.MAX_SAME_MODEL_ATTEMPTS;

        for (int offset = 0; offset < modelsToTry.length; offset++) {
            int modelIdx = (start + offset) % modelsToTry.length;
            String model = modelsToTry[modelIdx];
            boolean hasMore = offset < modelsToTry.length - 1;
            boolean omitThinking = false;
            boolean reasoningRecovered = false;
            int attempt = 0;

            while (attempt < maxAttempts) {
                attempt++;
                JSONObject prepared = prepareGeminiModelRequest(baseRoot, model, thinkingEnabled);
                if (omitThinking) AndroidBridge.stripGeminiThinkingConfig(prepared);
                byte[] postBytes = prepared.toString().getBytes(StandardCharsets.UTF_8);
                HttpURLConnection conn = null;
                AndroidBridge.StreamWatchdog watchdog = null;
                try {
                    int initialWait = computeInitialWaitMs(deadlineAt, cancelCheck);
                    conn = openGeminiStreamConnection(model, key, initialWait, activeConnRef, cancelCheck);
                    watchdog = new AndroidBridge.StreamWatchdog(scheduler, conn, deadlineAt);
                    watchdog.start();
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(postBytes);
                    }
                    int statusCode = conn.getResponseCode();
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    if (statusCode != 200) {
                        String retryAfter = conn.getHeaderField("Retry-After");
                        GeminiFailure failure = GeminiFailure.read(statusCode, conn.getErrorStream(), key);
                        if (!omitThinking && !reasoningRecovered
                                && GeminiFailure.rejectsReasoningParameters(statusCode, failure.rawBody)) {
                            omitThinking = true;
                            reasoningRecovered = true;
                            attempt--;
                            continue;
                        }
                        lastError = model + " -> " + failure.message;
                        if (GeminiFailure.shouldRetryHttpStatus(statusCode, failure.rawBody) && attempt < maxAttempts) {
                            long now = android.os.SystemClock.elapsedRealtime();
                            long delayMs = GeminiFailure.computeRetryDelayMillis(attempt, retryAfter, now, deadlineAt);
                            if (delayMs > 0L) {
                                logWarn("Gemini retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + failure.message);
                                listener.retrying(attempt + 1, maxAttempts, "HTTP " + statusCode);
                                AndroidBridge.sleepCancellable(delayMs, cancelCheck);
                                continue;
                            }
                        }
                        if (isRetryableGeminiStatus(statusCode) && hasMore) {
                            if (isAuto) AndroidBridge.preferredModelIndex = (modelIdx + 1) % AndroidBridge.CANDIDATE_MODELS.length;
                            break;
                        }
                        throw new Exception(lastError);
                    }
                    JSONObject result = readGeminiModelStream(conn, watchdog, listener, responseTimezone, userPrompt, contextObj, cancelCheck);
                    if (isAuto) AndroidBridge.preferredModelIndex = modelIdx;
                    return result;
                } catch (AndroidBridge.CancelledByReloadException cancelled) {
                    throw cancelled;
                } catch (IOException networkError) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (GeminiFailure.isTransientTransportError(networkError) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        logWarn("Gemini retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + networkError.getClass().getSimpleName() + " " + networkError.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, "connection interrupted");
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    if (handleStreamIoError("Gemini", networkError, watchdog, deadlineAt, hasMore, cancelCheck)) {
                        lastError = model + " -> stalled waiting for first chunk";
                        if (isAuto) AndroidBridge.preferredModelIndex = (modelIdx + 1) % AndroidBridge.CANDIDATE_MODELS.length;
                        break;
                    }
                } catch (Exception parseOrStreamErr) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (AndroidBridge.isRetryableSseOrIncompleteError(parseOrStreamErr) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        String reason = parseOrStreamErr instanceof GeminiStreamTransientException ? "temporary server error" : "incomplete stream";
                        logWarn("Gemini retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + parseOrStreamErr.getClass().getSimpleName() + " " + parseOrStreamErr.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, reason);
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    throw parseOrStreamErr;
                } finally {
                    cleanupStreamConnection(watchdog, conn, activeConnRef);
                }
            }
        }
        AndroidBridge.preferredModelIndex = 0;
        throw new Exception(lastError != null ? lastError : "No Gemini model responded.");
    }

    static void attachGeminiImages(JSONObject baseRoot, JSONArray images) throws Exception {
        if (images == null || images.length() == 0) return;
        JSONArray contents = baseRoot.getJSONArray("contents");
        JSONArray parts = contents.getJSONObject(contents.length() - 1).getJSONArray("parts");
        for (int i = 0; i < images.length(); i++) {
            JSONObject img = images.getJSONObject(i);
            parts.put(new JSONObject().put("inlineData", new JSONObject()
                    .put("mimeType", img.getString("mimeType"))
                    .put("data", img.getString("data"))));
        }
    }

    static String[] resolveGeminiModelsToTry(String requestedModel, boolean isAuto) {
        if (isAuto) return AndroidBridge.CANDIDATE_MODELS;
        java.util.LinkedHashSet<String> dedup = new java.util.LinkedHashSet<>();
        dedup.add(requestedModel);
        for (String candidate : AndroidBridge.CANDIDATE_MODELS) dedup.add(candidate);
        return dedup.toArray(new String[0]);
    }

    static JSONObject prepareGeminiModelRequest(JSONObject baseRoot, String model, boolean thinkingEnabled) throws Exception {
        JSONObject requestRoot = new JSONObject(baseRoot.toString());
        String lowerModel = model == null ? "" : model.toLowerCase(Locale.US);
        if (lowerModel.startsWith("gemma-")) {
            JSONObject sys = requestRoot.optJSONObject("systemInstruction");
            String sysText = sys != null ? sys.getJSONArray("parts").getJSONObject(0).optString("text", "") : "";
            requestRoot.remove("systemInstruction");
            JSONArray contents = requestRoot.getJSONArray("contents");
            if (contents.length() > 0 && !sysText.isEmpty()) {
                JSONArray firstParts = contents.getJSONObject(0).getJSONArray("parts");
                String existing = firstParts.getJSONObject(0).optString("text", "");
                firstParts.getJSONObject(0).put("text", sysText + "\n\nUSER MESSAGE:\n" + existing);
            }
            JSONObject gc = requestRoot.optJSONObject("generationConfig");
            if (gc != null) gc.remove("responseMimeType");
        } else if (lowerModel.startsWith("gemini-")) {
            JSONObject gc = requestRoot.optJSONObject("generationConfig");
            if (gc != null) gc.put("thinkingConfig", AssistantPromptSupport.geminiThinkingConfig(model, thinkingEnabled));
        }
        return requestRoot;
    }

    static int computeInitialWaitMs(long deadlineAt, AndroidBridge.CancelCheck cancelCheck) throws Exception {
        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
        long remainingMs = deadlineAt - android.os.SystemClock.elapsedRealtime();
        if (remainingMs <= 0) throw new java.net.SocketTimeoutException();
        return (int) Math.min(Math.min(remainingMs, AndroidBridge.AI_STALL_TIMEOUT_MS), Integer.MAX_VALUE);
    }

    static HttpURLConnection openGeminiStreamConnection(
            String model,
            String key,
            int initialWait,
            AtomicReference<HttpURLConnection> activeConnRef,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        if (model == null || !model.matches("^[a-zA-Z0-9._-]{1,100}$")) {
            throw new IllegalArgumentException("Invalid Gemini model identifier.");
        }
        URL url = new URL("https://generativelanguage.googleapis.com/v1beta/models/" + android.net.Uri.encode(model) + ":streamGenerateContent?alt=sse");
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        if (activeConnRef != null) activeConnRef.set(conn);
        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "text/event-stream");
        conn.setRequestProperty("x-goog-api-key", key);
        conn.setConnectTimeout(Math.min(15000, initialWait));
        conn.setReadTimeout(initialWait);
        conn.setDoOutput(true);
        return conn;
    }

    static AndroidBridge.ChunkListener wrapWatchedListener(AndroidBridge.StreamWatchdog activeWatchdog, AndroidBridge.ChunkListener listener) {
        return new AndroidBridge.ChunkListener() {
            public void accept(String text) {
                activeWatchdog.markData();
                listener.accept(text);
            }
            public void thinking(String text) {
                activeWatchdog.markData();
                listener.thinking(text);
            }
            public void resetStream() {
                activeWatchdog.touch();
                listener.resetStream();
            }
            public void progress() {
                activeWatchdog.touch();
                listener.progress();
            }
            public void phase(String phase) {
                activeWatchdog.touch();
                listener.phase(phase);
            }
            public void retrying(int attempt, int maxAttempts, String reason) {
                activeWatchdog.touch();
                listener.retrying(attempt, maxAttempts, reason);
            }
            public void toolStart(String id, String name, String label) {
                activeWatchdog.touch();
                listener.toolStart(id, name, label);
            }
            public void toolDone(String id, String name, String label, String detail) {
                activeWatchdog.touch();
                listener.toolDone(id, name, label, detail);
            }
            public void toolError(String id, String name, String label, String detail) {
                activeWatchdog.touch();
                listener.toolError(id, name, label, detail);
            }
        };
    }

    static boolean handleStreamIoError(
            String providerLabel,
            IOException networkError,
            AndroidBridge.StreamWatchdog watchdog,
            long deadlineAt,
            boolean hasMoreModels,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
        long now = android.os.SystemClock.elapsedRealtime();
        boolean timedOut = networkError instanceof java.net.SocketTimeoutException
                || (watchdog != null && watchdog.didTimeout())
                || now >= deadlineAt;
        if (!timedOut) {
            throw new Exception("The connection to " + providerLabel + " was interrupted. Your message is still here; please try again.");
        }
        boolean canFailover = (watchdog == null || !watchdog.hasSeenData()) && hasMoreModels && now < deadlineAt;
        if (canFailover) return true;
        if (now >= deadlineAt) {
            throw new Exception(providerLabel + " exceeded the 5-minute active stream limit. Your message is still here and no changes were applied. Please try again.");
        }
        int stallSeconds = AndroidBridge.AI_STALL_TIMEOUT_MS / 1000;
        throw new Exception(providerLabel + " stopped responding for " + stallSeconds + " seconds. Your message is still here and no changes were applied. Please try again.");
    }

    static void cleanupStreamConnection(AndroidBridge.StreamWatchdog watchdog, HttpURLConnection conn, AtomicReference<HttpURLConnection> activeConnRef) {
        if (watchdog != null) watchdog.stop();
        if (conn != null) {
            if (activeConnRef != null) activeConnRef.compareAndSet(conn, null);
            conn.disconnect();
        }
    }

    static JSONObject readGeminiReply(BufferedReader reader, AndroidBridge.ChunkListener listener) throws Exception {
        return readGeminiReply(reader, listener, TimeZone.getDefault().getID());
    }

    static JSONObject readGeminiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone) throws Exception {
        return readGeminiReply(reader, listener, timezone, () -> false);
    }

    static JSONObject readGeminiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone, AndroidBridge.CancelCheck cancelCheck) throws Exception {
        return readGeminiReply(reader, listener, timezone, cancelCheck, null);
    }

    static JSONObject readGeminiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone, AndroidBridge.CancelCheck cancelCheck, HttpURLConnection conn) throws Exception {
        StringBuilder raw = new StringBuilder();
        StringBuilder event = new StringBuilder();
        boolean[] sawThinking = new boolean[] { false };
        AndroidBridge.ChunkListener trackingListener = new AndroidBridge.ChunkListener() {
            public void accept(String text) { listener.accept(text); }
            public void thinking(String text) {
                if (text != null && !text.isEmpty()) sawThinking[0] = true;
                listener.thinking(text);
            }
            public void resetStream() { listener.resetStream(); }
            public void progress() { listener.progress(); }
            public void phase(String phase) { listener.phase(phase); }
            public void retrying(int attempt, int maxAttempts, String reason) { listener.retrying(attempt, maxAttempts, reason); }
            public void toolStart(String id, String name, String label) { listener.toolStart(id, name, label); }
            public void toolDone(String id, String name, String label, String detail) { listener.toolDone(id, name, label, detail); }
            public void toolError(String id, String name, String label, String detail) { listener.toolError(id, name, label, detail); }
        };
        String finish = "";
        boolean sawDone = false;
        Long terminalDeadlineNanos = null;
        while (true) {
            if (terminalDeadlineNanos != null) {
                long remainingNanos = terminalDeadlineNanos - System.nanoTime();
                if (remainingNanos <= 0L) break;
                if (conn != null) {
                    int remainingMs = (int) Math.max(1L, TimeUnit.NANOSECONDS.toMillis(remainingNanos));
                    try { conn.setReadTimeout(remainingMs); } catch (Exception ignored) { }
                }
            }
            String line;
            try {
                line = reader.readLine();
            } catch (java.net.SocketTimeoutException timeout) {
                if (terminalDeadlineNanos != null) break;
                throw timeout;
            }
            if (line == null) break;
            if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
            trackingListener.progress();
            if (line.isEmpty() && event.length() > 0) {
                String data = event.toString().trim();
                event.setLength(0);
                if ("[DONE]".equals(data)) {
                    sawDone = true;
                    break;
                }
                String chunkFinish = consumeEvent(data, raw, trackingListener);
                if (!chunkFinish.isEmpty()) {
                    finish = chunkFinish;
                    break;
                }
            } else if (line.startsWith("data:")) {
                if (event.length() > 0) event.append('\n');
                event.append(line.substring(5).trim());
            }
        }
        if (event.length() > 0) {
            String data = event.toString().trim();
            if ("[DONE]".equals(data)) {
                sawDone = true;
            } else {
                String chunkFinish = consumeEvent(data, raw, trackingListener);
                if (!chunkFinish.isEmpty()) finish = chunkFinish;
            }
        }
        if (!finish.isEmpty() && !"STOP".equals(finish) && !"MAX_TOKENS".equals(finish)) {
            logWarn("Gemini non-STOP finishReason=" + finish);
        }
        if ("MAX_TOKENS".equals(finish)) throw new Exception("The plan exceeded the reply limit. Your message is still here; send fewer tasks at once.");
        if (!sawDone && finish.isEmpty()) throw new Exception("The reply was interrupted. Please try again.");
        if (raw.toString().trim().isEmpty() && sawThinking[0]) {
            throw new Exception("The model stopped after reasoning without producing an answer. Retry, or lower or disable thinking for this model.");
        }
        return ResponseParser.parseModelJson(raw.toString(), timezone);
    }

    static String consumeEvent(String event, StringBuilder raw, AndroidBridge.ChunkListener listener) throws Exception {
        JSONObject packet;
        try {
            packet = new JSONObject(event);
        } catch (org.json.JSONException malformed) {
            android.util.Log.w("DaydeskAI", "Malformed Gemini SSE payload: " + malformed.getMessage());
            throw new Exception("Received malformed streaming data from Gemini. Please try again.");
        }
        checkGeminiErrorOrBlock(packet);
        JSONArray candidates = packet.optJSONArray("candidates");
        if (candidates == null || candidates.length() == 0) return "";
        JSONObject candidate = candidates.getJSONObject(0);
        JSONObject content = candidate.optJSONObject("content");
        JSONArray parts = content == null ? null : content.optJSONArray("parts");
        if (parts != null) for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.getJSONObject(i);
            Object rawThought = part.opt("thought");
            if (rawThought instanceof String) {
                String thoughtText = ((String) rawThought);
                if (!thoughtText.isEmpty()) {
                    listener.phase("thinking");
                    listener.thinking(thoughtText);
                }
                continue;
            }
            String text = part.optString("text", "");
            if (Boolean.TRUE.equals(rawThought)) {
                if (!text.isEmpty()) {
                    listener.phase("thinking");
                    listener.thinking(text);
                }
                continue;
            }
            if (!text.isEmpty()) {
                raw.append(text);
                if (raw.length() > 100000) throw new Exception("The reply was too long. Try a smaller request.");
                if (!text.trim().isEmpty()) listener.phase("answering");
                listener.accept(text);
            }
        }
        return candidate.isNull("finishReason") ? "" : candidate.optString("finishReason", "");
    }

}
