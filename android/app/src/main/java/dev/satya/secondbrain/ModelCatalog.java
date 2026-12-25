package dev.satya.secondbrain;

import android.content.SharedPreferences;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

final class ModelCatalog {
    static final String[] CANDIDATE_MODELS = {
        "gemini-3.5-flash-lite",
        "gemini-3.8-flash",
        "gemma-4-26b-a4b-it",
        "gemma-4-31b-it"
    };
    private static volatile JSONArray cachedModels = null;
    private static volatile long cachedModelsAt = 0L;
    private static volatile String cachedModelsBaseUrl = "";
    private static volatile JSONArray cachedGeminiModels = null;
    private static volatile long cachedGeminiModelsAt = 0L;

    private ModelCatalog() { }

    static void invalidateGeminiCache() {
        cachedGeminiModels = null;
        cachedGeminiModelsAt = 0L;
    }

    static void invalidateOpenAiCache() {
        cachedModels = null;
        cachedModelsAt = 0L;
        cachedModelsBaseUrl = "";
    }

    static boolean isExcludedNonChatModel(String id, String displayName, String description) {
        String combined = (id + " " + displayName).toLowerCase(Locale.US);
        for (String marker : AndroidBridge.NON_CHAT_MARKERS) {
            if (combined.contains(marker)) return true;
        }
        return false;
    }

    static boolean isAutoRouterModel(String modelId) {
        if (modelId == null) return true;
        String lower = modelId.trim().toLowerCase(Locale.US);
        return lower.isEmpty() || "auto".equals(lower) || lower.startsWith("auto/") || lower.endsWith("/auto");
    }

    static boolean modelSupportsImages(String modelId) {
        return modelSupportsImages(modelId, "", null);
    }

    static boolean modelSupportsImagesCached(String modelId) {
        if (modelId != null && !modelId.isEmpty()) {
            JSONArray[] caches = { cachedModels, cachedGeminiModels };
            for (JSONArray cache : caches) {
                if (cache == null) continue;
                for (int i = 0; i < cache.length(); i++) {
                    JSONObject item = cache.optJSONObject(i);
                    if (item != null && modelId.equalsIgnoreCase(item.optString("id", ""))) {
                        if (item.has("supportsImages")) {
                            return item.optBoolean("supportsImages", false);
                        }
                    }
                }
            }
        }
        return modelSupportsImages(modelId, "", null);
    }

    static boolean modelSupportsImages(String modelId, String description, JSONObject modelObj) {
        if (modelObj != null) {
            JSONArray modalities = modelObj.optJSONArray("input_modalities");
            if (modalities == null) modalities = modelObj.optJSONArray("modalities");
            if (modalities != null) {
                for (int i = 0; i < modalities.length(); i++) {
                    if ("image".equalsIgnoreCase(modalities.optString(i))) return true;
                }
                return false;
            }
            if (modelObj.has("vision")) return modelObj.optBoolean("vision", false);
        }
        if (isAutoRouterModel(modelId)) return true;
        String id = modelId.toLowerCase(Locale.US);
        String desc = description == null ? "" : description.toLowerCase(Locale.US);
        if (desc.contains("text-only") || desc.contains("text only")) return false;
        if (desc.contains("multimodal") || desc.contains("vision") || desc.contains("image input")) return true;
        if (id.contains("vision") || id.contains("-vl") || id.contains("vl-")
                || id.contains("multimodal") || id.contains("gpt-4o") || id.contains("gpt-4.1")
                || id.contains("claude-3") || id.contains("claude-4")
                || id.contains("gemini-") || id.contains("gemma-4-") || id.contains("gemma-3-")) {
            return true;
        }
        return false;
    }

    static boolean modelSupportsThinking(String modelId, String description, JSONObject modelObj) {
        if (modelObj != null) {
            if (modelObj.optBoolean("thinking", false) || modelObj.optBoolean("reasoning", false)) return true;
            JSONArray params = modelObj.optJSONArray("supported_parameters");
            if (params != null) {
                for (int i = 0; i < params.length(); i++) {
                    String p = params.optString(i, "").toLowerCase(Locale.US);
                    if (p.contains("reason") || p.contains("think")) return true;
                }
            }
        }
        String id = modelId.toLowerCase(Locale.US);
        String desc = description == null ? "" : description.toLowerCase(Locale.US);
        if (desc.contains("reasoning") || desc.contains("thinking")) return true;
        return id.contains("-r1") || id.contains("reason") || id.contains("think")
                || id.contains("qwq") || id.contains("nemotron") || id.contains("qwen3")
                || id.contains("gemini-2.5") || id.contains("gemini-3")
                || id.contains("gemma-4-") || id.contains("glm-4.5") || id.contains("gpt-5")
                || id.contains("o1") || id.contains("o3") || id.contains("o4");
    }

    static String modelFamily(String id) {
        int slash = id.indexOf('/');
        if (slash > 0) return id.substring(0, slash).toLowerCase(Locale.US);
        int dash = id.indexOf('-');
        return dash > 0 ? id.substring(0, dash).toLowerCase(Locale.US) : "model";
    }

    static boolean isExcludedGeminiModel(String id, String displayName, String description) {
        String lowerId = id.toLowerCase(Locale.US);
        if (lowerId.startsWith("gemini-1.0") || lowerId.startsWith("gemini-1.5") || lowerId.startsWith("gemini-2.0")) {
            return true;
        }
        if (lowerId.contains("-neon") || lowerId.contains("-argon") || lowerId.contains("-carbon")
                || lowerId.equals("gemini-neon") || lowerId.equals("gemini-argon") || lowerId.equals("gemini-carbon")) {
            return true;
        }
        if (lowerId.contains("computer-use") || lowerId.contains("computer_use") || lowerId.contains("robotics")
                || lowerId.contains("deep-research") || lowerId.contains("learnlm") || lowerId.contains("nano-banana")
                || lowerId.contains("native-audio") || lowerId.contains("-live") || lowerId.contains("bidi")
                || lowerId.contains("aqa") || lowerId.contains("-image") || lowerId.contains("tuning")) {
            return true;
        }
        return isExcludedNonChatModel(id, displayName, description);
    }

    static String friendlyGeminiName(String modelId) {
        String id = modelId.trim();
        if ("gemini-3.5-flash-lite".equals(id)) return "Gemini 3.5 Flash-Lite";
        if ("gemini-3.8-flash".equals(id)) return "Gemini 3.8 Flash";
        if ("gemma-4-26b-a4b-it".equals(id)) return "Gemma 4 26B A4B";
        if ("gemma-4-31b-it".equals(id)) return "Gemma 4 31B";
        return id;
    }

    static JSONArray fallbackGeminiModels() throws Exception {
        JSONArray list = new JSONArray();
        for (int i = 0; i < CANDIDATE_MODELS.length; i++) {
            String id = CANDIDATE_MODELS[i];
            list.put(new JSONObject()
                .put("id", id)
                .put("name", friendlyGeminiName(id))
                .put("supportsImages", modelSupportsImages(id))
                .put("supportsThinking", modelSupportsThinking(id, "", null))
                .put("family", id.startsWith("gemma-") ? "gemma" : "gemini")
                .put("provider", "gemini")
                .put("isDefault", i == 0));
        }
        return list;
    }

    static JSONArray listGeminiModels(String key) throws Exception {
        long nowMs = android.os.SystemClock.elapsedRealtime();
        if (cachedGeminiModels != null && (nowMs - cachedGeminiModelsAt) < 300_000L) {
            return cachedGeminiModels;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100");
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("x-goog-api-key", key);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            if (conn.getResponseCode() == 200) {
                String bodyText = AndroidBridge.readBoundedBody(conn.getInputStream(), 2 * 1024 * 1024);
                JSONArray filtered = parseGeminiModelList(new JSONObject(bodyText).optJSONArray("models"));
                if (filtered.length() > 0) {
                    cachedGeminiModels = filtered;
                    cachedGeminiModelsAt = nowMs;
                    return filtered;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return fallbackGeminiModels();
    }

    static JSONArray parseGeminiModelList(JSONArray rawModels) throws Exception {
        JSONArray filtered = new JSONArray();
        if (rawModels == null) return filtered;
        for (int i = 0; i < rawModels.length(); i++) {
            JSONObject entry = toGeminiModelEntry(rawModels.optJSONObject(i));
            if (entry != null) filtered.put(entry);
        }
        return filtered;
    }

    static JSONObject toGeminiModelEntry(JSONObject m) throws Exception {
        if (m == null) return null;
        String fullName = m.optString("name", "");
        String id = fullName.startsWith("models/") ? fullName.substring(7) : fullName;
        String lower = id.toLowerCase(Locale.US);
        String displayName = m.optString("displayName", "").trim();
        String description = m.optString("description", "").trim();
        if ((!lower.startsWith("gemini-") && !lower.startsWith("gemma-"))
                || isExcludedGeminiModel(id, displayName, description)
                || !supportsGeminiChatGeneration(m.optJSONArray("supportedGenerationMethods"))) {
            return null;
        }
        return new JSONObject()
                .put("id", id)
                .put("name", displayName.isEmpty() ? friendlyGeminiName(id) : displayName)
                .put("supportsImages", modelSupportsImages(id, description, null))
                .put("supportsThinking", modelSupportsThinking(id, description, null))
                .put("family", lower.startsWith("gemma-") ? "gemma" : "gemini")
                .put("provider", "gemini")
                .put("isDefault", CANDIDATE_MODELS[0].equals(id));
    }

    static boolean supportsGeminiChatGeneration(JSONArray methods) {
        if (methods == null) return false;
        boolean supportsGenerate = false;
        for (int j = 0; j < methods.length(); j++) {
            String methodName = methods.optString(j);
            if ("embedContent".equals(methodName) || "predict".equals(methodName)) return false;
            if ("generateContent".equals(methodName)) supportsGenerate = true;
        }
        return supportsGenerate;
    }

    static JSONArray listOpenAiModels(String baseUrl, String key, StringBuilder errOut) throws Exception {
        if (baseUrl == null || baseUrl.isEmpty()) {
            return new JSONArray();
        }
        long nowMs = android.os.SystemClock.elapsedRealtime();
        if (cachedModels != null && cachedModels.length() > 0
                && baseUrl.equals(cachedModelsBaseUrl)
                && (nowMs - cachedModelsAt) < 300_000L) {
            return cachedModels;
        }
        HttpURLConnection conn = null;
        try {
            conn = AndroidBridge.openGetWithRedirects(baseUrl + "/models", key);
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                String rawBody = AndroidBridge.readBoundedBody(conn.getInputStream(), 2 * 1024 * 1024).trim();
                JSONArray filtered = parseOpenAiModelList(extractRawModelArray(rawBody));
                if (filtered.length() > 0) {
                    cachedModels = filtered;
                    cachedModelsAt = nowMs;
                    cachedModelsBaseUrl = baseUrl;
                }
                return filtered;
            }
            errOut.append(GeminiFailure.read(code, conn.getErrorStream(), key).message);
        } catch (Exception e) {
            errOut.append(AndroidBridge.sanitizeErrorMessage(e));
        } finally {
            if (conn != null) conn.disconnect();
        }
        return new JSONArray();
    }

    static JSONArray extractRawModelArray(String rawBody) throws Exception {
        if (rawBody.startsWith("[")) return new JSONArray(rawBody);
        if (!rawBody.startsWith("{")) return null;
        JSONObject root = new JSONObject(rawBody);
        JSONArray rawModels = root.optJSONArray("data");
        return rawModels != null ? rawModels : root.optJSONArray("models");
    }

    static JSONArray parseOpenAiModelList(JSONArray rawModels) throws Exception {
        JSONArray filtered = new JSONArray();
        if (rawModels == null) return filtered;
        for (int i = 0; i < rawModels.length(); i++) {
            JSONObject entry = toOpenAiModelEntry(rawModels, i);
            if (entry != null) filtered.put(entry);
        }
        return filtered;
    }

    static JSONObject toOpenAiModelEntry(JSONArray rawModels, int index) throws Exception {
        JSONObject m = rawModels.optJSONObject(index);
        String id = m != null ? m.optString("id", "").trim() : rawModels.optString(index, "").trim();
        if (m != null && id.isEmpty()) id = m.optString("model", "").trim();
        String displayName = m != null ? m.optString("name", "").trim() : "";
        String description = m != null ? m.optString("description", "").trim() : "";
        if (id.isEmpty() || isExcludedNonChatModel(id, displayName, description)) return null;
        return new JSONObject()
                .put("id", id)
                .put("name", displayName.isEmpty() ? id : displayName)
                .put("supportsImages", modelSupportsImages(id, description, m))
                .put("supportsThinking", modelSupportsThinking(id, description, m))
                .put("family", modelFamily(id))
                .put("provider", "openai")
                .put("isDefault", false);
    }

    static boolean shouldUseGemini(String requestedModel, boolean hasGemini, boolean hasOpenAi) {
        if (!hasGemini) return false;
        if (!hasOpenAi) return true;
        if (requestedModel == null || requestedModel.isEmpty() || "auto".equalsIgnoreCase(requestedModel)) {
            return true;
        }
        String lower = requestedModel.toLowerCase(Locale.US);
        if (cachedGeminiModels != null) {
            for (int i = 0; i < cachedGeminiModels.length(); i++) {
                JSONObject m = cachedGeminiModels.optJSONObject(i);
                if (m != null && requestedModel.equals(m.optString("id"))) return true;
            }
        }
        if (cachedModels != null) {
            for (int i = 0; i < cachedModels.length(); i++) {
                JSONObject m = cachedModels.optJSONObject(i);
                if (m != null && requestedModel.equals(m.optString("id"))) return false;
            }
        }
        return !lower.contains("/") && (lower.startsWith("gemini-") || lower.startsWith("gemma-"));
    }

    static JSONObject listModels(SharedPreferences prefs) throws Exception {
        String geminiKey = KeystoreHelper.getGeminiKey(prefs);
        String openAiKey = KeystoreHelper.getAiKey(prefs);
        String baseUrl = KeystoreHelper.getAiBaseUrl(prefs);
        boolean hasGemini = geminiKey != null && !geminiKey.isEmpty();
        boolean hasOpenAi = openAiKey != null && !openAiKey.isEmpty();
        if (!hasGemini && !hasOpenAi) {
            return new JSONObject().put("models", new JSONArray()).put("source", "unconfigured");
        }
        JSONArray combined = new JSONArray();
        if (hasGemini) {
            JSONArray gem = listGeminiModels(geminiKey);
            for (int i = 0; i < gem.length(); i++) combined.put(gem.get(i));
        }
        StringBuilder openAiErr = new StringBuilder();
        if (hasOpenAi && baseUrl != null && !baseUrl.isEmpty()) {
            JSONArray oai = listOpenAiModels(baseUrl, openAiKey, openAiErr);
            for (int i = 0; i < oai.length(); i++) combined.put(oai.get(i));
        }
        JSONObject out = new JSONObject()
            .put("models", combined)
            .put("source", combined.length() > 0 ? "api" : "error");
        if (combined.length() == 0 && openAiErr.length() > 0) {
            out.put("error", openAiErr.toString());
        }
        return out;
    }
}
