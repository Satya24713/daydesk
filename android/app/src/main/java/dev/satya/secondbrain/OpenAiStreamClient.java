package dev.satya.secondbrain;

import android.content.SharedPreferences;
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

/** OpenAI-compatible HTTP/SSE streaming client and reply reader for {@link AndroidBridge}. */
final class OpenAiStreamClient {
    private OpenAiStreamClient() {}

    static String[] resolveOpenAiModelsToTry(SharedPreferences prefs, String requestedModel) throws Exception {
        if (requestedModel != null && !requestedModel.trim().isEmpty() && !"auto".equalsIgnoreCase(requestedModel.trim())) {
            return new String[]{ requestedModel.trim() };
        }
        JSONObject listed = ModelCatalog.listModels(prefs);
        JSONArray models = listed.optJSONArray("models");
        if (models != null && models.length() > 0) {
            java.util.List<String> ids = new java.util.ArrayList<>();
            for (int i = 0; i < models.length() && ids.size() < 3; i++) {
                JSONObject item = models.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "").trim();
                if (!id.isEmpty() && !ids.contains(id)) {
                    ids.add(id);
                }
            }
            if (!ids.isEmpty()) return ids.toArray(new String[0]);
        }
        String err = listed.optString("error", "");
        throw new Exception(!err.isEmpty() ? err : "No models returned by endpoint. Choose a model or check base URL.");
    }

    static JSONObject callOpenAiAssistant(AndroidBridge bridge, String baseUrl, String key, String userPrompt, JSONObject contextObj, AndroidBridge.ChunkListener listener, long deadlineAt, int expectedGen, int expectedAssistantGen, String requestedModel, JSONArray images, boolean thinkingEnabled) throws Exception {
        String[] modelsToTry = resolveOpenAiModelsToTry(bridge.prefs, requestedModel);
        return executeOpenAiRequest(
                baseUrl,
                key,
                userPrompt,
                contextObj,
                modelsToTry,
                listener,
                deadlineAt,
                images,
                thinkingEnabled,
                bridge.deadlines,
                bridge.activeAssistantConn,
                () -> bridge.closed || bridge.bridgeGeneration.get() != expectedGen || bridge.assistantGeneration.get() != expectedAssistantGen
        );
    }

    static JSONObject executeOpenAiRequest(
            String baseUrl,
            String key,
            String userPrompt,
            JSONObject contextObj,
            String[] modelsToTry,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            JSONArray images,
            boolean thinkingEnabled,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        String responseTimezone = contextObj.optString("timezone", TimeZone.getDefault().getID());
        int maxAttempts = GeminiFailure.MAX_SAME_MODEL_ATTEMPTS;

        for (int idx = 0; idx < modelsToTry.length; idx++) {
            String model = modelsToTry[idx];
            boolean hasMore = idx < modelsToTry.length - 1;
            boolean omitThinking = false;
            boolean reasoningRecovered = false;
            int attempt = 0;

            while (attempt < maxAttempts) {
                attempt++;
                JSONObject payload = AndroidBridge.openAiRequest(baseUrl, model, userPrompt, contextObj, images, thinkingEnabled);
                if (omitThinking) AndroidBridge.stripOpenAiThinkingConfig(payload);
                byte[] postBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                HttpURLConnection conn = null;
                AndroidBridge.StreamWatchdog watchdog = null;
                try {
                    int initialWait = AndroidBridge.computeInitialWaitMs(deadlineAt, cancelCheck);
                    conn = openOpenAiStreamConnection(baseUrl, key, initialWait, activeConnRef, cancelCheck);
                    watchdog = new AndroidBridge.StreamWatchdog(scheduler, conn, deadlineAt);
                    watchdog.start();
                    try (OutputStream os = conn.getOutputStream()) { os.write(postBytes); }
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
                        if (GeminiFailure.shouldRetryHttpStatus(statusCode, failure.rawBody) && attempt < maxAttempts) {
                            long now = android.os.SystemClock.elapsedRealtime();
                            long delayMs = GeminiFailure.computeRetryDelayMillis(attempt, retryAfter, now, deadlineAt);
                            if (delayMs > 0L) {
                                listener.retrying(attempt + 1, maxAttempts, "HTTP " + statusCode);
                                AndroidBridge.sleepCancellable(delayMs, cancelCheck);
                                continue;
                            }
                        }
                        if ((statusCode == 429 || statusCode == 503) && hasMore) {
                            break;
                        }
                        throw new Exception(model + " -> " + failure.message);
                    }
                    AndroidBridge.ChunkListener watchedListener = AndroidBridge.wrapWatchedListener(watchdog, listener);
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        JSONObject result = readOpenAiReply(reader, watchedListener, responseTimezone, cancelCheck, conn);
                        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                        AssistantTime.preserveRequestedTaskTime(result.getJSONArray("actions"), userPrompt, contextObj.getString("timezone"));
                        return result;
                    }
                } catch (AndroidBridge.CancelledByReloadException cancelled) {
                    throw cancelled;
                } catch (IOException networkError) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (GeminiFailure.isTransientTransportError(networkError) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, "connection interrupted");
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    if (AndroidBridge.handleStreamIoError("The model", networkError, watchdog, deadlineAt, hasMore, cancelCheck)) {
                        break;
                    }
                } catch (Exception parseOrStreamErr) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (AndroidBridge.isRetryableSseOrIncompleteError(parseOrStreamErr) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, "incomplete stream");
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    throw parseOrStreamErr;
                } finally {
                    AndroidBridge.cleanupStreamConnection(watchdog, conn, activeConnRef);
                }
            }
        }
        throw new Exception("All OpenAI-compatible models failed. Please try again.");
    }

    static HttpURLConnection openOpenAiStreamConnection(
            String baseUrl,
            String key,
            int initialWait,
            AtomicReference<HttpURLConnection> activeConnRef,
            AndroidBridge.CancelCheck cancelCheck) throws Exception {
        URL url = new URL(baseUrl + "/chat/completions");
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        if (activeConnRef != null) activeConnRef.set(conn);
        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "text/event-stream");
        conn.setRequestProperty("Authorization", "Bearer " + key);
        conn.setConnectTimeout(Math.min(15000, initialWait));
        conn.setReadTimeout(initialWait);
        conn.setDoOutput(true);
        return conn;
    }

    static JSONObject readOpenAiReply(BufferedReader reader, AndroidBridge.ChunkListener listener) throws Exception {
        return readOpenAiReply(reader, listener, TimeZone.getDefault().getID());
    }

    static JSONObject readOpenAiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone) throws Exception {
        return readOpenAiReply(reader, listener, timezone, () -> false);
    }


    static JSONObject readOpenAiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone, AndroidBridge.CancelCheck cancelCheck) throws Exception {
        return readOpenAiReply(reader, listener, timezone, cancelCheck, null);
    }

    static JSONObject readOpenAiReply(BufferedReader reader, AndroidBridge.ChunkListener listener, String timezone, AndroidBridge.CancelCheck cancelCheck, HttpURLConnection conn) throws Exception {
        StringBuilder raw = new StringBuilder();
        StringBuilder nonSseHead = new StringBuilder();
        AndroidBridge.ThinkTagRouter thinkRouter = new AndroidBridge.ThinkTagRouter();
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
        boolean sawData = false;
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
            if (!line.startsWith("data:")) {
                if (!sawData && nonSseHead.length() < 1024 && !line.trim().isEmpty()) {
                    nonSseHead.append(line.trim()).append(' ');
                }
                continue;
            }
            sawData = true;
            String data = line.substring(5).trim();
            if (data.isEmpty()) continue;
            if ("[DONE]".equals(data)) {
                sawDone = true;
                break;
            }
            String chunkFinish = consumeOpenAiEvent(data, raw, trackingListener, thinkRouter);
            if (!chunkFinish.isEmpty()) {
                finish = chunkFinish;
                if (terminalDeadlineNanos == null) {
                    terminalDeadlineNanos = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(AndroidBridge.AI_POST_FINISH_GRACE_MS);
                }
            }
        }
        thinkRouter.flush(raw, trackingListener);
        if ("length".equalsIgnoreCase(finish)) throw new Exception("The plan exceeded the reply limit. Your message is still here; send fewer tasks at once.");
        boolean sawTerminal = sawDone || !finish.isEmpty();
        if (!sawTerminal) {
            if (!sawData && nonSseHead.length() > 0) {
                try {
                    JSONObject body = new JSONObject(nonSseHead.toString().trim());
                    JSONObject err = body.optJSONObject("error");
                    String msg = err != null ? err.optString("message", "") : body.optString("error", "");
                    if (!msg.isEmpty()) throw new Exception(msg);
                } catch (org.json.JSONException ignored) { }
            }
            throw new Exception("The reply was interrupted. Please try again.");
        }
        if (raw.toString().trim().isEmpty() && (sawThinking[0] || thinkRouter.sawThinking())) {
            throw new Exception("The model stopped after reasoning without producing an answer. Retry, or lower or disable thinking for this model.");
        }
        return ResponseParser.parseModelJson(raw.toString(), timezone);
    }

    static String consumeOpenAiEvent(String event, StringBuilder raw, AndroidBridge.ChunkListener listener, AndroidBridge.ThinkTagRouter thinkRouter) throws Exception {
        JSONObject packet;
        try {
            packet = new JSONObject(event);
        } catch (org.json.JSONException malformed) {
            android.util.Log.w("DaydeskAI", "Malformed OpenAI SSE payload: " + malformed.getMessage());
            throw new Exception("Received malformed streaming data from the model. Please try again.");
        }
        if (packet.has("error")) {
            JSONObject err = packet.optJSONObject("error");
            String msg = err != null ? err.optString("message", "") : packet.optString("error", "");
            throw new Exception(!msg.isEmpty() ? msg : "The model returned an error.");
        }
        JSONArray choices = packet.optJSONArray("choices");
        if (choices == null || choices.length() == 0) return "";
        JSONObject choice = choices.getJSONObject(0);
        JSONObject delta = choice.optJSONObject("delta");
        if (delta != null) {
            String reasoning = delta.isNull("reasoning_content") ? "" : delta.optString("reasoning_content", "");
            if (reasoning.isEmpty() && !delta.isNull("reasoning")) {
                reasoning = delta.optString("reasoning", "");
            }
            if (!reasoning.isEmpty()) {
                listener.phase("thinking");
                listener.thinking(reasoning);
            }
            String text = delta.isNull("content") ? "" : delta.optString("content", "");
            if (!text.isEmpty()) {
                thinkRouter.push(text, raw, listener);
            }
        }
        String finishReason = choice.optString("finish_reason", "");
        return "null".equals(finishReason) ? "" : finishReason;
    }
}
