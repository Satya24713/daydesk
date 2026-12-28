package dev.satya.secondbrain;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

/** AI context snapshot, search, tracker stats, and recap read queries for {@link DatabaseHelper}. */
final class AiContextQueries {
    private AiContextQueries() {}

    private static JSONObject loadAiProfile(SQLiteDatabase db) throws Exception {
        JSONObject profile = new JSONObject();
        try (Cursor u = db.rawQuery("SELECT name, role, context, goals, profile_md, timezone FROM users WHERE id = ?", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                profile.put("name", u.getString(0));
                profile.put("role", u.getString(1));
                profile.put("context", u.getString(2));
                profile.put("goals", u.getString(3));
                profile.put("profile_md", u.isNull(4) ? "" : u.getString(4));
                profile.put("timezone", DatabaseHelper.displayTimezone(u.getString(5)));
            }
        }
        return profile;
    }

    private static JSONArray loadAiTasks(SQLiteDatabase db) throws Exception {
        JSONArray tasks = new JSONArray();
        try (Cursor t = db.rawQuery("SELECT title, substr(notes, 1, 400), tag, kind, priority, due_at, done, id, completed_at, COALESCE(subtasks_json, '[]') FROM tasks WHERE user_id = ? ORDER BY done ASC, CASE WHEN done = 0 THEN (CASE WHEN due_at IS NULL THEN 1 ELSE 0 END) ELSE 0 END, CASE WHEN done = 0 THEN due_at END ASC, CASE WHEN done = 1 THEN COALESCE(completed_at, updated_at, created_at) END DESC LIMIT 100", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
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
                JSONArray subtasks = DatabaseHelper.parseSubtasksArray(t.isNull(9) ? "[]" : t.getString(9));
                if (subtasks.length() > 0) item.put("subtasks", subtasks);
                tasks.put(item);
            }
        }
        return tasks;
    }

    private static JSONArray loadAiOpenTasks(SQLiteDatabase db) throws Exception {
        JSONArray openTasks = new JSONArray();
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
        return openTasks;
    }

    private static JSONArray loadAiJournal(SQLiteDatabase db) throws Exception {
        JSONArray journal = new JSONArray();
        try (Cursor j = db.rawQuery("SELECT substr(body, 1, 1200), substr(summary, 1, 600), created_at, id FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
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

    private static JSONArray loadAiHistory(SQLiteDatabase db) throws Exception {
        JSONArray history = new JSONArray();
        ArrayList<JSONObject> hList = new ArrayList<>();
        try (Cursor h = db.rawQuery("SELECT role, substr(content, 1, 1500), proposal, applied, created_at, attachments_json FROM messages WHERE user_id = ? AND COALESCE(status, 'complete') != 'streaming' ORDER BY created_at DESC LIMIT 12", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            while (h.moveToNext()) {
                JSONObject item = new JSONObject();
                item.put("role", h.getString(0));
                item.put("content", h.getString(1));
                String proposalSummary = ProposalApplier.summarizeProposal(h.getString(2));
                if (!proposalSummary.isEmpty()) item.put("proposal_summary", proposalSummary);
                item.put("applied", h.getInt(3) == 1);
                item.put("sent_at", h.getString(4));
                if (!h.isNull(5)) {
                    String rawAttachments = h.getString(5);
                    if (rawAttachments != null && !rawAttachments.trim().isEmpty()) {
                        try {
                            JSONArray docs = new JSONArray(rawAttachments);
                            if (docs.length() > 0) item.put("attached_documents", docs);
                        } catch (Exception ignored) { }
                    }
                }
                hList.add(item);
            }
        }
        for (int i = hList.size() - 1; i >= 0; i--) {
            history.put(hList.get(i));
        }
        return history;
    }

    private static JSONObject loadAiMetricEntryTotals(SQLiteDatabase db, List<String> activeMetricIds) throws Exception {
        JSONObject entryTotals = new JSONObject();
        try (Cursor tc = db.rawQuery("SELECT metric_id, COUNT(*) FROM metric_entries WHERE user_id = ? GROUP BY metric_id", new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            while (tc.moveToNext()) {
                String mid = tc.getString(0);
                entryTotals.put(mid, tc.getInt(1));
                activeMetricIds.add(mid);
            }
        }
        return entryTotals;
    }

    private static final int ACTIVE_MEMORY_MAX_CHARS = 4096;

    private static String loadActiveMemory(SQLiteDatabase db) {
        StringBuilder sb = new StringBuilder();
        try (Cursor c = db.rawQuery(
                "SELECT filename, title, content FROM memories WHERE user_id = ? AND (pinned = 1 OR lower(filename) = 'active_memory.md') ORDER BY updated_at DESC",
                new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            while (c.moveToNext()) {
                String filename = c.isNull(0) ? "" : c.getString(0);
                String title = c.isNull(1) ? "" : c.getString(1);
                String content = c.isNull(2) ? "" : c.getString(2).trim();
                if (content.isEmpty()) continue;
                String header = "# " + (title.isEmpty() ? filename : title) + (filename.isEmpty() ? "" : " (" + filename + ")") + "\n";
                String block = (sb.length() > 0 ? "\n\n" : "") + header + content;
                int remaining = ACTIVE_MEMORY_MAX_CHARS - sb.length();
                if (remaining <= 0) break;
                if (block.length() <= remaining) {
                    sb.append(block);
                } else {
                    sb.append(block, 0, remaining);
                    break;
                }
            }
        } catch (Exception ignored) { }
        return sb.toString().trim();
    }

    static JSONObject getAiContext(DatabaseHelper helper) throws Exception {
        JSONObject ctx = new JSONObject();
        SQLiteDatabase db = helper.getReadableDatabase();
        db.beginTransactionNonExclusive();
        try {
            ctx.put("now", DatabaseHelper.nowIso());
            ctx.put("profile", loadAiProfile(db));
            ctx.put("tasks", loadAiTasks(db));
            ctx.put("open_tasks", loadAiOpenTasks(db));
            ctx.put("journal", loadAiJournal(db));
            ctx.put("history", loadAiHistory(db));
            ctx.put("metrics", helper.queryObjects(db,
                    "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned,created_at,updated_at FROM metrics WHERE user_id = ? ORDER BY created_at DESC",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID}));
            List<String> activeMetricIds = new ArrayList<>();
            ctx.put("metricEntryTotals", loadAiMetricEntryTotals(db, activeMetricIds));
            ctx.put("metricEntries", helper.queryRecentEntriesPerMetric(db, activeMetricIds, 25, 250));
            ctx.put("memoryCatalog", helper.listMemories(db, false));
            String activeMemory = loadActiveMemory(db);
            if (!activeMemory.isEmpty()) {
                ctx.put("active_memory", activeMemory);
            }

            db.setTransactionSuccessful();
            return ctx;
        } finally {
            db.endTransaction();
        }
    }

    /** Native AI read tool: query tasks filtered by status ("open"|"done"|"all"), local date range (YYYY-MM-DD), and tag. */
    static JSONObject queryTasksForAi(DatabaseHelper helper, String status, String dateFrom, String dateTo, String tag, String timezone) throws Exception {
        String normStatus = status == null ? "open" : status.trim().toLowerCase(Locale.US);
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();
        String normTag = tag == null ? "" : tag.trim();

        StringBuilder sql = new StringBuilder(
                "SELECT t.id, t.title, substr(t.notes, 1, 500) AS notes, t.tag, t.kind, t.priority, t.due_at, t.done, t.completed_at, " +
                "COALESCE(t.subtasks_json, '[]') AS subtasks_json, l.metric_id AS metric_id " +
                "FROM tasks t LEFT JOIN task_tracker_links l ON l.task_id = t.id AND l.user_id = t.user_id " +
                "WHERE t.user_id = ?");
        List<String> args = new ArrayList<>();
        args.add(DatabaseHelper.DEFAULT_USER_ID);
        if ("open".equals(normStatus)) {
            sql.append(" AND t.done = 0");
        } else if ("done".equals(normStatus)) {
            sql.append(" AND t.done = 1");
        }
        if (!normTag.isEmpty()) {
            sql.append(" AND LOWER(t.tag) = LOWER(?)");
            args.add(normTag);
        }
        sql.append(" ORDER BY t.done ASC, CASE WHEN t.done = 0 THEN (CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END) ELSE 0 END, ");
        sql.append("CASE WHEN t.done = 0 THEN t.due_at END ASC, CASE WHEN t.done = 1 THEN COALESCE(t.completed_at, t.updated_at, t.created_at) END DESC LIMIT 200");

        JSONArray all = helper.queryObjects(helper.getReadableDatabase(), sql.toString(), args.toArray(new String[0]));
        AssistantTime.localizeTaskTimes(all, timezone);

        JSONArray filtered = new JSONArray();
        for (int i = 0; i < all.length() && filtered.length() < 50; i++) {
            JSONObject t = all.optJSONObject(i);
            if (t == null) continue;
            t.put("done", t.optInt("done", 0) != 0);
            if (t.isNull("metric_id") || t.optString("metric_id", "").trim().isEmpty()) {
                t.remove("metric_id");
            }
            if (!normFrom.isEmpty() || !normTo.isEmpty()) {
                String d = t.isNull("due_date_local") ? "" : t.optString("due_date_local", "");
                if (d.isEmpty()) continue;
                if (!normFrom.isEmpty() && d.compareTo(normFrom) < 0) continue;
                if (!normTo.isEmpty() && d.compareTo(normTo) > 0) continue;
            }
            filtered.put(t);
        }
        return new JSONObject()
                .put("tasks", filtered)
                .put("count", filtered.length())
                .put("truncated", all.length() > filtered.length() && normFrom.isEmpty() && normTo.isEmpty());
    }

    /** Native AI read tool: fetch tracker metadata, pre-computed stats, and recent entries for a specific metric ID. */
    static JSONObject queryTrackerHistoryForAi(DatabaseHelper helper, String metricId, int days, String timezone) throws Exception {
        String id = metricId == null ? "" : metricId.trim();
        if (id.isEmpty()) throw new Exception("metric_id is required.");
        int safeDays = days <= 0 ? 14 : Math.min(90, days);
        SQLiteDatabase db = helper.getReadableDatabase();
        JSONArray metrics = helper.queryObjects(db,
                "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned FROM metrics WHERE id = ? AND user_id = ?",
                new String[]{id, DatabaseHelper.DEFAULT_USER_ID});
        if (metrics.length() == 0) {
            throw new Exception("Tracker metric not found: " + id);
        }
        JSONObject metric = metrics.getJSONObject(0);
        JSONArray entries = helper.listMetricEntriesWindow(id, safeDays);
        AssistantTime.localizeEntryTimes(entries, timezone);

        JSONObject stats = computeTrackerStats(metric, entries);
        JSONArray capped = new JSONArray();
        for (int i = 0; i < entries.length() && i < 60; i++) {
            capped.put(entries.getJSONObject(i));
        }
        boolean truncated = entries.length() > capped.length();
        return new JSONObject()
                .put("metric", metric)
                .put("days", safeDays)
                .put("stats", stats)
                .put("entries", capped)
                .put("count", capped.length())
                .put("total_matched", entries.length())
                .put("truncated", truncated);
    }

    private static JSONObject computeTrackerStats(JSONObject metric, JSONArray entries) throws Exception {
        int count = entries.length();
        double total = 0;
        double min = Double.POSITIVE_INFINITY;
        double max = Double.NEGATIVE_INFINITY;
        Map<String, Double> dailyTotals = new LinkedHashMap<>();
        for (int i = 0; i < count; i++) {
            JSONObject e = entries.optJSONObject(i);
            if (e == null) continue;
            double v = e.optDouble("value", 0);
            if (!Double.isFinite(v)) v = 0;
            total += v;
            if (v < min) min = v;
            if (v > max) max = v;
            String day = e.isNull("recorded_date_local") ? "" : e.optString("recorded_date_local", "").trim();
            if (!day.isEmpty()) {
                Double prev = dailyTotals.get(day);
                dailyTotals.put(day, (prev == null ? 0.0 : prev) + v);
            }
        }
        JSONObject stats = new JSONObject();
        stats.put("entry_count", count);
        stats.put("days_logged", dailyTotals.size());
        stats.put("total", round2(total));
        stats.put("average", count > 0 ? round2(total / count) : 0);
        if (count > 0) {
            stats.put("min", round2(min));
            stats.put("max", round2(max));
        }
        double goal = metric.isNull("goal") ? -1 : metric.optDouble("goal", -1);
        if (goal > 0) {
            int goalHitDays = 0;
            for (Double daySum : dailyTotals.values()) {
                if (daySum != null && daySum >= goal) goalHitDays++;
            }
            stats.put("goal", goal);
            stats.put("goal_hit_days", goalHitDays);
        }
        return stats;
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    /** Native AI read tool: search past journal entries by keyword or fetch recent entries when query is empty. */
    static JSONObject searchJournalForAi(DatabaseHelper helper, String query, int limit, String timezone) throws Exception {
        int safeLimit = limit <= 0 ? 10 : Math.min(25, limit);
        String trimmed = query == null ? "" : query.trim();
        JSONArray rawEntries;
        if (trimmed.isEmpty()) {
            rawEntries = helper.queryObjects(helper.getReadableDatabase(),
                    "SELECT id, substr(body, 1, 1500) AS body, substr(summary, 1, 600) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, String.valueOf(safeLimit)});
        } else {
            JSONObject found = helper.searchWorkspaceFts(trimmed, "note", safeLimit);
            JSONArray notes = found.optJSONArray("notes");
            rawEntries = new JSONArray();
            if (notes != null) {
                for (int i = 0; i < notes.length() && i < safeLimit; i++) {
                    JSONObject n = notes.optJSONObject(i);
                    if (n == null) continue;
                    String body = n.optString("body", "");
                    if (body.length() > 1500) body = body.substring(0, 1500) + "...";
                    rawEntries.put(new JSONObject()
                            .put("id", n.optString("id", ""))
                            .put("body", body)
                            .put("summary", n.isNull("summary") ? JSONObject.NULL : n.opt("summary"))
                            .put("created_at", n.optString("created_at", "")));
                }
            }
        }
        AssistantTime.localizeJournalTimes(rawEntries, timezone);
        return new JSONObject()
                .put("entries", rawEntries)
                .put("count", rawEntries.length());
    }

    /** Native AI read tool: read full content of up to 10 memories by ID. */
    static JSONObject readMemoriesForAi(DatabaseHelper helper, JSONArray ids) throws Exception {
        JSONArray loaded = new JSONArray();
        JSONArray missing = new JSONArray();
        if (ids != null) {
            int max = Math.min(10, ids.length());
            for (int i = 0; i < max; i++) {
                String id = ids.optString(i, "").trim();
                if (id.isEmpty()) continue;
                try {
                    loaded.put(helper.getMemory(id));
                } catch (Exception notFound) {
                    missing.put(id);
                }
            }
        }
        return new JSONObject()
                .put("memories", loaded)
                .put("missing_ids", missing);
    }


    /** Native AI read tool: unified full-workspace search across tasks, journal, and memories with optional local date filter. */
    static JSONObject searchWorkspaceForAi(DatabaseHelper helper, String query, String scope, String dateFrom, String dateTo, int limit, String timezone) throws Exception {
        return searchWorkspaceForAi(helper, query, scope, dateFrom, dateTo, limit, timezone, null);
    }

    static JSONObject searchWorkspaceForAi(DatabaseHelper helper, String query, String scope, String dateFrom, String dateTo, int limit, String timezone, LocalEmbedder embedder) throws Exception {
        int safeLimit = limit <= 0 ? 10 : Math.min(25, limit);
        String normScope = scope == null || scope.trim().isEmpty() ? "all" : scope.trim().toLowerCase(Locale.US);
        String trimmed = query == null ? "" : query.trim();
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();

        JSONArray tasks = new JSONArray();
        JSONArray journal = new JSONArray();
        JSONArray memories = new JSONArray();
        JSONArray reminders = new JSONArray();
        boolean truncated = false;

        if (trimmed.isEmpty()) {
            if ("all".equals(normScope) || "journal".equals(normScope)) {
                int queryLimit = normFrom.isEmpty() && normTo.isEmpty() ? safeLimit + 1 : 80;
                JSONArray rawJournal = helper.queryObjects(helper.getReadableDatabase(),
                        "SELECT id, substr(body, 1, 1500) AS body, substr(summary, 1, 600) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID, String.valueOf(queryLimit)});
                AssistantTime.localizeJournalTimes(rawJournal, timezone);
                int matchedJournal = 0;
                for (int i = 0; i < rawJournal.length(); i++) {
                    JSONObject row = rawJournal.optJSONObject(i);
                    if (row == null) continue;
                    String d = row.isNull("created_date_local") ? "" : row.optString("created_date_local", "");
                    if (!matchesLocalDateRange(d, normFrom, normTo)) continue;
                    matchedJournal++;
                    if (journal.length() < safeLimit) journal.put(row);
                }
                if (matchedJournal > journal.length()) truncated = true;
            }
            if ("task".equals(normScope)) {
                JSONObject taskRes = queryTasksForAi(helper, "all", normFrom, normTo, "", timezone);
                JSONArray rawTasks = taskRes.optJSONArray("tasks");
                if (taskRes.optBoolean("truncated", false)) truncated = true;
                if (rawTasks != null) {
                    if (rawTasks.length() > safeLimit) truncated = true;
                    for (int i = 0; i < rawTasks.length() && tasks.length() < safeLimit; i++) {
                        tasks.put(rawTasks.getJSONObject(i));
                    }
                }
            }
            if ("memory".equals(normScope)) {
                JSONArray mems = helper.listMemories(false);
                if (mems.length() > safeLimit) truncated = true;
                for (int i = 0; i < mems.length() && memories.length() < safeLimit; i++) {
                    JSONObject m = mems.optJSONObject(i);
                    if (m == null) continue;
                    memories.put(new JSONObject()
                            .put("id", m.optString("id", ""))
                            .put("filename", m.optString("filename", ""))
                            .put("title", m.optString("title", ""))
                            .put("area", m.optString("area", "note"))
                            .put("summary", m.optString("summary", "")));
                }
            }
            if ("reminder".equals(normScope)) {
                JSONArray rems = helper.listReminders();
                if (rems.length() > safeLimit) truncated = true;
                for (int i = 0; i < rems.length() && reminders.length() < safeLimit; i++) {
                    reminders.put(rems.getJSONObject(i));
                }
            }
        } else {
            String ftsScope = "journal".equals(normScope) ? "note" : normScope;
            JSONObject found = (embedder != null && embedder.isReady()) ? HybridSearchEngine.hybridSearchWorkspace(helper, embedder, trimmed, ftsScope, Math.min(50, safeLimit * 2)) : helper.searchWorkspaceFts(trimmed, ftsScope, Math.min(50, safeLimit * 2));

            JSONArray foundTasks = found.optJSONArray("tasks");
            if (foundTasks != null && ("all".equals(normScope) || "task".equals(normScope))) {
                AssistantTime.localizeTaskTimes(foundTasks, timezone);
                int matchedTasks = 0;
                for (int i = 0; i < foundTasks.length(); i++) {
                    JSONObject t = foundTasks.optJSONObject(i);
                    if (t == null) continue;
                    String d = t.isNull("due_date_local") ? "" : t.optString("due_date_local", "");
                    if ((!normFrom.isEmpty() || !normTo.isEmpty()) && !matchesLocalDateRange(d, normFrom, normTo)) continue;
                    matchedTasks++;
                    if (tasks.length() < safeLimit) tasks.put(t);
                }
                if (matchedTasks > tasks.length()) truncated = true;
            }

            JSONArray foundNotes = found.optJSONArray("notes");
            if (foundNotes != null && ("all".equals(normScope) || "journal".equals(normScope))) {
                JSONArray localizedNotes = new JSONArray();
                for (int i = 0; i < foundNotes.length(); i++) {
                    JSONObject n = foundNotes.optJSONObject(i);
                    if (n == null) continue;
                    String body = n.optString("body", "");
                    if (body.length() > 1500) body = body.substring(0, 1500) + "...";
                    localizedNotes.put(new JSONObject()
                            .put("id", n.optString("id", ""))
                            .put("body", body)
                            .put("summary", n.isNull("summary") ? JSONObject.NULL : n.opt("summary"))
                            .put("created_at", n.optString("created_at", "")));
                }
                AssistantTime.localizeJournalTimes(localizedNotes, timezone);
                int matchedNotes = 0;
                for (int i = 0; i < localizedNotes.length(); i++) {
                    JSONObject row = localizedNotes.optJSONObject(i);
                    if (row == null) continue;
                    String d = row.isNull("created_date_local") ? "" : row.optString("created_date_local", "");
                    if ((!normFrom.isEmpty() || !normTo.isEmpty()) && !matchesLocalDateRange(d, normFrom, normTo)) continue;
                    matchedNotes++;
                    if (journal.length() < safeLimit) journal.put(row);
                }
                if (matchedNotes > journal.length()) truncated = true;
            }

            JSONArray foundMems = found.optJSONArray("memories");
            if (foundMems != null && ("all".equals(normScope) || "memory".equals(normScope))) {
                if (foundMems.length() > safeLimit) truncated = true;
                for (int i = 0; i < foundMems.length() && memories.length() < safeLimit; i++) {
                    JSONObject m = foundMems.optJSONObject(i);
                    if (m == null) continue;
                    memories.put(new JSONObject()
                            .put("id", m.optString("id", ""))
                            .put("filename", m.optString("filename", ""))
                            .put("title", m.optString("title", ""))
                            .put("area", m.optString("area", "note"))
                            .put("summary", m.optString("summary", "")));
                }
            }

            JSONArray foundRems = found.optJSONArray("reminders");
            if (foundRems != null && ("all".equals(normScope) || "reminder".equals(normScope))) {
                if (foundRems.length() > safeLimit) truncated = true;
                for (int i = 0; i < foundRems.length() && reminders.length() < safeLimit; i++) {
                    reminders.put(foundRems.getJSONObject(i));
                }
            }
        }

        int total = tasks.length() + journal.length() + memories.length() + reminders.length();
        return new JSONObject()
                .put("scope", normScope)
                .put("query", trimmed)
                .put("tasks", tasks)
                .put("journal", journal)
                .put("memories", memories)
                .put("reminders", reminders)
                .put("count", total)
                .put("truncated", truncated);
    }

    /** Native AI read tool: query saved reminders by optional section and keyword. */
    static JSONObject queryRemindersForAi(DatabaseHelper helper, String section, String query, String timezone) throws Exception {
        String normSec = section == null ? "" : section.trim().toLowerCase(Locale.US);
        String normQ = query == null ? "" : query.trim().toLowerCase(Locale.US);
        JSONArray all = helper.listReminders();
        JSONArray matched = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject r = all.optJSONObject(i);
            if (r == null) continue;
            if (!normSec.isEmpty() && !r.optString("section", "").toLowerCase(Locale.US).equals(normSec)) {
                continue;
            }
            if (!normQ.isEmpty()) {
                String hay = (r.optString("title", "") + " " + r.optString("notes", "") + " " + r.optString("section", "")).toLowerCase(Locale.US);
                if (!hay.contains(normQ)) continue;
            }
            JSONObject copy = new JSONObject(r.toString());
            String trig = copy.optString("next_trigger_at", "");
            if (!trig.isEmpty()) {
                Long ms = DatabaseHelper.parseUtcMillis(trig);
                if (ms != null) {
                    copy.put("next_trigger_local", AssistantTime.formatLongDayAndClock(new java.util.Date(ms), timezone));
                }
            }
            matched.put(copy);
        }
        return new JSONObject()
                .put("reminders", matched)
                .put("count", matched.length());
    }

    /** Native AI read tool: single-round daily/weekly recap of tasks, journal entries, and tracker totals in a local date window. */
    static JSONObject queryWorkspaceRecapForAi(DatabaseHelper helper, String dateFrom, String dateTo, String timezone) throws Exception {
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();
        SQLiteDatabase db = helper.getReadableDatabase();
        boolean truncated = false;

        JSONArray allTasks = helper.queryObjects(db,
                "SELECT t.id, t.title, substr(t.notes, 1, 300) AS notes, t.tag, t.kind, t.priority, t.due_at, t.done, t.completed_at, " +
                "l.metric_id AS metric_id " +
                "FROM tasks t LEFT JOIN task_tracker_links l ON l.task_id = t.id AND l.user_id = t.user_id " +
                "WHERE t.user_id = ? ORDER BY t.done ASC, COALESCE(t.due_at, t.completed_at, t.created_at) DESC LIMIT 250",
                new String[]{DatabaseHelper.DEFAULT_USER_ID});
        AssistantTime.localizeTaskTimes(allTasks, timezone);
        JSONArray recapTasks = new JSONArray();
        int matchedTasks = 0;
        for (int i = 0; i < allTasks.length(); i++) {
            JSONObject t = allTasks.optJSONObject(i);
            if (t == null) continue;
            t.put("done", t.optInt("done", 0) != 0);
            if (t.isNull("metric_id") || t.optString("metric_id", "").trim().isEmpty()) {
                t.remove("metric_id");
            }
            String dueDate = t.isNull("due_date_local") ? "" : t.optString("due_date_local", "");
            String completedDate = t.isNull("completed_date_local") ? "" : t.optString("completed_date_local", "");
            if (matchesLocalDateRange(dueDate, normFrom, normTo) || matchesLocalDateRange(completedDate, normFrom, normTo)) {
                matchedTasks++;
                if (recapTasks.length() < 60) recapTasks.put(t);
            }
        }
        if (matchedTasks > recapTasks.length()) truncated = true;

        JSONArray rawJournal = helper.queryObjects(db,
                "SELECT id, substr(body, 1, 1000) AS body, substr(summary, 1, 400) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
                new String[]{DatabaseHelper.DEFAULT_USER_ID});
        AssistantTime.localizeJournalTimes(rawJournal, timezone);
        JSONArray recapJournal = new JSONArray();
        int matchedJournal = 0;
        for (int i = 0; i < rawJournal.length(); i++) {
            JSONObject j = rawJournal.optJSONObject(i);
            if (j == null) continue;
            String d = j.isNull("created_date_local") ? "" : j.optString("created_date_local", "");
            if (matchesLocalDateRange(d, normFrom, normTo)) {
                matchedJournal++;
                if (recapJournal.length() < 30) recapJournal.put(j);
            }
        }
        if (matchedJournal > recapJournal.length()) truncated = true;

        JSONArray metrics = helper.queryObjects(db,
                "SELECT id, title, type, unit, goal, frequency, aggregation FROM metrics WHERE user_id = ? ORDER BY pinned DESC, title ASC",
                new String[]{DatabaseHelper.DEFAULT_USER_ID});
        Map<String, JSONObject> metricById = new LinkedHashMap<>();
        for (int i = 0; i < metrics.length(); i++) {
            JSONObject m = metrics.optJSONObject(i);
            if (m != null) metricById.put(m.optString("id", ""), m);
        }
        JSONArray rawEntries = helper.queryObjects(db,
                "SELECT id, metric_id, value, recorded_at, end_at, substr(notes, 1, 200) AS notes, tags FROM metric_entries WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 400",
                new String[]{DatabaseHelper.DEFAULT_USER_ID});
        AssistantTime.localizeEntryTimes(rawEntries, timezone);
        Map<String, JSONArray> entriesByMetric = new LinkedHashMap<>();
        for (int i = 0; i < rawEntries.length(); i++) {
            JSONObject e = rawEntries.optJSONObject(i);
            if (e == null) continue;
            String d = e.isNull("recorded_date_local") ? "" : e.optString("recorded_date_local", "");
            if (!matchesLocalDateRange(d, normFrom, normTo)) continue;
            String mId = e.optString("metric_id", "");
            JSONArray list = entriesByMetric.get(mId);
            if (list == null) {
                list = new JSONArray();
                entriesByMetric.put(mId, list);
            }
            list.put(e);
        }
        JSONArray recapTrackers = new JSONArray();
        for (Map.Entry<String, JSONArray> entry : entriesByMetric.entrySet()) {
            JSONObject m = metricById.get(entry.getKey());
            if (m == null) continue;
            JSONArray mEntries = entry.getValue();
            JSONObject stats = computeTrackerStats(m, mEntries);
            JSONArray capped = new JSONArray();
            for (int i = 0; i < mEntries.length() && i < 10; i++) {
                capped.put(mEntries.getJSONObject(i));
            }
            boolean entriesTruncated = mEntries.length() > capped.length();
            if (entriesTruncated) truncated = true;
            recapTrackers.put(new JSONObject()
                    .put("metric_id", entry.getKey())
                    .put("title", m.optString("title", ""))
                    .put("metric_type", m.optString("type", ""))
                    .put("unit", m.optString("unit", ""))
                    .put("stats", stats)
                    .put("entries", capped)
                    .put("entries_truncated", entriesTruncated));
        }

        return new JSONObject()
                .put("date_from", normFrom)
                .put("date_to", normTo)
                .put("tasks", recapTasks)
                .put("journal", recapJournal)
                .put("trackers", recapTrackers)
                .put("counts", new JSONObject()
                        .put("tasks", recapTasks.length())
                        .put("journal", recapJournal.length())
                        .put("trackers", recapTrackers.length()))
                .put("truncated", truncated);
    }

    private static boolean matchesLocalDateRange(String dateLocal, String dateFrom, String dateTo) {
        if (dateLocal == null || dateLocal.isEmpty()) return false;
        if (!dateFrom.isEmpty() && dateLocal.compareTo(dateFrom) < 0) return false;
        if (!dateTo.isEmpty() && dateLocal.compareTo(dateTo) > 0) return false;
        return true;
    }

}
