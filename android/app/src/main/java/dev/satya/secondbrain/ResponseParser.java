package dev.satya.secondbrain;

import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

final class ResponseParser {
    private ResponseParser() { }

    /**
     * Extracts readable partial text for streaming SQLite checkpoints.
     * Supports both plain Markdown (native tools) and partial JSON envelopes ({"reply":"...").
     */
    static String extractPartialReplyForCheckpoint(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String trimmed = raw.trim();
        if (!trimmed.startsWith("{")) return raw;
        try {
            JSONObject obj = new JSONObject(trimmed);
            if (obj.has("reply")) return obj.optString("reply", "");
        } catch (Exception ignored) { }
        int idx = trimmed.indexOf("\"reply\"");
        if (idx < 0) return "";
        int colon = trimmed.indexOf(':', idx + 7);
        if (colon < 0) return "";
        int startQuote = trimmed.indexOf('"', colon + 1);
        if (startQuote < 0) return "";
        StringBuilder out = new StringBuilder();
        boolean escaped = false;
        for (int i = startQuote + 1; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (escaped) {
                if (c == 'n') out.append('\n');
                else if (c == 'r') out.append('\r');
                else if (c == 't') out.append('\t');
                else out.append(c);
                escaped = false;
            } else if (c == '\\') {
                escaped = true;
            } else if (c == '"') {
                break;
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    static String stripTrailingJsonCommas(String input) {
        if (input == null || input.isEmpty()) return "";
        StringBuilder out = new StringBuilder(input.length());
        boolean inString = false;
        boolean escaped = false;
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (inString) {
                out.append(c);
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inString = false;
                }
                continue;
            }
            if (c == '"') {
                inString = true;
            } else if (c == ',' && isTrailingCommaBeforeClosing(input, i)) {
                continue;
            }
            out.append(c);
        }
        return out.toString();
    }

    static boolean isTrailingCommaBeforeClosing(String input, int commaIndex) {
        int j = commaIndex + 1;
        while (j < input.length() && Character.isWhitespace(input.charAt(j))) j++;
        return j < input.length() && (input.charAt(j) == '}' || input.charAt(j) == ']');
    }

    static JSONObject parseXmlToolCalls(String text, String timezone) throws Exception {
        java.util.regex.Pattern callPat = java.util.regex.Pattern.compile(
                "<tool_call>\\s*(.*?)\\s*</tool_call>",
                java.util.regex.Pattern.DOTALL | java.util.regex.Pattern.CASE_INSENSITIVE
        );
        java.util.regex.Pattern argPat = java.util.regex.Pattern.compile(
                "<arg_key>\\s*(.*?)\\s*</arg_key>\\s*<arg_value>\\s*(.*?)\\s*</arg_value>",
                java.util.regex.Pattern.DOTALL | java.util.regex.Pattern.CASE_INSENSITIVE
        );
        java.util.regex.Matcher m = callPat.matcher(text);
        JSONArray actions = new JSONArray();
        while (m.find()) {
            String inner = m.group(1) == null ? "" : m.group(1).trim();
            JSONObject act = parseSingleXmlToolCall(inner, argPat);
            if (act != null) actions.put(act);
        }
        if (actions.length() == 0) return null;
        String replyText = callPat.matcher(text).replaceAll("").trim();
        JSONObject obj = new JSONObject()
                .put("reply", replyText)
                .put("actions", actions)
                .put("recall", new JSONArray());
        return AssistantValidation.result(obj, timezone);
    }

    static JSONObject parseSingleXmlToolCall(String inner, java.util.regex.Pattern argPat) throws Exception {
        if (inner.isEmpty()) return null;
        if (inner.startsWith("{") && inner.endsWith("}")) {
            try {
                return new JSONObject(stripTrailingJsonCommas(inner));
            } catch (Exception invalid) {
                android.util.Log.w("DaydeskAI", "Malformed JSON inside <tool_call>: " + invalid.getMessage(), invalid);
                throw new Exception(AssistantValidation.INVALID_PLAN, invalid);
            }
        }
        int firstArg = inner.toLowerCase(Locale.US).indexOf("<arg_key>");
        String toolType = (firstArg >= 0 ? inner.substring(0, firstArg) : inner).trim();
        JSONObject act = new JSONObject();
        if (!toolType.isEmpty()) act.put("type", toolType);
        java.util.regex.Matcher am = argPat.matcher(inner);
        while (am.find()) {
            String k = am.group(1) == null ? "" : am.group(1).trim();
            String v = am.group(2) == null ? "" : am.group(2).trim();
            if (!k.isEmpty()) act.put(k, parseXmlArgValue(v));
        }
        return act.length() > 0 ? act : null;
    }

    static Object parseXmlArgValue(String v) {
        if ("null".equalsIgnoreCase(v)) return JSONObject.NULL;
        if ("true".equalsIgnoreCase(v)) return true;
        if ("false".equalsIgnoreCase(v)) return false;
        return v;
    }

    static String stripThinkBlocks(String text) {
        if (text == null || text.isEmpty()) return "";
        try {
            StringBuilder out = new StringBuilder();
            AndroidBridge.ThinkTagRouter router = new AndroidBridge.ThinkTagRouter();
            router.push(text, out, ignored -> { });
            router.flush(out, ignored -> { });
            return out.toString().trim();
        } catch (Exception ignored) {
            return text.trim();
        }
    }

    static String extractFencedJson(String cleaned) {
        int fenceStart = cleaned.indexOf("```");
        if (fenceStart < 0) return cleaned;
        int nl = cleaned.indexOf('\n', fenceStart);
        if (nl < 0) return cleaned;
        int fenceEnd = cleaned.indexOf("```", nl + 1);
        if (fenceEnd > nl) {
            String fenced = cleaned.substring(nl + 1, fenceEnd).trim();
            return (fenced.startsWith("{") && fenced.endsWith("}")) ? fenced : cleaned;
        }
        if (!cleaned.startsWith("```")) return cleaned;
        String trimmed = cleaned.substring(nl + 1).trim();
        return trimmed.endsWith("```") ? trimmed.substring(0, trimmed.length() - 3).trim() : trimmed;
    }

    static JSONObject parseJsonPlanSlice(String jsonSlice, String timezone) throws Exception {
        try {
            JSONObject obj = new JSONObject(jsonSlice);
            if (!obj.has("actions") && obj.has("reply")) {
                obj.put("actions", new JSONArray());
            }
            return AssistantValidation.result(obj, timezone);
        } catch (AssistantValidation.PlanValidationException planErr) {
            android.util.Log.w("DaydeskAI", "Model JSON plan validation failed: " + planErr.getMessage(), planErr);
            throw planErr;
        } catch (Exception invalid) {
            android.util.Log.w("DaydeskAI", "Model JSON validation failed: " + invalid.getMessage(), invalid);
            throw new Exception(AssistantValidation.INVALID_PLAN, invalid);
        }
    }

    static JSONObject parseModelJson(String rawText, String timezone) throws Exception {
        String cleaned = stripThinkBlocks(rawText);
        if (cleaned.toLowerCase(Locale.US).contains("<tool_call>")) {
            JSONObject xmlResult = parseXmlToolCalls(cleaned, timezone);
            if (xmlResult != null) return xmlResult;
        }
        cleaned = extractFencedJson(cleaned);
        int firstBrace = cleaned.indexOf('{');
        int lastBrace = cleaned.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            String jsonSlice = stripTrailingJsonCommas(cleaned.substring(firstBrace, lastBrace + 1));
            return parseJsonPlanSlice(jsonSlice, timezone);
        }
        if (cleaned.startsWith("{")) {
            android.util.Log.w("DaydeskAI", "Model returned truncated or malformed JSON");
            throw new Exception(AssistantValidation.INVALID_PLAN);
        }
        if (!cleaned.isEmpty()) {
            JSONObject plain = new JSONObject()
                .put("reply", cleaned)
                .put("actions", new JSONArray())
                .put("recall", new JSONArray());
            return AssistantValidation.result(plain, timezone);
        }
        android.util.Log.w("DaydeskAI", "Model returned empty response");
        throw new Exception(AssistantValidation.INVALID_PLAN);
    }

}
