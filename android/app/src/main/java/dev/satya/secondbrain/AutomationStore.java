package dev.satya.secondbrain;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;

/** Automation CRUD and context snapshot builder extracted from {@link DatabaseHelper}. */
final class AutomationStore {
    private AutomationStore() {}

    static JSONArray listAutomations(DatabaseHelper helper) {
        try {
            return helper.queryObjects(
                    "SELECT id, name, enabled, time_hhmm, days_json, prompt, include_tasks, include_trackers, include_journal, memory_ids_json, allow_proposals, skill_slug, last_run_at, created_at, updated_at FROM automations ORDER BY time_hhmm ASC, created_at ASC",
                    null);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    static JSONObject getAutomation(DatabaseHelper helper, String id) {
        if (id == null || id.trim().isEmpty()) return null;
        try {
            JSONArray rows = helper.queryObjects(
                    "SELECT id, name, enabled, time_hhmm, days_json, prompt, include_tasks, include_trackers, include_journal, memory_ids_json, allow_proposals, skill_slug, last_run_at, created_at, updated_at FROM automations WHERE id = ?",
                    new String[]{id});
            return rows.length() > 0 ? rows.getJSONObject(0) : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    static JSONObject saveAutomation(DatabaseHelper helper, JSONObject json) throws Exception {
        String now = DatabaseHelper.nowIso();
        String id = DatabaseHelper.optNonNullString(json, "id", "").trim();
        boolean isNew = id.isEmpty();
        if (isNew) id = UUID.randomUUID().toString();

        ContentValues cv = buildAutomationValues(json, now);
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            boolean exists = !isNew && automationExists(db, id);
            if (exists) {
                db.update("automations", cv, "id = ?", new String[]{id});
            } else {
                cv.put("id", id);
                cv.putNull("last_run_at");
                cv.put("created_at", now);
                db.insertOrThrow("automations", null, cv);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        JSONObject saved = getAutomation(helper, id);
        return saved != null ? saved : new JSONObject().put("id", id);
    }

    private static ContentValues buildAutomationValues(JSONObject json, String now) throws Exception {
        String name = json.optString("name", "").trim();
        if (name.isEmpty() || name.length() > 120) {
            throw new Exception("Automation name must contain 1 to 120 characters.");
        }
        String timeHhmm = json.optString("time_hhmm", "08:00").trim();
        if (!timeHhmm.matches("^([01]\\d|2[0-3]):[0-5]\\d$")) {
            throw new Exception("Use a valid 24-hour time (HH:MM).");
        }
        String prompt = json.optString("prompt", "").trim();
        if (prompt.isEmpty() || prompt.length() > 4000) {
            throw new Exception("Prompt must contain 1 to 4000 characters.");
        }
        String daysJson = normalizeJsonArrayField(json, "days_json", "days", "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]");
        String memoryIdsJson = normalizeJsonArrayField(json, "memory_ids_json", "memory_ids", "[]");

        ContentValues cv = new ContentValues();
        cv.put("name", name);
        cv.put("enabled", parseBoolInt(json, "enabled", 1));
        cv.put("time_hhmm", timeHhmm);
        cv.put("days_json", daysJson);
        cv.put("prompt", prompt);
        cv.put("include_tasks", parseBoolInt(json, "include_tasks", 1));
        cv.put("include_trackers", parseBoolInt(json, "include_trackers", 1));
        cv.put("include_journal", parseBoolInt(json, "include_journal", 0));
        cv.put("memory_ids_json", memoryIdsJson);
        cv.put("allow_proposals", parseBoolInt(json, "allow_proposals", 0));
        String rawSkillSlug = json.isNull("skill_slug") ? "" : json.optString("skill_slug", "").trim();
        String normSkillSlug = rawSkillSlug.isEmpty() ? "" : SkillRegistry.normalizeSlug(rawSkillSlug);
        cv.put("skill_slug", SkillRegistry.isValidSlug(normSkillSlug) ? normSkillSlug : "");
        cv.put("updated_at", now);
        return cv;
    }

    private static String normalizeJsonArrayField(JSONObject json, String jsonKey, String arrayKey, String fallback) {
        String raw = json.optString(jsonKey, "");
        if (raw.isEmpty()) {
            JSONArray arr = json.optJSONArray(arrayKey);
            raw = arr != null ? arr.toString() : fallback;
        }
        try {
            new JSONArray(raw);
            return raw;
        } catch (Exception e) {
            return fallback;
        }
    }

    static boolean automationExists(SQLiteDatabase db, String id) {
        try (Cursor c = db.rawQuery("SELECT id FROM automations WHERE id = ?", new String[]{id})) {
            return c.moveToFirst();
        }
    }

    private static int parseBoolInt(JSONObject json, String key, int defaultValue) {
        if (!json.has(key) || json.isNull(key)) return defaultValue;
        Object raw = json.opt(key);
        if (raw instanceof Boolean) return ((Boolean) raw) ? 1 : 0;
        if (raw instanceof Number) return ((Number) raw).intValue() != 0 ? 1 : 0;
        String s = String.valueOf(raw).trim().toLowerCase(Locale.US);
        if ("true".equals(s) || "1".equals(s)) return 1;
        if ("false".equals(s) || "0".equals(s)) return 0;
        return defaultValue;
    }

    static JSONObject deleteAutomation(DatabaseHelper helper, String id) throws Exception {
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("automations", "id = ?", new String[]{id});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    static void updateAutomationLastRun(DatabaseHelper helper, String id, String iso) {
        try {
            ContentValues cv = new ContentValues();
            cv.put("last_run_at", iso);
            cv.put("updated_at", iso);
            helper.getWritableDatabase().update("automations", cv, "id = ?", new String[]{id});
        } catch (Exception ignored) { }
    }

    static JSONObject getAutomationContext(DatabaseHelper helper, JSONObject auto) throws Exception {
        JSONObject ctx = new JSONObject();
        SQLiteDatabase db = helper.getReadableDatabase();
        db.beginTransactionNonExclusive();
        try {
            ctx.put("now", DatabaseHelper.nowIso());
            String resolvedTz = populateAutomationProfile(helper, db, ctx);
            ctx.put("timezone", resolvedTz);
            ctx.put("message_sent_at", ctx.getString("now"));

            boolean incTasks = auto.optInt("include_tasks", 1) == 1;
            boolean incTrackers = auto.optInt("include_trackers", 1) == 1;
            boolean incJournal = auto.optInt("include_journal", 0) == 1;

            populateAutomationTasks(helper, db, ctx, incTasks);
            ctx.put("journal", incJournal ? readAutomationJournal(helper, db) : new JSONArray());
            ctx.put("history", new JSONArray());
            populateAutomationTrackers(helper, db, ctx, incTrackers);
            ctx.put("memoryCatalog", new JSONArray());
            ctx.put("recalled_memories", readAutomationRecalledMemories(helper, db, auto.optString("memory_ids_json", "[]")));
            ctx.put("recall_complete", true);

            db.setTransactionSuccessful();
            return ctx;
        } finally {
            db.endTransaction();
        }
    }

    private static String populateAutomationProfile(DatabaseHelper helper, SQLiteDatabase db, JSONObject ctx) throws Exception {
        JSONObject profile = new JSONObject();
        String resolvedTz = TimeZone.getDefault().getID();
        try (Cursor u = db.rawQuery("SELECT name, role, context, goals, profile_md, timezone FROM users WHERE id = ?", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                profile.put("name", u.getString(0));
                profile.put("role", u.getString(1));
                profile.put("context", u.getString(2));
                profile.put("goals", u.getString(3));
                profile.put("profile_md", u.isNull(4) ? "" : u.getString(4));
                resolvedTz = DatabaseHelper.displayTimezone(u.getString(5));
                profile.put("timezone", resolvedTz);
            }
        }
        ctx.put("profile", profile);
        return resolvedTz;
    }

    private static void populateAutomationTasks(DatabaseHelper helper, SQLiteDatabase db, JSONObject ctx, boolean incTasks) throws Exception {
        JSONArray tasks = new JSONArray();
        JSONArray openTasks = new JSONArray();
        if (incTasks) {
            try (Cursor t = db.rawQuery("SELECT title, substr(notes, 1, 400), tag, kind, priority, due_at, done, id, completed_at FROM tasks WHERE user_id = ? ORDER BY done ASC, CASE WHEN done = 0 THEN (CASE WHEN due_at IS NULL THEN 1 ELSE 0 END) ELSE 0 END, CASE WHEN done = 0 THEN due_at END ASC, CASE WHEN done = 1 THEN COALESCE(completed_at, updated_at, created_at) END DESC LIMIT 100", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                while (t.moveToNext()) {
                    JSONObject item = new JSONObject();
                    item.put("title", t.getString(0));
                    item.put("notes", t.getString(1));
                    item.put("tag", t.getString(2));
                    item.put("kind", t.getString(3));
                    item.put("priority", t.getString(4));
                    item.put("due_at", t.isNull(5) ? JSONObject.NULL : t.getString(5));
                    item.put("done", t.getInt(6) == 1);
                    item.put("id", t.getString(7));
                    item.put("completed_at", t.isNull(8) ? JSONObject.NULL : t.getString(8));
                    tasks.put(item);
                }
            }
            try (Cursor ot = db.rawQuery("SELECT id, title, tag, kind, priority, due_at, done FROM tasks WHERE user_id = ? AND done = 0 ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC LIMIT 300", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                while (ot.moveToNext()) {
                    JSONObject item = new JSONObject();
                    item.put("id", ot.getString(0));
                    item.put("title", ot.getString(1));
                    item.put("tag", ot.getString(2));
                    item.put("kind", ot.getString(3));
                    item.put("priority", ot.getString(4));
                    item.put("due_at", ot.isNull(5) ? JSONObject.NULL : ot.getString(5));
                    item.put("done", ot.getInt(6) == 1);
                    openTasks.put(item);
                }
            }
        }
        ctx.put("tasks", tasks);
        ctx.put("open_tasks", openTasks);
    }

    private static JSONArray readAutomationJournal(DatabaseHelper helper, SQLiteDatabase db) throws Exception {
        JSONArray journal = new JSONArray();
        try (Cursor j = db.rawQuery("SELECT substr(body, 1, 1200), substr(summary, 1, 600), created_at, id FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            while (j.moveToNext()) {
                JSONObject item = new JSONObject();
                item.put("body", j.getString(0));
                item.put("summary", j.isNull(1) ? JSONObject.NULL : j.getString(1));
                item.put("created_at", j.getString(2));
                item.put("id", j.getString(3));
                journal.put(item);
            }
        }
        return journal;
    }

    private static void populateAutomationTrackers(DatabaseHelper helper, SQLiteDatabase db, JSONObject ctx, boolean incTrackers) throws Exception {
        if (!incTrackers) {
            ctx.put("metrics", new JSONArray());
            ctx.put("metricEntryTotals", new JSONObject());
            ctx.put("metricEntries", new JSONArray());
            return;
        }
        ctx.put("metrics", helper.queryObjects(db,
                "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned,created_at,updated_at FROM metrics WHERE user_id = ? ORDER BY created_at DESC",
                new String[]{DatabaseHelper.DEFAULT_USER_ID}));
        JSONObject entryTotals = new JSONObject();
        List<String> activeMetricIds = new ArrayList<>();
        try (Cursor tc = db.rawQuery("SELECT metric_id, COUNT(*) FROM metric_entries WHERE user_id = ? GROUP BY metric_id", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            while (tc.moveToNext()) {
                String mid = tc.getString(0);
                entryTotals.put(mid, tc.getInt(1));
                activeMetricIds.add(mid);
            }
        }
        ctx.put("metricEntryTotals", entryTotals);
        ctx.put("metricEntries", queryRecentEntriesPerMetric(db, activeMetricIds, 25, 250));
    }

    private static JSONArray readAutomationRecalledMemories(DatabaseHelper helper, SQLiteDatabase db, String memoryIdsJson) {
        try {
            JSONArray memIds = new JSONArray(memoryIdsJson);
            List<String> idList = new ArrayList<>();
            for (int i = 0; i < memIds.length() && idList.size() < 20; i++) {
                String memId = memIds.optString(i, "").trim();
                if (!memId.isEmpty() && !idList.contains(memId)) idList.add(memId);
            }
            if (idList.isEmpty()) return new JSONArray();
            return helper.queryObjects(db,
                    "SELECT id,filename,title,summary,content,created_at,updated_at FROM memories WHERE user_id = ? AND id IN (" + DatabaseHelper.makePlaceholders(idList.size()) + ")",
                    WorkspaceSearch.buildUserIdArgs(idList));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    static JSONArray queryRecentEntriesPerMetric(
            SQLiteDatabase db,
            List<String> metricIds,
            int perMetricLimit,
            int totalCap
    ) throws Exception {
        JSONArray result = new JSONArray();
        if (metricIds == null || metricIds.isEmpty()) return result;
        String limitStr = String.valueOf(perMetricLimit);
        for (String metricId : metricIds) {
            if (result.length() >= totalCap) break;
            try (Cursor ec = db.rawQuery(
                    "SELECT id,metric_id,value,recorded_at,end_at,substr(notes, 1, 400) AS notes,tags " +
                            "FROM metric_entries WHERE user_id = ? AND metric_id = ? " +
                            "ORDER BY recorded_at DESC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, metricId, limitStr})) {
                while (ec.moveToNext() && result.length() < totalCap) {
                    JSONObject row = new JSONObject();
                    row.put("id", ec.getString(0));
                    row.put("metric_id", ec.getString(1));
                    row.put("value", ec.getDouble(2));
                    row.put("recorded_at", ec.getString(3));
                    row.put("end_at", ec.isNull(4) ? JSONObject.NULL : ec.getString(4));
                    row.put("notes", ec.getString(5));
                    row.put("tags", ec.getString(6));
                    result.put(row);
                }
            }
        }
        return result;
    }
}
