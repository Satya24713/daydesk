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
    static final int DATABASE_VERSION = 19;
    static final int PROFILE_MD_MAX_CHARS = 2000;
    static final int PROFILE_MINIMAL_THRESHOLD = 120;
    static final String PROFILE_MD_TEMPLATE =
            "## About Me\n\n## Daily Rhythm\n\n## Current Focus & Goals\n\n## Preferences & Setup\n";
    static final int MAX_HISTORY_DOC_CHARS = 16_384;
    static final int MAX_HISTORY_DOCS = 3;
    private static final int TASK_DONE_WINDOW_DAYS = 14;
    private static final int JOURNAL_WINDOW_LIMIT = 30;
    private static final int METRIC_ENTRIES_WINDOW_DAYS = 35;
    volatile boolean ftsReady = false;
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

    static String formatUtc(long millis) {
        return UTC_FORMAT.get().format(new Date(millis));
    }

    static long parseUtcMillis(String utcIso) throws Exception {
        Date parsed = UTC_FORMAT.get().parse(utcIso);
        if (parsed == null) throw new Exception("Choose a valid date and time.");
        return parsed.getTime();
    }

    static String nowIso() {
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
                "subtasks_json TEXT NOT NULL DEFAULT '[]', " +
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
                "tool_trace_json TEXT NOT NULL DEFAULT '[]', " +
                "auto_applied INTEGER NOT NULL DEFAULT 0, " +
                "undo_json TEXT, " +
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
        upgradeToV15(db);
        upgradeToV16(db);
        upgradeToV17(db);
        upgradeToV18(db);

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
        if (oldVersion < 14) {
            upgradeToV14(db);
        }
        if (oldVersion < 15) {
            upgradeToV15(db);
        }
        if (oldVersion < 16) {
            upgradeToV16(db);
        }
        if (oldVersion < 17) {
            upgradeToV17(db);
        }
        if (oldVersion < 18) {
            upgradeToV18(db);
        }
        if (oldVersion < 19) {
            upgradeToV19(db);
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

    private void upgradeToV14(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE automations ADD COLUMN allow_proposals INTEGER NOT NULL DEFAULT 0");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v14 schema.
        }
        try {
            db.execSQL("ALTER TABLE automations ADD COLUMN skill_slug TEXT NOT NULL DEFAULT ''");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v14 schema.
        }
    }

    private void upgradeToV15(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE memories ADD COLUMN area TEXT NOT NULL DEFAULT 'note'");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v15 schema.
        }
        db.execSQL("CREATE TABLE IF NOT EXISTS reminders (" +
                "id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "section TEXT NOT NULL DEFAULT 'Birthdays', " +
                "title TEXT NOT NULL, " +
                "notes TEXT NOT NULL DEFAULT '', " +
                "next_trigger_at TEXT NOT NULL, " +
                "repeat_rule TEXT NOT NULL DEFAULT 'once', " +
                "lead_time_mins INTEGER NOT NULL DEFAULT 0, " +
                "enabled INTEGER NOT NULL DEFAULT 1, " +
                "created_at TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_reminders_user_trigger ON reminders(user_id, enabled, next_trigger_at)");
        try {
            boolean hasFts = false;
            try (Cursor c = db.rawQuery("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_fts' LIMIT 1", null)) {
                hasFts = c.moveToFirst();
            }
            if (hasFts) {
                db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_reminders_fts_ai AFTER INSERT ON reminders BEGIN " +
                        "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                        "VALUES ('reminder', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.notes, ''), COALESCE(NEW.section, '')); " +
                        "END");
                db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_reminders_fts_au AFTER UPDATE ON reminders BEGIN " +
                        "DELETE FROM search_fts WHERE entity_type = 'reminder' AND entity_id = OLD.id; " +
                        "INSERT INTO search_fts(entity_type, entity_id, title, body, tags) " +
                        "VALUES ('reminder', NEW.id, COALESCE(NEW.title, ''), COALESCE(NEW.notes, ''), COALESCE(NEW.section, '')); " +
                        "END");
                db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_reminders_fts_ad AFTER DELETE ON reminders BEGIN " +
                        "DELETE FROM search_fts WHERE entity_type = 'reminder' AND entity_id = OLD.id; " +
                        "END");
            }
        } catch (Exception ignored) { }
    }

    private void upgradeToV16(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS vector_chunks (" +
                "chunk_id TEXT PRIMARY KEY, " +
                "user_id TEXT NOT NULL, " +
                "source_type TEXT NOT NULL, " +
                "source_id TEXT NOT NULL, " +
                "chunk_index INTEGER NOT NULL, " +
                "title TEXT NOT NULL DEFAULT '', " +
                "heading TEXT NOT NULL DEFAULT '', " +
                "snippet TEXT NOT NULL DEFAULT '', " +
                "content_hash TEXT NOT NULL, " +
                "updated_at TEXT NOT NULL, " +
                "embedding BLOB NOT NULL, " +
                "dim INTEGER NOT NULL DEFAULT 256, " +
                "model_version TEXT NOT NULL DEFAULT 'embeddinggemma-2-270m-i8')");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_vector_chunks_source ON vector_chunks(user_id, source_type, source_id)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_vector_chunks_type ON vector_chunks(user_id, source_type)");
        try {
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_memories_vec_ad AFTER DELETE ON memories BEGIN " +
                    "DELETE FROM vector_chunks WHERE source_type = 'memory' AND source_id = OLD.id; " +
                    "END");
            db.execSQL("CREATE TRIGGER IF NOT EXISTS trg_journal_vec_ad AFTER DELETE ON journal BEGIN " +
                    "DELETE FROM vector_chunks WHERE source_type = 'journal' AND source_id = OLD.id; " +
                    "END");
        } catch (Exception ignored) { }
    }

    private void upgradeToV17(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE messages ADD COLUMN tool_trace_json TEXT NOT NULL DEFAULT '[]'");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v17 schema.
        }
        try {
            db.execSQL("ALTER TABLE messages ADD COLUMN auto_applied INTEGER NOT NULL DEFAULT 0");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v17 schema.
        }
        try {
            db.execSQL("ALTER TABLE messages ADD COLUMN undo_json TEXT");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v17 schema.
        }
    }

    private void upgradeToV18(SQLiteDatabase db) {
        try {
            db.execSQL("ALTER TABLE tasks ADD COLUMN subtasks_json TEXT NOT NULL DEFAULT '[]'");
        } catch (Exception ignored) {
            // Column already exists on fresh tables created with v18 schema.
        }
    }

    private static final Pattern CHECKLIST_LINE_PATTERN =
            Pattern.compile("^\\s*[-*]\\s*\\[([ xX])\\]\\s+(.+?)\\s*$");
    private static final Pattern SUBTASKS_HEADING_PATTERN =
            Pattern.compile("^\\s*(?:#+\\s*)?subtasks\\s*:?\\s*$", Pattern.CASE_INSENSITIVE);

    static final class ExtractedNoteSubtasks {
        final String cleanedNotes;
        final JSONArray subtasks;

        ExtractedNoteSubtasks(String cleanedNotes, JSONArray subtasks) {
            this.cleanedNotes = cleanedNotes;
            this.subtasks = subtasks;
        }
    }

    static ExtractedNoteSubtasks extractChecklistSubtasksFromNotes(String rawNotes) {
        if (rawNotes == null || rawNotes.trim().isEmpty()) {
            return new ExtractedNoteSubtasks(rawNotes == null ? "" : rawNotes, new JSONArray());
        }
        String[] lines = rawNotes.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        JSONArray extracted = new JSONArray();
        List<String> kept = new ArrayList<>();
        for (String line : lines) {
            Matcher m = CHECKLIST_LINE_PATTERN.matcher(line);
            if (m.matches() && extracted.length() < MAX_SUBTASKS_PER_TASK) {
                boolean done = !" ".equals(m.group(1));
                String title = m.group(2).trim();
                if (!title.isEmpty()) {
                    if (title.length() > MAX_SUBTASK_TITLE_LEN) {
                        title = title.substring(0, MAX_SUBTASK_TITLE_LEN).trim();
                    }
                    try {
                        extracted.put(new JSONObject()
                                .put("id", UUID.randomUUID().toString())
                                .put("title", title)
                                .put("done", done));
                    } catch (Exception ignored) { }
                }
                continue;
            }
            kept.add(line);
        }
        if (extracted.length() == 0) {
            return new ExtractedNoteSubtasks(rawNotes, extracted);
        }
        List<String> trimmed = new ArrayList<>();
        for (String line : kept) {
            if (SUBTASKS_HEADING_PATTERN.matcher(line).matches()) continue;
            trimmed.add(line);
        }
        StringBuilder cleaned = new StringBuilder();
        for (String line : trimmed) {
            if (cleaned.length() > 0) cleaned.append('\n');
            cleaned.append(line);
        }
        return new ExtractedNoteSubtasks(cleaned.toString().trim(), extracted);
    }

    private void upgradeToV19(SQLiteDatabase db) {
        try (Cursor c = db.rawQuery(
                "SELECT id, notes, COALESCE(subtasks_json, '[]') FROM tasks WHERE notes LIKE '%[ ]%' OR notes LIKE '%[x]%' OR notes LIKE '%[X]%'",
                null)) {
            while (c.moveToNext()) {
                String id = c.getString(0);
                String notes = c.isNull(1) ? "" : c.getString(1);
                String existingSub = c.isNull(2) ? "[]" : c.getString(2);
                if (parseSubtasksArray(existingSub).length() > 0) continue;
                ExtractedNoteSubtasks parsed = extractChecklistSubtasksFromNotes(notes);
                if (parsed.subtasks.length() == 0) continue;
                ContentValues cv = new ContentValues();
                cv.put("notes", parsed.cleanedNotes);
                cv.put("subtasks_json", parsed.subtasks.toString());
                db.update("tasks", cv, "id = ?", new String[]{id});
            }
        } catch (Exception ignored) {
            // Preserve existing task rows if migration query fails.
        }
    }

    static final int MAX_SUBTASKS_PER_TASK = 30;
    static final int MAX_SUBTASK_TITLE_LEN = 200;

    static JSONArray parseSubtasksArray(String raw) {
        if (raw == null || raw.trim().isEmpty()) return new JSONArray();
        try {
            return sanitizeSubtasks(new JSONArray(raw));
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    static boolean parseSubtaskDone(Object rawDone) {
        if (rawDone instanceof Boolean) return (Boolean) rawDone;
        if (rawDone instanceof Number) return ((Number) rawDone).intValue() != 0;
        if (rawDone instanceof String) {
            String s = ((String) rawDone).trim().toLowerCase(Locale.US);
            return "true".equals(s) || "1".equals(s) || "yes".equals(s);
        }
        return false;
    }

    static JSONArray sanitizeSubtasks(JSONArray raw) {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        int limit = Math.min(raw.length(), MAX_SUBTASKS_PER_TASK);
        Set<String> seenIds = new HashSet<>();
        for (int i = 0; i < limit; i++) {
            Object entry = raw.opt(i);
            String id = "";
            String title = "";
            boolean done = false;
            if (entry instanceof String) {
                title = ((String) entry).trim();
            } else if (entry instanceof JSONObject) {
                JSONObject obj = (JSONObject) entry;
                id = obj.isNull("id") ? "" : obj.optString("id", "").trim();
                title = obj.isNull("title") ? "" : obj.optString("title", "").trim();
                done = parseSubtaskDone(obj.opt("done"));
            } else {
                continue;
            }
            if (title.isEmpty()) continue;
            if (title.length() > MAX_SUBTASK_TITLE_LEN) {
                title = title.substring(0, MAX_SUBTASK_TITLE_LEN).trim();
            }
            if (id.isEmpty() || id.length() > 64 || !seenIds.add(id)) {
                id = UUID.randomUUID().toString();
                seenIds.add(id);
            }
            try {
                out.put(new JSONObject()
                        .put("id", id)
                        .put("title", title)
                        .put("done", done));
            } catch (Exception ignored) { }
        }
        return out;
    }

    static String sanitizeToolTraceJson(String raw) {
        return parseToolTraceArray(raw).toString();
    }

    static JSONArray parseToolTraceArray(String raw) {
        JSONArray out = new JSONArray();
        if (raw == null || raw.trim().isEmpty()) return out;
        try {
            JSONArray parsed = new JSONArray(raw);
            int limit = Math.min(parsed.length(), 24);
            for (int i = 0; i < limit; i++) {
                JSONObject item = parsed.optJSONObject(i);
                if (item == null) continue;
                String name = truncateTraceText(item.optString("name", ""), 64);
                String label = truncateTraceText(item.optString("label", name), 120);
                if (name.isEmpty() && label.isEmpty()) continue;
                String id = truncateTraceText(item.optString("id", "t" + i), 64);
                if (id.isEmpty()) id = "t" + i;
                String status = "error".equals(item.optString("status", "")) ? "error" : "done";
                String summary = truncateTraceText(
                        item.has("summary") ? item.optString("summary", "") : item.optString("detail", ""),
                        160);
                long durationMs = Math.max(0L, item.optLong("durationMs", 0L));
                JSONObject clean = new JSONObject();
                clean.put("id", id);
                clean.put("name", name.isEmpty() ? label : name);
                clean.put("label", label.isEmpty() ? name : label);
                clean.put("status", status);
                if (durationMs > 0L) clean.put("durationMs", durationMs);
                if (!summary.isEmpty()) clean.put("summary", summary);
                out.put(clean);
            }
        } catch (Exception ignored) { }
        return out;
    }

    private static String truncateTraceText(String value, int maxLen) {
        if (value == null) return "";
        String clean = value.replace('\r', ' ').replace('\n', ' ').trim();
        if (clean.length() <= maxLen) return clean;
        return clean.substring(0, Math.max(0, maxLen - 1)).trim() + "…";
    }

    static final class VectorChunkRow {
        final String chunkId;
        final String sourceType;
        final String sourceId;
        final int chunkIndex;
        final String title;
        final String heading;
        final String snippet;
        final String contentHash;
        final String updatedAt;
        final byte[] embedding;
        final int dim;

        VectorChunkRow(
                String chunkId,
                String sourceType,
                String sourceId,
                int chunkIndex,
                String title,
                String heading,
                String snippet,
                String contentHash,
                String updatedAt,
                byte[] embedding,
                int dim) {
            this.chunkId = chunkId;
            this.sourceType = sourceType;
            this.sourceId = sourceId;
            this.chunkIndex = chunkIndex;
            this.title = title;
            this.heading = heading;
            this.snippet = snippet;
            this.contentHash = contentHash;
            this.updatedAt = updatedAt;
            this.embedding = embedding;
            this.dim = dim;
        }
    }

    public Map<String, String> getVectorChunkHashesForSource(String sourceType, String sourceId) {
        Map<String, String> hashes = new HashMap<>();
        if (sourceType == null || sourceId == null) return hashes;
        try {
            SQLiteDatabase db = getReadableDatabase();
            try (Cursor c = db.rawQuery(
                    "SELECT chunk_id, content_hash FROM vector_chunks WHERE user_id = ? AND source_type = ? AND source_id = ?",
                    new String[]{DEFAULT_USER_ID, sourceType, sourceId})) {
                while (c.moveToNext()) {
                    hashes.put(c.getString(0), c.getString(1));
                }
            }
        } catch (Exception ignored) { }
        return hashes;
    }

    public synchronized void replaceVectorChunksForSource(
            String sourceType,
            String sourceId,
            List<VectorChunkRow> chunks,
            String modelVersion) {
        if (sourceType == null || sourceId == null) return;
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete(
                    "vector_chunks",
                    "user_id = ? AND source_type = ? AND source_id = ?",
                    new String[]{DEFAULT_USER_ID, sourceType, sourceId});
            if (chunks != null) {
                for (VectorChunkRow row : chunks) {
                    if (row == null || row.embedding == null || row.embedding.length == 0) continue;
                    ContentValues cv = new ContentValues();
                    cv.put("chunk_id", row.chunkId);
                    cv.put("user_id", DEFAULT_USER_ID);
                    cv.put("source_type", sourceType);
                    cv.put("source_id", sourceId);
                    cv.put("chunk_index", row.chunkIndex);
                    cv.put("title", row.title == null ? "" : row.title);
                    cv.put("heading", row.heading == null ? "" : row.heading);
                    cv.put("snippet", row.snippet == null ? "" : row.snippet);
                    cv.put("content_hash", row.contentHash == null ? "" : row.contentHash);
                    cv.put("updated_at", row.updatedAt == null ? nowIso() : row.updatedAt);
                    cv.put("embedding", row.embedding);
                    cv.put("dim", row.dim > 0 ? row.dim : Int8VectorCodec.TARGET_DIM);
                    cv.put("model_version", modelVersion == null ? "embeddinggemma-2-270m-i8" : modelVersion);
                    db.insertWithOnConflict("vector_chunks", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public synchronized void deleteVectorChunksForSource(String sourceType, String sourceId) {
        if (sourceType == null || sourceId == null) return;
        try {
            SQLiteDatabase db = getWritableDatabase();
            db.delete(
                    "vector_chunks",
                    "user_id = ? AND source_type = ? AND source_id = ?",
                    new String[]{DEFAULT_USER_ID, sourceType, sourceId});
        } catch (Exception ignored) { }
    }

    public synchronized void clearAllVectorChunks() {
        try {
            SQLiteDatabase db = getWritableDatabase();
            db.delete("vector_chunks", "user_id = ?", new String[]{DEFAULT_USER_ID});
        } catch (Exception ignored) { }
    }

    public List<VectorChunkRow> listVectorChunks(String sourceTypeOrNull) {
        List<VectorChunkRow> out = new ArrayList<>();
        try {
            SQLiteDatabase db = getReadableDatabase();
            String sql;
            String[] args;
            if (sourceTypeOrNull != null && !sourceTypeOrNull.trim().isEmpty()) {
                sql = "SELECT chunk_id, source_type, source_id, chunk_index, title, heading, snippet, content_hash, updated_at, embedding, dim " +
                        "FROM vector_chunks WHERE user_id = ? AND source_type = ?";
                args = new String[]{DEFAULT_USER_ID, sourceTypeOrNull.trim()};
            } else {
                sql = "SELECT chunk_id, source_type, source_id, chunk_index, title, heading, snippet, content_hash, updated_at, embedding, dim " +
                        "FROM vector_chunks WHERE user_id = ?";
                args = new String[]{DEFAULT_USER_ID};
            }
            try (Cursor c = db.rawQuery(sql, args)) {
                while (c.moveToNext()) {
                    byte[] blob = c.getBlob(9);
                    if (blob == null || blob.length == 0) continue;
                    out.add(new VectorChunkRow(
                            c.getString(0),
                            c.getString(1),
                            c.getString(2),
                            c.getInt(3),
                            c.isNull(4) ? "" : c.getString(4),
                            c.isNull(5) ? "" : c.getString(5),
                            c.isNull(6) ? "" : c.getString(6),
                            c.isNull(7) ? "" : c.getString(7),
                            c.isNull(8) ? "" : c.getString(8),
                            blob,
                            c.getInt(10)));
                }
            }
        } catch (Exception ignored) { }
        return out;
    }

    public JSONObject getVectorIndexStats() {
        JSONObject stats = new JSONObject();
        try {
            SQLiteDatabase db = getReadableDatabase();
            int totalChunks = queryIntCount(db, "SELECT COUNT(*) FROM vector_chunks WHERE user_id = ?", new String[]{DEFAULT_USER_ID});
            int memorySources = queryIntCount(db, "SELECT COUNT(DISTINCT source_id) FROM vector_chunks WHERE user_id = ? AND source_type = 'memory'", new String[]{DEFAULT_USER_ID});
            int journalSources = queryIntCount(db, "SELECT COUNT(DISTINCT source_id) FROM vector_chunks WHERE user_id = ? AND source_type = 'journal'", new String[]{DEFAULT_USER_ID});
            int totalMemories = queryIntCount(db, "SELECT COUNT(*) FROM memories WHERE user_id = ?", new String[]{DEFAULT_USER_ID});
            int totalJournal = queryIntCount(db, "SELECT COUNT(*) FROM journal WHERE user_id = ?", new String[]{DEFAULT_USER_ID});
            long approxBytes = (long) totalChunks * 260L;
            stats.put("chunkCount", totalChunks);
            stats.put("indexedMemories", memorySources);
            stats.put("totalMemories", totalMemories);
            stats.put("indexedJournal", journalSources);
            stats.put("totalJournal", totalJournal);
            stats.put("approxVectorBytes", approxBytes);
        } catch (Exception ignored) { }
        return stats;
    }

    public JSONArray listAllJournalEntriesForIndexing() throws Exception {
        return readWorkspaceJournal(getReadableDatabase(), false);
    }

    static String migrateLegacyProfileToMarkdown(String role, String context, String goals) { return ProfileMarkdown.migrateLegacyProfileToMarkdown(role, context, goals); }
    static String classifyProfileMd(String profileMd) { return ProfileMarkdown.classifyProfileMd(profileMd); }
    static String applyProfileMdPatch(String current, String oldText, String newText) throws Exception { return ProfileMarkdown.applyProfileMdPatch(current, oldText, newText); }
    static String applyProfileMdAppendSection(String current, String section, String content) throws Exception { return ProfileMarkdown.applyProfileMdAppendSection(current, section, content); }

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
                "allow_proposals INTEGER NOT NULL DEFAULT 0, " +
                "skill_slug TEXT NOT NULL DEFAULT '', " +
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
                "area TEXT NOT NULL DEFAULT 'note', " +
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

    JSONArray queryObjects(String sql, String[] args) throws Exception {
        return queryObjects(getReadableDatabase(), sql, args);
    }

    JSONArray queryObjects(SQLiteDatabase db, String sql, String[] args) throws Exception {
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

    JSONArray listMetrics(SQLiteDatabase db) throws Exception {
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

    JSONArray listMemories(SQLiteDatabase db, boolean includeContent) throws Exception {
        return queryObjects(db,
                "SELECT id,filename,title,summary," + (includeContent ? "content," : "") + "area,pinned,created_at,updated_at FROM memories WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC",
                new String[]{DEFAULT_USER_ID});
    }

    public JSONObject getWorkspaceData(boolean hasKey) {
        // Backup export calls getWorkspaceData(false) and must always read ALL rows.
        return getWorkspaceData(hasKey, false, "", false);
    }

    public JSONObject getWorkspaceData(boolean hasGeminiKey, boolean hasOpenAiKey, String aiBaseUrl) {
        return getWorkspaceData(hasGeminiKey, hasOpenAiKey, aiBaseUrl, true);
    }

    static String daysAgoIso(int days) {
        return formatUtc(System.currentTimeMillis() - (long) days * 86_400_000L);
    }

    JSONObject readTaskRow(Cursor taskCursor) throws Exception {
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
        JSONArray subtasks = taskCursor.getColumnCount() > 11 && !taskCursor.isNull(11)
                ? parseSubtasksArray(taskCursor.getString(11))
                : new JSONArray();
        t.put("subtasks", subtasks);
        return t;
    }

    JSONObject readJournalRow(Cursor jCursor) throws Exception {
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
                result.put("reminders", listReminders(db));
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
                ? "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at, COALESCE(subtasks_json, '[]') FROM tasks WHERE user_id = ? AND (done = 0 OR COALESCE(completed_at, updated_at, created_at) >= ?) ORDER BY created_at DESC"
                : "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at, COALESCE(subtasks_json, '[]') FROM tasks WHERE user_id = ? ORDER BY created_at DESC";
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
                ? "SELECT id, role, content, proposal, applied, created_at, thinking, COALESCE(status, 'complete'), COALESCE(tool_trace_json, '[]'), COALESCE(auto_applied, 0), CASE WHEN undo_json IS NOT NULL AND LENGTH(undo_json) > 2 THEN 1 ELSE 0 END FROM messages WHERE user_id = ?" + streamingFilter + " ORDER BY created_at DESC LIMIT 40"
                : "SELECT id, role, content, proposal, applied, created_at, thinking, COALESCE(status, 'complete'), COALESCE(tool_trace_json, '[]'), COALESCE(auto_applied, 0), CASE WHEN undo_json IS NOT NULL AND LENGTH(undo_json) > 2 THEN 1 ELSE 0 END FROM messages WHERE user_id = ?" + streamingFilter + " ORDER BY created_at DESC";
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
        if (mCursor.getColumnCount() > 8 && !mCursor.isNull(8)) {
            JSONArray trace = parseToolTraceArray(mCursor.getString(8));
            if (trace.length() > 0) {
                m.put("tool_trace", trace);
            }
        }
        if (mCursor.getColumnCount() > 9) {
            m.put("auto_applied", mCursor.getInt(9) == 1);
        }
        if (mCursor.getColumnCount() > 10) {
            m.put("can_undo", mCursor.getInt(10) == 1);
        }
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
                "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at, COALESCE(subtasks_json, '[]') " +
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

    public static String sanitizeFtsQuery(String rawQuery) { return WorkspaceSearch.sanitizeFtsQuery(rawQuery); }
    public JSONObject searchWorkspaceFts(String rawQuery, String scope, int limit) throws Exception { return WorkspaceSearch.searchWorkspaceFts(this, getReadableDatabase(), rawQuery, scope, limit); }

    static String makePlaceholders(int count) {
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

    static String displayTimezone(String value) {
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

    static String optNonNullString(JSONObject json, String key, String fallback) {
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
            UnitCatalog.UnitConversion conversion = unitConversion(old.getString("unit"), unit, type);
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

    private static void validateMetricEntriesForUpdate(int entryCount, boolean typeChanged, boolean unitChanged, UnitCatalog.UnitConversion conversion) throws Exception {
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
            UnitCatalog.UnitConversion conversion) throws Exception {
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

    private void convertExistingMetricEntries(SQLiteDatabase db, JSONArray entries, String type, UnitCatalog.UnitConversion conversion) throws Exception {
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

    private static double convertedValue(double value, double sourceScale, double targetScale) throws Exception { return UnitCatalog.convertedValue(value, sourceScale, targetScale); }
    private static UnitCatalog.UnitConversion unitConversion(String from, String to, String type) { return UnitCatalog.unitConversion(from, to, type); }
    private void validateIntervalUnit(String type, String unit) throws Exception { UnitCatalog.validateIntervalUnit(type, unit); }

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
        if (json.has("area") && !json.isNull("area")) {
            String area = json.optString("area", "note").trim().toLowerCase(Locale.US);
            cv.put("area", "solution".equals(area) ? "solution" : "note");
        } else if (create) {
            cv.put("area", "note");
        }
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
        JSONArray rows = queryObjects("SELECT id,filename,title,summary,content,area,pinned,created_at,updated_at FROM memories WHERE id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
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

    private static String normalizeReminderRepeat(String raw) {
        if (raw == null) return "once";
        String r = raw.trim().toLowerCase(Locale.US);
        if ("daily".equals(r) || "weekly".equals(r) || "monthly".equals(r) || "yearly".equals(r)) {
            return r;
        }
        return "once";
    }

    private ContentValues reminderValues(JSONObject json, boolean create) throws Exception {
        ContentValues cv = new ContentValues();
        if (create || json.has("title")) cv.put("title", requiredText(json, "title", 240));
        if (create || json.has("section")) {
            String sec = limitedText(json, "section", 80).trim();
            cv.put("section", sec.isEmpty() ? "Birthdays" : sec);
        }
        if (create || json.has("notes")) cv.put("notes", limitedText(json, "notes", 2000));
        if (create || json.has("next_trigger_at")) {
            String trig = json.optString("next_trigger_at", "").trim();
            if (trig.isEmpty()) throw new Exception("next_trigger_at is required.");
            cv.put("next_trigger_at", validTimestamp(trig));
        }
        if (create || json.has("repeat_rule")) {
            cv.put("repeat_rule", normalizeReminderRepeat(json.optString("repeat_rule", "once")));
        }
        if (json.has("lead_time_mins") && !json.isNull("lead_time_mins")) {
            int mins = Math.max(0, Math.min(43200, json.optInt("lead_time_mins", 0)));
            cv.put("lead_time_mins", mins);
        } else if (create) {
            cv.put("lead_time_mins", 0);
        }
        if (json.has("enabled") && !json.isNull("enabled")) {
            cv.put("enabled", json.optBoolean("enabled", json.optInt("enabled", 1) != 0) ? 1 : 0);
        } else if (create) {
            cv.put("enabled", 1);
        }
        cv.put("updated_at", nowIso());
        return cv;
    }

    public JSONArray listReminders() throws Exception {
        return listReminders(getReadableDatabase());
    }

    JSONArray listReminders(SQLiteDatabase db) throws Exception {
        return queryObjects(db,
                "SELECT id,section,title,notes,next_trigger_at,repeat_rule,lead_time_mins,enabled,created_at,updated_at " +
                        "FROM reminders WHERE user_id = ? ORDER BY enabled DESC, next_trigger_at ASC",
                new String[]{DEFAULT_USER_ID});
    }

    public JSONObject getReminder(String id) throws Exception {
        JSONArray rows = queryObjects(
                "SELECT id,section,title,notes,next_trigger_at,repeat_rule,lead_time_mins,enabled,created_at,updated_at " +
                        "FROM reminders WHERE id = ? AND user_id = ?",
                new String[]{id, DEFAULT_USER_ID});
        if (rows.length() == 0) throw new Exception("This reminder could not be found.");
        return rows.getJSONObject(0);
    }

    public synchronized JSONObject createReminder(JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues cv = reminderValues(json, true);
            String id = UUID.randomUUID().toString();
            cv.put("id", id);
            cv.put("user_id", DEFAULT_USER_ID);
            cv.put("created_at", nowIso());
            db.insertOrThrow("reminders", null, cv);
            db.setTransactionSuccessful();
            return getReminder(id);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject updateReminder(String id, JSONObject json) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "reminders", id);
            ContentValues cv = reminderValues(json, false);
            db.update("reminders", cv, "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
            db.setTransactionSuccessful();
            return getReminder(id);
        } finally {
            db.endTransaction();
        }
    }

    public synchronized JSONObject deleteReminder(String id) throws Exception {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            requireExists(db, "reminders", id);
            db.delete("reminders", "id = ? AND user_id = ?", new String[]{id, DEFAULT_USER_ID});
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
            if (json.has("subtasks") && !json.isNull("subtasks")) {
                JSONArray rawSub = json.optJSONArray("subtasks");
                if (rawSub == null) throw new Exception("subtasks must be a list.");
                cv.put("subtasks_json", sanitizeSubtasks(rawSub).toString());
            } else {
                cv.put("subtasks_json", "[]");
            }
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
            applyTaskSubtasks(db, id, cv, patch);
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

    private void applyTaskSubtasks(SQLiteDatabase db, String taskId, ContentValues cv, JSONObject patch) throws Exception {
        if (patch.has("subtasks")) {
            if (patch.isNull("subtasks")) {
                cv.put("subtasks_json", "[]");
                return;
            }
            JSONArray rawSub = patch.optJSONArray("subtasks");
            if (rawSub == null) throw new Exception("subtasks must be a list.");
            cv.put("subtasks_json", sanitizeSubtasks(rawSub).toString());
            return;
        }
        if (patch.has("add_subtasks") && !patch.isNull("add_subtasks")) {
            JSONArray toAdd = patch.optJSONArray("add_subtasks");
            if (toAdd == null) throw new Exception("add_subtasks must be a list.");
            String existingRaw = "[]";
            try (Cursor c = db.rawQuery(
                    "SELECT COALESCE(subtasks_json, '[]') FROM tasks WHERE id = ? AND user_id = ?",
                    new String[]{taskId, DEFAULT_USER_ID})) {
                if (c.moveToFirst() && !c.isNull(0)) existingRaw = c.getString(0);
            }
            JSONArray merged = parseSubtasksArray(existingRaw);
            for (int i = 0; i < toAdd.length() && merged.length() < MAX_SUBTASKS_PER_TASK; i++) {
                merged.put(toAdd.opt(i));
            }
            cv.put("subtasks_json", sanitizeSubtasks(merged).toString());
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
        return finalizeStreamingMessage(assistantId, status, reply, actions, thinking, "[]");
    }

    public synchronized JSONObject finalizeStreamingMessage(
            String assistantId,
            String status,
            String reply,
            JSONArray actions,
            String thinking,
            String toolTraceJson) throws Exception {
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
        JSONArray safeTrace = parseToolTraceArray(toolTraceJson);
        ContentValues cv = new ContentValues();
        cv.put("content", safeReply);
        cv.put("proposal", safeActions.length() > 0 ? safeActions.toString() : "[]");
        cv.put("status", normalizedStatus);
        cv.put("tool_trace_json", safeTrace.toString());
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
        if (safeTrace.length() > 0) result.put("tool_trace", safeTrace);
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

    String getProfileTimezone(SQLiteDatabase db) {
        try (Cursor u = db.rawQuery("SELECT timezone FROM users WHERE id = ?", new String[]{DEFAULT_USER_ID})) {
            if (u.moveToFirst()) {
                String tz = displayTimezone(u.getString(0));
                if (tz != null && !tz.trim().isEmpty()) return tz;
            }
        } catch (Exception ignored) { }
        return TimeZone.getDefault().getID();
    }

    public List<String> findMissingActionIds(JSONArray actions) { return ProposalApplier.findMissingActionIds(this, actions); }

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

    public synchronized JSONObject applyProposal(String messageId) throws Exception { return ProposalApplier.applyProposal(this, messageId, null, false); }
    public synchronized JSONObject applyProposal(String messageId, JSONArray selectedIndices) throws Exception { return ProposalApplier.applyProposal(this, messageId, selectedIndices, false); }
    public synchronized JSONObject applyProposal(String messageId, JSONArray selectedIndices, boolean autoApplied) throws Exception { return ProposalApplier.applyProposal(this, messageId, selectedIndices, autoApplied); }
    public synchronized JSONObject undoProposal(String messageId) throws Exception { return ProposalApplier.undoProposal(this, messageId); }
    static String summarizeProposal(String proposalJson) { return ProposalApplier.summarizeProposal(proposalJson); }

    public JSONObject getAiContext() throws Exception { return AiContextQueries.getAiContext(this); }
    public JSONObject queryTasksForAi(String status, String dateFrom, String dateTo, String tag, String timezone) throws Exception { return AiContextQueries.queryTasksForAi(this, status, dateFrom, dateTo, tag, timezone); }
    public JSONObject queryRemindersForAi(String section, String query, String timezone) throws Exception { return AiContextQueries.queryRemindersForAi(this, section, query, timezone); }
    public JSONObject queryTrackerHistoryForAi(String metricId, int days, String timezone) throws Exception { return AiContextQueries.queryTrackerHistoryForAi(this, metricId, days, timezone); }
    public JSONObject searchJournalForAi(String query, int limit, String timezone) throws Exception { return AiContextQueries.searchJournalForAi(this, query, limit, timezone); }
    public JSONObject readMemoriesForAi(JSONArray ids) throws Exception { return AiContextQueries.readMemoriesForAi(this, ids); }
    public JSONObject searchWorkspaceForAi(String query, String scope, String dateFrom, String dateTo, int limit, String timezone) throws Exception { return AiContextQueries.searchWorkspaceForAi(this, query, scope, dateFrom, dateTo, limit, timezone); }
    public JSONObject searchWorkspaceForAi(String query, String scope, String dateFrom, String dateTo, int limit, String timezone, LocalEmbedder embedder) throws Exception { return AiContextQueries.searchWorkspaceForAi(this, query, scope, dateFrom, dateTo, limit, timezone, embedder); }
    public JSONObject queryWorkspaceRecapForAi(String dateFrom, String dateTo, String timezone) throws Exception { return AiContextQueries.queryWorkspaceRecapForAi(this, dateFrom, dateTo, timezone); }

    public JSONObject getTaskById(String taskId) {
        if (taskId == null || taskId.trim().isEmpty()) return null;
        try {
            SQLiteDatabase db = getReadableDatabase();
            try (Cursor c = db.rawQuery(
                    "SELECT id, title, notes, tag, kind, priority, due_at, done, completed_at, created_at, updated_at, COALESCE(subtasks_json, '[]') FROM tasks WHERE id = ? AND user_id = ?",
                    new String[]{taskId, DEFAULT_USER_ID})) {
                return c.moveToFirst() ? readTaskRow(c) : null;
            }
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

    public JSONArray listAutomations() { return AutomationStore.listAutomations(this); }
    public JSONObject getAutomation(String id) { return AutomationStore.getAutomation(this, id); }
    public synchronized JSONObject saveAutomation(JSONObject json) throws Exception { return AutomationStore.saveAutomation(this, json); }
    static boolean automationExists(SQLiteDatabase db, String id) { return AutomationStore.automationExists(db, id); }
    public synchronized JSONObject deleteAutomation(String id) throws Exception { return AutomationStore.deleteAutomation(this, id); }
    public synchronized void updateAutomationLastRun(String id, String iso) { AutomationStore.updateAutomationLastRun(this, id, iso); }
    public JSONObject getAutomationContext(JSONObject auto) throws Exception { return AutomationStore.getAutomationContext(this, auto); }
    static JSONArray queryRecentEntriesPerMetric(SQLiteDatabase db, List<String> activeMetricIds, int perMetricLimit, int totalCap) throws Exception { return AutomationStore.queryRecentEntriesPerMetric(db, activeMetricIds, perMetricLimit, totalCap); }

}