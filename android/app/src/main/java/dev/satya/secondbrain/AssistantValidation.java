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
            case "profile_update":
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
            case "create_reminder":
            case "add_reminder":
                type = "reminder";
                break;
            case "update_reminder":
            case "edit_reminder":
                type = "reminder_update";
                break;
            case "delete_reminder":
            case "remove_reminder":
                type = "reminder_delete";
                break;
            case "create_automation":
            case "add_automation":
                type = "automation";
                break;
            case "update_automation":
            case "edit_automation":
                type = "automation_update";
                break;
            case "delete_automation":
            case "remove_automation":
                type = "automation_delete";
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
                if (!(raw.get(i) instanceof JSONObject)) throw new Exception("actions[" + i + "] must be a JSON object");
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
                        validateMetricAction(action, update, i);
                        break;
                    case "metric_entry": case "metric_entry_update":
                        validateEntryAction(action, update, i, normalized, timezone);
                        break;
                    case "memory": case "memory_update":
                        validateMemoryAction(action, update);
                        break;
                    case "automation": case "automation_update":
                        validateAutomationAction(action, update, i);
                        break;
                    case "reminder": case "reminder_update":
                        validateReminderAction(action, update, timezone);
                        break;
                    case "task_delete": case "journal_delete": case "metric_delete": case "metric_entry_delete": case "memory_delete": case "automation_delete": case "reminder_delete":
                        keys(action, "type", "id");
                        break;
                    default:
                        throw new Exception("actions[" + i + "]: Unsupported action type '" + type
                                + "'. Valid types: task, task_update, task_delete, journal, journal_update, journal_delete, "
                                + "profile, metric, metric_update, metric_delete, metric_entry, metric_entry_update, "
                                + "metric_entry_delete, memory, memory_update, memory_delete, automation, automation_update, automation_delete");
                }
                if ((update && action.length() == 2) || ("profile".equals(type) && action.length() == 1)) {
                    throw new Exception("actions[" + i + "] (" + type + ") needs at least one changed field");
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
        aliasDate(action, "subtasks", "checklist", "steps");
        keys(action, "type", "id", "title", "notes", "tag", "kind", "priority", "due_at", "done", "metric_id", "subtasks", "add_subtasks");
        string(action, "title", 240, !update, true);
        optionalText(action, "notes", 5000);
        optionalText(action, "tag", 60);
        optionalText(action, "metric_id", 100);
        choice(action, "kind", "task|event", update ? null : "task");
        choice(action, "priority", "normal|high|low", update ? null : "normal");
        date(action, "due_at", false, true, timezone);
        coerceBoolean(action, "done");
        if (action.has("done") && !(action.opt("done") instanceof Boolean)) throw new Exception("done must be boolean");
        validateSubtasksField(action, "subtasks");
        if (update) {
            validateSubtasksField(action, "add_subtasks");
            if (action.has("subtasks") && action.has("add_subtasks")) {
                throw new Exception("Use either subtasks or add_subtasks on task_update, not both");
            }
        } else {
            action.remove("id");
            action.remove("done");
            action.remove("add_subtasks");
            if (action.optString("metric_id", "").trim().isEmpty()) {
                action.remove("metric_id");
            }
        }
        if (action.has("notes") && !action.isNull("notes")
                && !action.has("subtasks") && !action.has("add_subtasks")) {
            DatabaseHelper.ExtractedNoteSubtasks extracted =
                    DatabaseHelper.extractChecklistSubtasksFromNotes(action.optString("notes", ""));
            if (extracted.subtasks.length() > 0) {
                action.put("notes", extracted.cleanedNotes);
                action.put(update ? "add_subtasks" : "subtasks", extracted.subtasks);
            }
        }
    }

    private static void validateSubtasksField(JSONObject action, String field) throws Exception {
        if (!action.has(field)) return;
        if (action.isNull(field)) {
            action.remove(field);
            return;
        }
        Object raw = action.opt(field);
        if (!(raw instanceof JSONArray)) {
            throw new Exception(field + " must be an array of strings or {title, done} objects");
        }
        JSONArray arr = (JSONArray) raw;
        if (arr.length() > DatabaseHelper.MAX_SUBTASKS_PER_TASK) {
            throw new Exception(field + " allows at most " + DatabaseHelper.MAX_SUBTASKS_PER_TASK + " items");
        }
        JSONArray normalized = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            Object item = arr.opt(i);
            if (item instanceof String) {
                String t = ((String) item).trim();
                if (t.isEmpty()) continue;
                if (t.length() > DatabaseHelper.MAX_SUBTASK_TITLE_LEN) {
                    throw new Exception(field + "[" + i + "] must be " + DatabaseHelper.MAX_SUBTASK_TITLE_LEN + " characters or fewer");
                }
                normalized.put(new JSONObject().put("title", t).put("done", false));
            } else if (item instanceof JSONObject) {
                JSONObject obj = (JSONObject) item;
                String t = obj.isNull("title") ? "" : obj.optString("title", "").trim();
                if (t.isEmpty()) continue;
                if (t.length() > DatabaseHelper.MAX_SUBTASK_TITLE_LEN) {
                    throw new Exception(field + "[" + i + "].title must be " + DatabaseHelper.MAX_SUBTASK_TITLE_LEN + " characters or fewer");
                }
                JSONObject clean = new JSONObject();
                String subId = obj.isNull("id") ? "" : obj.optString("id", "").trim();
                if (!subId.isEmpty() && subId.length() <= 64) clean.put("id", subId);
                clean.put("title", t);
                clean.put("done", DatabaseHelper.parseSubtaskDone(obj.opt("done")));
                normalized.put(clean);
            } else {
                throw new Exception(field + "[" + i + "] must be a string or {title, done} object");
            }
        }
        action.put(field, normalized);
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
        keys(action, "type", "name", "role", "context", "goals", "timezone",
                "mode", "old_text", "new_text", "section", "content", "profile_md");
        string(action, "name", 100, false, true);
        optionalText(action, "role", 100);
        optionalText(action, "context", 1000);
        optionalText(action, "goals", 2000);
        if (action.has("timezone")) {
            string(action, "timezone", 100, true, true);
            timezone(action.getString("timezone"));
        }
        String mode = "";
        if (action.has("mode") && !action.isNull("mode")) {
            string(action, "mode", 20, true, true);
            mode = action.getString("mode");
            if (!"patch".equals(mode) && !"append_section".equals(mode) && !"replace".equals(mode)) {
                throw new Exception("profile mode must be 'patch', 'append_section', or 'replace'");
            }
        }
        if ("patch".equals(mode)) {
            if (action.has("section") || action.has("content") || action.has("profile_md")) {
                throw new Exception("profile patch cannot be combined with section, content, or profile_md");
            }
            if (!action.has("old_text") || action.isNull("old_text") || !(action.get("old_text") instanceof String)) {
                throw new Exception("profile patch requires old_text");
            }
            String oldText = action.getString("old_text");
            if (oldText.trim().isEmpty() || oldText.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
                throw new Exception("profile patch old_text must be between 1 and " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters");
            }
            if (!action.has("new_text") || action.isNull("new_text") || !(action.get("new_text") instanceof String)) {
                throw new Exception("profile patch requires new_text");
            }
            String newText = action.getString("new_text");
            if (newText.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
                throw new Exception("profile patch new_text must be " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters or fewer");
            }
        } else if ("append_section".equals(mode)) {
            if (action.has("old_text") || action.has("new_text") || action.has("profile_md")) {
                throw new Exception("profile append_section cannot be combined with old_text, new_text, or profile_md");
            }
            string(action, "section", 120, true, true);
            if (!action.has("content") || action.isNull("content") || !(action.get("content") instanceof String)) {
                throw new Exception("profile append_section requires content");
            }
            String content = action.getString("content");
            if (content.trim().isEmpty() || content.length() > 1500) {
                throw new Exception("profile append_section content must be between 1 and 1500 characters");
            }
        } else if ("replace".equals(mode)) {
            if (action.has("old_text") || action.has("new_text") || action.has("section") || action.has("content")) {
                throw new Exception("profile replace cannot be combined with patch or append_section fields");
            }
            if (!action.has("profile_md") || action.isNull("profile_md") || !(action.get("profile_md") instanceof String)) {
                throw new Exception("profile replace requires profile_md");
            }
            String profileMd = action.getString("profile_md");
            if (profileMd.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
                throw new Exception("profile_md must be " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters or fewer");
            }
        } else {
            if (action.has("old_text") || action.has("new_text")) {
                throw new Exception("Set mode: 'patch' when using old_text and new_text");
            }
            if (action.has("section") || action.has("content")) {
                throw new Exception("Set mode: 'append_section' when using section and content");
            }
            if (action.has("profile_md")) {
                if (action.isNull("profile_md") || !(action.get("profile_md") instanceof String)) {
                    throw new Exception("profile_md must be a string");
                }
                if (action.getString("profile_md").length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
                    throw new Exception("profile_md must be " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters or fewer");
                }
            }
        }
    }

    private static void validateMetricAction(JSONObject action, boolean update, int index) throws Exception {
        keys(action, "type", "id", "title", "metric_type", "unit", "goal", "frequency", "aggregation", "category", "tags", "notes", "icon", "pinned");
        if (!update) action.remove("id");
        coerceTagsString(action, index);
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
        if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) {
            throw new Exception("actions[" + index + "].pinned must be a boolean (true or false)");
        }
        if (action.has("goal") && !action.isNull("goal") && number(action, "goal") <= 0) {
            throw new Exception("actions[" + index + "].goal must be a positive number");
        }
        if ("time_interval".equals(action.optString("metric_type")) && (!update || action.has("unit"))) {
            String unit = action.optString("unit", "").trim().toLowerCase(java.util.Locale.US);
            if (!unit.matches("m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds")) {
                throw new Exception("actions[" + index + "].unit ('" + unit
                        + "') is invalid for metric_type 'time_interval'. Use a time unit such as 'hours', 'minutes', or 'seconds'.");
            }
        }
    }

    private static void validateEntryAction(JSONObject action, boolean update, int index, JSONArray normalized, String timezone) throws Exception {
        aliasDate(action, "recorded_at", "recorded_at_local", "start_at", "start_time", "started_at");
        aliasDate(action, "end_at", "end_at_local", "end_time", "ended_at");
        keys(action, "type", "id", "metric_id", "metric_ref", "value", "recorded_at", "end_at", "notes", "tags");
        if (!update) action.remove("id");
        if (action.isNull("metric_id")) action.remove("metric_id");
        if (action.isNull("metric_ref")) action.remove("metric_ref");
        coerceTagsString(action, index);
        string(action, "metric_id", 100, false, true);
        int resolvedMetricRef = -1;
        if (action.has("metric_ref")) {
            double refIndex = number(action, "metric_ref");
            if (update || action.has("metric_id") || refIndex != Math.floor(refIndex) || refIndex < 0 || refIndex >= index
                || !"metric".equals(normalized.getJSONObject((int) refIndex).getString("type"))) {
                throw new Exception("actions[" + index + "].metric_ref must be a 0-based integer index pointing to an earlier 'metric' action in the same actions array (and cannot be combined with 'metric_id').");
            }
            resolvedMetricRef = (int) refIndex;
        } else if (!update && !action.has("metric_id")) {
            throw new Exception("actions[" + index + "] (metric_entry) requires either 'metric_id' (existing tracker ID) or 'metric_ref' (0-based index of an earlier 'metric' action in the same actions array).");
        }
        date(action, "recorded_at", !update, false, timezone);
        date(action, "end_at", false, true, timezone);
        boolean valueOmitted = !action.has("value") || action.isNull("value");
        boolean hasEndAt = action.has("end_at") && !action.isNull("end_at");
        if (!update && valueOmitted && hasEndAt) {
            if (resolvedMetricRef >= 0) {
                String refMetricType = normalized.getJSONObject(resolvedMetricRef).optString("metric_type", "quantity");
                if (!"time_interval".equals(refMetricType)) {
                    throw new Exception("actions[" + index + "] omits 'value' with 'end_at', which only auto-calculates for metric_type 'time_interval' (actions[" + resolvedMetricRef + "] has metric_type '" + refMetricType + "'). Set actions[" + resolvedMetricRef + "].metric_type to 'time_interval' with unit 'hours' or 'minutes', or provide a numeric 'value'.");
                }
            }
            action.put("value", 0);
        }
        if (!update || action.has("value")) number(action, "value");
        if (action.has("recorded_at") && hasEndAt
            && action.getString("end_at").compareTo(action.getString("recorded_at")) <= 0) {
            throw new Exception("actions[" + index + "].end_at (" + action.getString("end_at")
                    + ") must be strictly after recorded_at (" + action.getString("recorded_at")
                    + "). For time_interval entries, recorded_at is the interval START time (not the current clock time), and end_at is the interval END time (use the next calendar date for overnight intervals).");
        }
        optionalText(action, "notes", 5000);
        optionalText(action, "tags", 500);
    }

    private static void validateMemoryAction(JSONObject action, boolean update) throws Exception {
        if (!update) {
            keys(action, "type", "title", "filename", "content", "summary", "area", "pinned");
            action.remove("id");
            string(action, "title", 240, true, true);
            string(action, "filename", 120, true, true);
            if (action.has("filename") && !action.getString("filename").matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")) {
                throw new Exception("Invalid Markdown filename");
            }
            string(action, "content", 20000, true, true);
            optionalText(action, "summary", 500);
            if (action.has("area") && !action.isNull("area")) {
                choice(action, "area", "note|solution", null);
            } else {
                action.remove("area");
            }
            coerceBoolean(action, "pinned");
            if (action.has("pinned") && action.isNull("pinned")) action.remove("pinned");
            if (action.has("pinned") && !(action.opt("pinned") instanceof Boolean)) throw new Exception("pinned must be boolean");
            return;
        }
        keys(action, "type", "id", "title", "filename", "content", "summary", "area", "pinned", "mode", "old_string", "new_string");
        if (action.has("area") && !action.isNull("area")) {
            choice(action, "area", "note|solution", null);
        } else {
            action.remove("area");
        }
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

    private static void validateReminderAction(JSONObject action, boolean update, String planningTimezone) throws Exception {
        if (!update) {
            keys(action, "type", "section", "title", "notes", "next_trigger_at", "repeat_rule", "lead_time_mins", "enabled");
            action.remove("id");
            string(action, "title", 240, true, true);
            optionalText(action, "section", 80);
            if (!action.has("section") || action.optString("section", "").trim().isEmpty()) {
                action.put("section", "Birthdays");
            }
            optionalText(action, "notes", 2000);
            date(action, "next_trigger_at", true, false, planningTimezone);
            if (action.has("repeat_rule") && !action.isNull("repeat_rule")) {
                choice(action, "repeat_rule", "once|daily|weekly|monthly|yearly", null);
            } else {
                action.put("repeat_rule", "once");
            }
            if (action.has("lead_time_mins") && !action.isNull("lead_time_mins")) {
                int mins = action.optInt("lead_time_mins", 0);
                if (mins < 0 || mins > 43200) throw new Exception("lead_time_mins must be between 0 and 43200");
                action.put("lead_time_mins", mins);
            }
            coerceBoolean(action, "enabled");
            if (action.has("enabled") && action.isNull("enabled")) action.remove("enabled");
            return;
        }
        keys(action, "type", "id", "section", "title", "notes", "next_trigger_at", "repeat_rule", "lead_time_mins", "enabled");
        string(action, "title", 240, false, true);
        optionalText(action, "section", 80);
        optionalText(action, "notes", 2000);
        if (action.has("next_trigger_at") && !action.isNull("next_trigger_at")) {
            date(action, "next_trigger_at", false, false, planningTimezone);
        }
        if (action.has("repeat_rule") && !action.isNull("repeat_rule")) {
            choice(action, "repeat_rule", "once|daily|weekly|monthly|yearly", null);
        } else {
            action.remove("repeat_rule");
        }
        if (action.has("lead_time_mins") && !action.isNull("lead_time_mins")) {
            int mins = action.optInt("lead_time_mins", 0);
            if (mins < 0 || mins > 43200) throw new Exception("lead_time_mins must be between 0 and 43200");
            action.put("lead_time_mins", mins);
        }
        coerceBoolean(action, "enabled");
        if (action.has("enabled") && action.isNull("enabled")) action.remove("enabled");
    }


    private static void coerceTagsString(JSONObject action, int index) throws Exception {
        if (!action.has("tags") || action.isNull("tags")) return;
        Object raw = action.opt("tags");
        if (raw instanceof JSONArray) {
            JSONArray arr = (JSONArray) raw;
            StringBuilder sb = new StringBuilder();
            for (int j = 0; j < arr.length(); j++) {
                Object item = arr.opt(j);
                if (!(item instanceof String)) {
                    throw new Exception("actions[" + index + "].tags must be a comma-separated string (e.g. \"sleep, health\")");
                }
                String trimmed = ((String) item).trim();
                if (!trimmed.isEmpty()) {
                    if (sb.length() > 0) sb.append(", ");
                    sb.append(trimmed);
                }
            }
            action.put("tags", sb.toString());
        } else if (!(raw instanceof String)) {
            throw new Exception("actions[" + index + "].tags must be a comma-separated string (e.g. \"sleep, health\")");
        }
    }

    private static void validateAutomationAction(JSONObject action, boolean update, int index) throws Exception {
        keys(action, "type", "id", "name", "enabled", "time_hhmm", "days", "prompt",
                "include_tasks", "include_trackers", "include_journal", "memory_ids",
                "allow_proposals", "skill_slug");
        if (!update) action.remove("id");
        string(action, "name", 120, !update, true);
        if (action.has("time_hhmm") || !update) {
            string(action, "time_hhmm", 10, !update, true);
            String hhmm = action.optString("time_hhmm", "").trim();
            if (!hhmm.matches("^([01]\\d|2[0-3]):[0-5]\\d$")) {
                throw new Exception("actions[" + index + "].time_hhmm ('" + hhmm + "') must be a valid 24-hour time in HH:MM format (e.g. \"08:00\" or \"20:30\").");
            }
            action.put("time_hhmm", hhmm);
        }
        string(action, "prompt", 4000, !update, true);
        for (String boolField : new String[]{"enabled", "include_tasks", "include_trackers", "include_journal", "allow_proposals"}) {
            coerceBoolean(action, boolField);
            if (action.has(boolField) && action.isNull(boolField)) action.remove(boolField);
            if (action.has(boolField) && !(action.opt(boolField) instanceof Boolean)) {
                throw new Exception("actions[" + index + "]." + boolField + " must be a boolean (true or false).");
            }
        }
        if (action.has("days")) {
            if (action.isNull("days")) {
                action.remove("days");
            } else if (!(action.opt("days") instanceof JSONArray)) {
                throw new Exception("actions[" + index + "].days must be an array of weekday codes ([\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]).");
            } else {
                JSONArray rawDays = action.getJSONArray("days");
                JSONArray normalizedDays = new JSONArray();
                Set<String> seen = new HashSet<>();
                Set<String> validDays = new HashSet<>(Arrays.asList("mon", "tue", "wed", "thu", "fri", "sat", "sun"));
                for (int j = 0; j < rawDays.length(); j++) {
                    Object d = rawDays.opt(j);
                    if (!(d instanceof String)) {
                        throw new Exception("actions[" + index + "].days[" + j + "] must be one of mon, tue, wed, thu, fri, sat, sun.");
                    }
                    String norm = ((String) d).trim().toLowerCase(java.util.Locale.US);
                    if (norm.length() > 3) norm = norm.substring(0, 3);
                    if (!validDays.contains(norm)) {
                        throw new Exception("actions[" + index + "].days[" + j + "] ('" + d + "') must be one of mon, tue, wed, thu, fri, sat, sun.");
                    }
                    if (seen.add(norm)) normalizedDays.put(norm);
                }
                if (normalizedDays.length() == 0) {
                    throw new Exception("actions[" + index + "].days must contain at least one weekday (mon..sun).");
                }
                action.put("days", normalizedDays);
            }
        }
        if (action.has("skill_slug")) {
            if (action.isNull("skill_slug")) {
                action.put("skill_slug", "");
            } else if (!(action.opt("skill_slug") instanceof String)) {
                throw new Exception("actions[" + index + "].skill_slug must be a string.");
            } else {
                String rawSlug = action.getString("skill_slug").trim();
                if (!rawSlug.isEmpty()) {
                    String normSlug = SkillRegistry.normalizeSlug(rawSlug);
                    if (!SkillRegistry.isValidSlug(normSlug)) {
                        throw new Exception("actions[" + index + "].skill_slug ('" + rawSlug + "') must match [a-z0-9_-]{1,48}.");
                    }
                    action.put("skill_slug", normSlug);
                } else {
                    action.put("skill_slug", "");
                }
            }
        }
        if (action.has("memory_ids")) {
            if (action.isNull("memory_ids")) {
                action.remove("memory_ids");
            } else if (!(action.opt("memory_ids") instanceof JSONArray)) {
                throw new Exception("actions[" + index + "].memory_ids must be an array of memory ID strings.");
            } else {
                JSONArray rawMemIds = action.getJSONArray("memory_ids");
                JSONArray cleanMemIds = new JSONArray();
                for (int j = 0; j < rawMemIds.length(); j++) {
                    Object m = rawMemIds.opt(j);
                    if (!(m instanceof String) || ((String) m).trim().isEmpty()) {
                        throw new Exception("actions[" + index + "].memory_ids[" + j + "] must be a non-empty memory ID string.");
                    }
                    cleanMemIds.put(((String) m).trim());
                }
                action.put("memory_ids", cleanMemIds);
            }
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
