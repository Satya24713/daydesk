package dev.satya.secondbrain;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteException;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Full-text (FTS5/FTS4) and safe LIKE workspace search extracted from {@link DatabaseHelper}. */
final class WorkspaceSearch {
    private WorkspaceSearch() {}

    public static String sanitizeFtsQuery(String rawQuery) {
        if (rawQuery == null) return "";
        String cleaned = rawQuery.replaceAll("[^\\p{L}\\p{N}\\s]", " ").trim();
        if (cleaned.isEmpty()) return "";
        String[] parts = cleaned.split("\\s+");
        StringBuilder sb = new StringBuilder();
        for (String part : parts) {
            String lower = part.toLowerCase(Locale.US);
            if (lower.isEmpty() || "and".equals(lower) || "or".equals(lower) || "not".equals(lower) || "near".equals(lower)) {
                continue;
            }
            if (sb.length() > 0) sb.append(' ');
            sb.append(part).append('*');
        }
        return sb.toString();
    }

    static JSONObject searchWorkspaceFts(DatabaseHelper helper, SQLiteDatabase db, String rawQuery, String scope, int limit) throws Exception {
        int safeLimit = Math.max(1, Math.min(100, limit <= 0 ? 40 : limit));
        String normalizedScope = scope == null ? "all" : scope.trim().toLowerCase(Locale.US);
        boolean wantTasks = "all".equals(normalizedScope) || "task".equals(normalizedScope);
        boolean wantNotes = "all".equals(normalizedScope) || "note".equals(normalizedScope);
        boolean wantMemories = "all".equals(normalizedScope) || "memory".equals(normalizedScope);
        boolean wantReminders = "all".equals(normalizedScope) || "reminder".equals(normalizedScope);

        JSONArray tasks = new JSONArray();
        JSONArray notes = new JSONArray();
        JSONArray memories = new JSONArray();
        JSONArray reminders = new JSONArray();
        JSONObject out = new JSONObject();
        out.put("tasks", tasks);
        out.put("notes", notes);
        out.put("memories", memories);
        out.put("reminders", reminders);

        String trimmed = rawQuery == null ? "" : rawQuery.trim();
        if (trimmed.isEmpty()) return out;

        List<String> taskIds = new ArrayList<>();
        List<String> noteIds = new ArrayList<>();
        List<String> memoryIds = new ArrayList<>();
        List<String> reminderIds = new ArrayList<>();
        boolean usedFts = tryQueryFtsIds(helper.ftsReady, db, trimmed, safeLimit, wantTasks, wantNotes, wantMemories, wantReminders, taskIds, noteIds, memoryIds, reminderIds);

        if (usedFts) {
            fetchTasksByIds(helper, db, taskIds, tasks);
            fetchNotesByIds(helper, db, noteIds, notes);
            fetchMemoriesByIds(helper, db, memoryIds, memories);
            fetchRemindersByIds(helper, db, reminderIds, reminders);
        } else {
            searchWorkspaceLike(helper, db, trimmed, safeLimit, wantTasks, wantNotes, wantMemories, wantReminders, tasks, notes, memories, reminders);
        }

        return out;
    }

    private static boolean tryQueryFtsIds(boolean ftsReady, 
            SQLiteDatabase db,
            String trimmed,
            int safeLimit,
            boolean wantTasks,
            boolean wantNotes,
            boolean wantMemories,
            boolean wantReminders,
            List<String> taskIds,
            List<String> noteIds,
            List<String> memoryIds,
            List<String> reminderIds) {
        if (!ftsReady) return false;
        String ftsQuery = sanitizeFtsQuery(trimmed);
        if (ftsQuery.isEmpty()) return false;
        String rankedSql = "SELECT entity_id FROM search_fts WHERE search_fts MATCH ? AND entity_type = ? ORDER BY bm25(search_fts) LIMIT ?";
        String fallbackSql = "SELECT entity_id FROM search_fts WHERE search_fts MATCH ? AND entity_type = ? LIMIT ?";
        try {
            queryFtsIds(db, new FtsQuerySpec(rankedSql, fallbackSql, ftsQuery, String.valueOf(safeLimit)), new FtsBuckets(wantTasks ? taskIds : null, wantNotes ? noteIds : null, wantMemories ? memoryIds : null, wantReminders ? reminderIds : null));
            return true;
        } catch (SQLiteException err) {
            taskIds.clear();
            noteIds.clear();
            memoryIds.clear();
            reminderIds.clear();
            return false;
        }
    }

    static String[] buildUserIdArgs(List<String> ids) {
        String[] args = new String[ids.size() + 1];
        args[0] = DatabaseHelper.DEFAULT_USER_ID;
        for (int i = 0; i < ids.size(); i++) {
            args[i + 1] = ids.get(i);
        }
        return args;
    }

    private static void appendOrderedRows(List<String> ids, Map<String, JSONObject> byId, JSONArray out) {
        for (String id : ids) {
            JSONObject row = byId.get(id);
            if (row != null) out.put(row);
        }
    }

    private static void fetchTasksByIds(DatabaseHelper helper, SQLiteDatabase db, List<String> taskIds, JSONArray tasks) throws Exception {
        if (taskIds.isEmpty()) return;
        Map<String, JSONObject> byId = new HashMap<>();
        String sql = "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at FROM tasks WHERE user_id = ? AND id IN (" + DatabaseHelper.makePlaceholders(taskIds.size()) + ")";
        try (Cursor c = db.rawQuery(sql, buildUserIdArgs(taskIds))) {
            while (c.moveToNext()) {
                JSONObject row = helper.readTaskRow(c);
                byId.put(row.optString("id"), row);
            }
        }
        appendOrderedRows(taskIds, byId, tasks);
    }

    private static void fetchNotesByIds(DatabaseHelper helper, SQLiteDatabase db, List<String> noteIds, JSONArray notes) throws Exception {
        if (noteIds.isEmpty()) return;
        Map<String, JSONObject> byId = new HashMap<>();
        String sql = "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? AND id IN (" + DatabaseHelper.makePlaceholders(noteIds.size()) + ")";
        try (Cursor c = db.rawQuery(sql, buildUserIdArgs(noteIds))) {
            while (c.moveToNext()) {
                JSONObject row = helper.readJournalRow(c);
                byId.put(row.optString("id"), row);
            }
        }
        appendOrderedRows(noteIds, byId, notes);
    }

    private static void fetchMemoriesByIds(DatabaseHelper helper, SQLiteDatabase db, List<String> memoryIds, JSONArray memories) throws Exception {
        if (memoryIds.isEmpty()) return;
        JSONArray memRows = helper.queryObjects(db,
                "SELECT id,filename,title,summary,area,pinned,created_at,updated_at FROM memories WHERE user_id = ? AND id IN (" + DatabaseHelper.makePlaceholders(memoryIds.size()) + ")",
                buildUserIdArgs(memoryIds));
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < memRows.length(); i++) {
            JSONObject row = memRows.getJSONObject(i);
            byId.put(row.optString("id"), row);
        }
        appendOrderedRows(memoryIds, byId, memories);
    }

    private static void fetchRemindersByIds(DatabaseHelper helper, SQLiteDatabase db, List<String> reminderIds, JSONArray reminders) throws Exception {
        if (reminderIds.isEmpty()) return;
        JSONArray rows = helper.queryObjects(db,
                "SELECT id,section,title,notes,next_trigger_at,repeat_rule,lead_time_mins,enabled,created_at,updated_at FROM reminders WHERE user_id = ? AND id IN (" + DatabaseHelper.makePlaceholders(reminderIds.size()) + ")",
                buildUserIdArgs(reminderIds));
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            byId.put(row.optString("id"), row);
        }
        appendOrderedRows(reminderIds, byId, reminders);
    }

    private static void searchWorkspaceLike(DatabaseHelper helper, 
            SQLiteDatabase db,
            String trimmed,
            int safeLimit,
            boolean wantTasks,
            boolean wantNotes,
            boolean wantMemories,
            boolean wantReminders,
            JSONArray tasks,
            JSONArray notes,
            JSONArray memories,
            JSONArray reminders) throws Exception {
        // Safe LIKE fallback when FTS is unavailable or query has only symbols.
        String escaped = trimmed.toLowerCase(Locale.US)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        String pattern = "%" + escaped + "%";
        String limitStr = String.valueOf(safeLimit);
        if (wantTasks) {
            try (Cursor c = db.rawQuery(
                    "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at " +
                            "FROM tasks WHERE user_id = ? AND (LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\' OR LOWER(tag) LIKE ? ESCAPE '\\') " +
                            "ORDER BY created_at DESC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, pattern, pattern, pattern, limitStr})) {
                while (c.moveToNext()) tasks.put(helper.readTaskRow(c));
            }
        }
        if (wantNotes) {
            try (Cursor c = db.rawQuery(
                    "SELECT id, body, summary, created_at FROM journal " +
                            "WHERE user_id = ? AND (LOWER(body) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(summary, '')) LIKE ? ESCAPE '\\') " +
                            "ORDER BY created_at DESC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, pattern, pattern, limitStr})) {
                while (c.moveToNext()) notes.put(helper.readJournalRow(c));
            }
        }
        if (wantMemories) {
            JSONArray memRows = helper.queryObjects(db,
                    "SELECT id,filename,title,summary,area,pinned,created_at,updated_at FROM memories " +
                            "WHERE user_id = ? AND (LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\' OR LOWER(content) LIKE ? ESCAPE '\\' OR LOWER(filename) LIKE ? ESCAPE '\\') " +
                            "ORDER BY updated_at DESC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, pattern, pattern, pattern, pattern, limitStr});
            for (int i = 0; i < memRows.length(); i++) memories.put(memRows.getJSONObject(i));
        }
        if (wantReminders) {
            JSONArray remRows = helper.queryObjects(db,
                    "SELECT id,section,title,notes,next_trigger_at,repeat_rule,lead_time_mins,enabled,created_at,updated_at FROM reminders " +
                            "WHERE user_id = ? AND (LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\' OR LOWER(section) LIKE ? ESCAPE '\\') " +
                            "ORDER BY next_trigger_at ASC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, pattern, pattern, pattern, limitStr});
            for (int i = 0; i < remRows.length(); i++) reminders.put(remRows.getJSONObject(i));
        }
    }

    private static final class FtsQuerySpec {
        final String rankedSql;
        final String fallbackSql;
        final String ftsQuery;
        final String limit;

        FtsQuerySpec(String rankedSql, String fallbackSql, String ftsQuery, String limit) {
            this.rankedSql = rankedSql;
            this.fallbackSql = fallbackSql;
            this.ftsQuery = ftsQuery;
            this.limit = limit;
        }
    }

    private static final class FtsBuckets {
        final List<String> taskIds;
        final List<String> noteIds;
        final List<String> memoryIds;
        final List<String> reminderIds;

        FtsBuckets(List<String> taskIds, List<String> noteIds, List<String> memoryIds, List<String> reminderIds) {
            this.taskIds = taskIds;
            this.noteIds = noteIds;
            this.memoryIds = memoryIds;
            this.reminderIds = reminderIds;
        }

        void clear() {
            if (taskIds != null) taskIds.clear();
            if (noteIds != null) noteIds.clear();
            if (memoryIds != null) memoryIds.clear();
            if (reminderIds != null) reminderIds.clear();
        }
    }

    private static void collectFtsTypeIds(SQLiteDatabase db, String sql, String ftsQuery, String type, String limit, List<String> dest) {
        if (dest == null) return;
        try (Cursor c = db.rawQuery(sql, new String[]{ftsQuery, type, limit})) {
            while (c.moveToNext()) dest.add(c.getString(0));
        }
    }

    private static void runFtsBuckets(SQLiteDatabase db, String sql, FtsQuerySpec spec, FtsBuckets buckets) {
        collectFtsTypeIds(db, sql, spec.ftsQuery, "task", spec.limit, buckets.taskIds);
        collectFtsTypeIds(db, sql, spec.ftsQuery, "note", spec.limit, buckets.noteIds);
        collectFtsTypeIds(db, sql, spec.ftsQuery, "memory", spec.limit, buckets.memoryIds);
        collectFtsTypeIds(db, sql, spec.ftsQuery, "reminder", spec.limit, buckets.reminderIds);
    }

    private static void queryFtsIds(SQLiteDatabase db, FtsQuerySpec spec, FtsBuckets buckets) {
        try {
            runFtsBuckets(db, spec.rankedSql, spec, buckets);
        } catch (SQLiteException bm25Err) {
            // FTS4 devices do not support bm25(); retry with unranked MATCH query.
            buckets.clear();
            runFtsBuckets(db, spec.fallbackSql, spec, buckets);
        }
    }

}
