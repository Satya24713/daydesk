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

    static final class PlanValidationException extends Exception {
        final String detail;
        PlanValidationException(String detail, Throwable cause) {
            super(INVALID_PLAN, cause);
            this.detail = detail == null ? INVALID_PLAN : detail;
        }
    }

    static String timezone(String value) throws Exception {
        if (value == null || value.length() > 100 || !TIMEZONES.contains(value))
            throw new Exception("Choose a valid timezone.");
        return value;
    }

    static JSONObject result(JSONObject raw) throws Exception {
        return result(raw, TimeZone.getDefault().getID());
    }

    private static JSONArray parseRecallIds(JSONObject raw) throws Exception {
        JSONArray recall = new JSONArray();
        if (!raw.has("recall") || raw.isNull("recall")) return recall;
        if (!(raw.opt("recall") instanceof JSONArray)) throw new Exception("recall must be an array");
        JSONArray values = raw.getJSONArray("recall");
        if (values.length() > 10) throw new Exception("Too many memory requests");
        for (int i = 0; i < values.length(); i++) {
            Object value = values.get(i);
            if (!(value instanceof String) || ((String) value).trim().isEmpty() || ((String) value).length() > 100) {
                throw new Exception("Invalid memory id");
            }
            recall.put(((String) value).trim());
        }
        return recall;
    }

    static JSONObject result(JSONObject raw, String timezone) throws Exception {
        try {
            keys(raw, "reply", "actions", "recall");
            JSONObject normalized = new JSONObject(raw.toString());
            if (!normalized.has("reply") || normalized.isNull("reply")) {
                normalized.put("reply", "");
            }
            string(normalized, "reply", 10000, true, false);
            JSONArray rawActions = raw.opt("actions") instanceof JSONArray
                    ? raw.getJSONArray("actions")
                    : new JSONArray();
            normalized.put("actions", actions(rawActions, timezone));
            JSONArray recall = parseRecallIds(raw);
            JSONArray finalActions = normalized.getJSONArray("actions");
            if (normalized.getString("reply").trim().isEmpty() && recall.length() == 0) {
                if (finalActions.length() > 0) {
                    normalized.put("reply", "Prepared " + finalActions.length()
                            + (finalActions.length() == 1 ? " change" : " changes") + " for review.");
                } else {
                    throw new Exception("A reply is required");
                }
            }
            if (recall.length() > 0 && finalActions.length() > 0) {
                throw new Exception("Finish memory recall before proposing changes");
            }
            normalized.put("recall", recall);
            return normalized;
        } catch (PlanValidationException already) {
            throw already;
        } catch (Exception invalid) {
            Log.w("DaydeskAI", "Plan validation rejected: " + invalid.getMessage(), invalid);
            throw new PlanValidationException(invalid.getMessage(), invalid);
        }
    }

    static JSONArray storedProposal(String raw) throws Exception {
        return storedProposal(raw, TimeZone.getDefault().getID());
    }

    static JSONArray storedProposal(String raw, String timezone) throws Exception {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            JSONArray values;
            if (raw.trim().startsWith("[")) values = new JSONArray(raw);
            else {
                JSONObject envelope = new JSONObject(raw);
                if (!(envelope.opt("actions") instanceof JSONArray)) throw new Exception("Missing actions");
                values = envelope.getJSONArray("actions");
            }
            String tz = (timezone == null || timezone.trim().isEmpty()) ? TimeZone.getDefault().getID() : timezone;
            return actions(values, true, tz);
        } catch (Exception invalid) { throw new Exception(UNAVAILABLE_PLAN, invalid); }
    }

    static JSONArray actions(JSONArray raw) throws Exception {
        return actions(raw, false, TimeZone.getDefault().getID());
    }

    static JSONArray actions(JSONArray raw, String timezone) throws Exception {
        return actions(raw, false, timezone);
    }

    private static void unwrapAndAliasAction(JSONObject action) throws Exception {
        // Alias action/tool/name -> type
        if (!action.has("type") || action.isNull("type")) {
            for (String alias : new String[]{"action", "tool", "name", "op"}) {
                if (action.opt(alias) instanceof String && !action.optString(alias).trim().isEmpty()) {
                    action.put("type", action.optString(alias).trim());
                    break;
                }
            }
        }
        // Unwrap nested data/parameters/arguments/fields/payload or <type> objects from weaker LLMs
        String rawType = action.optString("type", "").trim().toLowerCase(java.util.Locale.US);
        String[] wrappers = new String[]{"data", "parameters", "arguments", "fields", "payload", "task", "journal", "metric", "memory", "profile", rawType};
        for (String w : wrappers) {
            if (w == null || w.isEmpty()) continue;
            Object nested = action.opt(w);
            if (nested instanceof JSONObject) {
                JSONObject obj = (JSONObject) nested;
                Iterator<String> it = obj.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    if (!action.has(k) || action.isNull(k)) {
                        action.put(k, obj.opt(k));
                    }
                }
                action.remove(w);
            }
        }
        // Normalize common weak-LLM action type aliases
        String type = action.optString("type", "").trim().toLowerCase(java.util.Locale.US);
        switch (type) {
            case "create_task":
            case "add_task":
            case "new_task":
                type = "task";
                break;
            case "update_task":
            case "edit_task":
            case "reschedule_task":
            case "complete_task":
                type = "task_update";
                break;
            case "delete_task":
            case "remove_task":
                type = "task_delete";
                break;
            case "create_journal":
            case "add_journal":
                type = "journal";
                break;
            case "update_journal":
            case "edit_journal":
                type = "journal_update";
                break;
            case "delete_journal":
            case "remove_journal":
                type = "journal_delete";
                break;
            case "update_profile":
                type = "profile";
                break;
            case "create_metric":
            case "add_metric":
            case "create_tracker":
            case "add_tracker":
                type = "metric";
                break;
            case "update_metric":
            case "update_tracker":
                type = "metric_update";
                break;
            case "delete_metric":
            case "delete_tracker":
                type = "metric_delete";
                break;
            case "log_metric":
            case "log_tracker":
            case "add_metric_entry":
            case "create_metric_entry":
                type = "metric_entry";
                break;
            case "update_metric_entry":
                type = "metric_entry_update";
                break;
            case "delete_metric_entry":
                type = "metric_entry_delete";
                break;
            case "create_memory":
            case "add_memory":
            case "save_memory":
                type = "memory";
                break;
            case "update_memory":
            case "edit_memory":
                type = "memory_update";
                break;
            case "delete_memory":
            case "remove_memory":
                type = "memory_delete";
                break;
            default:
                break;
        }
        if (!type.isEmpty()) action.put("type", type);
    }

    private static void coerceBoolean(JSONObject action, String field) {
        if (!action.has(field) || action.isNull(field)) return;
        Object raw = action.opt(field);
        if (raw instanceof Boolean) return;
        if (raw instanceof String) {
            String s = ((String) raw).trim().toLowerCase(java.util.Locale.US);
            if ("true".equals(s) || "1".equals(s)) {
                try { action.put(field, true); } catch (Exception ignored) {}
            } else if ("false".equals(s) || "0".equals(s)) {
                try { action.put(field, false); } catch (Exception ignored) {}
            }
        }
    }

    private static JSONArray actions(JSONArray raw, boolean allowLegacyTracker, String timezone) throws Exception {
        try {
            if (raw == null) return new JSONArray();
            if (raw.length() > 12) throw new Exception("Too many actions (" + raw.length() + "); maximum is 12 per turn");
            int limit = raw.length();
            JSONArray normalized = new JSONArray();
            for (int i = 0; i < limit; i++) {
                if (!(raw.get(i) instanceof JSONObject)) throw new Exception("Each action must be an object");
                JSONObject action = new JSONObject(raw.getJSONObject(i).toString());
                unwrapAndAliasAction(action);
                string(action, "type", 40, true, true);
                String type = action.getString("type");
                boolean update = type.endsWith("_update");
                boolean delete = type.endsWith("_delete");
                if (update || delete) string(action, "id", 100, true, true);
                switch (type) {
                    case "task": case "task_update":
                        validateTaskAction(action, update, timezone);
                        break;
                    case "tracker":
                        validateLegacyTrackerAction(action, allowLegacyTracker, timezone);
                        break;
                    case "journal": case "journal_update":
                        validateJournalAction(action, update);
                        break;
                    case "profile":
                        validateProfileAction(action);
                        break;
                    case "metric": case "metric_update":
                        validateMetricAction(action, update);
                        break;
                    case "metric_entry": case "metric_entry_update":
                        validateEntryAction(action, update, i, normalized, timezone);
                        break;
                    case "memory": case "memory_update":
                        validateMemoryAction(action, update);
                        break;
                    case "task_delete": case "journal_delete": case "metric_delete": case "metric_entry_delete": case "memory_delete":
                        keys(action, "type", "id");
                        break;
                    default:
                        throw new Exception("Unsupported action");
                }
                if ((update && action.length() == 2) || ("profile".equals(type) && action.length() == 1)) {
                    throw new Exception("An update needs changed fields");
                }
                normalized.put(action);
            }
            return normalized;
        } catch (Exception invalid) {
            Log.w("DaydeskAI", "Action validation rejected: " + invalid.getMessage(), invalid);
            throw new PlanValidationException(invalid.getMessage(), invalid);
        }
    }

    private static void validateTaskAction(JSONObject action, boolean update, String timezone) throws Exception {
        aliasDate(action, "due_at", "due_at_local", "due_date_local", "dueDate", "due", "scheduled_at", "due_date", "start_at", "datetime");
        aliasDate(action, "notes", "description");
        aliasDate(action, "metric_id", "linked_metric_id", "tracker_id");
        keys(action, "type", "id", "title", "notes", "tag", "kind", "priority", "due_at", "done", "metric_id");
        string(action, "title", 240, !update, true);
        optionalText(action, "notes", 5000);
        optionalText(action, "tag", 60);
        optionalText(action, "metric_id", 100);
        choice(action, "kind", "task|event", update ? null : "task");
        choice(action, "priority", "normal|high|low", update ? null : "normal");
        date(action, "due_at", false, true, timezone);
        coerceBoolean(action, "done");
        if (action.has("done") && !(action.opt("done") instanceof Boolean)) throw new Exception("done must be boolean");
        if (!update) {
            action.remove("id");
            action.remove("done");
            if (action.optString("metric_id", "").trim().isEmpty()) {
                action.remove("metric_id");
            }
        }
    }

    private static void validateLegacyTrackerAction(JSONObject action, boolean allowLegacyTracker, String timezone) throws Exception {
        if (!allowLegacyTracker) throw new Exception("Unsupported action");
        aliasDate(action, "due_at", "due_at_local", "due_date_local", "dueDate");
        keys(action, "type", "title", "due_at");
        string(action, "title", 240, true, true);
        date(action, "due_at", false, true, timezone);
    }

    private static void validateJournalAction(JSONObject action, boolean update) throws Exception {
        keys(action, "type", "id", "body", "summary");
        if (!update) action.remove("id");
        string(action, "body", 12000, !update, true);
        optionalText(action, "summary", 2000);
    }

    private static void validateProfileAction(JSONObject action) throws Exception {
        keys(action, "type", "name", "role", "context", "goals", "timezone");
        string(action, "name", 100, false, true);
        optionalText(action, "role", 100);
        optionalText(action, "context", 1000);
        optionalText(action, "goals", 2000);
        if (action.has("timezone")) {
            string(action, "timezone", 100, true, true);
            timezone(action.getString("timezone"));
        }
    }

    private static void validateMetricAction(JSONObject action, boolean update) throws Exception {
        keys(action, "type", "id", "title", "metric_type", "unit", "goal", "frequency", "aggregation", "category", "tags", "notes", "icon", "pinned");
        if (!update) action.remove("id");
        string(action, "title", 240, !update, true);
        choice(action, "metric_type", "quantity|duration|count|score|event|yes_no|time_interval", update ? null : "quantity");
        choice(action, "frequency", "daily|weekly|monthly", update ? null : "daily");
        choice(action, "aggregation", "sum|average|count|latest|max|streak|percentage", update ? null : "sum");
        optionalText(action, "unit", 40);
        optionalText(action, "category", 120);
        optionalText(action, "tags", 500);
        optionalText(action, "notes", 5000);
        optionalText(action, "icon", 32);
        coerceBoolean(action, "pinned");
        if (action.has("pinned") && action.isNull("pinned")) action.remove("pinned");
        if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) throw new Exception("pinned must be boolean");
        if (action.has("goal") && !action.isNull("goal") && number(action, "goal") <= 0) throw new Exception("goal must be positive");
        if ("time_interval".equals(action.optString("metric_type")) && (!update || action.has("unit"))) {
            String unit = action.optString("unit", "").trim().toLowerCase(java.util.Locale.US);
            if (!unit.matches("m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds")) {
                throw new Exception("Invalid interval unit");
            }
        }
    }

    private static void validateEntryAction(JSONObject action, boolean update, int index, JSONArray normalized, String timezone) throws Exception {
        aliasDate(action, "recorded_at", "recorded_at_local");
        aliasDate(action, "end_at", "end_at_local");
        keys(action, "type", "id", "metric_id", "metric_ref", "value", "recorded_at", "end_at", "notes", "tags");
        if (!update) action.remove("id");
        if (action.isNull("metric_id")) action.remove("metric_id");
        if (action.isNull("metric_ref")) action.remove("metric_ref");
        string(action, "metric_id", 100, false, true);
        if (action.has("metric_ref")) {
            double refIndex = number(action, "metric_ref");
            if (update || action.has("metric_id") || refIndex != Math.floor(refIndex) || refIndex < 0 || refIndex >= index
                || !"metric".equals(normalized.getJSONObject((int) refIndex).getString("type"))) {
                throw new Exception("Invalid metric reference");
            }
        } else if (!update && !action.has("metric_id")) {
            throw new Exception("An entry needs a tracker");
        }
        date(action, "recorded_at", !update, false, timezone);
        date(action, "end_at", false, true, timezone);
        if (!update && (!action.has("value") || action.isNull("value")) && action.has("end_at") && !action.isNull("end_at")) {
            action.put("value", 0);
        }
        if (!update || action.has("value")) number(action, "value");
        if (action.has("recorded_at") && !action.isNull("end_at") && action.has("end_at")
            && action.getString("end_at").compareTo(action.getString("recorded_at")) <= 0) {
            throw new Exception("Invalid interval end");
        }
        optionalText(action, "notes", 5000);
        optionalText(action, "tags", 500);
    }

    private static void validateMemoryAction(JSONObject action, boolean update) throws Exception {
        if (!update) {
            keys(action, "type", "title", "filename", "content", "summary", "pinned");
            action.remove("id");
            string(action, "title", 240, true, true);
            string(action, "filename", 120, true, true);
            if (action.has("filename") && !action.getString("filename").matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")) {
                throw new Exception("Invalid Markdown filename");
            }
            string(action, "content", 20000, true, true);
            optionalText(action, "summary", 500);
            coerceBoolean(action, "pinned");
            if (action.has("pinned") && action.isNull("pinned")) action.remove("pinned");
            if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) throw new Exception("pinned must be boolean");
            return;
        }
        keys(action, "type", "id", "title", "filename", "content", "summary", "pinned", "mode", "old_string", "new_string");
        string(action, "title", 240, false, true);
        string(action, "filename", 120, false, true);
        if (action.has("filename") && !action.getString("filename").matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")) {
            throw new Exception("Invalid Markdown filename");
        }
        optionalText(action, "summary", 500);
        coerceBoolean(action, "pinned");
        if (action.has("pinned") && action.isNull("pinned")) action.remove("pinned");
        if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) throw new Exception("pinned must be boolean");

        if (action.has("mode") && !action.isNull("mode")) {
            choice(action, "mode", "replace|append|patch", null);
        } else {
            action.remove("mode");
        }
        String mode = action.optString("mode", "replace");
        if ("patch".equals(mode)) {
            string(action, "old_string", 10000, true, true);
            if (action.has("new_string") && action.isNull("new_string")) action.put("new_string", "");
            string(action, "new_string", 20000, false, false);
            if (!action.has("new_string")) action.put("new_string", "");
            action.remove("content");
        } else if ("append".equals(mode)) {
            string(action, "content", 20000, true, true);
            action.remove("old_string");
            action.remove("new_string");
        } else {
            string(action, "content", 20000, false, true);
            action.remove("old_string");
            action.remove("new_string");
        }
    }

    private static void aliasDate(JSONObject value, String target, String... aliases) throws Exception {
        if (value.has(target) && !value.isNull(target)) {
            Object existing = value.opt(target);
            if (!(existing instanceof String) || !((String) existing).trim().isEmpty()) return;
        }
        for (String alias : aliases) {
            if (value.has(alias) && !value.isNull(alias)) {
                Object candidate = value.opt(alias);
                if (candidate instanceof String && ((String) candidate).trim().isEmpty()) continue;
                value.put(target, candidate);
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
        if (!value.has(field)) {
            if (required) {
                throw new Exception(field + " is required");
            }
            return;
        }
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
        String v = value.getString(field).trim().toLowerCase(java.util.Locale.US);
        if ("priority".equals(field)) {
            if ("medium".equals(v) || "med".equals(v) || "default".equals(v)) v = "normal";
            else if ("urgent".equals(v) || "critical".equals(v)) v = "high";
        }
        if (!Arrays.asList(choices.split("\\|")).contains(v)) {
            if (fallback != null) {
                value.put(field, fallback);
                return;
            }
            throw new Exception("Invalid " + field);
        }
        value.put(field, v);
    }

    private static double number(JSONObject value, String field) throws Exception {
        Object raw = value.opt(field);
        double number;
        if (raw instanceof Number) {
            number = ((Number) raw).doubleValue();
        } else if (raw instanceof String) {
            try {
                number = Double.parseDouble(((String) raw).trim());
                value.put(field, number);
            } catch (NumberFormatException e) {
                throw new Exception(field + " must be a number");
            }
        } else {
            throw new Exception(field + " must be a number");
        }
        if (Double.isNaN(number) || Double.isInfinite(number)) throw new Exception(field + " must be finite");
        return number;
    }

    private static void date(JSONObject value, String field, boolean required, boolean nullable, String timezone) throws Exception {
        if (!value.has(field)) {
            if (required) {
                throw new Exception(field + " is required");
            }
            return;
        }
        if (nullable && value.isNull(field)) return;
        string(value, field, 64, true, true);
        String normalized = AssistantTime.normalizeFlexibleTimestamp(value.getString(field), timezone);
        value.put(field, DatabaseHelper.validTimestamp(normalized));
    }
}
