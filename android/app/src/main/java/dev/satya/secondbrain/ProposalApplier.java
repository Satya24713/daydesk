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
            case "reminder_update":
            case "reminder_delete":
                return "reminders";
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


    private static final Set<String> ALLOWED_UNDO_TABLES = new HashSet<>(java.util.Arrays.asList(
            "tasks", "journal", "metrics", "metric_entries", "memories",
            "reminders", "automations", "users", "task_tracker_links"
    ));

    private static final Set<String> ALLOWED_PK_COLS = new HashSet<>(java.util.Arrays.asList(
            "id", "task_id"
    ));

    static JSONObject applyProposal(DatabaseHelper helper, String messageId) throws Exception {
        return applyProposal(helper, messageId, null, false);
    }

    static JSONObject applyProposal(DatabaseHelper helper, String messageId, JSONArray selectedIndices) throws Exception {
        return applyProposal(helper, messageId, selectedIndices, false);
    }

    static JSONObject applyProposal(DatabaseHelper helper, String messageId, JSONArray selectedIndices, boolean autoApplied) throws Exception {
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
                markMessageApplied(db, messageId, null, autoApplied, null);
                db.setTransactionSuccessful();
                return new JSONObject().put("ok", true).put("count", 0).put("canUndo", false);
            }

            // Revalidate the whole proposal before making any changes, including historical rows.
            JSONArray actions = AssistantValidation.storedProposal(proposalStr, helper.getProfileTimezone(db));
            Set<Integer> selected = resolveSelectedActionIndices(actions, selectedIndices);

            HashMap<Integer, String> createdMetrics = new HashMap<>();
            HashMap<Integer, Integer> remappedIndices = new HashMap<>();
            JSONArray appliedActions = new JSONArray();
            JSONArray linkedTrackers = new JSONArray();
            JSONArray affectedTaskIds = new JSONArray();
            JSONArray undoEntries = new JSONArray();
            int appliedCount = 0;

            for (int i = 0; i < actions.length(); i++) {
                if (!selected.contains(i)) continue;
                JSONObject a = actions.getJSONObject(i);
                recordAppliedAction(a, i, remappedIndices, appliedActions);
                executeProposalAction(helper, db, a, i, createdMetrics, linkedTrackers, affectedTaskIds, undoEntries);
                appliedCount++;
            }

            String updatedProposal = (selectedIndices != null && appliedCount < actions.length())
                    ? appliedActions.toString()
                    : null;
            markMessageApplied(db, messageId, updatedProposal, autoApplied, undoEntries.length() > 0 ? undoEntries.toString() : null);

            db.setTransactionSuccessful();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("count", appliedCount);
            res.put("canUndo", undoEntries.length() > 0);
            res.put("autoApplied", autoApplied);
            if (linkedTrackers.length() > 0) res.put("linkedTrackers", linkedTrackers);
            if (affectedTaskIds.length() > 0) res.put("affectedTaskIds", affectedTaskIds);
            return res;
        } finally {
            db.endTransaction();
        }
    }

    private static void markMessageApplied(SQLiteDatabase db, String messageId, String updatedProposal, boolean autoApplied, String undoJson) throws Exception {
        ContentValues msgCv = new ContentValues();
        msgCv.put("applied", 1);
        msgCv.put("auto_applied", autoApplied ? 1 : 0);
        if (undoJson != null && !undoJson.isEmpty()) {
            msgCv.put("undo_json", undoJson);
        } else {
            msgCv.putNull("undo_json");
        }
        if (updatedProposal != null) {
            msgCv.put("proposal", updatedProposal);
        }
        if (db.update("messages", msgCv, "id = ? AND user_id = ? AND applied = 0", new String[]{messageId, DatabaseHelper.DEFAULT_USER_ID}) != 1) {
            throw new Exception("This plan could not be applied. Refresh and try again.");
        }
    }

    static JSONObject undoProposal(DatabaseHelper helper, String messageId) throws Exception {
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            int applied;
            String undoStr;
            try (Cursor c = db.rawQuery(
                    "SELECT applied, undo_json FROM messages WHERE id = ? AND user_id = ?",
                    new String[]{messageId, DatabaseHelper.DEFAULT_USER_ID})) {
                if (!c.moveToFirst()) {
                    throw new Exception("This change could not be found.");
                }
                applied = c.getInt(0);
                undoStr = c.isNull(1) ? "" : c.getString(1);
            }
            if (applied != 1) {
                throw new Exception("These changes have already been undone.");
            }
            if (undoStr == null || undoStr.trim().isEmpty()) {
                throw new Exception("Undo is not available for this change.");
            }
            JSONArray entries = new JSONArray(undoStr);
            if (entries.length() == 0) {
                throw new Exception("Undo is not available for this change.");
            }

            Set<String> affectedTaskIds = new LinkedHashSet<>();
            Set<String> affectedMemoryIds = new LinkedHashSet<>();
            Set<String> affectedJournalIds = new LinkedHashSet<>();
            int restoredCount = applyUndoEntries(db, entries, affectedTaskIds, affectedMemoryIds, affectedJournalIds);

            ContentValues msgCv = new ContentValues();
            msgCv.put("applied", 0);
            msgCv.put("auto_applied", 0);
            msgCv.putNull("undo_json");
            db.update("messages", msgCv, "id = ? AND user_id = ?", new String[]{messageId, DatabaseHelper.DEFAULT_USER_ID});

            db.setTransactionSuccessful();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("count", restoredCount);
            if (!affectedTaskIds.isEmpty()) res.put("affectedTaskIds", new JSONArray(affectedTaskIds));
            if (!affectedMemoryIds.isEmpty()) res.put("affectedMemoryIds", new JSONArray(affectedMemoryIds));
            if (!affectedJournalIds.isEmpty()) res.put("affectedJournalIds", new JSONArray(affectedJournalIds));
            return res;
        } finally {
            db.endTransaction();
        }
    }

    static int applyUndoEntries(
            SQLiteDatabase db,
            JSONArray entries,
            Set<String> affectedTaskIds,
            Set<String> affectedMemoryIds,
            Set<String> affectedJournalIds) throws Exception {
        int count = 0;
        for (int i = entries.length() - 1; i >= 0; i--) {
            JSONObject entry = entries.optJSONObject(i);
            if (entry == null) continue;
            String op = entry.optString("op", "");
            String table = entry.optString("table", "");
            String pkCol = entry.optString("pkCol", "id");
            String pkVal = entry.optString("pkVal", "");
            if (!ALLOWED_UNDO_TABLES.contains(table) || !ALLOWED_PK_COLS.contains(pkCol) || pkVal.isEmpty()) {
                continue;
            }
            if ("delete_created".equals(op)) {
                db.delete(table, pkCol + " = ?", new String[]{pkVal});
                trackAffected(table, pkVal, affectedTaskIds, affectedMemoryIds, affectedJournalIds);
                count++;
            } else if ("restore_row".equals(op)) {
                JSONObject cols = entry.optJSONObject("columns");
                JSONObject types = entry.optJSONObject("types");
                if (cols == null) continue;
                ContentValues cv = contentValuesFromSnapshot(cols, types);
                int updated = db.update(table, cv, pkCol + " = ?", new String[]{pkVal});
                if (updated == 0) {
                    db.insertOrThrow(table, null, cv);
                }
                trackAffected(table, pkVal, affectedTaskIds, affectedMemoryIds, affectedJournalIds);
                count++;
            }
        }
        return count;
    }

    private static void trackAffected(
            String table,
            String id,
            Set<String> affectedTaskIds,
            Set<String> affectedMemoryIds,
            Set<String> affectedJournalIds) {
        if ("tasks".equals(table) && affectedTaskIds != null) affectedTaskIds.add(id);
        else if ("memories".equals(table) && affectedMemoryIds != null) affectedMemoryIds.add(id);
        else if ("journal".equals(table) && affectedJournalIds != null) affectedJournalIds.add(id);
    }

    private static JSONObject snapshotRow(SQLiteDatabase db, String table, String pkCol, String pkVal) throws Exception {
        if (!ALLOWED_UNDO_TABLES.contains(table) || !ALLOWED_PK_COLS.contains(pkCol) || pkVal == null || pkVal.isEmpty()) {
            return null;
        }
        try (Cursor c = db.rawQuery("SELECT * FROM " + table + " WHERE " + pkCol + " = ? LIMIT 1", new String[]{pkVal})) {
            if (!c.moveToFirst()) return null;
            return cursorRowToUndoSnapshot(c, table, pkCol, pkVal);
        }
    }

    private static void snapshotRowsWhere(SQLiteDatabase db, JSONArray undoEntries, String table, String whereCol, String whereVal, String pkCol) throws Exception {
        if (!ALLOWED_UNDO_TABLES.contains(table) || !ALLOWED_PK_COLS.contains(pkCol) || whereVal == null || whereVal.isEmpty()) {
            return;
        }
        try (Cursor c = db.rawQuery("SELECT * FROM " + table + " WHERE " + whereCol + " = ?", new String[]{whereVal})) {
            while (c.moveToNext()) {
                int pkIdx = c.getColumnIndex(pkCol);
                String pkVal = pkIdx >= 0 && !c.isNull(pkIdx) ? c.getString(pkIdx) : "";
                if (!pkVal.isEmpty()) {
                    undoEntries.put(cursorRowToUndoSnapshot(c, table, pkCol, pkVal));
                }
            }
        }
    }

    private static JSONObject cursorRowToUndoSnapshot(Cursor c, String table, String pkCol, String pkVal) throws Exception {
        JSONObject cols = new JSONObject();
        JSONObject types = new JSONObject();
        for (int i = 0; i < c.getColumnCount(); i++) {
            String colName = c.getColumnName(i);
            int type = c.getType(i);
            switch (type) {
                case Cursor.FIELD_TYPE_NULL:
                    cols.put(colName, JSONObject.NULL);
                    types.put(colName, "null");
                    break;
                case Cursor.FIELD_TYPE_INTEGER:
                    cols.put(colName, c.getLong(i));
                    types.put(colName, "int");
                    break;
                case Cursor.FIELD_TYPE_FLOAT:
                    cols.put(colName, c.getDouble(i));
                    types.put(colName, "real");
                    break;
                case Cursor.FIELD_TYPE_STRING:
                default:
                    cols.put(colName, c.getString(i));
                    types.put(colName, "text");
                    break;
            }
        }
        return new JSONObject()
                .put("op", "restore_row")
                .put("table", table)
                .put("pkCol", pkCol)
                .put("pkVal", pkVal)
                .put("columns", cols)
                .put("types", types);
    }

    private static ContentValues contentValuesFromSnapshot(JSONObject cols, JSONObject types) {
        ContentValues cv = new ContentValues();
        Iterator<String> keys = cols.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            String type = types != null ? types.optString(key, "text") : "text";
            if ("null".equals(type) || cols.isNull(key)) {
                cv.putNull(key);
            } else if ("int".equals(type)) {
                cv.put(key, cols.optLong(key));
            } else if ("real".equals(type)) {
                cv.put(key, cols.optDouble(key));
            } else {
                cv.put(key, cols.optString(key, ""));
            }
        }
        return cv;
    }

    private static void recordDeleteCreated(JSONArray undoEntries, String table, String id) throws Exception {
        if (id == null || id.isEmpty()) return;
        undoEntries.put(new JSONObject()
                .put("op", "delete_created")
                .put("table", table)
                .put("pkCol", "id")
                .put("pkVal", id));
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

    private static void executeProposalAction(
            DatabaseHelper helper,
            SQLiteDatabase db,
            JSONObject a,
            int index,
            HashMap<Integer, String> createdMetrics,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds,
            JSONArray undoEntries) throws Exception {
        String type = a.optString("type", "");
        JSONObject fields = new JSONObject(a.toString());
        fields.remove("type");
        if (executeTaskOrProfileAction(helper, db, type, a, fields, linkedTrackers, affectedTaskIds, undoEntries)) return;
        if (executeMetricOrMemoryAction(helper, db, type, a, fields, index, createdMetrics, undoEntries)) return;
        if (executeAutomationAction(helper, db, type, a, fields, undoEntries)) return;
        throw new Exception("This plan contains an unsupported action. Ask the assistant to try again.");
    }

    private static boolean executeAutomationAction(
            DatabaseHelper helper,
            SQLiteDatabase db,
            String type,
            JSONObject a,
            JSONObject fields,
            JSONArray undoEntries) throws Exception {
        if ("automation".equals(type)) {
            JSONObject created = helper.saveAutomation(fields);
            recordDeleteCreated(undoEntries, "automations", created.optString("id", ""));
            return true;
        }
        if ("automation_update".equals(type)) {
            String id = a.getString("id");
            JSONObject snap = snapshotRow(db, "automations", "id", id);
            if (snap != null) undoEntries.put(snap);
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
            String id = a.getString("id");
            JSONObject snap = snapshotRow(db, "automations", "id", id);
            if (snap != null) undoEntries.put(snap);
            helper.deleteAutomation(id);
            return true;
        }
        return false;
    }

    private static boolean executeTaskOrProfileAction(
            DatabaseHelper helper,
            SQLiteDatabase db,
            String type,
            JSONObject a,
            JSONObject fields,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds,
            JSONArray undoEntries) throws Exception {
        switch (type) {
            case "task": {
                String createdId = helper.createTask(fields).getString("id");
                recordDeleteCreated(undoEntries, "tasks", createdId);
                affectedTaskIds.put(createdId);
                String linkedMetric = a.optString("metric_id", "").trim();
                if (!linkedMetric.isEmpty()) {
                    linkedTrackers.put(new JSONObject().put("taskId", createdId).put("metricId", linkedMetric));
                }
                return true;
            }
            case "task_update": {
                String updatedId = a.getString("id");
                JSONObject snap = snapshotRow(db, "tasks", "id", updatedId);
                if (snap != null) undoEntries.put(snap);
                helper.updateTask(updatedId, fields);
                affectedTaskIds.put(updatedId);
                if (a.has("metric_id")) {
                    linkedTrackers.put(new JSONObject().put("taskId", updatedId).put("metricId", a.optString("metric_id", "").trim()));
                }
                return true;
            }
            case "task_delete": {
                String deletedId = a.getString("id");
                snapshotRowsWhere(db, undoEntries, "task_tracker_links", "task_id", deletedId, "task_id");
                JSONObject snap = snapshotRow(db, "tasks", "id", deletedId);
                if (snap != null) undoEntries.put(snap);
                helper.deleteTask(deletedId);
                affectedTaskIds.put(deletedId);
                return true;
            }
            case "tracker": {
                fields.put("tag", "check-in");
                String createdId = helper.createTask(fields).getString("id");
                recordDeleteCreated(undoEntries, "tasks", createdId);
                affectedTaskIds.put(createdId);
                return true;
            }
            case "journal": {
                JSONObject created = helper.createJournal(fields);
                recordDeleteCreated(undoEntries, "journal", created.optString("id", ""));
                return true;
            }
            case "journal_update": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "journal", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.updateJournal(id, fields);
                return true;
            }
            case "journal_delete": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "journal", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.deleteJournal(id);
                return true;
            }
            case "profile": {
                JSONObject snap = snapshotRow(db, "users", "id", DatabaseHelper.DEFAULT_USER_ID);
                if (snap != null) undoEntries.put(snap);
                helper.updateProfile(fields);
                return true;
            }
            default:
                return false;
        }
    }

    private static boolean executeMetricOrMemoryAction(
            DatabaseHelper helper,
            SQLiteDatabase db,
            String type,
            JSONObject a,
            JSONObject fields,
            int index,
            HashMap<Integer, String> createdMetrics,
            JSONArray undoEntries) throws Exception {
        switch (type) {
            case "metric": {
                String createdId = helper.createMetric(fields).getString("id");
                createdMetrics.put(index, createdId);
                recordDeleteCreated(undoEntries, "metrics", createdId);
                return true;
            }
            case "metric_update": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "metrics", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.updateMetric(id, fields);
                return true;
            }
            case "metric_delete": {
                String id = a.getString("id");
                // Snapshot child rows BEFORE parent metric so reverse replay restores parent first.
                snapshotRowsWhere(db, undoEntries, "task_tracker_links", "metric_id", id, "task_id");
                snapshotRowsWhere(db, undoEntries, "metric_entries", "metric_id", id, "id");
                JSONObject snap = snapshotRow(db, "metrics", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.deleteMetric(id);
                return true;
            }
            case "metric_entry": {
                if (a.has("metric_ref")) {
                    String metricId = createdMetrics.get(a.getInt("metric_ref"));
                    if (metricId == null) throw new Exception("The entry must refer to an earlier tracker creation action.");
                    fields.put("metric_id", metricId);
                }
                JSONObject created = helper.createMetricEntry(fields);
                recordDeleteCreated(undoEntries, "metric_entries", created.optString("id", ""));
                return true;
            }
            case "metric_entry_update": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "metric_entries", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.updateMetricEntry(id, fields);
                return true;
            }
            case "metric_entry_delete": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "metric_entries", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.deleteMetricEntry(id);
                return true;
            }
            case "memory": {
                JSONObject created = helper.createMemory(fields);
                recordDeleteCreated(undoEntries, "memories", created.optString("id", ""));
                return true;
            }
            case "memory_update": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "memories", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.updateMemory(id, fields);
                return true;
            }
            case "memory_delete": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "memories", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.deleteMemory(id);
                return true;
            }
            case "reminder": {
                JSONObject created = helper.createReminder(fields);
                recordDeleteCreated(undoEntries, "reminders", created.optString("id", ""));
                return true;
            }
            case "reminder_update": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "reminders", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.updateReminder(id, fields);
                return true;
            }
            case "reminder_delete": {
                String id = a.getString("id");
                JSONObject snap = snapshotRow(db, "reminders", "id", id);
                if (snap != null) undoEntries.put(snap);
                helper.deleteReminder(id);
                return true;
            }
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
