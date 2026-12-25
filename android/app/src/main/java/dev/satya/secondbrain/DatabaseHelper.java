package dev.satya.secondbrain;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteException;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class DatabaseHelper extends SQLiteOpenHelper {
    private static final String DATABASE_NAME = "second_brain.db";
    static final int DATABASE_VERSION = 13;
    static final int PROFILE_MD_MAX_CHARS = 2000;
    static final int PROFILE_MINIMAL_THRESHOLD = 120;
    static final String PROFILE_MD_TEMPLATE =
            "## About Me\n\n## Daily Rhythm\n\n## Current Focus & Goals\n\n## Preferences & Setup\n";
    static final int MAX_HISTORY_DOC_CHARS = 16_384;
    static final int MAX_HISTORY_DOCS = 3;
    private static final int TASK_DONE_WINDOW_DAYS = 14;
    private static final int JOURNAL_WINDOW_LIMIT = 30;
    private static final int METRIC_ENTRIES_WINDOW_DAYS = 35;
    private volatile boolean ftsReady = false;
    public static final String DEFAULT_USER_ID = "default_user";
    private static final Pattern ISO_TIMESTAMP = Pattern.compile(
            "^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2})(?::(\\d{2})(?:\\.(\\d+))?)?(Z|[+-]\\d{2}:\\d{2})$"
    );

    private static volatile DatabaseHelper instance;
    private static final ThreadLocal<SimpleDateFormat> UTC_FORMAT = new ThreadLocal<SimpleDateFormat>() {
        @Override
        protected SimpleDateFormat initialValue() {
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            sdf.setLenient(false);
            return sdf;
        }
    };

    public static DatabaseHelper getInstance(Context context) {
        DatabaseHelper local = instance;
        if (local == null) {
            synchronized (DatabaseHelper.class) {
                local = instance;
                if (local == null) {
                    local = new DatabaseHelper(context.getApplicationContext());
                    instance = local;
                }
            }
        }
        return local;
    }

    public DatabaseHelper(Context context) {
        super(context.getApplicationContext(), DATABASE_NAME, null, DATABASE_VERSION);
    }

    private static String formatUtc(long millis) {
        return UTC_FORMAT.get().format(new Date(millis));
    }

    private static long parseUtcMillis(String utcIso) throws Exception {
        Date parsed = UTC_FORMAT.get().parse(utcIso);
        if (parsed == null) throw new Exception("Choose a valid date and time.");
        return parsed.getTime();
    }

    private static String nowIso() {
        return formatUtc(System.currentTimeMillis());
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        super.onConfigure(db);
        db.setForeignKeyConstraintsEnabled(true);
        db.enableWriteAheadLogging();
        try (Cursor c = db.rawQuery("PRAGMA busy_timeout=5000", null)) {
            c.moveToFirst();
        }
        try (Cursor c = db.rawQuery("PRAGMA synchronous=NORMAL", null)) {
            c.moveToFirst();
        }
        try (Cursor c = db.rawQuery("PRAGMA temp_store=MEMORY", null)) {
            c.moveToFirst();
        }
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE users (" +
                "id TEXT PRIMARY KEY, " +
                "name TEXT NOT NULL, " +
                "role TEXT NOT NULL DEFAULT '', " +
                "context TEXT NOT NULL DEFAULT '', " +
                "goals TEXT NOT NULL DEFAULT '', " +
                "profile_md TEXT NOT NULL DEFAULT '', " +
                "timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', " +
                "onboarded INTEGER NOT NULL DEFAULT 1, " +
                "gemini_key TEXT, " +
                "created_at TEXT NOT NULL)");

        db.execSQL("CREATE TABLE tasks (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "title TEXT NOT NULL, " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "tag TEXT NOT NULL DEFAULT '', " +
                "kind TEXT NOT NULL DEFAULT 'task', " +
                "priority TEXT NOT NULL DEFAULT 'normal', " +
                "due_at TEXT, " +
                "done INTEGER NOT NULL DEFAULT 0, " +
                "completed_at TEXT, " +
                "created_at TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL)");

        db.execSQL("CREATE TABLE journal (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "body TEXT NOT NULL, " +
                "summary TEXT, " +
                "created_at TEXT NOT NULL)");

        db.execSQL("CREATE TABLE messages (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "role TEXT NOT NULL, " +
                "content TEXT NOT NULL, " +
                "proposal TEXT, " +
                "applied INTEGER NOT NULL DEFAULT 0, " +
                "thinking TEXT, " +
                "status TEXT NOT NULL DEFAULT 'complete', " +
                "attachments_json TEXT, " +
                "created_at TEXT NOT NULL)");

        createMetricsAndMemoriesTables(db);
        db.execSQL("CREATE TABLE metric_entries (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "metric_id TEXT NOT NULL, " +
                "value REAL NOT NULL, " +
                "recorded_at TEXT NOT NULL, " +
                "end_at TEXT, " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "tags TEXT NOT NULL DEFAULT '', " +
                "FOREIGN KEY(metric_id) REFERENCES metrics(id) ON DELETE CASCADE)");

        createIndexes(db);
        createAutomationsTable(db);
        seedDefaultAutomationsIfEmpty(db);
        upgradeToV8(db);
        upgradeToV9(db);
        upgradeToV10(db);
        upgradeToV11(db);
        upgradeToV12(db);

        // Initialize default user
        ContentValues userValues = new ContentValues();
        userValues.put("id", DEFAULT_USER_ID);
        userValues.put("name", "My Space");
        userValues.put("role", "");
        userValues.put("context", "");
        userValues.put("goals", "");
        userValues.put("profile_md", "");
        userValues.put("timezone", TimeZone.getDefault().getID());
        userValues.put("onboarded", 1);
        userValues.put("created_at", nowIso());
        db.insert("users", null, userValues);
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) createMeasurementTables(db);
        if (oldVersion < 3) upgradeToV3(db);
        if (oldVersion < 4) {
            try {
                db.execSQL("ALTER TABLE metrics ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
            } catch (Exception ignored) {
                // Column already exists on fresh tables created with v4 schema.
            }
        }
        if (oldVersion < 5) {
            try {
                db.execSQL("ALTER TABLE metrics ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
            } catch (Exception ignored) {
                // Column already exists on fresh tables created with v5 schema.
            }
        }
        if (oldVersion < 6) {
            try {
                db.execSQL("ALTER TABLE messages ADD COLUMN thinking TEXT");
            } catch (Exception ignored) {
                // Column already exists on fresh tables created with v6 schema.
            }
        }
        if (oldVersion < 7) {
            createAutomationsTable(db);
            seedDefaultAutomationsIfEmpty(db);
        }
        if (oldVersion < 8) {
            upgradeToV8(db);
        }
        if (oldVersion < 9) {
            upgradeToV9(db);
        }
        if (oldVersion < 10) {
            upgradeToV10(db);
        }
        if (oldVersion < 11) {
            upgradeToV11(db);
        }
        if (oldVersion < 12) {
            upgradeToV12(db);
        }
        if (oldVersion < 13) {
            upgradeToV13(db);
        }
    }

    @Override
    public void onOpen(SQLiteDatabase db) {
        super.onOpen(db);
        try (Cursor c = db.rawQuery(
                "SELECT (SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'search_fts'), " +
                "(SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name IN ('trg_tasks_fts_ai', 'trg_journal_fts_ai', 'trg_memories_fts_ai'))", null)) {
            ftsReady = c.moveToFirst() && c.getInt(0) > 0 && c.getInt(1) == 3;
        } catch (Exception ignored) {
            ftsReady = false;
        }
    }

    private void upgradeToV8(SQLiteDatabase db) {
        boolean inTx = db.inTransaction();
        if (!inTx) db.beginTransaction();
        boolean ready = false;
        try {
            try {
                db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(" +
                        "entity_type UNINDEXED, entity_id UNINDEXED, title, body, tags, " +
                        "tokenize='unicode61 remove_diacritics 2')");
                ready = true;
            } catch (SQLiteException fts5Err) {
                try {
                    db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts4(" +
                            "entity_type, entity_id, title, body, tags)");
                    ready = true;
                } catch (SQLiteException fts4Err) {
                    ready = false;
                }
            }
            if (!ready) {
                ftsReady = false;
                if (!inTx) db.setTransactionSuccessful();
                return;
            }

            // Tasks triggers
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ai AFTER INSERT ON tasks BEGIN " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('task', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.notes, ''), COALESCE(NEW.tag, '')); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_au AFTER UPDATE ON tasks BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'task' AND entity_id = OLD.id; " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('task', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.notes, ''), COALESCE(NEW.tag, '')); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ad AFTER DELETE ON tasks BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'task' AND entity_id = OLD.id; " +
                    "END");

            // Journal triggers
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_journal_fts_ai AFTER INSERT ON journal BEGIN " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('note', NEW.id, COALESCE(NEW.summary, ''), COALESCE(NEW.body, ''), ''); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_journal_fts_au AFTER UPDATE ON journal BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'note' AND entity_id = OLD.id; " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('note', NEW.id, COALESCE(NEW.summary, ''), COALESCE(NEW.body, ''), ''); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_journal_fts_ad AFTER DELETE ON journal BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'note' AND entity_id = OLD.id; " +
                    "END");

            // Memories triggers
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ai AFTER INSERT ON memories BEGIN " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('memory', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.summary, '') || ' ' || COALESCE(NEW.content, ''), COALESCE(NEW.filename, '')); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_memories_fts_au AFTER UPDATE ON memories BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'memory' AND entity_id = OLD.id; " +
                    "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                    "VALUES ('memory', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.summary, '') || ' ' || COALESCE(NEW.content, ''), COALESCE(NEW.filename, '')); " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ad AFTER DELETE ON memories BEGIN " +
                    "DELETE FROM search_fts WHERE entity_type = 'memory' AND entity_id = OLD.id; " +
                    "END");

            // One-time backfill when search_fts is empty
            boolean ftsEmpty = true;
            try (Cursor c = db.rawQuery("SELECT 1 FROM search_fts LIMIT 1", null)) {
                if (c.moveToFirst()) ftsEmpty = false;
            }
            if (ftsEmpty) {
                db.execSQL("INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                        "SELECT 'task', id, COALESCE(title, ''), COALESCE(notes, ''), COALESCE(tag, '') FROM tasks WHERE user_id = ?",
                        new Object[]{DEFAULT_USER_ID});
                db.execSQL("INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                        "SELECT 'note', id, COALESCE(summary, ''), COALESCE(body, ''), '' FROM journal WHERE user_id = ?",
                        new Object[]{DEFAULT_USER_ID});
                db.execSQL("INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                        "SELECT 'memory', id, COALESCE(title, ''), COALESCE(summary, '') || ' ' || COALESCE(content, ''), COALESCE(filename, '') FROM memories WHERE user_id = ?",
                        new Object[]{DEFAULT_USER_ID});
            }
            ftsReady = true;
            if (!inTx) db.setTransactionSuccessful();
        } catch (SQLiteException err) {
            ftsReady = false;
            if (inTx) {
                try { db.execSQL("DROP TABLE IF EXISTS search_fts"); } catch (Exception ignored) { }
            }
        } finally {
            if (!inTx) db.endTransaction();
        }
    }

    private void upgradeToV9(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS task_tracker_links (" +
                "task_id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "metric_id TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL, " +
                "FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE, " +
                "FOREIGN KEY(metric_id) REFERENCES metrics(id) ON DELETE CASCADE)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_task_tracker_links_user_metric " +
                "ON task_tracker_links(user_id, metric_id)");
    }

    private void upgradeToV10(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE memories ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v10 schema.
        }
    }

    private void upgradeToV11(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v11 schema.
        }
    }

    private void upgradeToV12(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE messages ADD COLUMN attachments_json TEXT");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v12 schema.
        }
    }

    private void upgradeToV13(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE users ADD COLUMN profile_md TEXT NOT NULL DEFAULT ''");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v13 schema.
        }
        try (Cursor c = db.rawQuery(
                "SELECT id, role, context, goals, profile_md FROM users",
                null)) {
            while (c.moveToNext()) {
                String id = c.getString(0);
                String role = c.isNull(1) ? "" : c.getString(1);
                String context = c.isNull(2) ? "" : c.getString(2);
                String goals = c.isNull(3) ? "" : c.getString(3);
                String existingMd = c.isNull(4) ? "" : c.getString(4);
                if (existingMd.trim().isEmpty()) {
                    String migrated = migrateLegacyProfileToMarkdown(role, context, goals);
                    if (!migrated.isEmpty()) {
                        ContentValues cv = new ContentValues();
                        cv.put("profile_md", migrated);
                        db.update("users", cv, "id = ?", new String[]{id});
                    }
                }
            }
        } catch (Exception ignored) {
            // Preserve existing user row if migration query fails unexpectedly.
        }
    }

    static String migrateLegacyProfileToMarkdown(String role, String context, String goals) {
        String r = role == null ? "" : role.trim();
        String c = context == null ? "" : context.trim();
        String g = goals == null ? "" : goals.trim();
        if (r.isEmpty() && c.isEmpty() && g.isEmpty()) return "";

        StringBuilder about = new StringBuilder();
        if (!r.isEmpty()) {
            about.append("- Role: ").append(r).append("\n");
        }
        if (!c.isEmpty()) {
            for (String line : c.replace("\r\n", "\n").split("\n")) {
                String t = line.trim();
                if (!t.isEmpty()) {
                    about.append(t.startsWith("-") ? t : "- " + t).append("\n");
                }
            }
        }

        StringBuilder goalBuf = new StringBuilder();
        if (!g.isEmpty()) {
            for (String line : g.replace("\r\n", "\n").split("\n")) {
                String t = line.trim();
                if (!t.isEmpty()) {
                    goalBuf.append(t.startsWith("-") ? t : "- " + t).append("\n");
                }
            }
        }

        StringBuilder sb = new StringBuilder();
        sb.append("## About Me\n");
        if (about.length() > 0) sb.append(about);
        sb.append("\n## Daily Rhythm\n\n");
        sb.append("## Current Focus & Goals\n");
        if (goalBuf.length() > 0) sb.append(goalBuf);
        sb.append("\n## Preferences & Setup");

        String built = sb.toString().replaceAll("\n{3,}", "\n\n").trim();
        if (built.length() > PROFILE_MD_MAX_CHARS) {
            built = built.substring(0, PROFILE_MD_MAX_CHARS).trim();
        }
        return built;
    }

    static String stripProfileBoilerplate(String profileMd) {
        if (profileMd == null || profileMd.isEmpty()) return "";
        String withoutComments = profileMd.replaceAll("(?s)<!--.*?-->", "");
        StringBuilder sb = new StringBuilder();
        for (String raw : withoutComments.replace("\r\n", "\n").split("\n")) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.matches("^#{1,6}\\s+.*$")) continue;
            if (line.matches("^(-{3,}|\\*{3,}|_{3,})$")) continue;
            if (sb.length() > 0) sb.append("\n");
            sb.append(line);
        }
        return sb.toString().trim();
    }

    static String classifyProfileMd(String profileMd) {
        int realChars = stripProfileBoilerplate(profileMd).length();
        if (realChars == 0) return "empty";
        if (realChars < PROFILE_MINIMAL_THRESHOLD) return "minimal";
        return "populated";
    }

    static String applyProfileMdPatch(String current, String oldText, String newText) throws Exception {
        String source = (current == null ? "" : current).replace("\r\n", "\n");
        String target = (oldText == null ? "" : oldText).replace("\r\n", "\n");
        String replacement = (newText == null ? "" : newText).replace("\r\n", "\n");
        if (target.trim().isEmpty()) {
            throw new Exception("profile patch requires a non-empty old_text.");
        }
        int firstIdx = source.indexOf(target);
        if (firstIdx < 0) {
            throw new Exception("Could not find old_text in Profile.md.");
        }
        if (source.indexOf(target, firstIdx + 1) >= 0) {
            throw new Exception("old_text matched multiple places in Profile.md; provide a more specific snippet.");
        }
        String next = source.substring(0, firstIdx) + replacement + source.substring(firstIdx + target.length());
        if (next.length() > PROFILE_MD_MAX_CHARS) {
            throw new Exception("Updated Profile.md exceeds " + PROFILE_MD_MAX_CHARS + " characters.");
        }
        return next;
    }

    static String applyProfileMdAppendSection(String current, String section, String content) throws Exception {
        String cleanSection = section == null ? "" : section.trim().replaceFirst("^#{1,6}\\s+", "").trim();
        String rawContent = content == null ? "" : content.replace("\r\n", "\n").trim();
        if (cleanSection.isEmpty()) {
            throw new Exception("profile append_section requires a section heading.");
        }
        if (rawContent.isEmpty()) {
            throw new Exception("profile append_section requires non-empty content.");
        }
        StringBuilder formatted = new StringBuilder();
        for (String line : rawContent.split("\n")) {
            String t = line.trim();
            if (t.isEmpty()) continue;
            if (formatted.length() > 0) formatted.append("\n");
            if (t.matches("^([-*+]|\\d+\\.)\\s+.*$")) formatted.append(t);
            else formatted.append("- ").append(t);
        }
        String formattedStr = formatted.toString();

        String source = (current != null && !current.trim().isEmpty() ? current : PROFILE_MD_TEMPLATE)
                .replace("\r\n", "\n");
        String[] lineArr = source.split("\n", -1);
        List<String> lines = new ArrayList<>();
        for (String l : lineArr) lines.add(l);

        int headingIdx = -1;
        String targetLower = cleanSection.toLowerCase(Locale.US);
        Pattern h2Pattern = Pattern.compile("^##\\s+(.+)$");
        for (int i = 0; i < lines.size(); i++) {
            Matcher m = h2Pattern.matcher(lines.get(i).trim());
            if (m.matches() && m.group(1).trim().toLowerCase(Locale.US).equals(targetLower)) {
                headingIdx = i;
                break;
            }
        }

        String next;
        if (headingIdx == -1) {
            String base = source.replaceAll("\\s+$", "");
            next = base + (base.isEmpty() ? "" : "\n\n") + "## " + cleanSection + "\n" + formattedStr;
        } else {
            int nextHeadingIdx = lines.size();
            for (int i = headingIdx + 1; i < lines.size(); i++) {
                if (lines.get(i).trim().startsWith("## ")) {
                    nextHeadingIdx = i;
                    break;
                }
            }
            int insertAt = nextHeadingIdx;
            while (insertAt > headingIdx + 1 && lines.get(insertAt - 1).trim().isEmpty()) {
                insertAt--;
            }
            lines.add(insertAt, formattedStr);
            StringBuilder merged = new StringBuilder();
            for (int i = 0; i < lines.size(); i++) {
                if (i > 0) merged.append("\n");
                merged.append(lines.get(i));
            }
            next = merged.toString().replaceAll("\n{3,}", "\n\n");
        }

        if (next.length() > PROFILE_MD_MAX_CHARS) {
            throw new Exception("Updated Profile.md exceeds " + PROFILE_MD_MAX_CHARS + " characters.");
        }
        return next;
    }

    private boolean rowExistsForUser(SQLiteDatabase db, String table, String id) {
        if (id == null || id.isEmpty()) return false;
        try (Cursor c = db.rawQuery(
                "SELECT 1 FROM " + table + " WHERE id = ? AND user_id = ? LIMIT 1",
                new String[]{id, DEFAULT_USER_ID})) {
            return c.moveToFirst();
        }
    }

    public JSONObject getTaskTrackerLinks(SQLiteDatabase db) throws Exception {
        JSONObject links = new JSONObject();
        try (Cursor c = db.rawQuery(
                "SELECT task_id, metric_id FROM task_tracker_links WHERE user_id = ?",
                new String[]{DEFAULT_USER_ID})) {
            while (c.moveToNext()) {
                String taskId = c.getString(0);
                String metricId = c.getString(1);
                if (taskId != null && !taskId.isEmpty() && metricId != null && !metricId.isEmpty()) {
                    links.put(taskId, metricId);
                }
            }
        }
        return links;
    }

    public JSONObject getTaskTrackerLinks() throws Exception {
        return getTaskTrackerLinks(getReadableDatabase());
    }

    public synchronized void setTaskTrackerLink(String taskId, String metricId) throws Exception {
        String cleanTaskId = taskId == null ? "" : taskId.trim();
        if (cleanTaskId.isEmpty()) {
            throw new IllegalArgumentException("Choose a task.");
        }
        String cleanMetricId = metricId == null ? "" : metricId.trim();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (cleanMetricId.isEmpty()) {
                db.delete("task_tracker_links", "task_id = ? AND user_id = ?", new String[]{cleanTaskId, DEFAULT_USER_ID});
            } else if (rowExistsForUser(db, "tasks", cleanTaskId) && rowExistsForUser(db, "metrics", cleanMetricId)) {
                ContentValues cv = new ContentValues();
                cv.put("task_id", cleanTaskId);
                cv.put("user_id", DEFAULT_USER_ID);
                cv.put("metric_id", cleanMetricId);
                cv.put("updated_at", nowIso());
                db.insertWithOnConflict("task_tracker_links", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public synchronized void replaceTaskTrackerLinks(JSONObject links) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("task_tracker_links", "user_id = ?", new String[]{DEFAULT_USER_ID});
            if (links != null) {
                String now = nowIso();
                java.util.Iterator<String> keys = links.keys();
                while (keys.hasNext()) {
                    String rawTaskId = keys.next();
                    String taskId = rawTaskId == null ? "" : rawTaskId.trim();
                    if (taskId.isEmpty() || links.isNull(rawTaskId)) continue;
                    Object rawVal = links.opt(rawTaskId);
                    if (!(rawVal instanceof String)) continue;
                    String metricId = ((String) rawVal).trim();
                    if (metricId.isEmpty()) continue;
                    if (!rowExistsForUser(db, "tasks", taskId) || !rowExistsForUser(db, "metrics", metricId)) {
                        continue;
                    }
                    ContentValues cv = new ContentValues();
                    cv.put("task_id", taskId);
                    cv.put("user_id", DEFAULT_USER_ID);
                    cv.put("metric_id", metricId);
                    cv.put("updated_at", now);
                    db.insertWithOnConflict("task_tracker_links", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject mergeTaskTrackerLinks(JSONObject links) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (links != null) {
                String now = nowIso();
                java.util.Iterator<String> keys = links.keys();
                while (keys.hasNext()) {
                    String rawTaskId = keys.next();
                    String taskId = rawTaskId == null ? "" : rawTaskId.trim();
                    if (taskId.isEmpty() || links.isNull(rawTaskId)) continue;
                    Object rawVal = links.opt(rawTaskId);
                    if (!(rawVal instanceof String)) continue;
                    String metricId = ((String) rawVal).trim();
                    if (metricId.isEmpty()) continue;
                    if (!rowExistsForUser(db, "tasks", taskId) || !rowExistsForUser(db, "metrics", metricId)) {
                        continue;
                    }
                    ContentValues cv = new ContentValues();
                    cv.put("task_id", taskId);
                    cv.put("user_id", DEFAULT_USER_ID);
                    cv.put("metric_id", metricId);
                    cv.put("updated_at", now);
                    db.insertWithOnConflict("task_tracker_links", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
                }
            }
            JSONObject merged = getTaskTrackerLinks(db);
            db.setTransactionSuccessful();
            return merged;
        } finally {
            db.endTransaction();
        }
    }

    private void createAutomationsTable(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS automations (" +
                "id TEXT PRIMARY KEY, " +
                "name TEXT NOT NULL, " +
                "enabled INTEGER NOT NULL DEFAULT 1, " +
                "time_hhmm TEXT NOT NULL, " +
                "days_json TEXT NOT NULL DEFAULT '[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]', " +
                "prompt TEXT NOT NULL, " +
                "include_tasks INTEGER NOT NULL DEFAULT 1, " +
                "include_trackers INTEGER NOT NULL DEFAULT 1, " +
                "include_journal INTEGER NOT NULL DEFAULT 0, " +
                "memory_ids_json TEXT NOT NULL DEFAULT '[]', " +
                "last_run_at TEXT, " +
                "created_at TEXT, " +
                "updated_at TEXT)");
    }

    private void seedDefaultAutomationsIfEmpty(SQLiteDatabase db) {
        try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM automations", null)) {
            if (c.moveToFirst() && c.getInt(0) > 0) return;
        } catch (Exception ignored) {
            return;
        }
        String now = nowIso();
        ContentValues morning = new ContentValues();
        morning.put("id", "auto-morning-briefing");
        morning.put("name", "Morning Briefing");
        morning.put("enabled", 0);
        morning.put("time_hhmm", "08:00");
        morning.put("days_json", "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]");
        morning.put("prompt", "Give me a calm, practical morning briefing based on my open tasks and trackers. Highlight overdue or high-priority items, today's schedule, and suggest 1–3 focused priorities for today.");
        morning.put("include_tasks", 1);
        morning.put("include_trackers", 1);
        morning.put("include_journal", 0);
        morning.put("memory_ids_json", "[]");
        morning.putNull("last_run_at");
        morning.put("created_at", now);
        morning.put("updated_at", now);
        db.insertWithOnConflict("automations", null, morning, SQLiteDatabase.CONFLICT_IGNORE);

        ContentValues evening = new ContentValues();
        evening.put("id", "auto-evening-winddown");
        evening.put("name", "Evening Wind-down");
        evening.put("enabled", 0);
        evening.put("time_hhmm", "21:00");
        evening.put("days_json", "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]");
        evening.put("prompt", "Review my day gently: summarize what I got done, note tracker progress, reflect on my recent journal notes if any, and suggest a light plan for tomorrow.");
        evening.put("include_tasks", 1);
        evening.put("include_trackers", 1);
        evening.put("include_journal", 1);
        evening.put("memory_ids_json", "[]");
        evening.putNull("last_run_at");
        evening.put("created_at", now);
        evening.put("updated_at", now);
        db.insertWithOnConflict("automations", null, evening, SQLiteDatabase.CONFLICT_IGNORE);
    }

    private void createMetricsAndMemoriesTables(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS metrics (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "title TEXT NOT NULL, " +
                "type TEXT NOT NULL DEFAULT 'quantity', " +
                "unit TEXT NOT NULL DEFAULT '', " +
                "goal REAL, " +
                "frequency TEXT NOT NULL DEFAULT 'daily', " +
                "aggregation TEXT NOT NULL DEFAULT 'sum', " +
                "category TEXT NOT NULL DEFAULT '', " +
                "tags TEXT NOT NULL DEFAULT '', " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "icon TEXT NOT NULL DEFAULT '', " +
                "pinned INTEGER NOT NULL DEFAULT 0, " +
                "created_at TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS memories (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "filename TEXT NOT NULL, " +
                "title TEXT NOT NULL, " +
                "summary TEXT NOT NULL DEFAULT '', " +
                "content TEXT NOT NULL DEFAULT '', " +
                "pinned INTEGER NOT NULL DEFAULT 0, " +
                "created_at TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL)");
    }

    private void createMeasurementTables(SQLiteDatabase db) {
        createMetricsAndMemoriesTables(db);
        db.execSQL("CREATE TABLE IF NOT EXISTS metric_entries (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "metric_id TEXT NOT NULL, " +
                "value REAL NOT NULL, " +
                "recorded_at TEXT NOT NULL, " +
                "end_at TEXT, " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "tags TEXT NOT NULL DEFAULT '')");
        db.execSQL("CREATE INDEX IF NOT EXISTS metric_entries_metric_date ON metric_entries(metric_id, recorded_at)");
    }

    private void createIndexes(SQLiteDatabase db) {
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks(user_id, due_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tasks_user_created ON tasks(user_id, created_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tasks_user_done ON tasks(user_id, done)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_tasks_user_done_due ON tasks(user_id, done, due_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_journal_user_created ON journal(user_id, created_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_messages_user_created ON messages(user_id, created_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_metrics_user ON metrics(user_id)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_metrics_user_created ON metrics(user_id, created_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_metric_entries_user_time ON metric_entries(user_id, metric_id, recorded_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_metric_entries_user_recorded ON metric_entries(user_id, recorded_at)");
        db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_user_filename ON memories(user_id, filename)");
    }

    private void upgradeToV3(SQLiteDatabase db) {
        // 1. Deduplicate memories with duplicate (user_id, filename), keeping the newest first.
        List<String[]> memoryRows = new ArrayList<>();
        Map<String, Set<String>> usedByUser = new HashMap<>();
        try (Cursor c = db.rawQuery(
                "SELECT id, user_id, filename FROM memories ORDER BY user_id ASC, updated_at DESC, created_at DESC, id ASC",
                null)) {
            while (c.moveToNext()) {
                String id = c.getString(0);
                String userId = c.getString(1);
                String filename = c.getString(2);
                memoryRows.add(new String[]{id, userId, filename});
                usedByUser.computeIfAbsent(userId, k -> new HashSet<>()).add(filename);
            }
        }
        Map<String, Set<String>> seenByUser = new HashMap<>();
        for (String[] row : memoryRows) {
            String id = row[0];
            String userId = row[1];
            String filename = row[2];
            Set<String> seen = seenByUser.computeIfAbsent(userId, k -> new HashSet<>());
            if (seen.add(filename)) continue;

            Set<String> used = usedByUser.get(userId);
            String stem = filename.endsWith(".md") ? filename.substring(0, filename.length() - 3) : filename;
            if (stem.isEmpty()) stem = "memory";
            int n = 2;
            String candidate;
            while (true) {
                String suffix = "-" + n + ".md";
                int maxStem = Math.max(1, 120 - suffix.length());
                String base = stem.length() > maxStem ? stem.substring(0, maxStem) : stem;
                candidate = base + suffix;
                if (!used.contains(candidate)) break;
                n++;
            }
            used.add(candidate);
            seen.add(candidate);
            ContentValues cv = new ContentValues();
            cv.put("filename", candidate);
            db.update("memories", cv, "id = ?", new String[]{id});
        }

        // 2. Delete orphaned metric_entries before adding foreign key constraint.
        db.execSQL("DELETE FROM metric_entries WHERE metric_id NOT IN (SELECT id FROM metrics)");

        // 3. Migrate open (done = 0) rows from legacy trackers table into tasks, then drop trackers.
        boolean trackersExists;
        try (Cursor c = db.rawQuery(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trackers'", null)) {
            trackersExists = c.moveToFirst();
        }
        if (trackersExists) {
            try (Cursor c = db.rawQuery(
                    "SELECT user_id, title, due_at, created_at FROM trackers WHERE done = 0", null)) {
                while (c.moveToNext()) {
                    ContentValues cv = new ContentValues();
                    cv.put("id", UUID.randomUUID().toString());
                    cv.put("user_id", c.isNull(0) ? DEFAULT_USER_ID : c.getString(0));
                    cv.put("title", c.getString(1));
                    cv.put("notes", "");
                    cv.put("tag", "check-in");
                    cv.put("kind", "task");
                    cv.put("priority", "normal");
                    if (c.isNull(2)) cv.putNull("due_at");
                    else cv.put("due_at", c.getString(2));
                    cv.put("done", 0);
                    String createdAt = c.getString(3);
                    cv.put("created_at", createdAt);
                    cv.put("updated_at", createdAt);
                    db.insertOrThrow("tasks", null, cv);
                }
            }
        }
        db.execSQL("DROP TABLE IF EXISTS trackers");

        // 4. Rebuild metric_entries with ON DELETE CASCADE.
        db.execSQL("DROP TABLE IF EXISTS metric_entries_v3");
        db.execSQL("CREATE TABLE metric_entries_v3 (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "metric_id TEXT NOT NULL, " +
                "value REAL NOT NULL, " +
                "recorded_at TEXT NOT NULL, " +
                "end_at TEXT, " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "tags TEXT NOT NULL DEFAULT '', " +
                "FOREIGN KEY(metric_id) REFERENCES metrics(id) ON DELETE CASCADE)");
        db.execSQL("INSERT INTO metric_entries_v3 (id, user_id, metric_id, value, recorded_at, end_at, notes, tags) " +
                "SELECT id, user_id, metric_id, value, recorded_at, end_at, notes, tags FROM metric_entries");
        db.execSQL("DROP TABLE metric_entries");
        db.execSQL("ALTER TABLE metric_entries_v3 RENAME TO metric_entries");

        // 5. Create all v3 indexes.
        createIndexes(db);
    }

    private JSONArray queryObjects(String sql, String[] args) throws Exception {
        return queryObjects(getReadableDatabase(), sql, args);
    }

    private JSONArray queryObjects(SQLiteDatabase db, String sql, String[] args) throws Exception {
        JSONArray result = new JSONArray();
        try (Cursor c = db.rawQuery(sql, args)) {
            while (c.moveToNext()) {
                JSONObject row = new JSONObject();
                for (int i = 0; i < c.getColumnCount(); i++) {
                    String name = c.getColumnName(i);
                    if (c.isNull(i)) row.put(name, JSONObject.NULL);
                    else if (c.getType(i) == Cursor.FIELD_TYPE_FLOAT) row.put(name, c.getDouble(i));
                    else if (c.getType(i) == Cursor.FIELD_TYPE_INTEGER) row.put(name, c.getLong(i));
                    else row.put(name, c.getString(i));
                }
                result.put(row);
            }
        }
        return result;
    }

    public JSONArray listMetrics() throws Exception {
        return listMetrics(getReadableDatabase());
    }

    private JSONArray listMetrics(SQLiteDatabase db) throws Exception {
        return queryObjects(db,
                "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,notes,icon,pinned,created_at,updated_at FROM metrics WHERE user_id = ? ORDER BY created_at DESC",
                new String[]{DEFAULT_USER_ID});
    }

    public JSONArray pendingTaskTimes() throws Exception {
        return queryObjects("SELECT title,due_at,done FROM tasks WHERE user_id = ? AND done = 0", new String[]{DEFAULT_USER_ID});
    }

    public JSONArray listMetricEntries() throws Exception {
        return listMetricEntries(getReadableDatabase());
    }

    private JSONArray listMetricEntries(SQLiteDatabase db) throws Exception {
        return queryObjects(db,
                "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE user_id = ? ORDER BY recorded_at DESC",
                new String[]{DEFAULT_USER_ID});
    }

    public JSONArray listMemories(boolean includeContent) throws Exception {
        return listMemories(getReadableDatabase(), includeContent);
    }

    private JSONArray listMemories(SQLiteDatabase db, boolean includeContent) throws Exception {
        return queryObjects(db,
                "SELECT id,filename,title,summary," + (includeContent ? "content," : "") + "pinned,created_at,updated_at FROM memories WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC",
                new String[]{DEFAULT_USER_ID});
    }

    public JSONObject getWorkspaceData(boolean hasKey) {
        // Backup export calls getWorkspaceData(false) and must always read ALL rows.
        return getWorkspaceData(hasKey, false, "", false);
    }

    public JSONObject getWorkspaceData(boolean hasGeminiKey, boolean hasOpenAiKey, String aiBaseUrl) {
        return getWorkspaceData(hasGeminiKey, hasOpenAiKey, aiBaseUrl, true);
    }

    private static String daysAgoIso(int days) {
        return formatUtc(System.currentTimeMillis() - (long) days * 86_400_000L);
    }

    private JSONObject readTaskRow(Cursor taskCursor) throws Exception {
        JSONObject t = new JSONObject();
        t.put("id", taskCursor.getString(0));
        t.put("title", taskCursor.getString(1));
        t.put("notes", taskCursor.getString(2));
        t.put("tag", taskCursor.getString(3));
        t.put("kind", taskCursor.getString(4));
        t.put("priority", taskCursor.getString(5));
        t.put("due_at", taskCursor.isNull(6) ? JSONObject.NULL : taskCursor.getString(6));
        t.put("done", taskCursor.getInt(7) == 1);
        t.put("completed_at", taskCursor.isNull(8) ? JSONObject.NULL : taskCursor.getString(8));
        t.put("created_at", taskCursor.getString(9));
        t.put("updated_at", taskCursor.getString(10));
        return t;
    }

    private JSONObject readJournalRow(Cursor jCursor) throws Exception {
        JSONObject j = new JSONObject();
        j.put("id", jCursor.getString(0));
        j.put("body", jCursor.getString(1));
        j.put("summary", jCursor.isNull(2) ? JSONObject.NULL : jCursor.getString(2));
        j.put("created_at", jCursor.getString(3));
        return j;
    }

    public JSONObject getWorkspaceData(boolean hasGeminiKey, boolean hasOpenAiKey, String aiBaseUrl, boolean windowed) {
        return getWorkspaceData(hasGeminiKey, hasOpenAiKey, aiBaseUrl, windowed, false);
    }

    public JSONObject getWorkspaceData(boolean hasGeminiKey, boolean hasOpenAiKey, String aiBaseUrl, boolean windowed, boolean excludeStreamingMessages) {
        boolean hasKey = hasGeminiKey || hasOpenAiKey;
        try {
            SQLiteDatabase db = getReadableDatabase();
            db.beginTransactionNonExclusive();
            try {
                JSONObject result = new JSONObject();
                String taskCutoff = daysAgoIso(TASK_DONE_WINDOW_DAYS);
                String metricCutoff = daysAgoIso(METRIC_ENTRIES_WINDOW_DAYS);

                result.put("profile", readWorkspaceProfile(db));
                result.put("tasks", readWorkspaceTasks(db, windowed, taskCutoff));
                result.put("journal", readWorkspaceJournal(db, windowed));
                result.put("messages", readWorkspaceMessages(db, windowed, excludeStreamingMessages));
                result.put("trackers", new JSONArray());
                result.put("metrics", listMetrics(db));
                result.put("metricEntries", windowed
                        ? queryObjects(db,
                                "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE user_id = ? AND COALESCE(end_at, recorded_at) >= ? ORDER BY recorded_at DESC",
                                new String[]{DEFAULT_USER_ID, metricCutoff})
                        : listMetricEntries(db));
                result.put("memories", listMemories(db, false));
                result.put("taskTrackerLinks", getTaskTrackerLinks(db));

                if (windowed) {
                    result.put("windowMeta", readWorkspaceWindowMeta(db, taskCutoff));
                }

                result.put("aiConfigured", hasKey);
                result.put("geminiConfigured", hasGeminiKey);
                result.put("openAiConfigured", hasOpenAiKey);
                result.put("aiBaseUrl", aiBaseUrl == null ? "" : aiBaseUrl);
                result.put("keyStorageReady", true);

                db.setTransactionSuccessful();
                return result;
            } finally {
                db.endTransaction();
            }
        } catch (Exception e) {
            try {
                return new JSONObject().put("error", "Could not load your workspace.");
            } catch (Exception ignored) {
                return new JSONObject();
            }
        }
    }

    private JSONObject readWorkspaceProfile(SQLiteDatabase db) throws Exception {
        JSONObject profile = new JSONObject();
        try (Cursor userCursor = db.rawQuery(
                "SELECT name, role, context, goals, profile_md, timezone, onboarded FROM users WHERE id = ?",
                new String[]{DEFAULT_USER_ID})) {
            if (userCursor.moveToFirst()) {
                profile.put("name", userCursor.getString(0));
                profile.put("role", userCursor.getString(1));
                profile.put("context", userCursor.getString(2));
                profile.put("goals", userCursor.getString(3));
                profile.put("profile_md", userCursor.isNull(4) ? "" : userCursor.getString(4));
                profile.put("timezone", displayTimezone(userCursor.getString(5)));
                profile.put("onboarded", userCursor.getInt(6) == 1);
            } else {
                profile.put("name", "My Space");
                profile.put("role", "");
                profile.put("context", "");
                profile.put("goals", "");
                profile.put("profile_md", "");
                profile.put("timezone", TimeZone.getDefault().getID());
                profile.put("onboarded", true);
            }
        }
        return profile;
    }

    private JSONArray readWorkspaceTasks(SQLiteDatabase db, boolean windowed, String taskCutoff) throws Exception {
        JSONArray tasks = new JSONArray();
        String taskSql = windowed
                ? "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at FROM tasks WHERE user_id = ? AND (done = 0 OR COALESCE(completed_at, updated_at, created_at) >= ?) ORDER BY created_at DESC"
                : "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at FROM tasks WHERE user_id = ? ORDER BY created_at DESC";
        String[] taskArgs = windowed
                ? new String[]{DEFAULT_USER_ID, taskCutoff}
                : new String[]{DEFAULT_USER_ID};
        try (Cursor taskCursor = db.rawQuery(taskSql, taskArgs)) {
            while (taskCursor.moveToNext()) {
                tasks.put(readTaskRow(taskCursor));
            }
        }
        return tasks;
    }

    private JSONArray readWorkspaceJournal(SQLiteDatabase db, boolean windowed) throws Exception {
        JSONArray journal = new JSONArray();
        String journalSql = windowed
                ? "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT " + JOURNAL_WINDOW_LIMIT
                : "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC, id DESC";
        try (Cursor jCursor = db.rawQuery(journalSql, new String[]{DEFAULT_USER_ID})) {
            while (jCursor.moveToNext()) {
                journal.put(readJournalRow(jCursor));
            }
        }
        return journal;
    }

    private JSONArray readWorkspaceMessages(SQLiteDatabase db, boolean windowed, boolean excludeStreaming) throws Exception {
        ArrayList<JSONObject> list = new ArrayList<>();
        String streamingFilter = excludeStreaming ? " AND COALESCE(status, 'complete') != 'streaming'" : "";
        String messageSql = windowed
                ? "SELECT id, role, content, proposal, applied, created_at, thinking, COALESCE(status, 'complete') FROM messages WHERE user_id = ?" + streamingFilter + " ORDER BY created_at DESC LIMIT 40"
                : "SELECT id, role, content, proposal, applied, created_at, thinking, COALESCE(status, 'complete') FROM messages WHERE user_id = ?" + streamingFilter + " ORDER BY created_at DESC";
        try (Cursor mCursor = db.rawQuery(messageSql, new String[]{DEFAULT_USER_ID})) {
            while (mCursor.moveToNext()) {
                list.add(readMessageRow(mCursor));
            }
        }
        JSONArray messages = new JSONArray();
        for (int i = list.size() - 1; i >= 0; i--) {
            messages.put(list.get(i));
        }
        return messages;
    }

    private JSONObject readMessageRow(Cursor mCursor) throws Exception {
        JSONObject m = new JSONObject();
        m.put("id", mCursor.getString(0));
        m.put("role", mCursor.getString(1));
        m.put("content", mCursor.getString(2));
        String prop = mCursor.getString(3);
        try {
            JSONArray proposal = AssistantValidation.storedProposal(prop);
            m.put("proposal", proposal == null ? JSONObject.NULL : proposal);
        } catch (Exception invalidProposal) {
            // Preserve the conversation and all user data when an older build saved bad AI output.
            m.put("proposal", JSONObject.NULL);
            m.put("proposal_error", AssistantValidation.UNAVAILABLE_PLAN);
        }
        m.put("applied", mCursor.getInt(4) == 1);
        m.put("created_at", mCursor.getString(5));
        if (!mCursor.isNull(6)) {
            String thought = mCursor.getString(6);
            if (thought != null && !thought.trim().isEmpty()) {
                m.put("thinking", thought);
            }
        }
        String status = mCursor.getColumnCount() > 7 && !mCursor.isNull(7) ? mCursor.getString(7) : "complete";
        if (status == null || status.trim().isEmpty()) status = "complete";
        m.put("status", status);
        return m;
    }

    private JSONObject readWorkspaceWindowMeta(SQLiteDatabase db, String taskCutoff) throws Exception {
        JSONObject windowMeta = new JSONObject();
        windowMeta.put("archivedTaskCount", queryIntCount(db,
                "SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done = 1 AND COALESCE(completed_at, updated_at, created_at) < ?",
                new String[]{DEFAULT_USER_ID, taskCutoff}));
        windowMeta.put("totalJournalCount", queryIntCount(db,
                "SELECT COUNT(*) FROM journal WHERE user_id = ?",
                new String[]{DEFAULT_USER_ID}));
        windowMeta.put("metricEntriesWindowDays", METRIC_ENTRIES_WINDOW_DAYS);
        windowMeta.put("totalMetricEntryCount", queryIntCount(db,
                "SELECT COUNT(*) FROM metric_entries WHERE user_id = ?",
                new String[]{DEFAULT_USER_ID}));
        return windowMeta;
    }

    private int queryIntCount(SQLiteDatabase db, String sql, String[] args) {
        try (Cursor c = db.rawQuery(sql, args)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    public JSONArray listArchivedTasks(String beforeIso, int limit) throws Exception {
        int safeLimit = Math.max(1, Math.min(200, limit <= 0 ? 50 : limit));
        String cutoff = (beforeIso != null && !beforeIso.trim().isEmpty())
                ? beforeIso.trim()
                : daysAgoIso(TASK_DONE_WINDOW_DAYS);
        JSONArray tasks = new JSONArray();
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery(
                "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at " +
                        "FROM tasks WHERE user_id = ? AND done = 1 AND COALESCE(completed_at, updated_at, created_at) < ? " +
                        "ORDER BY COALESCE(completed_at, updated_at, created_at) DESC LIMIT ?",
                new String[]{DEFAULT_USER_ID, cutoff, String.valueOf(safeLimit)})) {
            while (c.moveToNext()) {
                tasks.put(readTaskRow(c));
            }
        }
        return tasks;
    }

    public JSONArray listJournalPage(String beforeIso, int limit) throws Exception {
        return listJournalPage(beforeIso, null, limit);
    }

    public JSONArray listJournalPage(String beforeIso, String beforeId, int limit) throws Exception {
        int safeLimit = Math.max(1, Math.min(200, limit <= 0 ? JOURNAL_WINDOW_LIMIT : limit));
        JSONArray entries = new JSONArray();
        SQLiteDatabase db = getReadableDatabase();
        boolean hasBeforeIso = beforeIso != null && !beforeIso.trim().isEmpty();
        boolean hasBeforeId = beforeId != null && !beforeId.trim().isEmpty();
        String sql;
        String[] args;
        if (hasBeforeIso && hasBeforeId) {
            String iso = beforeIso.trim();
            sql = "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?";
            args = new String[]{DEFAULT_USER_ID, iso, iso, beforeId.trim(), String.valueOf(safeLimit)};
        } else if (hasBeforeIso) {
            sql = "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?";
            args = new String[]{DEFAULT_USER_ID, beforeIso.trim(), String.valueOf(safeLimit)};
        } else {
            sql = "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT ?";
            args = new String[]{DEFAULT_USER_ID, String.valueOf(safeLimit)};
        }
        try (Cursor c = db.rawQuery(sql, args)) {
            while (c.moveToNext()) {
                entries.put(readJournalRow(c));
            }
        }
        return entries;
    }

    public JSONArray listMetricEntriesWindow(String metricIdOrNull, int days) throws Exception {
        SQLiteDatabase db = getReadableDatabase();
        boolean hasMetric = metricIdOrNull != null && !metricIdOrNull.trim().isEmpty();
        if (days <= 0) {
            if (hasMetric) {
                return queryObjects(db,
                        "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE user_id = ? AND metric_id = ? ORDER BY recorded_at DESC",
                        new String[]{DEFAULT_USER_ID, metricIdOrNull.trim()});
            }
            return listMetricEntries(db);
        }
        String cutoff = daysAgoIso(days);
        if (hasMetric) {
            return queryObjects(db,
                    "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE user_id = ? AND metric_id = ? AND COALESCE(end_at, recorded_at) >= ? ORDER BY recorded_at DESC",
                    new String[]{DEFAULT_USER_ID, metricIdOrNull.trim(), cutoff});
        }
        return queryObjects(db,
                "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE user_id = ? AND COALESCE(end_at, recorded_at) >= ? ORDER BY recorded_at DESC",
                new String[]{DEFAULT_USER_ID, cutoff});
    }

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

    public JSONObject searchWorkspaceFts(String rawQuery, String scope, int limit) throws Exception {
        int safeLimit = Math.max(1, Math.min(100, limit <= 0 ? 40 : limit));
        String normalizedScope = scope == null ? "all" : scope.trim().toLowerCase(Locale.US);
        boolean wantTasks = "all".equals(normalizedScope) || "task".equals(normalizedScope);
        boolean wantNotes = "all".equals(normalizedScope) || "note".equals(normalizedScope);
        boolean wantMemories = "all".equals(normalizedScope) || "memory".equals(normalizedScope);

        JSONArray tasks = new JSONArray();
        JSONArray notes = new JSONArray();
        JSONArray memories = new JSONArray();
        JSONObject out = new JSONObject();
        out.put("tasks", tasks);
        out.put("notes", notes);
        out.put("memories", memories);

        String trimmed = rawQuery == null ? "" : rawQuery.trim();
        if (trimmed.isEmpty()) return out;

        SQLiteDatabase db = getReadableDatabase();
        List<String> taskIds = new ArrayList<>();
        List<String> noteIds = new ArrayList<>();
        List<String> memoryIds = new ArrayList<>();
        boolean usedFts = tryQueryFtsIds(db, trimmed, safeLimit, wantTasks, wantNotes, wantMemories, taskIds, noteIds, memoryIds);

        if (usedFts) {
            fetchTasksByIds(db, taskIds, tasks);
            fetchNotesByIds(db, noteIds, notes);
            fetchMemoriesByIds(db, memoryIds, memories);
        } else {
            searchWorkspaceLike(db, trimmed, safeLimit, wantTasks, wantNotes, wantMemories, tasks, notes, memories);
        }

        return out;
    }

    private boolean tryQueryFtsIds(
            SQLiteDatabase db,
            String trimmed,
            int safeLimit,
            boolean wantTasks,
            boolean wantNotes,
            boolean wantMemories,
            List<String> taskIds,
            List<String> noteIds,
            List<String> memoryIds) {
        if (!ftsReady) return false;
        String ftsQuery = sanitizeFtsQuery(trimmed);
        if (ftsQuery.isEmpty()) return false;
        String rankedSql = "SELECT entity_id FROM search_fts WHERE search_fts MATCH ? AND entity_type = ? ORDER BY bm25(search_fts) LIMIT ?";
        String fallbackSql = "SELECT entity_id FROM search_fts WHERE search_fts MATCH ? AND entity_type = ? LIMIT ?";
        try {
            queryFtsIds(db, new FtsQuerySpec(rankedSql, fallbackSql, ftsQuery, String.valueOf(safeLimit)), new FtsBuckets(wantTasks ? taskIds : null, wantNotes ? noteIds : null, wantMemories ? memoryIds : null));
            return true;
        } catch (SQLiteException err) {
            taskIds.clear();
            noteIds.clear();
            memoryIds.clear();
            return false;
        }
    }

    private static String[] buildUserIdArgs(List<String> ids) {
        String[] args = new String[ids.size() + 1];
        args[0] = DEFAULT_USER_ID;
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

    private void fetchTasksByIds(SQLiteDatabase db, List<String> taskIds, JSONArray tasks) throws Exception {
        if (taskIds.isEmpty()) return;
        Map<String, JSONObject> byId = new HashMap<>();
        String sql = "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at FROM tasks WHERE user_id = ? AND id IN (" + makePlaceholders(taskIds.size()) + ")";
        try (Cursor c = db.rawQuery(sql, buildUserIdArgs(taskIds))) {
            while (c.moveToNext()) {
                JSONObject row = readTaskRow(c);
                byId.put(row.optString("id"), row);
            }
        }
        appendOrderedRows(taskIds, byId, tasks);
    }

    private void fetchNotesByIds(SQLiteDatabase db, List<String> noteIds, JSONArray notes) throws Exception {
        if (noteIds.isEmpty()) return;
        Map<String, JSONObject> byId = new HashMap<>();
        String sql = "SELECT id, body, summary, created_at FROM journal WHERE user_id = ? AND id IN (" + makePlaceholders(noteIds.size()) + ")";
        try (Cursor c = db.rawQuery(sql, buildUserIdArgs(noteIds))) {
            while (c.moveToNext()) {
                JSONObject row = readJournalRow(c);
                byId.put(row.optString("id"), row);
            }
        }
        appendOrderedRows(noteIds, byId, notes);
    }

    private void fetchMemoriesByIds(SQLiteDatabase db, List<String> memoryIds, JSONArray memories) throws Exception {
        if (memoryIds.isEmpty()) return;
        JSONArray memRows = queryObjects(db,
                "SELECT id,filename,title,summary,created_at,updated_at FROM memories WHERE user_id = ? AND id IN (" + makePlaceholders(memoryIds.size()) + ")",
                buildUserIdArgs(memoryIds));
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < memRows.length(); i++) {
            JSONObject row = memRows.getJSONObject(i);
            byId.put(row.optString("id"), row);
        }
        appendOrderedRows(memoryIds, byId, memories);
    }

    private void searchWorkspaceLike(
            SQLiteDatabase db,
            String trimmed,
            int safeLimit,
            boolean wantTasks,
            boolean wantNotes,
            boolean wantMemories,
            JSONArray tasks,
            JSONArray notes,
            JSONArray memories) throws Exception {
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
                    new String[]{DEFAULT_USER_ID, pattern, pattern, pattern, limitStr})) {
                while (c.moveToNext()) tasks.put(readTaskRow(c));
            }
        }
        if (wantNotes) {
            try (Cursor c = db.rawQuery(
                    "SELECT id, body, summary, created_at FROM journal " +
                            "WHERE user_id = ? AND (LOWER(body) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(summary, '')) LIKE ? ESCAPE '\\') " +
                            "ORDER BY created_at DESC LIMIT ?",
                    new String[]{DEFAULT_USER_ID, pattern, pattern, limitStr})) {
                while (c.moveToNext()) notes.put(readJournalRow(c));
            }
        }
        if (wantMemories) {
            JSONArray memRows = queryObjects(db,
                    "SELECT id,filename,title,summary,created_at,updated_at FROM memories " +
                            "WHERE user_id = ? AND (LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\' OR LOWER(content) LIKE ? ESCAPE '\\' OR LOWER(filename) LIKE ? ESCAPE '\\') " +
                            "ORDER BY updated_at DESC LIMIT ?",
                    new String[]{DEFAULT_USER_ID, pattern, pattern, pattern, pattern, limitStr});
            for (int i = 0; i < memRows.length(); i++) memories.put(memRows.getJSONObject(i));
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

        FtsBuckets(List<String> taskIds, List<String> noteIds, List<String> memoryIds) {
            this.taskIds = taskIds;
            this.noteIds = noteIds;
            this.memoryIds = memoryIds;
        }

        void clear() {
            if (taskIds != null) taskIds.clear();
            if (noteIds != null) noteIds.clear();
            if (memoryIds != null) memoryIds.clear();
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

    private static String makePlaceholders(int count) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < count; i++) {
            if (i > 0) sb.append(',');
            sb.append('?');
        }
        return sb.toString();
    }

    private String requiredText(JSONObject json, String name, int max) throws Exception {
        if (!(json.opt(name) instanceof String)) throw new Exception(name + " must be text.");
        String value = json.getString(name).trim();
        if (value.isEmpty() || value.length() > max) throw new Exception(name + " must contain 1 to " + max + " characters.");
        return value;
    }

    private String choice(String value, String allowed, String field) throws Exception {
        for (String option : allowed.split("\\|")) if (option.equals(value)) return value;
        throw new Exception("Choose a valid " + field + ".");
    }

    private String limitedText(JSONObject json, String name, int max) throws Exception {
        if (json.has(name) && !json.isNull(name) && !(json.opt(name) instanceof String)) throw new Exception(name + " must be text.");
        String value = json.isNull(name) ? "" : json.optString(name, "");
        if (value.length() > max) throw new Exception(name + " must be under " + max + " characters.");
        return value;
    }

    private double finiteNumber(JSONObject json, String field) throws Exception {
        Object raw = json.get(field);
        if (!(raw instanceof Number)) throw new Exception(field + " must be a number.");
        double number = ((Number) raw).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number)) throw new Exception(field + " must be a finite number.");
        return number;
    }

    public static String validTimestamp(String value) throws Exception {
        if (value == null) throw new Exception("Use a date and time with a timezone.");
        Matcher m = ISO_TIMESTAMP.matcher(value);
        if (!m.matches()) {
            throw new Exception("Use a date and time with a timezone.");
        }
        String base = m.group(1);
        String sec = m.group(2) != null ? m.group(2) : "00";
        String frac = m.group(3);
        String millis;
        if (frac == null) millis = "000";
        else if (frac.length() >= 3) millis = frac.substring(0, 3);
        else if (frac.length() == 2) millis = frac + "0";
        else millis = frac + "00";

        String rawOffset = m.group(4);
        String offset = "Z".equals(rawOffset) ? "+00:00" : rawOffset;
        int offsetHours = Integer.parseInt(offset.substring(1, 3));
        int offsetMinutes = Integer.parseInt(offset.substring(4, 6));
        if (offsetHours > 23 || offsetMinutes > 59) {
            throw new Exception("Choose a valid date and time.");
        }

        String normalized = base + ":" + sec + "." + millis + offset;
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US);
        parser.setLenient(false);
        java.text.ParsePosition position = new java.text.ParsePosition(0);
        Date date = parser.parse(normalized, position);
        if (date == null || position.getIndex() != normalized.length()) throw new Exception("Choose a valid date and time.");
        return formatUtc(date.getTime());
    }

    private static String displayTimezone(String value) {
        try { return AssistantValidation.timezone(value); }
        catch (Exception invalid) { return TimeZone.getDefault().getID(); }
    }

    private void requireExists(SQLiteDatabase db, String table, String id) throws Exception {
        try (Cursor c = db.rawQuery("SELECT id FROM " + table + " WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID})) {
            if (!c.moveToFirst()) throw new Exception("This item could not be found. Refresh and try again.");
        }
    }

    public synchronized JSONObject createMetric(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = metricValues(json, true);
            validateIntervalUnit(cv.getAsString("type"), cv.getAsString("unit"));
            String id = UUID.randomUUID().toString();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            cv.put("created_at", nowIso());
            db.insertOrThrow("metrics", null, cv);
            db.setTransactionSuccessful();
            return new JSONObject().put("id", id);
        } finally {
            db.endTransaction();
        }
    }

    private static String optNonNullString(JSONObject json, String key, String fallback) {
        if (json == null || !json.has(key) || json.isNull(key)) return fallback;
        return json.optString(key, fallback);
    }

    private ContentValues metricValues(JSONObject json, boolean create) throws Exception {
        ContentValues cv = new ContentValues();
        if (create || json.has("title")) cv.put("title", requiredText(json, "title", 240));
        if (create || json.has("type") || json.has("metric_type")) {
            String rawType = optNonNullString(json, "metric_type", optNonNullString(json, "type", "quantity"));
            cv.put("type", choice(rawType, "quantity|duration|count|score|event|yes_no|time_interval", "metric type"));
        }
        if (create || json.has("frequency")) {
            cv.put("frequency", choice(json.optString("frequency", "daily"), "daily|weekly|monthly", "frequency"));
        }
        if (create || json.has("aggregation")) {
            cv.put("aggregation", choice(json.optString("aggregation", "sum"), "sum|average|count|latest|max|streak|percentage", "aggregation"));
        }
        applyMetricTextFields(cv, json, create);
        applyMetricPinned(cv, json, create);
        applyMetricGoal(cv, json, create);
        cv.put("updated_at", nowIso());
        return cv;
    }

    private void applyMetricTextFields(ContentValues cv, JSONObject json, boolean create) throws Exception {
        for (String field : new String[]{"unit", "category", "tags", "notes", "icon"}) {
            if (create || json.has(field)) {
                cv.put(field, limitedText(json, field, metricFieldLimit(field)));
            }
        }
    }

    private static int metricFieldLimit(String field) {
        if ("notes".equals(field)) return 5000;
        if ("tags".equals(field)) return 500;
        if ("category".equals(field)) return 120;
        if ("icon".equals(field)) return 32;
        return 40;
    }

    private static void applyMetricPinned(ContentValues cv, JSONObject json, boolean create) {
        if (!create && !json.has("pinned")) return;
        Object rawPinned = json.opt("pinned");
        boolean isPinned = Boolean.TRUE.equals(rawPinned) || (rawPinned instanceof Number && ((Number) rawPinned).intValue() == 1);
        cv.put("pinned", isPinned ? 1 : 0);
    }

    private void applyMetricGoal(ContentValues cv, JSONObject json, boolean create) throws Exception {
        if (json.has("goal") && !json.isNull("goal")) {
            double goal = finiteNumber(json, "goal");
            if (goal <= 0) throw new Exception("Goal must be greater than zero, or leave it empty.");
            cv.put("goal", goal);
        } else if (create || json.has("goal")) {
            cv.putNull("goal");
        }
    }

    public synchronized JSONObject updateMetric(String id, JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "metrics", id);
            ContentValues cv = metricValues(json, false);
            JSONObject old = queryObjects(db, "SELECT type,unit,goal,aggregation FROM metrics WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID}).getJSONObject(0);
            String type = cv.containsKey("type") ? cv.getAsString("type") : old.getString("type");
            String unit = cv.containsKey("unit") ? cv.getAsString("unit") : old.getString("unit");
            String aggregation = cv.containsKey("aggregation") ? cv.getAsString("aggregation") : old.getString("aggregation");
            validateIntervalUnit(type, unit);
            boolean typeChanged = !type.equals(old.getString("type"));
            boolean unitChanged = !unit.trim().equals(old.getString("unit").trim());
            UnitConversion conversion = unitConversion(old.getString("unit"), unit, type);
            JSONArray entries = queryObjects(db, "SELECT id,metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE metric_id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            validateMetricEntriesForUpdate(entries.length(), typeChanged, unitChanged, conversion);
            if (!json.has("goal")) {
                applyUpdatedMetricGoal(cv, old, type, aggregation, typeChanged, unitChanged, conversion);
            }
            db.update("metrics", cv, "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            if (unitChanged && conversion != null) {
                convertExistingMetricEntries(db, entries, type, conversion);
            }
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    private static void validateMetricEntriesForUpdate(int entryCount, boolean typeChanged, boolean unitChanged, UnitConversion conversion) throws Exception {
        if (entryCount > 0 && typeChanged) {
            throw new Exception("This tracker has entries. Create a new tracker or remove its entries before changing its measurement type.");
        }
        if (entryCount > 0 && unitChanged && conversion == null) {
            throw new Exception("These units cannot be converted for existing entries. Create a new tracker or remove its entries before changing the unit.");
        }
    }

    private void applyUpdatedMetricGoal(
            ContentValues cv,
            JSONObject old,
            String type,
            String aggregation,
            boolean typeChanged,
            boolean unitChanged,
            UnitConversion conversion) throws Exception {
        if (typeChanged || !aggregation.equals(old.getString("aggregation"))) {
            if ("yes_no".equals(type) && "percentage".equals(aggregation)) cv.put("goal", 100.0);
            else cv.putNull("goal");
            return;
        }
        if (!unitChanged || !aggregation.matches("sum|average|latest|max")) return;
        if (old.isNull("goal") || conversion == null) {
            cv.putNull("goal");
        } else if (!conversion.isIdentity()) {
            double converted = convertedValue(old.getDouble("goal"), conversion.sourceScale, conversion.targetScale);
            cv.put("goal", java.math.BigDecimal.valueOf(converted).round(new java.math.MathContext(12)).doubleValue());
        }
    }

    private void convertExistingMetricEntries(SQLiteDatabase db, JSONArray entries, String type, UnitConversion conversion) throws Exception {
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            if ("time_interval".equals(type)) {
                entry.put("value", 0);
            } else if (!conversion.isIdentity()) {
                double converted = convertedValue(entry.getDouble("value"), conversion.sourceScale, conversion.targetScale);
                if (("count".equals(type) || "event".equals(type)) && (converted < 0 || converted != Math.floor(converted))) {
                    throw new Exception("Counts must be whole numbers of zero or more.");
                }
                entry.put("value", converted);
            }
            // Interval values are recomputed from their endpoints by entryValues.
            db.update("metric_entries", entryValues(db, entry), "id = ? AND user_id = ?", new String[]{entry.getString("id"), DEFAULT_USER_ID});
        }
    }

    private static double convertedValue(double value, double sourceScale, double targetScale) throws Exception {
        if (sourceScale == targetScale) return value;
        if (!Double.isFinite(value) || !Double.isFinite(sourceScale) || !Double.isFinite(targetScale) || targetScale == 0.0) {
            throw new Exception("The converted measurement is too large.");
        }
        double result = java.math.BigDecimal.valueOf(value)
                .multiply(java.math.BigDecimal.valueOf(sourceScale))
                .divide(java.math.BigDecimal.valueOf(targetScale), new java.math.MathContext(12))
                .doubleValue();
        if (Double.isNaN(result) || Double.isInfinite(result)) throw new Exception("The converted measurement is too large.");
        return result;
    }

    private static class UnitScale {
        final String dimension;
        final double scale;
        UnitScale(String dimension, double scale) {
            this.dimension = dimension;
            this.scale = scale;
        }
    }

    private static class UnitConversion {
        final double sourceScale;
        final double targetScale;
        UnitConversion(double sourceScale, double targetScale) {
            this.sourceScale = sourceScale;
            this.targetScale = targetScale;
        }
        boolean isIdentity() { return sourceScale == targetScale; }
    }

    private static final Map<String, UnitScale> UNIT_SCALES = buildUnitScales();

    private static void registerUnitScale(Map<String, UnitScale> map, UnitScale scale, String... aliases) {
        for (String alias : aliases) {
            map.put(alias, scale);
        }
    }

    private static Map<String, UnitScale> buildUnitScales() {
        Map<String, UnitScale> map = new HashMap<>();
        registerUnitScale(map, new UnitScale("time", 1), "s", "sec", "secs", "second", "seconds");
        registerUnitScale(map, new UnitScale("time", 60), "min", "mins", "minute", "minutes");
        registerUnitScale(map, new UnitScale("time", 3600), "h", "hr", "hrs", "hour", "hours");
        registerUnitScale(map, new UnitScale("volume", 1), "ml", "milliliter", "milliliters", "millilitre", "millilitres");
        registerUnitScale(map, new UnitScale("volume", 1000), "l", "liter", "liters", "litre", "litres");
        registerUnitScale(map, new UnitScale("mass", 1), "mg", "milligram", "milligrams");
        registerUnitScale(map, new UnitScale("mass", 1000), "g", "gram", "grams");
        registerUnitScale(map, new UnitScale("mass", 1000000), "kg", "kilogram", "kilograms");
        registerUnitScale(map, new UnitScale("length", 1), "mm", "millimeter", "millimeters", "millimetre", "millimetres");
        registerUnitScale(map, new UnitScale("length", 10), "cm", "centimeter", "centimeters", "centimetre", "centimetres");
        registerUnitScale(map, new UnitScale("length", 1000), "m", "meter", "meters", "metre", "metres");
        registerUnitScale(map, new UnitScale("length", 1000000), "km", "kilometer", "kilometers", "kilometre", "kilometres");
        return map;
    }

    private static UnitScale unitScale(String value) {
        return UNIT_SCALES.get(value);
    }

    private static UnitConversion unitConversion(String from, String to, String type) {
        String a = from.trim().toLowerCase(Locale.US), b = to.trim().toLowerCase(Locale.US);
        if ("duration".equals(type) || "time_interval".equals(type)) {
            if ("m".equals(a)) a = "min";
            if ("m".equals(b)) b = "min";
        }
        if (a.equals(b)) return new UnitConversion(1, 1);
        UnitScale source = unitScale(a), target = unitScale(b);
        if (source == null && target == null && type.matches("quantity|count|event|score")) return new UnitConversion(1, 1);
        return source != null && target != null && source.dimension.equals(target.dimension)
                ? new UnitConversion(source.scale, target.scale)
                : null;
    }

    private void validateIntervalUnit(String type, String unit) throws Exception {
        if ("time_interval".equals(type) && (unit == null || !unit.trim().toLowerCase(Locale.US).matches("m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds"))) {
            throw new Exception("Time interval trackers need minutes, hours or seconds as their unit.");
        }
    }

    public synchronized JSONObject deleteMetric(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "metrics", id);
            db.delete("metric_entries", "metric_id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.delete("metrics", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally { db.endTransaction(); }
    }

    private ContentValues entryValues(SQLiteDatabase db, JSONObject json) throws Exception {
        String metricId = requiredText(json, "metric_id", 200);
        requireExists(db, "metrics", metricId);
        ContentValues cv = new ContentValues();
        cv.put("metric_id", metricId);
        JSONObject metric = queryObjects(db, "SELECT type,unit FROM metrics WHERE id = ? AND user_id = ?", new String[]{metricId, DEFAULT_USER_ID}).getJSONObject(0);
        String type = metric.getString("type");
        validateIntervalUnit(type, metric.optString("unit", ""));
        double value = resolveEntryValue(json, type);
        String recordedAt = resolveRecordedAt(json);
        cv.put("recorded_at", recordedAt);
        value = applyEntryEndAt(cv, json, metric, type, recordedAt, value);
        cv.put("value", value);
        cv.put("notes", limitedText(json, "notes", 5000));
        cv.put("tags", limitedText(json, "tags", 500));
        return cv;
    }

    private double resolveEntryValue(JSONObject json, String type) throws Exception {
        double value = ("time_interval".equals(type) && (!json.has("value") || json.isNull("value")))
                ? 0.0
                : finiteNumber(json, "value");
        if (("count".equals(type) || "event".equals(type)) && (value < 0 || value != Math.floor(value))) {
            throw new Exception("Counts must be whole numbers of zero or more.");
        }
        if ("yes_no".equals(type) && value != 0 && value != 1) {
            throw new Exception("Use 1 for yes or 0 for no.");
        }
        if ("duration".equals(type) && value < 0) {
            throw new Exception("Duration cannot be negative.");
        }
        return value;
    }

    private String resolveRecordedAt(JSONObject json) throws Exception {
        if (!json.has("recorded_at") || json.isNull("recorded_at")) {
            return nowIso();
        }
        if (!(json.opt("recorded_at") instanceof String)) {
            throw new Exception("recorded_at must be text.");
        }
        return validTimestamp(json.getString("recorded_at"));
    }

    private double applyEntryEndAt(
            ContentValues cv,
            JSONObject json,
            JSONObject metric,
            String type,
            String recordedAt,
            double currentValue) throws Exception {
        double value = currentValue;
        if (json.has("end_at") && !json.isNull("end_at") && !json.optString("end_at").isEmpty()) {
            if (!(json.opt("end_at") instanceof String)) throw new Exception("end_at must be text.");
            String endAt = validTimestamp(json.getString("end_at"));
            if (endAt.compareTo(recordedAt) <= 0) throw new Exception("End time must be after start time.");
            cv.put("end_at", endAt);
            if ("time_interval".equals(type)) {
                long duration = parseUtcMillis(endAt) - parseUtcMillis(recordedAt);
                value = duration / intervalUnitDivisor(metric.optString("unit", "min"));
            }
        } else {
            cv.putNull("end_at");
        }
        if ("time_interval".equals(type) && cv.getAsString("end_at") == null) {
            throw new Exception("Choose both a start and end time.");
        }
        return value;
    }

    private static double intervalUnitDivisor(String rawUnit) {
        String unit = rawUnit.trim().toLowerCase(Locale.US);
        if (unit.matches("h|hr|hrs|hour|hours")) return 3600000.0;
        if (unit.matches("s|sec|secs|second|seconds")) return 1000.0;
        return 60000.0;
    }

    public synchronized JSONObject createMetricEntry(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = entryValues(db, json);
            String id = UUID.randomUUID().toString();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            db.insertOrThrow("metric_entries", null, cv);
            db.setTransactionSuccessful();
            return new JSONObject().put("id", id);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject updateMetricEntry(String id, JSONObject patch) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            JSONArray rows = queryObjects(db, "SELECT metric_id,value,recorded_at,end_at,notes,tags FROM metric_entries WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            if (rows.length() == 0) throw new Exception("This entry could not be found.");
            JSONObject merged = rows.getJSONObject(0);
            java.util.Iterator<String> keys = patch.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                merged.put(key, patch.get(key));
            }
            db.update("metric_entries", entryValues(db, merged), "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject deleteMetricEntry(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "metric_entries", id);
            db.delete("metric_entries", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    private ContentValues memoryValues(JSONObject json, boolean create) throws Exception {
        ContentValues cv = new ContentValues();
        if (create || json.has("title")) cv.put("title", requiredText(json, "title", 240));
        if (create || json.has("filename")) cv.put("filename", validateMemoryFilename(json));
        if (create || json.has("summary")) cv.put("summary", limitedText(json, "summary", 500));
        if (create || json.has("content")) cv.put("content", validateMemoryContent(json));
        if (json.has("pinned") && !json.isNull("pinned")) {
            cv.put("pinned", json.optBoolean("pinned", json.optInt("pinned", 0) != 0) ? 1 : 0);
        } else if (create) {
            cv.put("pinned", 0);
        }
        cv.put("updated_at", nowIso());
        return cv;
    }

    private static String validateMemoryFilename(JSONObject json) throws Exception {
        if (json.has("filename") && !json.isNull("filename") && !(json.opt("filename") instanceof String)) {
            throw new Exception("filename must be text.");
        }
        String filename = json.isNull("filename") ? "memory.md" : json.optString("filename", "memory.md").trim();
        if (filename.length() > 120 || !filename.matches("^[a-zA-Z0-9][a-zA-Z0-9._-]*\\.md$")) {
            throw new Exception("Use a simple .md filename, such as memory.md.");
        }
        return filename;
    }

    private static String validateMemoryContent(JSONObject json) throws Exception {
        if (!(json.opt("content") instanceof String)) {
            throw new Exception("Write memory content between 1 and 20,000 characters.");
        }
        String content = json.getString("content");
        if (content.trim().isEmpty() || content.length() > 20000) {
            throw new Exception("Write memory content between 1 and 20,000 characters.");
        }
        return content;
    }

    private void requireAvailableMemoryFilename(SQLiteDatabase db, String filename, String exceptId) throws Exception {
        try (Cursor c = db.rawQuery("SELECT id FROM memories WHERE filename = ? AND user_id = ? AND id <> ?", new String[]{filename, DEFAULT_USER_ID, exceptId == null ? "" : exceptId})) {
            if (c.moveToFirst()) throw new Exception("A memory file with this filename already exists. Choose another filename or edit the existing memory.");
        }
    }

    public synchronized JSONObject createMemory(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = memoryValues(json, true);
            requireAvailableMemoryFilename(db, cv.getAsString("filename"), null);
            String id = UUID.randomUUID().toString();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            cv.put("created_at", nowIso());
            db.insertOrThrow("memories", null, cv);
            db.setTransactionSuccessful();
            return new JSONObject().put("id", id);
        } finally {
            db.endTransaction();
        }
    }

    public JSONObject getMemory(String id) throws Exception {
        JSONArray rows = queryObjects("SELECT id,filename,title,summary,content,pinned,created_at,updated_at FROM memories WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
        if (rows.length() == 0) throw new Exception("This memory file could not be found.");
        return rows.getJSONObject(0);
    }

    private static int countOccurrences(String haystack, String needle) {
        if (haystack == null || needle == null || needle.isEmpty()) return 0;
        int count = 0;
        int idx = 0;
        while ((idx = haystack.indexOf(needle, idx)) >= 0) {
            count++;
            idx += needle.length();
        }
        return count;
    }

    public synchronized JSONObject updateMemory(String id, JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "memories", id);
            String mode = json.optString("mode", "replace").trim().toLowerCase(Locale.US);
            if (mode.isEmpty()) mode = "replace";

            JSONObject effective = new JSONObject(json.toString());
            if ("append".equals(mode) || "patch".equals(mode)) {
                String existingContent = "";
                try (Cursor c = db.rawQuery("SELECT content FROM memories WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID})) {
                    if (c.moveToFirst() && !c.isNull(0)) existingContent = c.getString(0);
                }
                if ("append".equals(mode)) {
                    String addition = json.optString("content", "");
                    if (addition.trim().isEmpty()) throw new Exception("content is required for append mode.");
                    String merged = existingContent.isEmpty() ? addition : (existingContent + "\n" + addition);
                    if (merged.length() > 20000) throw new Exception("Memory content exceeds the 20,000 character limit.");
                    effective.put("content", merged);
                } else {
                    String oldStr = json.optString("old_string", "");
                    if (oldStr.isEmpty()) throw new Exception("old_string is required for patch mode.");
                    String newStr = json.isNull("new_string") ? "" : json.optString("new_string", "");
                    int matches = countOccurrences(existingContent, oldStr);
                    if (matches == 0) throw new Exception("old_string not found in memory.");
                    if (matches > 1) throw new Exception("old_string matches " + matches + " times in memory; it must be unique.");
                    int pos = existingContent.indexOf(oldStr);
                    String patched = existingContent.substring(0, pos) + newStr + existingContent.substring(pos + oldStr.length());
                    if (patched.length() > 20000) throw new Exception("Memory content exceeds the 20,000 character limit.");
                    effective.put("content", patched);
                }
            }

            ContentValues cv = memoryValues(effective, false);
            if (cv.containsKey("filename")) requireAvailableMemoryFilename(db, cv.getAsString("filename"), id);
            db.update("memories", cv, "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject deleteMemory(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "memories", id);
            db.delete("memories", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject createTask(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String id = UUID.randomUUID().toString();
            String now = nowIso();
            ContentValues cv = new ContentValues();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            cv.put("title", requiredText(json, "title", 240));
            cv.put("notes", limitedText(json, "notes", 5000));
            cv.put("tag", limitedText(json, "tag", 60));
            cv.put("kind", choice(json.optString("kind", "task"), "task|event", "task kind"));
            cv.put("priority", choice(json.optString("priority", "normal"), "normal|high|low", "priority"));
            if (json.has("due_at") && !json.isNull("due_at") && !json.optString("due_at", "").isEmpty()) {
                if (!(json.opt("due_at") instanceof String)) throw new Exception("due_at must be text.");
                cv.put("due_at", validTimestamp(json.getString("due_at")));
            } else {
                cv.putNull("due_at");
            }
            cv.put("done", 0);
            cv.put("created_at", now);
            cv.put("updated_at", now);
            db.insertOrThrow("tasks", null, cv);
            db.setTransactionSuccessful();
            return new JSONObject().put("id", id);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject updateTask(String id, JSONObject patch) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "tasks", id);
            ContentValues cv = new ContentValues();
            String now = nowIso();
            cv.put("updated_at", now);

            if (patch.has("title")) cv.put("title", requiredText(patch, "title", 240));
            if (patch.has("notes")) cv.put("notes", limitedText(patch, "notes", 5000));
            if (patch.has("tag")) cv.put("tag", limitedText(patch, "tag", 60));
            if (patch.has("kind")) cv.put("kind", choice(patch.getString("kind"), "task|event", "task kind"));
            if (patch.has("priority")) cv.put("priority", choice(patch.getString("priority"), "normal|high|low", "priority"));
            applyTaskDueAt(cv, patch);
            applyTaskDoneStatus(cv, patch, now);
            db.update("tasks", cv, "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    private void applyTaskDueAt(ContentValues cv, JSONObject patch) throws Exception {
        if (!patch.has("due_at")) return;
        if (patch.isNull("due_at") || (patch.opt("due_at") instanceof String && patch.getString("due_at").isEmpty())) {
            cv.putNull("due_at");
            return;
        }
        if (!(patch.opt("due_at") instanceof String)) throw new Exception("due_at must be text.");
        cv.put("due_at", validTimestamp(patch.getString("due_at")));
    }

    private void applyTaskDoneStatus(ContentValues cv, JSONObject patch, String now) throws Exception {
        if (!patch.has("done")) return;
        boolean done = patch.getBoolean("done");
        cv.put("done", done ? 1 : 0);
        if (!done) {
            cv.putNull("completed_at");
            return;
        }
        if (!patch.has("completed_at") || patch.isNull("completed_at")) {
            cv.put("completed_at", now);
        } else if (!(patch.opt("completed_at") instanceof String)) {
            throw new Exception("completed_at must be text.");
        } else {
            String rawCompletedAt = patch.getString("completed_at").trim();
            cv.put("completed_at", rawCompletedAt.isEmpty() ? now : validTimestamp(rawCompletedAt));
        }
    }

    public synchronized JSONObject deleteTask(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "tasks", id);
            db.delete("tasks", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject createJournal(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String id = UUID.randomUUID().toString();
            String now = nowIso();
            ContentValues cv = new ContentValues();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            cv.put("body", requiredText(json, "body", 12000));
            String summary = limitedText(json, "summary", 2000).trim();
            if (summary.isEmpty()) cv.putNull("summary");
            else cv.put("summary", summary);
            cv.put("created_at", now);
            db.insertOrThrow("journal", null, cv);
            db.setTransactionSuccessful();
            return new JSONObject().put("id", id);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject updateJournal(String id, JSONObject patch) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "journal", id);
            ContentValues cv = new ContentValues();
            if (patch.has("body")) cv.put("body", requiredText(patch, "body", 12000));
            if (patch.has("summary")) {
                String summary = limitedText(patch, "summary", 2000).trim();
                if (summary.isEmpty()) cv.putNull("summary");
                else cv.put("summary", summary);
            }
            if (cv.size() > 0) db.update("journal", cv, "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject deleteJournal(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "journal", id);
            db.delete("journal", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject updateProfile(JSONObject profile) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = new ContentValues();
            if (profile.has("name")) cv.put("name", requiredText(profile, "name", 100));
            if (profile.has("role")) cv.put("role", limitedText(profile, "role", 100));
            if (profile.has("context")) cv.put("context", limitedText(profile, "context", 1000));
            if (profile.has("goals")) cv.put("goals", limitedText(profile, "goals", 2000));
            if (profile.has("timezone")) cv.put("timezone", AssistantValidation.timezone(requiredText(profile, "timezone", 100)));

            String mode = profile.has("mode") && !profile.isNull("mode")
                    ? profile.optString("mode", "").trim()
                    : "";
            if ("patch".equals(mode) || "append_section".equals(mode)) {
                String existingMd = "";
                try (Cursor c = db.rawQuery("SELECT profile_md FROM users WHERE id = ?", new String[]{DEFAULT_USER_ID})) {
                    if (c.moveToFirst() && !c.isNull(0)) existingMd = c.getString(0);
                }
                String nextMd = "patch".equals(mode)
                        ? applyProfileMdPatch(existingMd, profile.optString("old_text", ""), profile.optString("new_text", ""))
                        : applyProfileMdAppendSection(existingMd, profile.optString("section", ""), profile.optString("content", ""));
                cv.put("profile_md", nextMd);
            } else if ("replace".equals(mode) || profile.has("profile_md")) {
                String rawMd = profile.isNull("profile_md") ? "" : profile.optString("profile_md", "");
                if (rawMd.length() > PROFILE_MD_MAX_CHARS) {
                    throw new Exception("Profile.md must be " + PROFILE_MD_MAX_CHARS + " characters or fewer.");
                }
                cv.put("profile_md", rawMd);
            }

            cv.put("onboarded", 1);
            db.update("users", cv, "id = ?", new String[]{DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    private String insertMessage(SQLiteDatabase db, String role, String content, String proposalJson, String createdAt) {
        return insertMessage(db, role, content, proposalJson, createdAt, null);
    }

    private String insertMessage(SQLiteDatabase db, String role, String content, String proposalJson, String createdAt, String thinking) {
        return insertMessage(db, role, content, proposalJson, createdAt, thinking, "complete");
    }

    private String insertMessage(SQLiteDatabase db, String role, String content, String proposalJson, String createdAt, String thinking, String status) {
        return insertMessage(db, role, content, proposalJson, createdAt, thinking, status, null);
    }

    private String insertMessage(SQLiteDatabase db, String role, String content, String proposalJson, String createdAt, String thinking, String status, String attachmentsJson) {
        String id = UUID.randomUUID().toString();
        ContentValues cv = new ContentValues();
        cv.put("id", id);
        cv.put("user_id", DEFAULT_USER_ID);
        cv.put("role", role);
        cv.put("content", content == null ? "" : content);
        cv.put("proposal", proposalJson);
        cv.put("applied", 0);
        if (thinking != null && !thinking.trim().isEmpty()) {
            cv.put("thinking", thinking);
        }
        cv.put("status", normalizeMessageStatus(status));
        if (attachmentsJson != null && !attachmentsJson.trim().isEmpty()) {
            cv.put("attachments_json", attachmentsJson);
        }
        cv.put("created_at", createdAt);
        db.insertOrThrow("messages", null, cv);
        return id;
    }

    static String serializeAttachedDocumentsForHistory(JSONArray documents) {
        if (documents == null || documents.length() == 0) return null;
        JSONArray bounded = new JSONArray();
        int count = Math.min(documents.length(), MAX_HISTORY_DOCS);
        for (int i = 0; i < count; i++) {
            JSONObject doc = documents.optJSONObject(i);
            if (doc == null) continue;
            String name = doc.optString("name", "").trim();
            String content = doc.optString("content", "");
            if (content.trim().isEmpty()) continue;
            if (name.isEmpty()) name = "attachment-" + (i + 1) + ".txt";
            if (name.length() > 160) name = name.substring(0, 160);
            if (content.length() > MAX_HISTORY_DOC_CHARS) {
                content = content.substring(0, MAX_HISTORY_DOC_CHARS) + "\n…[truncated]";
            }
            try {
                bounded.put(new JSONObject().put("name", name).put("content", content));
            } catch (Exception ignored) { }
        }
        return bounded.length() > 0 ? bounded.toString() : null;
    }

    static String normalizeMessageStatus(String status) {
        if ("streaming".equals(status) || "stopped".equals(status) || "error".equals(status)) {
            return status;
        }
        return "complete";
    }

    /**
     * Equivalent to Agora's RunRecoveryPolicy.recoverMessageStatus:
     * any assistant message left in 'streaming' when no generation is active transitions to 'stopped'.
     */
    public synchronized int recoverInterruptedStreamingMessages() {
        try {
            SQLiteDatabase db = getWritableDatabase();
            ContentValues cv = new ContentValues();
            cv.put("status", "stopped");
            return db.update(
                "messages",
                cv,
                "user_id = ? AND role = 'assistant' AND status = 'streaming'",
                new String[]{DEFAULT_USER_ID}
            );
        } catch (Exception ignored) {
            return 0;
        }
    }

    public synchronized JSONObject beginStreamingTurn(String userMessage, String sentAt) throws Exception {
        return beginStreamingTurn(userMessage, sentAt, null);
    }

    public synchronized JSONObject beginStreamingTurn(String userMessage, String sentAt, JSONArray documents) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        String userCreatedAt = validTimestamp(sentAt);
        long sentMillis = parseUtcMillis(userCreatedAt);
        String attachmentsJson = serializeAttachedDocumentsForHistory(documents);
        db.beginTransaction();
        try {
            String userId = insertMessage(db, "user", userMessage, null, userCreatedAt, null, "complete", attachmentsJson);
            String assistantCreatedAt = formatUtc(Math.max(System.currentTimeMillis(), sentMillis) + 1);
            String assistantId = insertMessage(db, "assistant", "", null, assistantCreatedAt, null, "streaming", null);
            db.setTransactionSuccessful();
            return new JSONObject().put("userId", userId).put("assistantId", assistantId);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized int deleteStreamingTurn(String userId, String assistantId) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            int deleted = 0;
            if (assistantId != null && !assistantId.trim().isEmpty()) {
                deleted += db.delete("messages", "id = ? AND user_id = ?", new String[]{assistantId, DEFAULT_USER_ID});
            }
            if (userId != null && !userId.trim().isEmpty()) {
                deleted += db.delete("messages", "id = ? AND user_id = ?", new String[]{userId, DEFAULT_USER_ID});
            }
            db.setTransactionSuccessful();
            return deleted;
        } finally {
            db.endTransaction();
        }
    }

    public synchronized boolean checkpointStreamingMessage(String assistantId, String partialReply, String partialThinking) {
        if (assistantId == null || assistantId.trim().isEmpty()) return false;
        try {
            SQLiteDatabase db = getWritableDatabase();
            ContentValues cv = new ContentValues();
            cv.put("content", partialReply == null ? "" : partialReply);
            if (partialThinking != null && !partialThinking.trim().isEmpty()) {
                cv.put("thinking", partialThinking);
            }
            int rows = db.update(
                "messages",
                cv,
                "id = ? AND user_id = ? AND status = 'streaming'",
                new String[]{assistantId, DEFAULT_USER_ID}
            );
            return rows > 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    public synchronized JSONObject finalizeStreamingMessage(
            String assistantId,
            String status,
            String reply,
            JSONArray actions,
            String thinking) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        String normalizedStatus = normalizeMessageStatus(status);
        String safeReply = reply == null ? "" : reply;
        JSONArray safeActions = actions != null ? actions : new JSONArray();
        if ("complete".equals(normalizedStatus)) {
            String profileTz = getProfileTimezone(db);
            safeActions = AssistantValidation.result(
                new JSONObject().put("reply", safeReply).put("actions", safeActions),
                profileTz
            ).getJSONArray("actions");
        }
        String cleanThinking = (thinking != null && !thinking.trim().isEmpty()) ? thinking : null;
        ContentValues cv = new ContentValues();
        cv.put("content", safeReply);
        cv.put("proposal", safeActions.length() > 0 ? safeActions.toString() : "[]");
        cv.put("status", normalizedStatus);
        if (cleanThinking != null) {
            cv.put("thinking", cleanThinking);
        }
        db.update(
            "messages",
            cv,
            "id = ? AND user_id = ?",
            new String[]{assistantId, DEFAULT_USER_ID}
        );
        JSONObject result = new JSONObject()
            .put("id", assistantId)
            .put("reply", safeReply)
            .put("actions", safeActions)
            .put("status", normalizedStatus);
        if (cleanThinking != null) result.put("thinking", cleanThinking);
        return result;
    }

    public synchronized String saveMessage(String role, String content, String proposalJson) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String id = insertMessage(db, role, content, proposalJson, nowIso());
            db.setTransactionSuccessful();
            return id;
        } finally {
            db.endTransaction();
        }
    }

    public JSONObject saveConversation(String message, String reply, JSONArray actions) throws Exception {
        return saveConversation(message, reply, actions, nowIso());
    }

    public synchronized JSONObject saveConversation(String message, String reply, JSONArray actions, String sentAt) throws Exception {
        return saveConversation(message, reply, actions, sentAt, null);
    }

    private String getProfileTimezone(SQLiteDatabase db) {
        try (Cursor u = db.rawQuery("SELECT timezone FROM users WHERE id = ?", new String[]{DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                String tz = displayTimezone(u.getString(0));
                if (tz != null && !tz.trim().isEmpty()) return tz;
            }
        } catch (Exception ignored) { }
        return TimeZone.getDefault().getID();
    }

    public List<String> findMissingActionIds(JSONArray actions) {
        List<String> missing = new ArrayList<>();
        if (actions == null || actions.length() == 0) return missing;
        SQLiteDatabase db = getReadableDatabase();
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
            if (!recordExistsForUser(db, table, id)) {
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

    private boolean recordExistsForUser(SQLiteDatabase db, String table, String id) {
        if ("automations".equals(table)) {
            return automationExists(db, id);
        }
        try (Cursor c = db.rawQuery("SELECT 1 FROM " + table + " WHERE id = ? AND user_id = ? LIMIT 1", new String[]{id, DEFAULT_USER_ID})) {
            return c.moveToFirst();
        } catch (Exception ignored) {
            return true;
        }
    }

    public synchronized JSONObject saveConversation(String message, String reply, JSONArray actions, String sentAt, String thinking) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        String profileTz = getProfileTimezone(db);
        // Never persist model output that could crash a future workspace render.
        actions = AssistantValidation.result(new JSONObject().put("reply", reply).put("actions", actions), profileTz).getJSONArray("actions");
        String userCreatedAt = validTimestamp(sentAt);
        long sentMillis = parseUtcMillis(userCreatedAt);
        db.beginTransaction();
        try {
            String userId = insertMessage(db, "user", message, null, userCreatedAt);
            // Keep the pair in order even when both inserts share a millisecond or sentAt is ahead.
            String assistantCreatedAt = formatUtc(Math.max(System.currentTimeMillis(), sentMillis) + 1);
            String cleanThinking = (thinking != null && !thinking.trim().isEmpty()) ? thinking : null;
            String id = insertMessage(db, "assistant", reply, actions.toString(), assistantCreatedAt, cleanThinking);
            JSONObject result = new JSONObject().put("id", id).put("userId", userId)
                .put("reply", reply).put("actions", actions);
            if (cleanThinking != null) result.put("thinking", cleanThinking);
            db.setTransactionSuccessful();
            return result;
        } finally { db.endTransaction(); }
    }

    public synchronized JSONObject clearMessages() throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            int deleted = db.delete("messages", "user_id = ?", new String[]{DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("cleared", true);
            res.put("count", deleted);
            return res;
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject truncateMessagesFrom(String messageId) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String createdAt = null;
            long rowId = -1;
            try (Cursor c = db.rawQuery(
                "SELECT created_at, rowid FROM messages WHERE id = ? AND user_id = ?",
                new String[]{messageId, DEFAULT_USER_ID}
            )) {
                if (c.moveToFirst()) {
                    createdAt = c.getString(0);
                    rowId = c.getLong(1);
                }
            }
            int deleted = 0;
            if (createdAt != null) {
                deleted = db.delete(
                    "messages",
                    "user_id = ? AND (created_at > ? OR (created_at = ? AND rowid >= ?))",
                    new String[]{DEFAULT_USER_ID, createdAt, createdAt, String.valueOf(rowId)}
                );
            }
            db.setTransactionSuccessful();
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("deleted", deleted);
            return res;
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject applyProposal(String messageId) throws Exception {
        return applyProposal(messageId, null);
    }

    public synchronized JSONObject applyProposal(String messageId, JSONArray selectedIndices) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String proposalStr;
            int applied;
            try (Cursor c = db.rawQuery("SELECT proposal, applied FROM messages WHERE id = ? AND user_id = ?", new String[]{messageId, DEFAULT_USER_ID})) {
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
            JSONArray actions = AssistantValidation.storedProposal(proposalStr, getProfileTimezone(db));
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
                executeProposalAction(a, i, createdMetrics, linkedTrackers, affectedTaskIds);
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

    private void markMessageApplied(SQLiteDatabase db, String messageId, String updatedProposal) throws Exception {
        ContentValues msgCv = new ContentValues();
        msgCv.put("applied", 1);
        if (updatedProposal != null) {
            msgCv.put("proposal", updatedProposal);
        }
        if (db.update("messages", msgCv, "id = ? AND user_id = ? AND applied = 0", new String[]{messageId, DEFAULT_USER_ID}) != 1) {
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

    private void executeProposalAction(
            JSONObject a,
            int index,
            HashMap<Integer, String> createdMetrics,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds) throws Exception {
        String type = a.optString("type", "");
        JSONObject fields = new JSONObject(a.toString());
        fields.remove("type");
        if (executeTaskOrProfileAction(type, a, fields, linkedTrackers, affectedTaskIds)) return;
        if (executeMetricOrMemoryAction(type, a, fields, index, createdMetrics)) return;
        if (executeAutomationAction(type, a, fields)) return;
        throw new Exception("This plan contains an unsupported action. Ask the assistant to try again.");
    }

    private boolean executeAutomationAction(String type, JSONObject a, JSONObject fields) throws Exception {
        if ("automation".equals(type)) {
            saveAutomation(fields);
            return true;
        }
        if ("automation_update".equals(type)) {
            String id = a.getString("id");
            JSONObject existing = getAutomation(id);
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
            saveAutomation(merged);
            return true;
        }
        if ("automation_delete".equals(type)) {
            deleteAutomation(a.getString("id"));
            return true;
        }
        return false;
    }

    private boolean executeTaskOrProfileAction(
            String type,
            JSONObject a,
            JSONObject fields,
            JSONArray linkedTrackers,
            JSONArray affectedTaskIds) throws Exception {
        switch (type) {
            case "task": {
                String createdId = createTask(fields).getString("id");
                affectedTaskIds.put(createdId);
                String linkedMetric = a.optString("metric_id", "").trim();
                if (!linkedMetric.isEmpty()) {
                    linkedTrackers.put(new JSONObject().put("taskId", createdId).put("metricId", linkedMetric));
                }
                return true;
            }
            case "task_update": {
                String updatedId = a.getString("id");
                updateTask(updatedId, fields);
                affectedTaskIds.put(updatedId);
                if (a.has("metric_id")) {
                    linkedTrackers.put(new JSONObject().put("taskId", updatedId).put("metricId", a.optString("metric_id", "").trim()));
                }
                return true;
            }
            case "task_delete": {
                String deletedId = a.getString("id");
                deleteTask(deletedId);
                affectedTaskIds.put(deletedId);
                return true;
            }
            case "tracker": {
                fields.put("tag", "check-in");
                affectedTaskIds.put(createTask(fields).getString("id"));
                return true;
            }
            case "journal":
                createJournal(fields);
                return true;
            case "journal_update":
                updateJournal(a.getString("id"), fields);
                return true;
            case "journal_delete":
                deleteJournal(a.getString("id"));
                return true;
            case "profile":
                updateProfile(fields);
                return true;
            default:
                return false;
        }
    }

    private boolean executeMetricOrMemoryAction(
            String type,
            JSONObject a,
            JSONObject fields,
            int index,
            HashMap<Integer, String> createdMetrics) throws Exception {
        switch (type) {
            case "metric":
                createdMetrics.put(index, createMetric(fields).getString("id"));
                return true;
            case "metric_update":
                updateMetric(a.getString("id"), fields);
                return true;
            case "metric_delete":
                deleteMetric(a.getString("id"));
                return true;
            case "metric_entry":
                if (a.has("metric_ref")) {
                    String metricId = createdMetrics.get(a.getInt("metric_ref"));
                    if (metricId == null) throw new Exception("The entry must refer to an earlier tracker creation action.");
                    fields.put("metric_id", metricId);
                }
                createMetricEntry(fields);
                return true;
            case "metric_entry_update":
                updateMetricEntry(a.getString("id"), fields);
                return true;
            case "metric_entry_delete":
                deleteMetricEntry(a.getString("id"));
                return true;
            case "memory":
                createMemory(fields);
                return true;
            case "memory_update":
                updateMemory(a.getString("id"), fields);
                return true;
            case "memory_delete":
                deleteMemory(a.getString("id"));
                return true;
            default:
                return false;
        }
    }

    private static String summarizeProposal(String proposalJson) {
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

    private static JSONObject loadAiProfile(SQLiteDatabase db) throws Exception {
        JSONObject profile = new JSONObject();
        try (Cursor u = db.rawQuery("SELECT name, role, context, goals, profile_md, timezone FROM users WHERE id = ?", new String[]{DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                profile.put("name", u.getString(0));
                profile.put("role", u.getString(1));
                profile.put("context", u.getString(2));
                profile.put("goals", u.getString(3));
                profile.put("profile_md", u.isNull(4) ? "" : u.getString(4));
                profile.put("timezone", displayTimezone(u.getString(5)));
            }
        }
        return profile;
    }

    private static JSONArray loadAiTasks(SQLiteDatabase db) throws Exception {
        JSONArray tasks = new JSONArray();
        try (Cursor t = db.rawQuery("SELECT title, substr(notes, 1, 400), tag, kind, priority, due_at, done, id, completed_at FROM tasks WHERE user_id = ? ORDER BY done ASC, CASE WHEN done = 0 THEN (CASE WHEN due_at IS NULL THEN 1 ELSE 0 END) ELSE 0 END, CASE WHEN done = 0 THEN due_at END ASC, CASE WHEN done = 1 THEN COALESCE(completed_at, updated_at, created_at) END DESC LIMIT 100", new String[]{DEFAULT_USER_ID})) {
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
        return tasks;
    }

    private static JSONArray loadAiOpenTasks(SQLiteDatabase db) throws Exception {
        JSONArray openTasks = new JSONArray();
        try (Cursor ot = db.rawQuery("SELECT id, title, tag, kind, priority, due_at, done FROM tasks WHERE user_id = ? AND done = 0 ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC LIMIT 300", new String[]{DEFAULT_USER_ID})) {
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
        try (Cursor j = db.rawQuery("SELECT substr(body, 1, 1200), substr(summary, 1, 600), created_at, id FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", new String[]{DEFAULT_USER_ID})) {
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
        try (Cursor h = db.rawQuery("SELECT role, substr(content, 1, 1500), proposal, applied, created_at, attachments_json FROM messages WHERE user_id = ? AND COALESCE(status, 'complete') != 'streaming' ORDER BY created_at DESC LIMIT 12", new String[]{DEFAULT_USER_ID})) {
            while (h.moveToNext()) {
                JSONObject item = new JSONObject();
                item.put("role", h.getString(0));
                item.put("content", h.getString(1));
                String proposalSummary = summarizeProposal(h.getString(2));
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
        try (Cursor tc = db.rawQuery("SELECT metric_id, COUNT(*) FROM metric_entries WHERE user_id = ? GROUP BY metric_id", new String[]{DEFAULT_USER_ID})) {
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
                new String[]{DEFAULT_USER_ID})) {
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

    public JSONObject getAiContext() throws Exception {
        JSONObject ctx = new JSONObject();
        SQLiteDatabase db = getReadableDatabase();
        db.beginTransactionNonExclusive();
        try {
            ctx.put("now", nowIso());
            ctx.put("profile", loadAiProfile(db));
            ctx.put("tasks", loadAiTasks(db));
            ctx.put("open_tasks", loadAiOpenTasks(db));
            ctx.put("journal", loadAiJournal(db));
            ctx.put("history", loadAiHistory(db));
            ctx.put("metrics", queryObjects(db,
                    "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned,created_at,updated_at FROM metrics WHERE user_id = ? ORDER BY created_at DESC",
                    new String[]{DEFAULT_USER_ID}));
            List<String> activeMetricIds = new ArrayList<>();
            ctx.put("metricEntryTotals", loadAiMetricEntryTotals(db, activeMetricIds));
            ctx.put("metricEntries", queryRecentEntriesPerMetric(db, activeMetricIds, 25, 250));
            ctx.put("memoryCatalog", listMemories(db, false));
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
    public JSONObject queryTasksForAi(String status, String dateFrom, String dateTo, String tag, String timezone) throws Exception {
        String normStatus = status == null ? "open" : status.trim().toLowerCase(Locale.US);
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();
        String normTag = tag == null ? "" : tag.trim();

        StringBuilder sql = new StringBuilder(
                "SELECT t.id, t.title, substr(t.notes, 1, 500) AS notes, t.tag, t.kind, t.priority, t.due_at, t.done, t.completed_at, " +
                "l.metric_id AS metric_id " +
                "FROM tasks t LEFT JOIN task_tracker_links l ON l.task_id = t.id AND l.user_id = t.user_id " +
                "WHERE t.user_id = ?");
        List<String> args = new ArrayList<>();
        args.add(DEFAULT_USER_ID);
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

        JSONArray all = queryObjects(getReadableDatabase(), sql.toString(), args.toArray(new String[0]));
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
    public JSONObject queryTrackerHistoryForAi(String metricId, int days, String timezone) throws Exception {
        String id = metricId == null ? "" : metricId.trim();
        if (id.isEmpty()) throw new Exception("metric_id is required.");
        int safeDays = days <= 0 ? 14 : Math.min(90, days);
        SQLiteDatabase db = getReadableDatabase();
        JSONArray metrics = queryObjects(db,
                "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned FROM metrics WHERE id = ? AND user_id = ?",
                new String[]{id, DEFAULT_USER_ID});
        if (metrics.length() == 0) {
            throw new Exception("Tracker metric not found: " + id);
        }
        JSONObject metric = metrics.getJSONObject(0);
        JSONArray entries = listMetricEntriesWindow(id, safeDays);
        AssistantTime.localizeEntryTimes(entries, timezone);

        JSONObject stats = computeTrackerStats(metric, entries);
        JSONArray capped = new JSONArray();
        for (int i = 0; i < entries.length() && i < 60; i++) {
            capped.put(entries.getJSONObject(i));
        }
        return new JSONObject()
                .put("metric", metric)
                .put("days", safeDays)
                .put("stats", stats)
                .put("entries", capped)
                .put("count", capped.length());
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
    public JSONObject searchJournalForAi(String query, int limit, String timezone) throws Exception {
        int safeLimit = limit <= 0 ? 10 : Math.min(25, limit);
        String trimmed = query == null ? "" : query.trim();
        JSONArray rawEntries;
        if (trimmed.isEmpty()) {
            rawEntries = queryObjects(getReadableDatabase(),
                    "SELECT id, substr(body, 1, 1500) AS body, substr(summary, 1, 600) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                    new String[]{DEFAULT_USER_ID, String.valueOf(safeLimit)});
        } else {
            JSONObject found = searchWorkspaceFts(trimmed, "note", safeLimit);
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
    public JSONObject readMemoriesForAi(JSONArray ids) throws Exception {
        JSONArray loaded = new JSONArray();
        JSONArray missing = new JSONArray();
        if (ids != null) {
            int max = Math.min(10, ids.length());
            for (int i = 0; i < max; i++) {
                String id = ids.optString(i, "").trim();
                if (id.isEmpty()) continue;
                try {
                    loaded.put(getMemory(id));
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
    public JSONObject searchWorkspaceForAi(String query, String scope, String dateFrom, String dateTo, int limit, String timezone) throws Exception {
        int safeLimit = limit <= 0 ? 10 : Math.min(25, limit);
        String normScope = scope == null || scope.trim().isEmpty() ? "all" : scope.trim().toLowerCase(Locale.US);
        String trimmed = query == null ? "" : query.trim();
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();

        JSONArray tasks = new JSONArray();
        JSONArray journal = new JSONArray();
        JSONArray memories = new JSONArray();

        if (trimmed.isEmpty()) {
            if ("all".equals(normScope) || "journal".equals(normScope)) {
                JSONArray rawJournal = queryObjects(getReadableDatabase(),
                        "SELECT id, substr(body, 1, 1500) AS body, substr(summary, 1, 600) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                        new String[]{DEFAULT_USER_ID, String.valueOf(normFrom.isEmpty() && normTo.isEmpty() ? safeLimit : 80)});
                AssistantTime.localizeJournalTimes(rawJournal, timezone);
                for (int i = 0; i < rawJournal.length() && journal.length() < safeLimit; i++) {
                    JSONObject row = rawJournal.optJSONObject(i);
                    if (row == null) continue;
                    String d = row.isNull("created_date_local") ? "" : row.optString("created_date_local", "");
                    if (!matchesLocalDateRange(d, normFrom, normTo)) continue;
                    journal.put(row);
                }
            }
            if ("task".equals(normScope)) {
                JSONObject taskRes = queryTasksForAi("all", normFrom, normTo, "", timezone);
                JSONArray rawTasks = taskRes.optJSONArray("tasks");
                if (rawTasks != null) {
                    for (int i = 0; i < rawTasks.length() && tasks.length() < safeLimit; i++) {
                        tasks.put(rawTasks.getJSONObject(i));
                    }
                }
            }
            if ("memory".equals(normScope)) {
                JSONArray mems = listMemories(false);
                for (int i = 0; i < mems.length() && memories.length() < safeLimit; i++) {
                    JSONObject m = mems.optJSONObject(i);
                    if (m == null) continue;
                    memories.put(new JSONObject()
                            .put("id", m.optString("id", ""))
                            .put("filename", m.optString("filename", ""))
                            .put("title", m.optString("title", ""))
                            .put("summary", m.optString("summary", "")));
                }
            }
        } else {
            String ftsScope = "journal".equals(normScope) ? "note" : normScope;
            JSONObject found = searchWorkspaceFts(trimmed, ftsScope, Math.min(50, safeLimit * 2));

            JSONArray foundTasks = found.optJSONArray("tasks");
            if (foundTasks != null && ("all".equals(normScope) || "task".equals(normScope))) {
                AssistantTime.localizeTaskTimes(foundTasks, timezone);
                for (int i = 0; i < foundTasks.length() && tasks.length() < safeLimit; i++) {
                    JSONObject t = foundTasks.optJSONObject(i);
                    if (t == null) continue;
                    String d = t.isNull("due_date_local") ? "" : t.optString("due_date_local", "");
                    if ((!normFrom.isEmpty() || !normTo.isEmpty()) && !matchesLocalDateRange(d, normFrom, normTo)) continue;
                    tasks.put(t);
                }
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
                for (int i = 0; i < localizedNotes.length() && journal.length() < safeLimit; i++) {
                    JSONObject row = localizedNotes.optJSONObject(i);
                    if (row == null) continue;
                    String d = row.isNull("created_date_local") ? "" : row.optString("created_date_local", "");
                    if ((!normFrom.isEmpty() || !normTo.isEmpty()) && !matchesLocalDateRange(d, normFrom, normTo)) continue;
                    journal.put(row);
                }
            }

            JSONArray foundMems = found.optJSONArray("memories");
            if (foundMems != null && ("all".equals(normScope) || "memory".equals(normScope))) {
                for (int i = 0; i < foundMems.length() && memories.length() < safeLimit; i++) {
                    JSONObject m = foundMems.optJSONObject(i);
                    if (m == null) continue;
                    memories.put(new JSONObject()
                            .put("id", m.optString("id", ""))
                            .put("filename", m.optString("filename", ""))
                            .put("title", m.optString("title", ""))
                            .put("summary", m.optString("summary", "")));
                }
            }
        }

        int total = tasks.length() + journal.length() + memories.length();
        return new JSONObject()
                .put("scope", normScope)
                .put("query", trimmed)
                .put("tasks", tasks)
                .put("journal", journal)
                .put("memories", memories)
                .put("count", total);
    }

    /** Native AI read tool: single-round daily/weekly recap of tasks, journal entries, and tracker totals in a local date window. */
    public JSONObject queryWorkspaceRecapForAi(String dateFrom, String dateTo, String timezone) throws Exception {
        String normFrom = dateFrom == null ? "" : dateFrom.trim();
        String normTo = dateTo == null ? "" : dateTo.trim();
        SQLiteDatabase db = getReadableDatabase();

        // 1. Tasks due or completed in range
        JSONArray allTasks = queryObjects(db,
                "SELECT t.id, t.title, substr(t.notes, 1, 300) AS notes, t.tag, t.kind, t.priority, t.due_at, t.done, t.completed_at, " +
                "l.metric_id AS metric_id " +
                "FROM tasks t LEFT JOIN task_tracker_links l ON l.task_id = t.id AND l.user_id = t.user_id " +
                "WHERE t.user_id = ? ORDER BY t.done ASC, COALESCE(t.due_at, t.completed_at, t.created_at) DESC LIMIT 250",
                new String[]{DEFAULT_USER_ID});
        AssistantTime.localizeTaskTimes(allTasks, timezone);
        JSONArray recapTasks = new JSONArray();
        for (int i = 0; i < allTasks.length() && recapTasks.length() < 60; i++) {
            JSONObject t = allTasks.optJSONObject(i);
            if (t == null) continue;
            t.put("done", t.optInt("done", 0) != 0);
            if (t.isNull("metric_id") || t.optString("metric_id", "").trim().isEmpty()) {
                t.remove("metric_id");
            }
            String dueDate = t.isNull("due_date_local") ? "" : t.optString("due_date_local", "");
            String completedDate = t.isNull("completed_date_local") ? "" : t.optString("completed_date_local", "");
            if (matchesLocalDateRange(dueDate, normFrom, normTo) || matchesLocalDateRange(completedDate, normFrom, normTo)) {
                recapTasks.put(t);
            }
        }

        // 2. Journal entries in range
        JSONArray rawJournal = queryObjects(db,
                "SELECT id, substr(body, 1, 1000) AS body, substr(summary, 1, 400) AS summary, created_at FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
                new String[]{DEFAULT_USER_ID});
        AssistantTime.localizeJournalTimes(rawJournal, timezone);
        JSONArray recapJournal = new JSONArray();
        for (int i = 0; i < rawJournal.length() && recapJournal.length() < 30; i++) {
            JSONObject j = rawJournal.optJSONObject(i);
            if (j == null) continue;
            String d = j.isNull("created_date_local") ? "" : j.optString("created_date_local", "");
            if (matchesLocalDateRange(d, normFrom, normTo)) {
                recapJournal.put(j);
            }
        }

        // 3. Tracker summaries + entries in range
        JSONArray metrics = queryObjects(db,
                "SELECT id, title, type, unit, goal, frequency, aggregation FROM metrics WHERE user_id = ? ORDER BY pinned DESC, title ASC",
                new String[]{DEFAULT_USER_ID});
        Map<String, JSONObject> metricById = new LinkedHashMap<>();
        for (int i = 0; i < metrics.length(); i++) {
            JSONObject m = metrics.optJSONObject(i);
            if (m != null) metricById.put(m.optString("id", ""), m);
        }
        JSONArray rawEntries = queryObjects(db,
                "SELECT id, metric_id, value, recorded_at, end_at, substr(notes, 1, 200) AS notes, tags FROM metric_entries WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 400",
                new String[]{DEFAULT_USER_ID});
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
            recapTrackers.put(new JSONObject()
                    .put("metric_id", entry.getKey())
                    .put("title", m.optString("title", ""))
                    .put("metric_type", m.optString("type", ""))
                    .put("unit", m.optString("unit", ""))
                    .put("stats", stats)
                    .put("entries", capped));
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
                        .put("trackers", recapTrackers.length()));
    }

    private static boolean matchesLocalDateRange(String dateLocal, String dateFrom, String dateTo) {
        if (dateLocal == null || dateLocal.isEmpty()) return false;
        if (!dateFrom.isEmpty() && dateLocal.compareTo(dateFrom) < 0) return false;
        if (!dateTo.isEmpty() && dateLocal.compareTo(dateTo) > 0) return false;
        return true;
    }

    public JSONObject getTaskById(String taskId) {
        if (taskId == null || taskId.trim().isEmpty()) return null;
        try {
            JSONArray rows = queryObjects(
                    "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at FROM tasks WHERE id = ? AND user_id = ?",
                    new String[]{taskId, DEFAULT_USER_ID});
            return rows.length() > 0 ? rows.getJSONObject(0) : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    public JSONArray listFutureOpenTasks() {
        try {
            return queryObjects(
                    "SELECT id, title, tag, kind, priority, due_at, done FROM tasks WHERE user_id = ? AND done = 0 AND due_at IS NOT NULL",
                    new String[]{DEFAULT_USER_ID});
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    public JSONArray listAutomations() {
        try {
            return queryObjects(
                    "SELECT id, name, enabled, time_hhmm, days_json, prompt, include_tasks, include_trackers, include_journal, memory_ids_json, last_run_at, created_at, updated_at FROM automations ORDER BY time_hhmm ASC, created_at ASC",
                    null);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    public JSONObject getAutomation(String id) {
        if (id == null || id.trim().isEmpty()) return null;
        try {
            JSONArray rows = queryObjects(
                    "SELECT id, name, enabled, time_hhmm, days_json, prompt, include_tasks, include_trackers, include_journal, memory_ids_json, last_run_at, created_at, updated_at FROM automations WHERE id = ?",
                    new String[]{id});
            return rows.length() > 0 ? rows.getJSONObject(0) : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    public synchronized JSONObject saveAutomation(JSONObject json) throws Exception {
        String now = nowIso();
        String id = optNonNullString(json, "id", "").trim();
        boolean isNew = id.isEmpty();
        if (isNew) id = UUID.randomUUID().toString();

        ContentValues cv = buildAutomationValues(json, now);
        SQLiteDatabase db = getWritableDatabase();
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
        JSONObject saved = getAutomation(id);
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

    private static boolean automationExists(SQLiteDatabase db, String id) {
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

    public synchronized JSONObject deleteAutomation(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("automations", "id = ?", new String[]{id});
            db.setTransactionSuccessful();
            return new JSONObject().put("ok", true);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized void updateAutomationLastRun(String id, String iso) {
        try {
            ContentValues cv = new ContentValues();
            cv.put("last_run_at", iso);
            cv.put("updated_at", iso);
            getWritableDatabase().update("automations", cv, "id = ?", new String[]{id});
        } catch (Exception ignored) { }
    }

    public JSONObject getAutomationContext(JSONObject auto) throws Exception {
        JSONObject ctx = new JSONObject();
        SQLiteDatabase db = getReadableDatabase();
        db.beginTransactionNonExclusive();
        try {
            ctx.put("now", nowIso());
            String resolvedTz = populateAutomationProfile(db, ctx);
            ctx.put("timezone", resolvedTz);
            ctx.put("message_sent_at", ctx.getString("now"));

            boolean incTasks = auto.optInt("include_tasks", 1) == 1;
            boolean incTrackers = auto.optInt("include_trackers", 1) == 1;
            boolean incJournal = auto.optInt("include_journal", 0) == 1;

            populateAutomationTasks(db, ctx, incTasks);
            ctx.put("journal", incJournal ? readAutomationJournal(db) : new JSONArray());
            ctx.put("history", new JSONArray());
            populateAutomationTrackers(db, ctx, incTrackers);
            ctx.put("memoryCatalog", new JSONArray());
            ctx.put("recalled_memories", readAutomationRecalledMemories(db, auto.optString("memory_ids_json", "[]")));
            ctx.put("recall_complete", true);

            db.setTransactionSuccessful();
            return ctx;
        } finally {
            db.endTransaction();
        }
    }

    private String populateAutomationProfile(SQLiteDatabase db, JSONObject ctx) throws Exception {
        JSONObject profile = new JSONObject();
        String resolvedTz = TimeZone.getDefault().getID();
        try (Cursor u = db.rawQuery("SELECT name, role, context, goals, profile_md, timezone FROM users WHERE id = ?", new String[]{DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                profile.put("name", u.getString(0));
                profile.put("role", u.getString(1));
                profile.put("context", u.getString(2));
                profile.put("goals", u.getString(3));
                profile.put("profile_md", u.isNull(4) ? "" : u.getString(4));
                resolvedTz = displayTimezone(u.getString(5));
                profile.put("timezone", resolvedTz);
            }
        }
        ctx.put("profile", profile);
        return resolvedTz;
    }

    private void populateAutomationTasks(SQLiteDatabase db, JSONObject ctx, boolean incTasks) throws Exception {
        JSONArray tasks = new JSONArray();
        JSONArray openTasks = new JSONArray();
        if (incTasks) {
            try (Cursor t = db.rawQuery("SELECT title, substr(notes, 1, 400), tag, kind, priority, due_at, done, id, completed_at FROM tasks WHERE user_id = ? ORDER BY done ASC, CASE WHEN done = 0 THEN (CASE WHEN due_at IS NULL THEN 1 ELSE 0 END) ELSE 0 END, CASE WHEN done = 0 THEN due_at END ASC, CASE WHEN done = 1 THEN COALESCE(completed_at, updated_at, created_at) END DESC LIMIT 100", new String[]{DEFAULT_USER_ID})) {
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
            try (Cursor ot = db.rawQuery("SELECT id, title, tag, kind, priority, due_at, done FROM tasks WHERE user_id = ? AND done = 0 ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at ASC LIMIT 300", new String[]{DEFAULT_USER_ID})) {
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

    private JSONArray readAutomationJournal(SQLiteDatabase db) throws Exception {
        JSONArray journal = new JSONArray();
        try (Cursor j = db.rawQuery("SELECT substr(body, 1, 1200), substr(summary, 1, 600), created_at, id FROM journal WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", new String[]{DEFAULT_USER_ID})) {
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

    private void populateAutomationTrackers(SQLiteDatabase db, JSONObject ctx, boolean incTrackers) throws Exception {
        if (!incTrackers) {
            ctx.put("metrics", new JSONArray());
            ctx.put("metricEntryTotals", new JSONObject());
            ctx.put("metricEntries", new JSONArray());
            return;
        }
        ctx.put("metrics", queryObjects(db,
                "SELECT id,title,type,unit,goal,frequency,aggregation,category,tags,substr(notes, 1, 400) AS notes,icon,pinned,created_at,updated_at FROM metrics WHERE user_id = ? ORDER BY created_at DESC",
                new String[]{DEFAULT_USER_ID}));
        JSONObject entryTotals = new JSONObject();
        List<String> activeMetricIds = new ArrayList<>();
        try (Cursor tc = db.rawQuery("SELECT metric_id, COUNT(*) FROM metric_entries WHERE user_id = ? GROUP BY metric_id", new String[]{DEFAULT_USER_ID})) {
            while (tc.moveToNext()) {
                String mid = tc.getString(0);
                entryTotals.put(mid, tc.getInt(1));
                activeMetricIds.add(mid);
            }
        }
        ctx.put("metricEntryTotals", entryTotals);
        ctx.put("metricEntries", queryRecentEntriesPerMetric(db, activeMetricIds, 25, 250));
    }

    private JSONArray readAutomationRecalledMemories(SQLiteDatabase db, String memoryIdsJson) {
        try {
            JSONArray memIds = new JSONArray(memoryIdsJson);
            List<String> idList = new ArrayList<>();
            for (int i = 0; i < memIds.length() && idList.size() < 20; i++) {
                String memId = memIds.optString(i, "").trim();
                if (!memId.isEmpty() && !idList.contains(memId)) idList.add(memId);
            }
            if (idList.isEmpty()) return new JSONArray();
            return queryObjects(db,
                    "SELECT id,filename,title,summary,content,created_at,updated_at FROM memories WHERE user_id = ? AND id IN (" + makePlaceholders(idList.size()) + ")",
                    buildUserIdArgs(idList));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private static JSONArray queryRecentEntriesPerMetric(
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
                    new String[]{DEFAULT_USER_ID, metricId, limitStr})) {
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
