package dev.satya.secondbrain;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.DatabaseErrorHandler;
import android.database.SQLException;
import android.database.sqlite.SQLiteDatabase;
import android.test.InstrumentationTestCase;
import java.io.File;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Integration fixtures always use a unique cache database, never the user's database. */
@SuppressWarnings("deprecation")
public class UpgradeTest extends InstrumentationTestCase {
    private DatabaseHelper helper;
    private Context baseContext;
    private Context isolatedContext;
    private File fixtureFile;
    private String fixturePrefsName;

    @Override
    protected void setUp() throws Exception {
        super.setUp();
        baseContext = getInstrumentation().getTargetContext();
        String suffix = UUID.randomUUID().toString();
        fixtureFile = new File(baseContext.getCacheDir(), "upgrade-test-" + suffix + ".db");
        fixturePrefsName = "upgrade-test-prefs-" + suffix;
        isolatedContext = new ContextWrapper(baseContext) {
            @Override public Context getApplicationContext() { return this; }
            @Override public File getDatabasePath(String name) { return fixtureFile; }
            @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory factory) {
                return SQLiteDatabase.openOrCreateDatabase(fixtureFile, factory);
            }
            @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory factory, DatabaseErrorHandler errorHandler) {
                return SQLiteDatabase.openOrCreateDatabase(fixtureFile.getPath(), factory, errorHandler);
            }
            @Override public boolean deleteDatabase(String name) { return SQLiteDatabase.deleteDatabase(fixtureFile); }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return baseContext.getSharedPreferences(fixturePrefsName, mode);
            }
        };
    }

    @Override
    protected void tearDown() throws Exception {
        try {
            if (helper != null) helper.close();
            if (fixtureFile != null) SQLiteDatabase.deleteDatabase(fixtureFile);
            if (baseContext != null && fixturePrefsName != null) {
                baseContext.deleteSharedPreferences(fixturePrefsName);
            }
        } finally { super.tearDown(); }
    }

    private DatabaseHelper database() {
        if (helper == null) helper = new DatabaseHelper(isolatedContext);
        return helper;
    }

    private JSONObject json(String value) throws Exception { return new JSONObject(value); }
    private JSONObject workspace() { return database().getWorkspaceData(false); }
    private JSONObject row(JSONArray rows, String id) throws Exception {
        for (int i = 0; i < rows.length(); i++) {
            JSONObject value = rows.getJSONObject(i);
            if (id.equals(value.getString("id"))) return value;
        }
        fail("Expected fixture row " + id);
        return null;
    }

    public void testPromptTimestampsNormalizeToUtc() throws Exception {
        assertEquals("2026-09-26T12:00:00.100Z", DatabaseHelper.validTimestamp("2026-09-26T12:00:00.1Z"));
        assertEquals("2026-09-26T12:00:00.120Z", DatabaseHelper.validTimestamp("2026-09-26T12:00:00.12Z"));
        assertEquals("2026-09-26T06:30:00.000Z", DatabaseHelper.validTimestamp("2026-09-26T12:00:00+05:30"));
        assertEquals("2026-09-26T12:00:00.000Z", DatabaseHelper.validTimestamp("2026-09-26T12:00Z"));
        assertEquals("2026-09-26T06:30:00.000Z", DatabaseHelper.validTimestamp("2026-09-26T12:00+05:30"));
        assertEquals("2026-09-26T12:00:00.123Z", DatabaseHelper.validTimestamp("2026-09-26T12:00:00.123456Z"));
        for (String invalid : new String[]{"2026-02-30T12:00:00Z", "2026-09-26T12:00:00+25:00", "2026-09-26T12:00:00+00:60"}) {
            try {
                DatabaseHelper.validTimestamp(invalid);
                fail("Invalid timestamp must fail: " + invalid);
            } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        }
    }

    public void testBridgeSavedTaskTimingLookupUsesFreshOwnerDataWithoutGemini() throws Exception {
        database().updateProfile(json("{\"timezone\":\"Asia/Kolkata\"}"));
        for (int i = 0; i < 101; i++)
            database().createTask(new JSONObject().put("title", "Earlier fixture task " + i).put("due_at", "2026-09-01T10:00:00Z"));
        String taskId = database().createTask(json("{\"title\":\"Call Raj Bhai\",\"due_at\":\"2026-10-02T13:30:00Z\"}")).getString("id");
        String originalDue = row(workspace().getJSONArray("tasks"), taskId).getString("due_at");
        database().saveConversation("What was the timing?", "An older incorrect claim says 1:30 PM.", new JSONArray());
        database().getWritableDatabase().execSQL("INSERT INTO tasks (id,user_id,title,due_at,created_at,updated_at) VALUES ('foreign-clock-fixture','other-fixture-user','Call Raj Bhai','2026-10-02T08:00:00Z','2026-09-30T00:00:00Z','2026-09-30T00:00:00Z')");
        assertEquals("The model's bounded context does not include this later task", 100, database().getAiContext().getJSONArray("tasks").length());
        AndroidBridge bridge = new AndroidBridge(isolatedContext, database(), null) {
            @Override JSONObject callGeminiAssistant(String key, String userPrompt, JSONObject contextObj, ChunkListener listener, long deadlineAt, int expectedGen, int expectedAssistantGen, String requestedModel, JSONArray images, boolean thinkingEnabled) throws Exception {
                fail("A saved task timing lookup must not make a Gemini request");
                return null;
            }
        };
        try {
            JSONObject result = json(bridge.handleApi("assistant", "POST", json("{\"message\":\"Upcoming tasks call Raj Bhai timing !\",\"timezone\":\"UTC\",\"sent_at\":\"2026-09-30T12:00:00Z\"}").toString()));
            assertFalse(result.toString(), result.has("error"));
            assertEquals("“Call Raj Bhai” is scheduled for Friday, October 2, 2026 at 7:00 PM (Asia/Kolkata).", result.getString("reply"));
            assertEquals(0, result.getJSONArray("actions").length());
            assertEquals(originalDue, row(workspace().getJSONArray("tasks"), taskId).getString("due_at"));
            assertEquals(4, workspace().getJSONArray("messages").length());
            assertEquals(result.getString("reply"), row(workspace().getJSONArray("messages"), result.getString("id")).getString("content"));
            database().updateTask(taskId, json("{\"due_at\":\"2026-10-02T08:00:00Z\"}"));
            String[] streamed = {""};
            JSONObject updated = bridge.assistant(json("{\"message\":\"When is Call Raj Bhai?\",\"timezone\":\"UTC\"}"), text -> streamed[0] += text);
            assertEquals("“Call Raj Bhai” is scheduled for Friday, October 2, 2026 at 1:30 PM (Asia/Kolkata).", updated.getString("reply"));
            JSONObject chunk = json(streamed[0]);
            assertEquals("The streamed reply equals the final saved reply", updated.getString("reply"), chunk.getString("reply"));
            assertEquals(0, chunk.getJSONArray("actions").length());
            assertEquals(0, chunk.getJSONArray("recall").length());
            assertEquals(updated.getString("reply"), row(workspace().getJSONArray("messages"), updated.getString("id")).getString("content"));
            assertEquals("2026-10-02T08:00:00.000Z", row(workspace().getJSONArray("tasks"), taskId).getString("due_at"));
            assertEquals(6, workspace().getJSONArray("messages").length());
            JSONObject attached = json(bridge.handleApi("assistant", "POST", json("{\"message\":\"Call Raj Bhai timing\",\"attached_memory_ids\":[\"synthetic-memory\"]}").toString()));
            assertTrue("Attached-memory questions must use the ordinary assistant path", attached.has("error"));
            database().updateTask(taskId, json("{\"done\":true}"));
            JSONObject completed = json(bridge.handleApi("assistant", "POST", json("{\"message\":\"Call Raj Bhai timing\"}").toString()));
            assertTrue("Completed tasks are outside the direct pending-task lookup", completed.has("error"));
            assertEquals(6, workspace().getJSONArray("messages").length());
        } finally { bridge.close(); }
    }

    public void testVersionOneMigrationPreservesTasks() throws Exception {
        try (SQLiteDatabase legacy = SQLiteDatabase.openOrCreateDatabase(fixtureFile, null)) {
            legacy.execSQL("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '', goals TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', onboarded INTEGER NOT NULL DEFAULT 1, gemini_key TEXT, created_at TEXT NOT NULL)");
            legacy.execSQL("CREATE TABLE tasks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'task', priority TEXT NOT NULL DEFAULT 'normal', due_at TEXT, done INTEGER NOT NULL DEFAULT 0, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            legacy.execSQL("CREATE TABLE journal (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, body TEXT NOT NULL, summary TEXT, created_at TEXT NOT NULL)");
            legacy.execSQL("CREATE TABLE messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, proposal TEXT, applied INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
            legacy.execSQL("CREATE TABLE trackers (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, due_at TEXT, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
            legacy.execSQL("INSERT INTO users (id,name,created_at) VALUES ('default_user','Migration fixture','2026-09-25T08:00:00.000Z')");
            legacy.execSQL("INSERT INTO tasks (id,user_id,title,notes,done,completed_at,due_at,created_at,updated_at) VALUES ('legacy-task','default_user','Keep completed task','Keep these notes',1,'2026-09-25T09:00:00.000Z','2026-09-25T08:00:00.000Z','2026-09-25T08:00:00.000Z','2026-09-25T09:00:00.000Z')");
            legacy.execSQL("INSERT INTO trackers (id,user_id,title,due_at,done,created_at) VALUES ('open-legacy-tracker','default_user','Open legacy check-in','2026-09-28T10:00:00.000Z',0,'2026-09-25T08:30:00.000Z')");
            legacy.execSQL("INSERT INTO trackers (id,user_id,title,due_at,done,created_at) VALUES ('done-legacy-tracker','default_user','Completed legacy check-in','2026-09-24T10:00:00.000Z',1,'2026-09-24T08:30:00.000Z')");
            legacy.setVersion(1);
        }
        JSONObject data = workspace();
        assertEquals(DatabaseHelper.DATABASE_VERSION, database().getReadableDatabase().getVersion());
        JSONArray tasks = data.getJSONArray("tasks");
        assertEquals(2, tasks.length());
        JSONObject task = row(tasks, "legacy-task");
        assertEquals("Keep completed task", task.getString("title"));
        assertEquals("Keep these notes", task.getString("notes"));
        assertTrue(task.getBoolean("done"));
        assertEquals("2026-09-25T09:00:00.000Z", task.getString("completed_at"));

        JSONObject migratedTracker = null;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject candidate = tasks.getJSONObject(i);
            if ("Open legacy check-in".equals(candidate.getString("title"))) {
                migratedTracker = candidate;
            }
            assertFalse("Completed legacy tracker must not migrate", "Completed legacy check-in".equals(candidate.getString("title")));
        }
        assertNotNull("Open legacy tracker must migrate into tasks", migratedTracker);
        assertEquals("check-in", migratedTracker.getString("tag"));
        assertEquals("task", migratedTracker.getString("kind"));
        assertEquals("normal", migratedTracker.getString("priority"));
        assertEquals("2026-09-28T10:00:00.000Z", migratedTracker.getString("due_at"));
        assertFalse(migratedTracker.getBoolean("done"));

        try (Cursor c = database().getReadableDatabase().rawQuery(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'trackers'", null)) {
            assertFalse("Legacy trackers table must be dropped", c.moveToFirst());
        }

        assertEquals("Migration fixture", data.getJSONObject("profile").getString("name"));
        assertEquals(0, data.getJSONArray("metrics").length());
        assertEquals(0, data.getJSONArray("metricEntries").length());
        assertEquals(0, data.getJSONArray("memories").length());
        database().createMemory(json("{\"title\":\"After upgrade\",\"content\":\"Still here\"}"));
        assertEquals(1, workspace().getJSONArray("memories").length());
        assertEquals(2, workspace().getJSONArray("tasks").length());
    }

    public void testMetricEntryCrudAndCascade() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000,\"frequency\":\"daily\",\"aggregation\":\"sum\"}")).getString("id");
        database().updateMetric(metric, json("{\"title\":\"Daily water\",\"goal\":2500}"));
        JSONObject savedMetric = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("Daily water", savedMetric.getString("title"));
        assertEquals(2500.0, savedMetric.getDouble("goal"), 0.001);
        JSONObject values = json("{\"value\":500,\"recorded_at\":\"2026-09-26T09:30:00+05:30\",\"notes\":\"Morning\"}").put("metric_id", metric);
        String entry = database().createMetricEntry(values).getString("id");
        database().updateMetricEntry(entry, json("{\"value\":750,\"tags\":\"home\"}"));
        JSONObject savedEntry = row(workspace().getJSONArray("metricEntries"), entry);
        assertEquals(750.0, savedEntry.getDouble("value"), 0.001);
        assertEquals("2026-09-26T04:00:00.000Z", savedEntry.getString("recorded_at"));
        assertEquals("Morning", savedEntry.getString("notes"));
        assertEquals("home", savedEntry.getString("tags"));
        database().deleteMetricEntry(entry);
        assertEquals(0, workspace().getJSONArray("metricEntries").length());
        database().createMetricEntry(values);
        database().deleteMetric(metric);
        assertEquals(0, workspace().getJSONArray("metrics").length());
        assertEquals(0, workspace().getJSONArray("metricEntries").length());
    }

    public void testEmptyCustomQuantityFullEditPersistsThroughWorkspaceAndReopen() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"DSA\",\"type\":\"quantity\",\"unit\":\"Problems\",\"goal\":2,\"frequency\":\"daily\",\"aggregation\":\"sum\",\"category\":\"Learning\",\"tags\":\"\",\"notes\":\"\"}")).getString("id");
        JSONObject fullEdit = json("{\"title\":\"DSA\",\"type\":\"quantity\",\"unit\":\"questions\",\"goal\":1,\"frequency\":\"daily\",\"aggregation\":\"sum\",\"category\":\"study\",\"tags\":\"\",\"notes\":\"\"}");
        database().updateMetric(metric, fullEdit);
        JSONObject saved = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("questions", saved.getString("unit"));
        assertEquals(1.0, saved.getDouble("goal"), 0);
        assertEquals("study", saved.getString("category"));
        assertEquals("daily", saved.getString("frequency"));
        assertEquals("sum", saved.getString("aggregation"));
        assertEquals(0, workspace().getJSONArray("metricEntries").length());
        helper.close();
        helper = null;
        JSONObject reopened = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("questions", reopened.getString("unit"));
        assertEquals(1.0, reopened.getDouble("goal"), 0);
        assertEquals("study", reopened.getString("category"));
    }

    public void testCustomQuantityRelabelPreservesHistoricalEntriesOutsideTheDisplayedWeek() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"DSA\",\"type\":\"quantity\",\"unit\":\"Problems\",\"goal\":2,\"frequency\":\"daily\",\"aggregation\":\"sum\",\"category\":\"Learning\"}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":5,\"recorded_at\":\"2026-09-01T10:00:00+05:30\",\"notes\":\"Earlier month\"}").put("metric_id", metric)).getString("id");
        // The September 28–October 4 chart is empty, but this tracker still has history.
        JSONObject fullEdit = json("{\"title\":\"DSA\",\"type\":\"quantity\",\"unit\":\"questions\",\"goal\":1,\"frequency\":\"daily\",\"aggregation\":\"sum\",\"category\":\"study\",\"tags\":\"\",\"notes\":\"\"}");
        database().updateMetric(metric, fullEdit);
        JSONObject saved = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("questions", saved.getString("unit"));
        assertEquals(1.0, saved.getDouble("goal"), 0);
        assertEquals("study", saved.getString("category"));
        assertEquals(5.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0);
        database().updateMetric(metric, json("{\"unit\":\"Exercises\"}"));
        JSONObject relabeled = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("Exercises", relabeled.getString("unit"));
        assertEquals("A label rename preserves an omitted goal", 1.0, relabeled.getDouble("goal"), 0);
        JSONObject history = row(workspace().getJSONArray("metricEntries"), entry);
        assertEquals(5.0, history.getDouble("value"), 0);
        assertEquals("2026-09-01T04:30:00.000Z", history.getString("recorded_at"));
        assertEquals("Earlier month", history.getString("notes"));
        helper.close();
        helper = null;
        assertEquals("Exercises", row(workspace().getJSONArray("metrics"), metric).getString("unit"));
        assertEquals(1.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0);
        assertEquals(5.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0);
        try {
            database().updateMetric(metric, json("{\"unit\":\"ml\"}"));
            fail("A custom label cannot silently become a known physical unit");
        } catch (Exception expected) { assertTrue(expected.getMessage().contains("units cannot be converted")); }
        assertEquals("Exercises", row(workspace().getJSONArray("metrics"), metric).getString("unit"));
        for (String type : new String[]{"count", "event", "score"}) {
            String labeled = database().createMetric(new JSONObject().put("title", "Custom " + type).put("type", type).put("unit", "ticks").put("goal", 5)).getString("id");
            double value = "score".equals(type) ? 1.5 : 3;
            String logged = database().createMetricEntry(new JSONObject().put("metric_id", labeled).put("value", value).put("recorded_at", "2026-09-01T10:00:00Z")).getString("id");
            database().updateMetric(labeled, json("{\"unit\":\"occurrences\"}"));
            assertEquals("occurrences", row(workspace().getJSONArray("metrics"), labeled).getString("unit"));
            assertEquals(5.0, row(workspace().getJSONArray("metrics"), labeled).getDouble("goal"), 0);
            assertEquals(value, row(workspace().getJSONArray("metricEntries"), logged).getDouble("value"), 0);
        }
    }

    public void testIntervalDurationAndBooleanValidation() throws Exception {
        String sleep = database().createMetric(json("{\"title\":\"Sleep\",\"type\":\"time_interval\",\"unit\":\"hours\",\"aggregation\":\"average\"}")).getString("id");
        JSONObject interval = json("{\"value\":0,\"recorded_at\":\"2026-09-25T22:00:00Z\",\"end_at\":\"2026-09-26T06:30:00Z\"}").put("metric_id", sleep);
        String entry = database().createMetricEntry(interval).getString("id");
        assertEquals(8.5, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.001);
        try {
            database().createMetricEntry(interval.put("end_at", "2026-09-25T20:00:00Z"));
            fail("An interval ending before its start must fail");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        String habit = database().createMetric(json("{\"title\":\"Read\",\"type\":\"yes_no\",\"aggregation\":\"percentage\"}")).getString("id");
        try {
            database().createMetricEntry(new JSONObject().put("metric_id", habit).put("value", 2));
            fail("Yes/no entries only accept 0 or 1");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        assertEquals(1, workspace().getJSONArray("metricEntries").length());
    }

    public void testUnitChangesConvertHistoryAndGoalsTogether() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":500,\"recorded_at\":\"2026-09-26T09:30:00+05:30\",\"notes\":\"Keep this note\",\"tags\":\"morning\"}").put("metric_id", metric)).getString("id");
        database().updateMetric(metric, json("{\"unit\":\"l\"}"));
        JSONObject saved = row(workspace().getJSONArray("metrics"), metric);
        assertEquals("l", saved.getString("unit"));
        assertEquals(2.0, saved.getDouble("goal"), 0.000001);
        JSONObject converted = row(workspace().getJSONArray("metricEntries"), entry);
        assertEquals(0.5, converted.getDouble("value"), 0.000001);
        assertEquals("Keep this note", converted.getString("notes"));
        assertEquals("morning", converted.getString("tags"));
        assertEquals("2026-09-26T04:00:00.000Z", converted.getString("recorded_at"));
        database().updateMetric(metric, json("{\"unit\":\"ml\",\"goal\":3000}"));
        assertEquals(3000.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        assertEquals(500.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        String precise = database().createMetricEntry(json("{\"value\":1234567890123,\"recorded_at\":\"2026-09-26T12:00:00Z\"}").put("metric_id", metric)).getString("id");
        database().updateMetric(metric, json("{\"unit\":\"ML\"}"));
        assertEquals("Changing only a unit's spelling preserves logged precision", 1234567890123.0, row(workspace().getJSONArray("metricEntries"), precise).getDouble("value"), 0);
        helper.close();
        helper = null;
        assertEquals(3000.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        assertEquals(500.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        database().updateMetric(metric, json("{\"goal\":1234567890123}"));
        database().updateMetric(metric, json("{\"unit\":\"ml\"}"));
        assertEquals("Changing only a unit's spelling preserves goal precision", 1234567890123.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0);
    }

    public void testIntervalUnitChangeUsesEndpointsInsteadOfStaleValues() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Sleep\",\"type\":\"time_interval\",\"unit\":\"hours\",\"goal\":8,\"aggregation\":\"average\"}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":0,\"recorded_at\":\"2026-09-25T22:00:00Z\",\"end_at\":\"2026-09-26T06:30:00Z\"}").put("metric_id", metric)).getString("id");
        database().getWritableDatabase().execSQL("UPDATE metric_entries SET value = 999 WHERE id = ?", new Object[]{entry});
        database().updateMetric(metric, json("{\"unit\":\"m\"}"));
        assertEquals(480.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        JSONObject saved = row(workspace().getJSONArray("metricEntries"), entry);
        assertEquals(510.0, saved.getDouble("value"), 0.000001);
        assertEquals("2026-09-25T22:00:00.000Z", saved.getString("recorded_at"));
        assertEquals("2026-09-26T06:30:00.000Z", saved.getString("end_at"));
    }

    public void testAggregationChangesResetOnlyOmittedGoals() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        database().createMetricEntry(json("{\"value\":500,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", metric));
        database().updateMetric(metric, json("{\"aggregation\":\"count\"}"));
        assertTrue(row(workspace().getJSONArray("metrics"), metric).isNull("goal"));
        database().updateMetric(metric, json("{\"goal\":2}"));
        database().updateMetric(metric, json("{\"unit\":\"l\"}"));
        assertEquals("An entry-count goal is independent of the raw unit", 2.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        database().updateMetric(metric, json("{\"aggregation\":\"sum\",\"goal\":3}"));
        assertEquals(3.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        String empty = database().createMetric(json("{\"title\":\"New habit\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        database().updateMetric(empty, json("{\"type\":\"yes_no\",\"unit\":\"\",\"aggregation\":\"percentage\"}"));
        assertEquals(100.0, row(workspace().getJSONArray("metrics"), empty).getDouble("goal"), 0.000001);
    }

    public void testUnsafeMetricChangesLeaveConfigurationAndHistoryIntact() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":500,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", metric)).getString("id");
        for (String patch : new String[]{"{\"unit\":\"questions\",\"goal\":50}", "{\"type\":\"count\",\"goal\":50}"}) {
            try {
                database().updateMetric(metric, json(patch));
                fail("Logged values cannot be reinterpreted as another measurement");
            }
            catch (Exception expected) { assertNotNull(expected.getMessage()); }
            JSONObject saved = row(workspace().getJSONArray("metrics"), metric);
            assertEquals("quantity", saved.getString("type"));
            assertEquals("ml", saved.getString("unit"));
            assertEquals(2000.0, saved.getDouble("goal"), 0.000001);
            assertEquals(500.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        }
        String count = database().createMetric(json("{\"title\":\"Whole centimetres\",\"type\":\"count\",\"unit\":\"cm\",\"goal\":100}")).getString("id");
        String counted = database().createMetricEntry(json("{\"value\":25,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", count)).getString("id");
        try {
            database().updateMetric(count, json("{\"unit\":\"m\"}"));
            fail("A count conversion cannot produce a fractional count");
        }
        catch (Exception expected) { assertNotNull(expected.getMessage()); }
        assertEquals("cm", row(workspace().getJSONArray("metrics"), count).getString("unit"));
        assertEquals(100.0, row(workspace().getJSONArray("metrics"), count).getDouble("goal"), 0.000001);
        assertEquals(25.0, row(workspace().getJSONArray("metricEntries"), counted).getDouble("value"), 0.000001);
    }

    public void testProposalUnitChangesApplyOnceAndRollBackWithLaterFailures() throws Exception {
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":500,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", metric)).getString("id");
        JSONArray actions = new JSONArray()
            .put(new JSONObject().put("type", "metric_update").put("id", metric).put("unit", "l"))
            .put(json("{\"type\":\"metric_entry\",\"value\":0.25,\"recorded_at\":\"2026-09-26T12:00:00Z\"}").put("metric_id", metric));
        String message = database().saveMessage("assistant", "Convert water units", actions.toString());
        assertEquals(2, database().applyProposal(message).getInt("count"));
        assertEquals(2.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        assertEquals(0.5, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        assertTrue(database().applyProposal(message).getBoolean("alreadyApplied"));
        assertEquals(0.5, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        JSONArray invalid = new JSONArray()
            .put(new JSONObject().put("type", "metric_update").put("id", metric).put("unit", "ml"))
            .put(json("{\"type\":\"metric_entry\",\"metric_id\":\"missing-fixture-metric\",\"value\":1,\"recorded_at\":\"2026-09-26T12:00:00Z\"}"));
        String failed = database().saveMessage("assistant", "Invalid later action", invalid.toString());
        try {
            database().applyProposal(failed);
            fail("A later failed action must undo unit conversion too");
        }
        catch (Exception expected) { assertNotNull(expected.getMessage()); }
        assertEquals("l", row(workspace().getJSONArray("metrics"), metric).getString("unit"));
        assertEquals(2.0, row(workspace().getJSONArray("metrics"), metric).getDouble("goal"), 0.000001);
        assertEquals(0.5, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.000001);
        assertFalse(row(workspace().getJSONArray("messages"), failed).getBoolean("applied"));
    }

    public void testMemoryCrudAndMetadataCatalog() throws Exception {
        String memory = database().createMemory(json("{\"title\":\"Study preferences\",\"filename\":\"memory.md\",\"summary\":\"Study context\",\"content\":\"# Preferences\\nStudy in the morning.\"}")).getString("id");
        JSONObject catalog = row(database().getAiContext().getJSONArray("memoryCatalog"), memory);
        assertEquals("memory.md", catalog.getString("filename"));
        assertEquals("Study context", catalog.getString("summary"));
        assertFalse("The catalog should contain metadata only", catalog.has("content"));
        assertTrue(database().getMemory(memory).getString("content").contains("morning"));
        database().updateMemory(memory, json("{\"title\":\"Updated preferences\",\"content\":\"# Preferences\\nStudy in the evening.\"}"));
        JSONObject saved = database().getMemory(memory);
        assertEquals("Updated preferences", saved.getString("title"));
        assertEquals("memory.md", saved.getString("filename"));
        assertTrue(saved.getString("content").contains("evening"));
        database().deleteMemory(memory);
        assertEquals(0, workspace().getJSONArray("memories").length());
    }

    public void testProposalUpdatesDeletesCreatesAndAppliesOnce() throws Exception {
        String keep = database().createTask(json("{\"title\":\"Revise chemistry\"}")).getString("id");
        String remove = database().createTask(json("{\"title\":\"Duplicate task\"}")).getString("id");
        JSONArray actions = new JSONArray()
            .put(new JSONObject().put("type", "task_update").put("id", keep).put("title", "Chemistry revised").put("done", true))
            .put(new JSONObject().put("type", "task_delete").put("id", remove))
            .put(json("{\"type\":\"metric\",\"metric_type\":\"count\",\"title\":\"Questions solved\",\"unit\":\"questions\",\"goal\":50}"))
            .put(json("{\"type\":\"metric_entry\",\"metric_ref\":2,\"value\":20,\"recorded_at\":\"2026-09-26T10:00:00Z\"}"))
            .put(json("{\"type\":\"memory\",\"title\":\"Exam plan\",\"filename\":\"exam.md\",\"content\":\"Review chemistry this week.\"}"));
        String message = database().saveMessage("assistant", "Prepared changes", actions.toString());
        assertEquals(5, database().applyProposal(message).getInt("count"));
        JSONObject data = workspace();
        assertEquals(1, data.getJSONArray("tasks").length());
        JSONObject task = row(data.getJSONArray("tasks"), keep);
        assertEquals("Chemistry revised", task.getString("title"));
        assertTrue(task.getBoolean("done"));
        assertFalse(task.isNull("completed_at"));
        assertEquals(1, data.getJSONArray("metrics").length());
        assertEquals("count", data.getJSONArray("metrics").getJSONObject(0).getString("type"));
        assertEquals(20.0, data.getJSONArray("metricEntries").getJSONObject(0).getDouble("value"), 0.001);
        assertEquals(1, data.getJSONArray("memories").length());
        assertTrue(database().applyProposal(message).getBoolean("alreadyApplied"));
        assertEquals(1, workspace().getJSONArray("metrics").length());
        assertEquals(1, workspace().getJSONArray("metricEntries").length());
    }

    public void testFailedProposalRollsBackEarlierChanges() throws Exception {
        String task = database().createTask(json("{\"title\":\"Original title\"}")).getString("id");
        JSONArray actions = new JSONArray()
            .put(new JSONObject().put("type", "task_update").put("id", task).put("title", "Should roll back"))
            .put(json("{\"type\":\"metric_entry\",\"metric_id\":\"missing-fixture-metric\",\"value\":5}"));
        String message = database().saveMessage("assistant", "Invalid plan fixture", actions.toString());
        try {
            database().applyProposal(message);
            fail("Applying a missing metric reference should fail");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        assertEquals("Original title", row(workspace().getJSONArray("tasks"), task).getString("title"));
        assertFalse(row(workspace().getJSONArray("messages"), message).getBoolean("applied"));
        assertEquals(0, workspace().getJSONArray("metricEntries").length());
    }

    public void testInvalidGoalsValuesAndDuplicateMemoryNamesAreRejected() throws Exception {
        for (Object goal : new Object[]{0, -1, "20"}) {
            try {
                database().createMetric(new JSONObject().put("title", "Invalid fixture").put("goal", goal));
                fail("Goals must be positive numbers");
            } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        }
        assertEquals(0, workspace().getJSONArray("metrics").length());
        String metric = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\"}")).getString("id");
        try {
            database().createMetricEntry(new JSONObject().put("metric_id", metric).put("value", "500"));
            fail("Numeric strings should not silently become logged values");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        try {
            database().createMetric(json("{\"title\":\"Sleep\",\"type\":\"time_interval\",\"unit\":\"bananas\"}"));
            fail("Time intervals must use a duration unit");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        String original = database().createMemory(json("{\"title\":\"Original\",\"filename\":\"memory.md\",\"content\":\"Keep this\"}")).getString("id");
        try {
            database().createMemory(json("{\"title\":\"Duplicate\",\"filename\":\"memory.md\",\"content\":\"Different\"}"));
            fail("A duplicate memory filename must not overwrite or duplicate the file");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        String second = database().createMemory(json("{\"title\":\"Second\",\"filename\":\"other.md\",\"content\":\"Other\"}")).getString("id");
        try {
            database().updateMemory(second, json("{\"filename\":\"memory.md\"}"));
            fail("Renaming to an existing memory filename must fail");
        } catch (Exception expected) { assertNotNull(expected.getMessage()); }
        assertEquals("Keep this", database().getMemory(original).getString("content"));
        assertEquals("other.md", database().getMemory(second).getString("filename"));
        assertEquals(2, workspace().getJSONArray("memories").length());
    }

    public void testMalformedAssistantActionsAreRejectedBeforeTheyAreSaved() throws Exception {
        String[] malformed = {
            "null",
            "{\"title\":\"Missing tool name\"}",
            "{\"type\":\"unknown_tool\",\"title\":\"Wrong tool\"}",
            "{\"type\":\"task\",\"unknown_wrapper\":{\"title\":\"Wrapped tool\"}}",
            "{\"type\":\"task\",\"title\":{\"text\":\"Object title\"}}",
            "{\"type\":\"task\",\"title\":\"Broken date\",\"due_at\":\"tomorrow\"}",
            "{\"type\":\"task\",\"title\":\"Broken date\",\"due_at\":\"2026-02-30T12:00:00Z\"}",
            "{\"type\":\"task_update\",\"id\":\"test\",\"done\":\"yes\"}",
            "{\"type\":\"task_update\",\"id\":\"test\"}",
            "{\"type\":\"profile\"}",
            "{\"type\":\"profile\",\"timezone\":\"Asia/Imaginary\"}",
            "{\"type\":\"metric\",\"title\":\"Bad tags\",\"tags\":[\"home\"]}",
            "{\"type\":\"metric\",\"title\":\"Bad interval\",\"metric_type\":\"time_interval\",\"unit\":\"ml\"}",
            "{\"type\":\"metric_entry\",\"metric_ref\":0,\"value\":5,\"recorded_at\":\"2026-09-26T10:00:00Z\"}",
            "{\"type\":\"memory\",\"title\":\"Memory\",\"filename\":\"memory.md\",\"content\":[\"wrong\"]}"
        };
        for (String value : malformed) {
            try {
                database().saveConversation("Please use a tool", "Prepared changes", new JSONArray("[" + value + "]"));
                fail("Must reject malformed AI action: " + value);
            } catch (Exception expected) {
                assertEquals(AssistantValidation.INVALID_PLAN, expected.getMessage());
            }
            assertEquals("A failed reply must not poison the next startup", 0, workspace().getJSONArray("messages").length());
        }
        for (String value : new String[]{
            "{\"reply\":{\"text\":\"Wrong reply\"},\"actions\":[]}",
            "{\"reply\":\"\",\"actions\":[]}",
            "{\"reply\":\"Wrong recall\",\"actions\":[],\"recall\":[{}]}"
        }) {
            try {
                AssistantValidation.result(json(value));
                fail("Must reject an invalid result envelope");
            }
            catch (Exception expected) { assertEquals(AssistantValidation.INVALID_PLAN, expected.getMessage()); }
        }
    }

    public void testNormalAssistantActionsAcceptNullableOptionalFields() throws Exception {
        JSONArray actions = new JSONArray()
            .put(json("{\"type\":\"task\",\"title\":\"Read\",\"due_at\":null,\"notes\":null,\"tag\":null}"))
            .put(json("{\"type\":\"journal\",\"body\":\"Original journal text\",\"summary\":null}"))
            .put(json("{\"type\":\"profile\",\"role\":\"Student\",\"timezone\":\"Asia/Kolkata\"}"))
            .put(json("{\"type\":\"metric\",\"title\":\"Water\",\"metric_type\":\"quantity\",\"unit\":\"ml\",\"goal\":null,\"notes\":null,\"tags\":null}"))
            .put(json("{\"type\":\"metric_entry\",\"metric_id\":null,\"metric_ref\":3,\"value\":250,\"recorded_at\":\"2026-09-26T10:00:00+05:30\",\"end_at\":null,\"notes\":null}"))
            .put(json("{\"type\":\"memory\",\"title\":\"Preferences\",\"filename\":\"memory.md\",\"content\":\"# Remember\\nStudy early.\",\"summary\":null}"));
        JSONObject reply = AssistantValidation.result(new JSONObject().put("reply", "Please review these changes.").put("actions", actions).put("recall", JSONObject.NULL));
        String message = database().saveConversation("Make these changes", reply.getString("reply"), reply.getJSONArray("actions")).getString("id");
        JSONObject before = workspace();
        assertEquals(2, before.getJSONArray("messages").length());
        assertEquals("", row(before.getJSONArray("messages"), message).getJSONArray("proposal").getJSONObject(0).getString("notes"));
        assertEquals(6, database().applyProposal(message).getInt("count"));
        JSONObject after = workspace();
        assertEquals(1, after.getJSONArray("tasks").length());
        assertEquals(1, after.getJSONArray("journal").length());
        assertEquals(1, after.getJSONArray("metrics").length());
        assertEquals(1, after.getJSONArray("metricEntries").length());
        assertEquals(1, after.getJSONArray("memories").length());
        assertEquals("Asia/Kolkata", after.getJSONObject("profile").getString("timezone"));
        assertEquals("2026-09-26T04:30:00.000Z", after.getJSONArray("metricEntries").getJSONObject(0).getString("recorded_at"));
    }

    public void testCorruptSavedPlansDoNotBreakWorkspaceOrEraseUserData() throws Exception {
        String task = database().createTask(json("{\"title\":\"Keep this task\"}")).getString("id");
        database().createMetric(json("{\"title\":\"Keep this metric\",\"type\":\"quantity\"}"));
        database().createMemory(json("{\"title\":\"Keep this memory\",\"filename\":\"memory.md\",\"content\":\"Keep my data\"}"));
        String[] proposals = {"[{broken", "[{\"task\":{\"title\":\"Wrapped\"}}]", "[{\"type\":\"task\",\"title\":\"Bad date\",\"due_at\":\"tomorrow\"}]", "{\"other\":[]}"};
        for (String proposal : proposals) {
            String id = database().saveMessage("assistant", "Keep this conversation", proposal);
            JSONObject data = workspace();
            JSONObject message = row(data.getJSONArray("messages"), id);
            assertTrue(message.isNull("proposal"));
            assertEquals(AssistantValidation.UNAVAILABLE_PLAN, message.getString("proposal_error"));
            assertEquals("Keep this conversation", message.getString("content"));
            assertEquals(1, data.getJSONArray("tasks").length());
            assertEquals("Keep this task", row(data.getJSONArray("tasks"), task).getString("title"));
            assertEquals(1, data.getJSONArray("metrics").length());
            assertEquals(1, data.getJSONArray("memories").length());
            assertTrue(data.has("metricEntries"));
            assertTrue(data.has("aiConfigured"));
            try {
                database().applyProposal(id);
                fail("A corrupt saved plan cannot be applied");
            }
            catch (Exception expected) { assertEquals(AssistantValidation.UNAVAILABLE_PLAN, expected.getMessage()); }
        }
        String valid = database().saveConversation("Try again", "A valid plan", new JSONArray().put(json("{\"type\":\"task\",\"title\":\"Valid after old corruption\"}"))).getString("id");
        assertEquals(1, database().applyProposal(valid).getInt("count"));
        assertEquals(2, workspace().getJSONArray("tasks").length());
        helper.close();
        helper = null;
        assertEquals("Restart must recover without clearing data", 6, workspace().getJSONArray("messages").length());
        assertEquals(2, workspace().getJSONArray("tasks").length());
        assertEquals(1, workspace().getJSONArray("memories").length());
    }

    public void testMixedMalformedProposalIsRejectedAsAWhole() throws Exception {
        JSONArray actions = new JSONArray()
            .put(json("{\"type\":\"task\",\"title\":\"Never apply a partial plan\"}"))
            .put(json("{\"type\":\"task\",\"title\":\"Malformed\",\"due_at\":\"tomorrow\"}"));
        String id = database().saveMessage("assistant", "Old invalid proposal", actions.toString());
        assertTrue(row(workspace().getJSONArray("messages"), id).isNull("proposal"));
        try {
            database().applyProposal(id);
            fail("All proposed actions must validate before applying");
        }
        catch (Exception expected) { assertEquals(AssistantValidation.UNAVAILABLE_PLAN, expected.getMessage()); }
        assertEquals(0, workspace().getJSONArray("tasks").length());
    }

    public void testInvalidTimezoneCannotBeSavedAndHistoricalValueRecovers() throws Exception {
        String original = workspace().getJSONObject("profile").getString("timezone");
        try {
            database().updateProfile(json("{\"timezone\":\"Asia/NotReal\"}"));
            fail("Invalid timezones must fail");
        }
        catch (Exception expected) { assertEquals("Choose a valid timezone.", expected.getMessage()); }
        assertEquals(original, workspace().getJSONObject("profile").getString("timezone"));
        database().getWritableDatabase().execSQL("UPDATE users SET timezone = 'Asia/NotReal' WHERE id = ?", new Object[]{DatabaseHelper.DEFAULT_USER_ID});
        assertEquals(java.util.TimeZone.getDefault().getID(), workspace().getJSONObject("profile").getString("timezone"));
        assertTrue(workspace().has("messages"));
    }

    public void testGeminiUsesCompatibleJsonModeWithLocalValidation() throws Exception {
        JSONObject config = AndroidBridge.generationConfig();
        assertEquals("application/json", config.getString("responseMimeType"));
        assertFalse(config.has("responseJsonSchema"));
        assertFalse(config.has("responseSchema"));
        assertEquals(12000, config.getInt("maxOutputTokens"));
        assertEquals(120000, AndroidBridge.AI_STALL_TIMEOUT_MS);
        assertEquals(300000, AndroidBridge.AI_STREAM_CEILING_MS);
        try {
            AssistantValidation.result(json("{\"reply\":\"Bad plan\",\"actions\":[{\"title\":\"No type\"}]}"));
            fail("Compatible JSON mode must still validate every tool before saving");
        } catch (Exception expected) { assertEquals(AssistantValidation.INVALID_PLAN, expected.getMessage()); }
    }

    public void testGeminiRequestFailuresDoNotBlameAValidKey() {
        String invalidArgument = "{\"error\":{\"status\":\"INVALID_ARGUMENT\",\"message\":\"Request contains an invalid argument.\"}}";
        String request = GeminiFailure.parse(400, invalidArgument, "fixture-secret").message;
        assertTrue(request.contains("HTTP 400 (INVALID_ARGUMENT)"));
        assertTrue(request.contains("Request contains an invalid argument."));
        assertFalse(request.contains("Settings"));
        assertFalse(request.contains("key"));
        assertTrue(GeminiFailure.parse(400, "{\"error\":{\"message\":\"Response schema is too complex\"}}", "").message.contains("Response schema is too complex"));
        assertTrue(GeminiFailure.parse(403, "{}", "").message.contains("HTTP 403"));
        assertTrue(GeminiFailure.parse(429, "{}", "").message.contains("HTTP 429"));
        assertTrue(GeminiFailure.parse(503, "not JSON", "").message.contains("HTTP 503: not JSON"));
    }

    public void testGeminiAuthenticationFailuresAreSpecificAndSecretsAreRedacted() {
        String response = "{\"error\":{\"message\":\"API key not valid: fixture-secret\",\"details\":[{\"reason\":\"API_KEY_INVALID\"}]}}";
        String message = GeminiFailure.parse(400, response, "fixture-secret").message;
        assertTrue(message.contains("HTTP 400"));
        assertTrue(message.contains("API key not valid"));
        assertFalse(message.contains("fixture-secret"));
        assertTrue(message.contains("[redacted]"));
        assertEquals("HTTP 401: {}", GeminiFailure.parse(401, "{}", "").message);
    }

    public void testCompletedTaskReplyDoesNotWaitForSocketClose() throws Exception {
        JSONObject result = json("{\"reply\":\"Ready\",\"actions\":[{\"type\":\"task\",\"title\":\"Buy apples\"}]}");
        String packet = new JSONObject().put("candidates", new JSONArray().put(new JSONObject()
            .put("finishReason", "STOP").put("content", new JSONObject().put("parts", new JSONArray()
            .put(new JSONObject().put("text", result.toString())))))).toString();
        java.io.BufferedReader heldOpen = new java.io.BufferedReader(new java.io.StringReader("")) {
            int lines;
            @Override public String readLine() throws java.io.IOException {
                if (lines++ == 0) return "data: " + packet;
                if (lines == 2) return "";
                throw new java.net.SocketTimeoutException("The server kept its connection open after STOP");
            }
        };
        JSONObject reply = AndroidBridge.readGeminiReply(heldOpen, text -> {});
        assertEquals("Buy apples", reply.getJSONArray("actions").getJSONObject(0).getString("title"));
    }

    public void testBufferedMemoryReplyForwardsProgressWithoutMixingJson() throws Exception {
        int[] updates = {0, 0};
        AndroidBridge.ChunkListener listener = AndroidBridge.bufferedListener(new AndroidBridge.ChunkListener() {
            public void accept(String text) { updates[0]++; }
            public void progress() { updates[1]++; }
        });
        listener.accept("private intermediate reply");
        listener.progress();
        assertEquals(0, updates[0]);
        assertEquals(1, updates[1]);
    }

    public void testIncompleteTaskStreamCannotBecomeAnAppliedPlan() throws Exception {
        String partial = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"reply\\\":\\\"Ready\\\",\\\"actions\\\":[]}\"}]}}]}\n\n";
        try {
            AndroidBridge.readGeminiReply(new java.io.BufferedReader(new java.io.StringReader(partial)), text -> {});
            fail("A terminal event is required before a plan can be saved");
        } catch (Exception expected) { assertTrue(expected.getMessage().contains("interrupted")); }
    }

    public void testVersionTwoToThreeUpgradeSafety() throws Exception {
        try (SQLiteDatabase v2 = SQLiteDatabase.openOrCreateDatabase(fixtureFile, null)) {
            v2.execSQL("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '', goals TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', onboarded INTEGER NOT NULL DEFAULT 1, gemini_key TEXT, created_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE tasks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'task', priority TEXT NOT NULL DEFAULT 'normal', due_at TEXT, done INTEGER NOT NULL DEFAULT 0, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE journal (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, body TEXT NOT NULL, summary TEXT, created_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, proposal TEXT, applied INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE trackers (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, due_at TEXT, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE metrics (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'quantity', unit TEXT NOT NULL DEFAULT '', goal REAL, frequency TEXT NOT NULL DEFAULT 'daily', aggregation TEXT NOT NULL DEFAULT 'sum', category TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE memories (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, filename TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v2.execSQL("CREATE TABLE metric_entries (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, metric_id TEXT NOT NULL, value REAL NOT NULL, recorded_at TEXT NOT NULL, end_at TEXT, notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '')");
            v2.execSQL("CREATE INDEX metric_entries_metric_date ON metric_entries(metric_id, recorded_at)");

            v2.execSQL("INSERT INTO users (id,name,created_at) VALUES ('default_user','V2 fixture','2026-09-25T08:00:00.000Z')");
            v2.execSQL("INSERT INTO memories (id,user_id,filename,title,summary,content,created_at,updated_at) VALUES ('mem-oldest','default_user','notes.md','Oldest','Old summary','Old body','2026-09-25T08:00:00.000Z','2026-09-25T08:00:00.000Z')");
            v2.execSQL("INSERT INTO memories (id,user_id,filename,title,summary,content,created_at,updated_at) VALUES ('mem-newest','default_user','notes.md','Newest','New summary','New body','2026-09-25T09:00:00.000Z','2026-09-25T10:00:00.000Z')");
            v2.execSQL("INSERT INTO memories (id,user_id,filename,title,summary,content,created_at,updated_at) VALUES ('mem-taken','default_user','notes-2.md','Existing suffix','Taken','Taken body','2026-09-25T09:30:00.000Z','2026-09-25T09:30:00.000Z')");

            v2.execSQL("INSERT INTO metrics (id,user_id,title,type,unit,goal,frequency,aggregation,created_at,updated_at) VALUES ('valid-metric','default_user','Water','quantity','ml',2000,'daily','sum','2026-09-25T08:00:00.000Z','2026-09-25T08:00:00.000Z')");
            v2.execSQL("INSERT INTO metric_entries (id,user_id,metric_id,value,recorded_at,notes,tags) VALUES ('valid-entry','default_user','valid-metric',500,'2026-09-26T08:00:00.000Z','Good','')");
            v2.execSQL("INSERT INTO metric_entries (id,user_id,metric_id,value,recorded_at,notes,tags) VALUES ('orphan-entry','default_user','missing-metric',999,'2026-09-26T09:00:00.000Z','Orphan','')");
            v2.setVersion(2);
        }

        JSONObject data = workspace();
        assertEquals(DatabaseHelper.DATABASE_VERSION, database().getReadableDatabase().getVersion());

        JSONArray memories = data.getJSONArray("memories");
        assertEquals(3, memories.length());
        assertEquals("notes.md", row(memories, "mem-newest").getString("filename"));
        assertEquals("notes-2.md", row(memories, "mem-taken").getString("filename"));
        assertEquals("notes-3.md", row(memories, "mem-oldest").getString("filename"));
        assertEquals("Old body", database().getMemory("mem-oldest").getString("content"));
        assertEquals("New body", database().getMemory("mem-newest").getString("content"));

        try {
            database().getWritableDatabase().execSQL(
                "INSERT INTO memories (id,user_id,filename,title,summary,content,created_at,updated_at) " +
                "VALUES ('mem-dup-sql','default_user','notes.md','Dup','Sum','Body','2026-09-26T00:00:00.000Z','2026-09-26T00:00:00.000Z')");
            fail("UNIQUE index must reject duplicate (user_id, filename) at DB level");
        } catch (SQLException expected) {
            assertNotNull(expected.getMessage());
        }

        assertEquals(1, data.getJSONArray("metrics").length());
        assertEquals("Water", row(data.getJSONArray("metrics"), "valid-metric").getString("title"));
        JSONArray entries = data.getJSONArray("metricEntries");
        assertEquals(1, entries.length());
        assertEquals(500.0, row(entries, "valid-entry").getDouble("value"), 0.001);

        try {
            database().getWritableDatabase().execSQL(
                "INSERT INTO metric_entries (id,user_id,metric_id,value,recorded_at) " +
                "VALUES ('orphan-sql','default_user','missing-metric',10,'2026-09-26T10:00:00.000Z')");
            fail("FOREIGN KEY constraint must reject orphaned metric_entries");
        } catch (SQLException expected) {
            assertNotNull(expected.getMessage());
        }

        database().getWritableDatabase().delete("metrics", "id = ?", new String[]{"valid-metric"});
        assertEquals("ON DELETE CASCADE must remove child entries when parent metric is deleted",
            0, workspace().getJSONArray("metricEntries").length());

        String metric2 = database().createMetric(json("{\"title\":\"Steps\",\"type\":\"count\",\"unit\":\"steps\"}")).getString("id");
        database().createMetricEntry(json("{\"value\":1000,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", metric2));
        database().deleteMetric(metric2);
        assertEquals(0, workspace().getJSONArray("metrics").length());
        assertEquals(0, workspace().getJSONArray("metricEntries").length());
    }

    public void testRationalUnitConversionPrecision() throws Exception {
        String count = database().createMetric(json("{\"title\":\"Distance\",\"type\":\"count\",\"unit\":\"cm\",\"goal\":500000}")).getString("id");
        String entry = database().createMetricEntry(json("{\"value\":300000,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", count)).getString("id");
        database().updateMetric(count, json("{\"unit\":\"km\"}"));

        JSONObject metric = row(workspace().getJSONArray("metrics"), count);
        assertEquals("km", metric.getString("unit"));
        assertEquals(5.0, metric.getDouble("goal"), 0.0);
        assertEquals(3.0, row(workspace().getJSONArray("metricEntries"), entry).getDouble("value"), 0.0);

        String nonWhole = database().createMetric(json("{\"title\":\"Partial distance\",\"type\":\"count\",\"unit\":\"cm\"}")).getString("id");
        database().createMetricEntry(json("{\"value\":250000,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", nonWhole));
        try {
            database().updateMetric(nonWhole, json("{\"unit\":\"km\"}"));
            fail("Non-integer count conversions must still be rejected");
        } catch (Exception expected) {
            assertTrue(expected.getMessage().contains("whole numbers"));
        }
        assertEquals("cm", row(workspace().getJSONArray("metrics"), nonWhole).getString("unit"));
    }

    public void testJournalValidationAndSummaryReset() throws Exception {
        for (String invalid : new String[]{"{}", "{\"body\":\"\"}", "{\"body\":\"   \\n\\t  \"}", "{\"body\":123}"}) {
            try {
                database().createJournal(json(invalid));
                fail("Must reject invalid journal body: " + invalid);
            } catch (Exception expected) {
                assertNotNull(expected.getMessage());
            }
        }
        StringBuilder tooLong = new StringBuilder();
        for (int i = 0; i < 12001; i++) tooLong.append('a');
        try {
            database().createJournal(new JSONObject().put("body", tooLong.toString()));
            fail("Must reject journal body exceeding 12,000 characters");
        } catch (Exception expected) {
            assertTrue(expected.getMessage().contains("12000"));
        }
        assertEquals(0, workspace().getJSONArray("journal").length());

        String id = database().createJournal(json("{\"body\":\"First entry\",\"summary\":\"First summary\"}")).getString("id");
        JSONObject created = row(workspace().getJSONArray("journal"), id);
        assertEquals("First entry", created.getString("body"));
        assertEquals("First summary", created.getString("summary"));

        database().updateJournal(id, json("{\"body\":\"Edited entry\"}"));
        JSONObject afterBodyEdit = row(workspace().getJSONArray("journal"), id);
        assertEquals("Edited entry", afterBodyEdit.getString("body"));
        assertEquals("Omitting summary must preserve existing summary", "First summary", afterBodyEdit.getString("summary"));

        database().updateJournal(id, json("{\"summary\":\"\"}"));
        JSONObject afterClearSummary = row(workspace().getJSONArray("journal"), id);
        assertTrue("Passing empty summary must clear summary", afterClearSummary.isNull("summary"));

        database().updateJournal(id, json("{\"body\":\"Second edit\",\"summary\":\"Fresh summary\"}"));
        JSONObject afterExplicitSummary = row(workspace().getJSONArray("journal"), id);
        assertEquals("Second edit", afterExplicitSummary.getString("body"));
        assertEquals("Fresh summary", afterExplicitSummary.getString("summary"));

        try {
            database().updateJournal(id, json("{\"body\":\"   \"}"));
            fail("updateJournal must reject whitespace-only body");
        } catch (Exception expected) {
            assertNotNull(expected.getMessage());
        }
        assertEquals("Second edit", row(workspace().getJSONArray("journal"), id).getString("body"));
    }

    public void testSaveConversationFutureSentAtKeepsChatOrder() throws Exception {
        String futureSentAt = "2099-01-01T00:00:00.000Z";
        JSONObject saved = database().saveConversation("Future question", "Calm answer", new JSONArray(), futureSentAt);
        String userId = saved.getString("userId");
        String assistantId = saved.getString("id");

        JSONArray messages = workspace().getJSONArray("messages");
        assertEquals(2, messages.length());
        JSONObject first = messages.getJSONObject(0);
        JSONObject second = messages.getJSONObject(1);
        assertEquals(userId, first.getString("id"));
        assertEquals("user", first.getString("role"));
        assertEquals(assistantId, second.getString("id"));
        assertEquals("assistant", second.getString("role"));
        assertTrue("Assistant created_at must be strictly after user created_at",
                second.getString("created_at").compareTo(first.getString("created_at")) > 0);

        JSONArray history = database().getAiContext().getJSONArray("history");
        assertEquals(2, history.length());
        assertEquals("user", history.getJSONObject(0).getString("role"));
        assertEquals("assistant", history.getJSONObject(1).getString("role"));
    }

    public void testWorkspaceMemoriesMetadataOnlyAndErrorPropagation() throws Exception {
        String memoryId = database().createMemory(json(
                "{\"title\":\"Private notes\",\"filename\":\"private.md\",\"summary\":\"Short summary\",\"content\":\"# Secret Body\\nFull markdown content.\"}")).getString("id");

        JSONObject data = workspace();
        assertFalse(data.has("error"));
        JSONArray memories = data.getJSONArray("memories");
        assertEquals(1, memories.length());
        JSONObject meta = row(memories, memoryId);
        assertEquals("private.md", meta.getString("filename"));
        assertEquals("Short summary", meta.getString("summary"));
        assertFalse("getWorkspaceData must return metadata without content", meta.has("content"));

        JSONObject full = database().getMemory(memoryId);
        assertEquals("# Secret Body\nFull markdown content.", full.getString("content"));

        database().getWritableDatabase().execSQL("DROP TABLE tasks");
        JSONObject broken = workspace();
        assertTrue(broken.has("error"));
        assertFalse(broken.getString("error").isEmpty());
        assertFalse("Failed workspace load must never return partial profile", broken.has("profile"));
        assertFalse("Failed workspace load must never return partial memories", broken.has("memories"));
        assertFalse("Failed workspace load must never return partial tasks", broken.has("tasks"));
    }

    public void testBridgeKeystoreMigrationValidationLocalTimeAndRoutes() throws Exception {
        SharedPreferences prefs = isolatedContext.getSharedPreferences("second_brain_prefs", Context.MODE_PRIVATE);
        String rawKey = "AIzaSy" + "TestLegacyMigrationKey" + "1234567890";
        prefs.edit().putString("gemini_api_key", "  " + rawKey + "  ").commit();

        database().updateProfile(json("{\"timezone\":\"Asia/Kolkata\"}"));
        String metricId = database().createMetric(json("{\"title\":\"Water\",\"type\":\"quantity\",\"unit\":\"ml\",\"goal\":2000}")).getString("id");
        String entryId = database().createMetricEntry(json("{\"value\":350,\"recorded_at\":\"2026-09-26T10:00:00Z\"}").put("metric_id", metricId)).getString("id");
        String memoryId = database().createMemory(json("{\"title\":\"Notes\",\"filename\":\"notes.md\",\"summary\":\"Brief summary\",\"content\":\"# Full content\\nLine two.\"}")).getString("id");

        AndroidBridge bridge = new AndroidBridge(isolatedContext, database(), null);
        try {
            JSONObject ws = json(bridge.handleApi("workspace", "GET", ""));
            assertTrue(ws.getBoolean("aiConfigured"));
            assertFalse("Plaintext gemini_api_key must be removed after Keystore migration", prefs.contains("gemini_api_key"));
            String encrypted = prefs.getString("gemini_api_key_enc", "");
            assertFalse("Encrypted key must be stored in gemini_api_key_enc", encrypted.isEmpty());
            assertTrue(encrypted.contains("."));
            assertFalse(encrypted.contains(rawKey));
            assertTrue(json(bridge.handleApi("workspace", "GET", "")).getBoolean("aiConfigured"));

            JSONArray memList = new JSONArray(bridge.handleApi("memories", "GET", ""));
            assertEquals(1, memList.length());
            JSONObject memMeta = row(memList, memoryId);
            assertEquals("notes.md", memMeta.getString("filename"));
            assertEquals("Brief summary", memMeta.getString("summary"));
            assertFalse("GET memories must return metadata without content", memMeta.has("content"));

            JSONObject memFull = json(bridge.handleApi("memories/" + memoryId, "GET", ""));
            assertEquals("# Full content\nLine two.", memFull.getString("content"));

            JSONArray metricsList = new JSONArray(bridge.handleApi("metrics", "GET", ""));
            assertEquals(1, metricsList.length());
            assertEquals("Water", row(metricsList, metricId).getString("title"));

            JSONArray entryList = new JSONArray(bridge.handleApi("metric-entries", "GET", ""));
            assertEquals(1, entryList.length());
            assertEquals(350.0, row(entryList, entryId).getDouble("value"), 0.001);

            JSONObject disconnected = json(bridge.handleApi("settings/gemini", "DELETE", ""));
            assertTrue(disconnected.getBoolean("ok"));
            assertFalse(disconnected.getBoolean("connected"));
            assertFalse(prefs.contains("gemini_api_key_enc"));
            assertFalse(prefs.contains("gemini_api_key"));
            assertFalse(json(bridge.handleApi("workspace", "GET", "")).getBoolean("aiConfigured"));

            StringBuilder overlong = new StringBuilder();
            for (int i = 0; i < 257; i++) overlong.append('a');
            String[] invalidKeys = {
                "",
                "short-key",
                "AIzaSyInvalid Key With Spaces 12345",
                "AIzaSyNonAsciiKey\u00e91234567890",
                overlong.toString()
            };
            for (String method : new String[]{"PUT", "POST"}) {
                for (String badKey : invalidKeys) {
                    JSONObject rejected = json(bridge.handleApi("settings/gemini", method,
                        new JSONObject().put("key", badKey).toString()));
                    assertTrue("Invalid key must be rejected for " + method + ": " + badKey, rejected.has("error"));
                }
            }
            assertFalse(prefs.contains("gemini_api_key_enc"));
            assertFalse(prefs.contains("gemini_api_key"));

            JSONObject timeRes = json(bridge.handleApi("assistant", "POST",
                "{\"message\":\"/t\",\"sent_at\":\"2026-09-26T10:00:00Z\"}"));
            assertFalse(timeRes.toString(), timeRes.has("error"));
            assertTrue(timeRes.getString("reply").contains("(Asia/Kolkata"));
            assertTrue(timeRes.getString("reply").contains("+05:30)"));
            assertEquals(0, timeRes.getJSONArray("actions").length());

            String[] streamed = {""};
            JSONObject upperRes = bridge.assistant(
                json("{\"message\":\"/T\",\"sent_at\":\"2026-09-26T10:05:00Z\"}"),
                text -> streamed[0] += text);
            assertFalse(upperRes.has("error"));
            assertEquals(upperRes.getString("reply"), json(streamed[0]).getString("reply"));
            assertEquals(4, workspace().getJSONArray("messages").length());

            try {
                AssistantValidation.result(json("{\"reply\":\"Legacy\",\"actions\":[{\"type\":\"tracker\",\"title\":\"Check in\"}]}"));
                fail("Live assistant output must reject legacy tracker action");
            } catch (Exception expected) {
                assertEquals(AssistantValidation.INVALID_PLAN, expected.getMessage());
            }

            String legacyProposalMsgId = database().saveMessage("assistant", "Legacy tracker proposal",
                "[{\"type\":\"tracker\",\"title\":\"Weekly review\",\"due_at\":\"2026-10-01T10:00:00+05:30\"}]");
            JSONObject applyRes = json(bridge.handleApi("assistant/apply", "POST",
                new JSONObject().put("messageId", legacyProposalMsgId).toString()));
            assertTrue(applyRes.getBoolean("ok"));
            assertEquals(1, applyRes.getInt("count"));

            JSONArray tasks = workspace().getJSONArray("tasks");
            assertEquals(1, tasks.length());
            JSONObject migratedTask = tasks.getJSONObject(0);
            assertEquals("Weekly review", migratedTask.getString("title"));
            assertEquals("check-in", migratedTask.getString("tag"));
            assertEquals("2026-10-01T04:30:00.000Z", migratedTask.getString("due_at"));
            assertFalse(migratedTask.getBoolean("done"));
        } finally { bridge.close(); }
    }

    public void testVersionEightToNineMigrationAndTaskTrackerLinks() throws Exception {
        try (SQLiteDatabase v8 = SQLiteDatabase.openOrCreateDatabase(fixtureFile, null)) {
            v8.execSQL("CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '', goals TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', onboarded INTEGER NOT NULL DEFAULT 1, gemini_key TEXT, created_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE tasks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'task', priority TEXT NOT NULL DEFAULT 'normal', due_at TEXT, done INTEGER NOT NULL DEFAULT 0, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE journal (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, body TEXT NOT NULL, summary TEXT, created_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, proposal TEXT, applied INTEGER NOT NULL DEFAULT 0, thinking TEXT, created_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE metrics (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'quantity', unit TEXT NOT NULL DEFAULT '', goal REAL, frequency TEXT NOT NULL DEFAULT 'daily', aggregation TEXT NOT NULL DEFAULT 'sum', category TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE memories (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, filename TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
            v8.execSQL("CREATE TABLE metric_entries (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, metric_id TEXT NOT NULL, value REAL NOT NULL, recorded_at TEXT NOT NULL, end_at TEXT, notes TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', FOREIGN KEY(metric_id) REFERENCES metrics(id) ON DELETE CASCADE)");
            v8.execSQL("CREATE TABLE automations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL, schedule_type TEXT NOT NULL DEFAULT 'daily', schedule_time TEXT NOT NULL DEFAULT '08:00', schedule_days TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, notify INTEGER NOT NULL DEFAULT 1, memory_ids TEXT NOT NULL DEFAULT '[]', last_run_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");

            v8.execSQL("INSERT INTO users (id,name,created_at) VALUES ('default_user','V8 fixture','2026-12-20T08:00:00.000Z')");
            v8.execSQL("INSERT INTO tasks (id,user_id,title,created_at,updated_at) VALUES ('task-1','default_user','Drink water','2026-12-20T08:00:00.000Z','2026-12-20T08:00:00.000Z')");
            v8.execSQL("INSERT INTO tasks (id,user_id,title,created_at,updated_at) VALUES ('task-2','default_user','Evening walk','2026-12-20T08:05:00.000Z','2026-12-20T08:05:00.000Z')");
            v8.execSQL("INSERT INTO metrics (id,user_id,title,type,unit,created_at,updated_at) VALUES ('metric-1','default_user','Water','quantity','ml','2026-12-20T08:00:00.000Z','2026-12-20T08:00:00.000Z')");
            v8.execSQL("INSERT INTO metrics (id,user_id,title,type,unit,created_at,updated_at) VALUES ('metric-2','default_user','Steps','count','steps','2026-12-20T08:05:00.000Z','2026-12-20T08:05:00.000Z')");
            v8.setVersion(8);
        }

        // Open through DatabaseHelper -> triggers v8 -> v9 migration
        JSONObject data = workspace();
        assertEquals(DatabaseHelper.DATABASE_VERSION, database().getReadableDatabase().getVersion());
        assertEquals(2, data.getJSONArray("tasks").length());
        assertEquals(2, data.getJSONArray("metrics").length());
        assertTrue(data.has("taskTrackerLinks"));
        assertEquals(0, data.getJSONObject("taskTrackerLinks").length());

        // Foreign key enforcement must reject orphan task_id or metric_id at DB level
        try {
            database().getWritableDatabase().execSQL(
                "INSERT INTO task_tracker_links (task_id,user_id,metric_id,updated_at) " +
                "VALUES ('missing-task','default_user','metric-1','2026-12-20T09:00:00.000Z')");
            fail("FOREIGN KEY constraint must reject orphaned task_id");
        } catch (SQLException expected) {
            assertNotNull(expected.getMessage());
        }
        try {
            database().getWritableDatabase().execSQL(
                "INSERT INTO task_tracker_links (task_id,user_id,metric_id,updated_at) " +
                "VALUES ('task-1','default_user','missing-metric','2026-12-20T09:00:00.000Z')");
            fail("FOREIGN KEY constraint must reject orphaned metric_id");
        } catch (SQLException expected) {
            assertNotNull(expected.getMessage());
        }

        // mergeTaskTrackerLinks skips invalid/orphan IDs without aborting the batch
        JSONObject mergeInput = new JSONObject()
                .put("task-1", "metric-1")
                .put("task-2", "metric-2")
                .put("ghost-task", "metric-1")
                .put("task-1-bad", "ghost-metric");
        JSONObject merged = database().mergeTaskTrackerLinks(mergeInput);
        assertEquals(2, merged.length());
        assertEquals("metric-1", merged.getString("task-1"));
        assertEquals("metric-2", merged.getString("task-2"));

        // Merging again must not overwrite existing links
        JSONObject reMerged = database().mergeTaskTrackerLinks(new JSONObject().put("task-1", "metric-2"));
        assertEquals("metric-1", reMerged.getString("task-1"));

        // Deleting a linked task cascades and removes its link
        database().deleteTask("task-1");
        JSONObject afterTaskDelete = workspace().getJSONObject("taskTrackerLinks");
        assertEquals(1, afterTaskDelete.length());
        assertFalse(afterTaskDelete.has("task-1"));
        assertEquals("metric-2", afterTaskDelete.getString("task-2"));

        // Deleting a linked metric cascades and removes its link
        database().deleteMetric("metric-2");
        JSONObject afterMetricDelete = workspace().getJSONObject("taskTrackerLinks");
        assertEquals(0, afterMetricDelete.length());
    }
}
