package dev.satya.secondbrain;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Atomic AI proposal validation, execution, and summary helper for {@link DatabaseHelper}. */
final class ProposalApplier {
    private ProposalApplier() {}

    static List<String> findMissingActionIds(DatabaseHelper helper, JSONArray actions) {
        List<String> missing = new ArrayList<>();
        if (actions == null || actions.length() == 0) return missing;
        SQLiteDatabase db = helper.getReadableDatabase();
        for (int i = 0; i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a == null) continue;
            String type = a.optString("type", "");
            String table = actionTableName(type);
            if (table == null) continue;
            String id = a.optString("id", "").trim();
            if (id.isEmpty()) {
                missing.add(type + " (empty id)");
                continue;
            }
            if (!recordExistsForUser(helper, db, table, id)) {
                missing.add(type + " id=" + id);
            }
        }
        return missing;
    }

    private static String actionTableName(String type) {
        switch (type) {
            case "task_update":
            case "task_delete":
                return "tasks";
            case "journal_update":
            case "journal_delete":
                return "journal";
            case "metric_update":
            case "metric_delete":
                return "metrics";
            case "metric_entry_update":
            case "metric_entry_delete":
                return "metric_entries";
            case "memory_update":
            case "memory_delete":
                return "memories";
            case "automation_update":
            case "automation_delete":
                return "automations";
            default:
                return null;
        }
    }

    private static boolean recordExistsForUser(DatabaseHelper helper, SQLiteDatabase db, String table, String id) {
        if ("automations".equals(table)) {
            return DatabaseHelper.automationExists(db, id);
        }
        try (Cursor c = db.rawQuery("SELECT 1 FROM " + table + " WHERE id = ? AND user_id = ? LIMIT 1", new String[]{id, DatabaseHelper.DEFAULT_USER_ID})) {
            return c.moveToFirst();
        } catch (Exception ignored) {
            return true;
        }
    }


    static JSONObject applyProposal(DatabaseHelper helper, String messageId) throws Exception {
        return applyProposal(helper, messageId, null);
    }

    static JSONObject applyProposal(DatabaseHelper helper, String messageId, JSONArray selectedIndices) throws Exception {
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            String proposalStr;
            int applied;
            try (Cursor c = db.rawQuery("SELECT proposal, applied FROM messages WHERE id = ? AND user_id = ?", new String[]{messageId, DatabaseHelper.DEFAULT_USER_ID})) {
                if (!c.moveToFirst()) {
                    throw new Exception("This plan could not be found.");
                }
                proposalStr = c.getString(0);
                applied = c.getInt(1);
            }

            if (applied == 1) {
                db.setTransactionSuccessful();
                return new JSONObject().put("ok", true).put("alreadyApplied", true);
            }

            if (proposalStr == null || proposalStr.trim().isEmpty()) {
                markMessageApplied(db, messageId, null);
                db.setTransactionSuccessful();
                return new JSONObject().put("ok", true).put("count", 0);
            }

            // Revalidate the whole proposal before making any changes, including historical rows.
            JSONArray actions = AssistantValidation.storedProposal(proposalStr, helper.getProfileTimezone(db));
            Set<Integer> selected = resolveSelectedActionIndices(actions, selectedIndices);

            HashMap<Integer, String> createdMetrics = new HashMap<>();
            HashMap<Integer, Integer> remappedIndices = new HashMap<>();
            JSONArray appliedActions = new JSONArray();
            JSONArray linkedTrackers = new JSONArray();
            JSONArray affectedTaskIds = new JSONArray();
            int appliedCount = 0;

            for (int i = 0; i < actions.length(); i++) {
                if (!selected.contains(i)) continue;
                JSONObject a = actions.getJSONObject(i);
                recordAppliedAction(a, i, remappedIndices, appliedActions);
                executeProposalAction(helper, a, i, createdMetrics, linkedTrackers, affectedTaskIds);
                appliedCount++;
            }

            String updatedProposal = (selectedIndices != null && appliedCount < actions.length())
                    ? appliedActions.toString()
                    : null;
            markMessageApplied(db, messageId, updatedProposal);

            db.setTransactionSuccessful();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("count", appliedCount);
            if (linkedTrackers.length() > 0) res.put("linkedTrackers", linkedTrackers);
            if (affectedTaskIds.length() > 0) res.put("affectedTaskIds", affectedTaskIds);
            return res;
        } finally {
            db.endTransaction();
        }
    }

    private static void markMessageApplied(SQLiteDatabase db, String messageId, String updatedProposal) throws Exception {
        ContentValues msgCv = new ContentValues();
        msgCv.put("applied", 1);
        if (updatedProposal != null) {
            msgCv.put("proposal", updatedProposal);
        }
        if (db.update("messages", msgCv, "id = ? AND user_id = ? AND applied = 0", new String[]{messageId, DatabaseHelper.DEFAULT_USER_ID}) != 1) {
            throw new Exception("This plan could not be applied. Refresh and try again.");
        }
    }

    private static Set<Integer> resolveSelectedActionIndices(JSONArray actions, JSONArray selectedIndices) throws Exception {
        Set<Integer> selected = new HashSet<>();
        if (selectedIndices == null) {
            for (int i = 0; i < actions.length(); i++) selected.add(i);
            return selected;
        }
        for (int i = 0; i < selectedIndices.length(); i++) {
            Object rawIdx = selectedIndices.opt(i);
            if (!(rawIdx instanceof Number)) throw new Exception("Choose valid changes to apply.");
            double d = ((Number) rawIdx).doubleValue();
            int idx = (int) d;
            if (d != Math.floor(d) || idx < 0 || idx >= actions.length()) {
                throw new Exception("Choose valid changes to apply.");
            }
            selected.add(idx);
        }
        if (selected.isEmpty()) throw new Exception("Select at least one change to apply.");
        for (int idx : selected) {
            JSONObject a = actions.getJSONObject(idx);
            if ("metric_entry".equals(a.optString("type")) && a.has("metric_ref")) {
                if (!selected.contains(a.getInt("metric_ref"))) {
                    throw new Exception("Select the new tracker creation together with its entry.");
                }
            }
        }
        return selected;
    }

    private static void recordAppliedAction(
            JSONObject a,
            int index,
            HashMap<Integer, Integer> remappedIndices,
            JSONArray appliedActions) throws Exception {
        JSONObject savedAction = new JSONObject(a.toString());
        if ("metric_entry".equals(savedAction.optString("type")) && savedAction.has("metric_ref")) {
            Integer mapped = remappedIndices.get(savedAction.getInt("metric_ref"));
            if (mapped != null) savedAction.put("metric_ref", mapped);
        }
        remappedIndices.put(index, appliedActions.length());
        appliedActions.put(savedAction);
    }

    private static void executeProposalAction(DatabaseHelper helper, 
            JSONObject a,
            int index,
            HashMap<Integer, String> createdMetrics,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds) throws Exception {
        String type = a.optString("type", "");
        JSONObject fields = new JSONObject(a.toString());
        fields.remove("type");
        if (executeTaskOrProfileAction(helper, type, a, fields, linkedTrackers, affectedTaskIds)) return;
        if (executeMetricOrMemoryAction(helper, type, a, fields, index, createdMetrics)) return;
        if (executeAutomationAction(helper, type, a, fields)) return;
        throw new Exception("This plan contains an unsupported action. Ask the assistant to try again.");
    }

    private static boolean executeAutomationAction(DatabaseHelper helper, String type, JSONObject a, JSONObject fields) throws Exception {
        if ("automation".equals(type)) {
            helper.saveAutomation(fields);
            return true;
        }
        if ("automation_update".equals(type)) {
            String id = a.getString("id");
            JSONObject existing = helper.getAutomation(id);
            if (existing == null) throw new Exception("Automation not found: " + id);
            JSONObject merged = new JSONObject(existing.toString());
            Iterator<String> keys = fields.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if ("days".equals(key)) {
                    merged.put("days", fields.opt("days"));
                    merged.remove("days_json");
                } else if ("memory_ids".equals(key)) {
                    merged.put("memory_ids", fields.opt("memory_ids"));
                    merged.remove("memory_ids_json");
                } else {
                    merged.put(key, fields.opt(key));
                }
            }
            merged.put("id", id);
            helper.saveAutomation(merged);
            return true;
        }
        if ("automation_delete".equals(type)) {
            helper.deleteAutomation(a.getString("id"));
            return true;
        }
        return false;
    }

    private static boolean executeTaskOrProfileAction(DatabaseHelper helper, 
            String type,
            JSONObject a,
            JSONObject fields,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds) throws Exception {
        switch (type) {
            case "task": {
                String createdId = helper.createTask(fields).getString("id");
                affectedTaskIds.put(createdId);
                String linkedMetric = a.optString("metric_id", "").trim();
                if (!linkedMetric.isEmpty()) {
                    linkedTrackers.put(new JSONObject().put("taskId", createdId).put("metricId", linkedMetric));
                }
                return true;
            }
            case "task_update": {
                String updatedId = a.getString("id");
                helper.updateTask(updatedId, fields);
                affectedTaskIds.put(updatedId);
                if (a.has("metric_id")) {
                    linkedTrackers.put(new JSONObject().put("taskId", updatedId).put("metricId", a.optString("metric_id", "").trim()));
                }
                return true;
            }
            case "task_delete": {
                String deletedId = a.getString("id");
                helper.deleteTask(deletedId);
                affectedTaskIds.put(deletedId);
                return true;
            }
            case "tracker": {
                fields.put("tag", "check-in");
                affectedTaskIds.put(helper.createTask(fields).getString("id"));
                return true;
            }
            case "journal":
                helper.createJournal(fields);
                return true;
            case "journal_update":
                helper.updateJournal(a.getString("id"), fields);
                return true;
            case "journal_delete":
                helper.deleteJournal(a.getString("id"));
                return true;
            case "profile":
                helper.updateProfile(fields);
                return true;
            default:
                return false;
        }
    }

    private static boolean executeMetricOrMemoryAction(DatabaseHelper helper, 
            String type,
            JSONObject a,
            JSONObject fields,
            int index,
            HashMap<Integer, String> createdMetrics) throws Exception {
        switch (type) {
            case "metric":
                createdMetrics.put(index, helper.createMetric(fields).getString("id"));
                return true;
            case "metric_update":
                helper.updateMetric(a.getString("id"), fields);
                return true;
            case "metric_delete":
                helper.deleteMetric(a.getString("id"));
                return true;
            case "metric_entry":
                if (a.has("metric_ref")) {
                    String metricId = createdMetrics.get(a.getInt("metric_ref"));
                    if (metricId == null) throw new Exception("The entry must refer to an earlier tracker creation action.");
                    fields.put("metric_id", metricId);
                }
                helper.createMetricEntry(fields);
                return true;
            case "metric_entry_update":
                helper.updateMetricEntry(a.getString("id"), fields);
                return true;
            case "metric_entry_delete":
                helper.deleteMetricEntry(a.getString("id"));
                return true;
            case "memory":
                helper.createMemory(fields);
                return true;
            case "memory_update":
                helper.updateMemory(a.getString("id"), fields);
                return true;
            case "memory_delete":
                helper.deleteMemory(a.getString("id"));
                return true;
            default:
                return false;
        }
    }

    static String summarizeProposal(String proposalJson) {
        if (proposalJson == null || proposalJson.trim().isEmpty()) return "";
        try {
            JSONArray actions = AssistantValidation.storedProposal(proposalJson);
            if (actions == null || actions.length() == 0) return "";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < actions.length(); i++) {
                JSONObject a = actions.getJSONObject(i);
                if (i > 0) sb.append("; ");
                String type = a.optString("type", "change");
                String label = a.optString("title",
                        a.optString("name",
                                a.optString("filename",
                                        a.has("value") ? String.valueOf(a.opt("value")) : a.optString("id", ""))));
                sb.append(type);
                if (!label.isEmpty()) sb.append(": ").append(label.length() > 40 ? label.substring(0, 40) + "…" : label);
                if (sb.length() >= 380) break;
            }
            return sb.length() > 400 ? sb.substring(0, 400) : sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

}
