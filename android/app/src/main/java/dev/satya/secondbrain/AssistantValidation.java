package dev.satya.secondbrain;

import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

/** The model and old conversation rows are untrusted input, including on Android. */
final class AssistantValidation {
    static final String INVALID_PLAN = "The assistant returned an invalid plan. Please ask it to try again.";
    static final String UNAVAILABLE_PLAN = "This saved plan could not be read. Ask the assistant to prepare it again.";
    private static final Set<String> TIMEZONES = new HashSet<>(Arrays.asList(TimeZone.getAvailableIDs()));
    private AssistantValidation() {}

    static String timezone(String value) throws Exception {
        if (value == null || value.length() > 100 || !TIMEZONES.contains(value))
            throw new Exception("Choose a valid timezone.");
        return value;
    }

    static JSONObject result(JSONObject raw) throws Exception {
        return result(raw, TimeZone.getDefault().getID());
    }

    static JSONObject result(JSONObject raw, String timezone) throws Exception {
        try {
            keys(raw, "reply", "actions", "recall");
            JSONObject normalized = new JSONObject(raw.toString());
            string(normalized, "reply", 10000, true, false);
            if (!(raw.opt("actions") instanceof JSONArray)) throw new Exception("actions must be an array");
            normalized.put("actions", actions(raw.getJSONArray("actions"), timezone));
            JSONArray recall = new JSONArray();
            if (raw.has("recall") && !raw.isNull("recall")) {
                if (!(raw.opt("recall") instanceof JSONArray)) throw new Exception("recall must be an array");
                JSONArray values = raw.getJSONArray("recall");
                if (values.length() > 10) throw new Exception("Too many memory requests");
                for (int i = 0; i < values.length(); i++) {
                    Object value = values.get(i);
                    if (!(value instanceof String) || ((String) value).trim().isEmpty() || ((String) value).length() > 100)
                        throw new Exception("Invalid memory id");
                    recall.put(((String) value).trim());
                }
            }
            if (normalized.getString("reply").trim().isEmpty() && recall.length() == 0)
                throw new Exception("A reply is required");
            if (recall.length() > 0 && normalized.getJSONArray("actions").length() > 0)
                throw new Exception("Finish memory recall before proposing changes");
            normalized.put("recall", recall);
            return normalized;
        } catch (Exception invalid) {
            Log.w("DaydeskAI", "Plan validation rejected: " + invalid.getMessage(), invalid);
            throw new Exception(INVALID_PLAN, invalid);
        }
    }

    static JSONArray storedProposal(String raw) throws Exception {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            JSONArray values;
            if (raw.trim().startsWith("[")) values = new JSONArray(raw);
            else {
                JSONObject envelope = new JSONObject(raw);
                if (!(envelope.opt("actions") instanceof JSONArray)) throw new Exception("Missing actions");
                values = envelope.getJSONArray("actions");
            }
            return actions(values, true, TimeZone.getDefault().getID());
        } catch (Exception invalid) { throw new Exception(UNAVAILABLE_PLAN, invalid); }
    }

    static JSONArray actions(JSONArray raw) throws Exception {
        return actions(raw, false, TimeZone.getDefault().getID());
    }

    static JSONArray actions(JSONArray raw, String timezone) throws Exception {
        return actions(raw, false, timezone);
    }

    private static JSONArray actions(JSONArray raw, boolean allowLegacyTracker, String timezone) throws Exception {
        try {
            if (raw == null || raw.length() > 12) throw new Exception("Up to 12 actions are supported");
            JSONArray normalized = new JSONArray();
            for (int i = 0; i < raw.length(); i++) {
                if (!(raw.get(i) instanceof JSONObject)) throw new Exception("Each action must be an object");
                JSONObject action = new JSONObject(raw.getJSONObject(i).toString());
                string(action, "type", 40, true, true);
                String type = action.getString("type");
                boolean update = type.endsWith("_update");
                boolean delete = type.endsWith("_delete");
                if (update || delete) string(action, "id", 100, true, true);
                switch (type) {
                    case "task": case "task_update":
                        aliasDate(action, "due_at", "due_at_local", "due_date_local");
                        keys(action, "type", "id", "title", "notes", "tag", "kind", "priority", "due_at", "done");
                        string(action, "title", 240, !update, true);
                        optionalText(action, "notes", 5000); optionalText(action, "tag", 60);
                        choice(action, "kind", "task|event", update ? null : "task");
                        choice(action, "priority", "normal|high|low", update ? null : "normal");
                        date(action, "due_at", false, true, timezone);
                        if (action.has("done") && !(action.opt("done") instanceof Boolean)) throw new Exception("done must be boolean");
                        if (!update && (action.has("id") || action.has("done"))) throw new Exception("Unsupported task creation fields");
                        break;
                    case "tracker":
                        if (!allowLegacyTracker) throw new Exception("Unsupported action");
                        aliasDate(action, "due_at", "due_at_local", "due_date_local");
                        keys(action, "type", "title", "due_at");
                        string(action, "title", 240, true, true); date(action, "due_at", false, true, timezone);
                        break;
                    case "journal": case "journal_update":
                        keys(action, "type", "id", "body", "summary");
                        if (!update && action.has("id")) throw new Exception("Unexpected id");
                        string(action, "body", 12000, !update, true); optionalText(action, "summary", 2000);
                        break;
                    case "profile":
                        keys(action, "type", "name", "role", "context", "goals", "timezone");
                        string(action, "name", 100, false, true); optionalText(action, "role", 100);
                        optionalText(action, "context", 1000); optionalText(action, "goals", 2000);
                        if (action.has("timezone")) { string(action, "timezone", 100, true, true); timezone(action.getString("timezone")); }
                        break;
                    case "metric": case "metric_update":
                        keys(action, "type", "id", "title", "metric_type", "unit", "goal", "frequency", "aggregation", "category", "tags", "notes", "icon", "pinned");
                        if (!update && action.has("id")) throw new Exception("Unexpected id");
                        string(action, "title", 240, !update, true);
                        choice(action, "metric_type", "quantity|duration|count|score|event|yes_no|time_interval", update ? null : "quantity");
                        choice(action, "frequency", "daily|weekly|monthly", update ? null : "daily");
                        choice(action, "aggregation", "sum|average|count|latest|max|streak|percentage", update ? null : "sum");
                        optionalText(action, "unit", 40); optionalText(action, "category", 120);
                        optionalText(action, "tags", 500); optionalText(action, "notes", 5000);
                        optionalText(action, "icon", 32);
                        if (action.has("pinned") && action.isNull("pinned")) action.remove("pinned");
                        if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) throw new Exception("pinned must be boolean");
                        if (action.has("goal") && !action.isNull("goal") && number(action, "goal") <= 0) throw new Exception("goal must be positive");
                        if ("time_interval".equals(action.optString("metric_type")) && (!update || action.has("unit"))) {
                            String unit = action.optString("unit", "").trim().toLowerCase(java.util.Locale.US);
                            if (!unit.matches("m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds")) throw new Exception("Invalid interval unit");
                        }
                        break;
                    case "metric_entry": case "metric_entry_update":
                        aliasDate(action, "recorded_at", "recorded_at_local");
                        aliasDate(action, "end_at", "end_at_local");
                        keys(action, "type", "id", "metric_id", "metric_ref", "value", "recorded_at", "end_at", "notes", "tags");
                        if (!update && action.has("id")) throw new Exception("Unexpected id");
                        if (action.isNull("metric_id")) action.remove("metric_id");
                        if (action.isNull("metric_ref")) action.remove("metric_ref");
                        string(action, "metric_id", 100, false, true);
                        if (action.has("metric_ref")) {
                            double index = number(action, "metric_ref");
                            if (update || action.has("metric_id") || index != Math.floor(index) || index < 0 || index >= i
                                || !"metric".equals(normalized.getJSONObject((int) index).getString("type"))) throw new Exception("Invalid metric reference");
                        } else if (!update && !action.has("metric_id")) throw new Exception("An entry needs a tracker");
                        if (!update || action.has("value")) number(action, "value");
                        date(action, "recorded_at", !update, false, timezone); date(action, "end_at", false, true, timezone);
                        if (action.has("recorded_at") && !action.isNull("end_at") && action.has("end_at")
                            && action.getString("end_at").compareTo(action.getString("recorded_at")) <= 0) throw new Exception("Invalid interval end");
                        optionalText(action, "notes", 5000); optionalText(action, "tags", 500);
                        break;
                    case "memory": case "memory_update":
                        keys(action, "type", "id", "title", "filename", "content", "summary");
                        if (!update && action.has("id")) throw new Exception("Unexpected id");
                        string(action, "title", 240, !update, true); string(action, "filename", 120, !update, true);
                        if (action.has("filename") && !action.getString("filename").matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")) throw new Exception("Invalid Markdown filename");
                        string(action, "content", 20000, !update, true); optionalText(action, "summary", 500);
                        break;
                    case "task_delete": case "journal_delete": case "metric_delete": case "metric_entry_delete": case "memory_delete":
                        keys(action, "type", "id"); break;
                    default: throw new Exception("Unsupported action");
                }
                if ((update && action.length() == 2) || ("profile".equals(type) && action.length() == 1)) throw new Exception("An update needs changed fields");
                normalized.put(action);
            }
            return normalized;
        } catch (Exception invalid) {
            Log.w("DaydeskAI", "Action validation rejected: " + invalid.getMessage(), invalid);
            throw new Exception(INVALID_PLAN, invalid);
        }
    }

    private static void aliasDate(JSONObject value, String target, String... aliases) throws Exception {
        if (value.has(target) && !value.isNull(target)) return;
        for (String alias : aliases) {
            if (value.has(alias) && !value.isNull(alias)) {
                value.put(target, value.opt(alias));
                return;
            }
        }
    }

    private static void keys(JSONObject value, String... allowed) {
        Set<String> fields = new HashSet<>(Arrays.asList(allowed));
        List<String> unknown = new ArrayList<>();
        Iterator<String> keys = value.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (!fields.contains(key)) unknown.add(key);
        }
        for (String key : unknown) {
            value.remove(key);
        }
    }

    private static void string(JSONObject value, String field, int max, boolean required, boolean nonempty) throws Exception {
        if (!value.has(field)) { if (required) throw new Exception(field + " is required"); return; }
        Object raw = value.get(field);
        if (!(raw instanceof String)) throw new Exception(field + " must be text");
        String text = (String) raw;
        if (text.length() > max || (nonempty && text.trim().isEmpty())) throw new Exception("Invalid " + field);
    }

    private static void optionalText(JSONObject value, String field, int max) throws Exception {
        if (value.has(field) && value.isNull(field)) value.put(field, "");
        string(value, field, max, false, false);
    }

    private static void choice(JSONObject value, String field, String choices, String fallback) throws Exception {
        if (!value.has(field) || value.isNull(field)) {
            value.remove(field);
            if (fallback != null) value.put(field, fallback);
            return;
        }
        string(value, field, 40, true, true);
        if (!Arrays.asList(choices.split("\\|")).contains(value.getString(field))) throw new Exception("Invalid " + field);
    }

    private static double number(JSONObject value, String field) throws Exception {
        Object raw = value.opt(field);
        if (!(raw instanceof Number)) throw new Exception(field + " must be a number");
        double number = ((Number) raw).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number)) throw new Exception(field + " must be finite");
        return number;
    }

    private static void date(JSONObject value, String field, boolean required, boolean nullable, String timezone) throws Exception {
        if (!value.has(field)) { if (required) throw new Exception(field + " is required"); return; }
        if (nullable && value.isNull(field)) return;
        string(value, field, 64, true, true);
        String normalized = AssistantTime.normalizeFlexibleTimestamp(value.getString(field), timezone);
        value.put(field, DatabaseHelper.validTimestamp(normalized));
    }
}
