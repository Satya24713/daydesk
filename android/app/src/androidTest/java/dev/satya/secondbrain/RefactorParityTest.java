package dev.satya.secondbrain;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.test.InstrumentationTestCase;
import java.io.File;
import java.lang.reflect.Method;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Tests verifying refactored DatabaseHelper and AndroidBridge helpers on device. */
@SuppressWarnings("deprecation")
public class RefactorParityTest extends InstrumentationTestCase {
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
        fixtureFile = new File(baseContext.getCacheDir(), "refactor-parity-" + suffix + ".db");
        fixturePrefsName = "refactor-parity-prefs-" + suffix;
        isolatedContext = new ContextWrapper(baseContext) {
            @Override
            public Context getApplicationContext() {
                return this;
            }

            @Override
            public File getDatabasePath(String name) {
                return fixtureFile;
            }

            @Override
            public SQLiteDatabase openOrCreateDatabase(
                String name,
                int mode,
                SQLiteDatabase.CursorFactory factory
            ) {
                return SQLiteDatabase.openOrCreateDatabase(fixtureFile, factory);
            }

            @Override
            public SQLiteDatabase openOrCreateDatabase(
                String name,
                int mode,
                SQLiteDatabase.CursorFactory factory,
                DatabaseErrorHandler errorHandler
            ) {
                return SQLiteDatabase.openOrCreateDatabase(fixtureFile.getPath(), factory, errorHandler);
            }

            @Override
            public boolean deleteDatabase(String name) {
                return SQLiteDatabase.deleteDatabase(fixtureFile);
            }

            @Override
            public SharedPreferences getSharedPreferences(String name, int mode) {
                return baseContext.getSharedPreferences(fixturePrefsName, mode);
            }
        };
        helper = new DatabaseHelper(isolatedContext);
    }

    @Override
    protected void tearDown() throws Exception {
        if (helper != null) {
            helper.close();
            helper = null;
        }
        SQLiteDatabase.deleteDatabase(fixtureFile);
        baseContext.deleteSharedPreferences(fixturePrefsName);
        super.tearDown();
    }

    public void testSearchWorkspaceFtsAndScopeFiltering() throws Exception {
        helper.createTask(new JSONObject()
            .put("title", "Prepare physics exam")
            .put("notes", "Kinematics + optics review")
            .put("tag", "study"));

        JSONObject allRes = helper.searchWorkspaceFts("physics", "all", 10);
        assertEquals(1, allRes.getJSONArray("tasks").length());

        JSONObject taskOnly = helper.searchWorkspaceFts("kinematics", "task", 10);
        assertEquals(1, taskOnly.getJSONArray("tasks").length());

        JSONObject noteOnly = helper.searchWorkspaceFts("physics", "note", 10);
        assertEquals(0, noteOnly.getJSONArray("tasks").length());
    }

    public void testAutomationSaveAndContextIncludesWorkspaceState() throws Exception {
        helper.createTask(new JSONObject()
            .put("title", "Finish lab report")
            .put("tag", "study"));

        JSONObject created = helper.saveAutomation(new JSONObject()
            .put("name", "Morning Brief")
            .put("prompt", "Summarize my top priorities")
            .put("time_hhmm", "08:30")
            .put("enabled", true));
        String autoId = created.getString("id");
        assertTrue(!autoId.isEmpty());
        assertEquals("Morning Brief", created.getString("name"));

        JSONObject updated = helper.saveAutomation(new JSONObject()
            .put("id", autoId)
            .put("name", "Morning Brief v2")
            .put("prompt", "Summarize top 3 tasks")
            .put("time_hhmm", "09:00")
            .put("enabled", false));
        assertEquals(autoId, updated.getString("id"));
        assertEquals("Morning Brief v2", updated.getString("name"));

        JSONObject ctx = helper.getAutomationContext(updated);
        assertTrue(ctx.has("tasks"));
        assertEquals(1, ctx.getJSONArray("tasks").length());
    }

    public void testApplyProposalMetricRefRemappingAndPartialSelection() throws Exception {
        JSONArray proposal = new JSONArray()
            .put(new JSONObject()
                .put("type", "metric")
                .put("title", "Hydration")
                .put("metric_type", "quantity")
                .put("unit", "ml")
                .put("goal", 2000)
                .put("frequency", "daily"))
            .put(new JSONObject()
                .put("type", "metric_entry")
                .put("metric_ref", 0)
                .put("value", 500)
                .put("recorded_at", "2026-12-23T08:00:00Z")
                .put("notes", "Morning glass"))
            .put(new JSONObject()
                .put("type", "task")
                .put("title", "Skipped task"));

        String msgId = helper.saveMessage("assistant", "Queued hydration tracker", proposal.toString());
        JSONArray selected = new JSONArray().put(0).put(1);
        JSONObject applied = helper.applyProposal(msgId, selected);

        assertTrue(applied.optBoolean("ok", false));
        JSONObject ws = helper.getWorkspaceData(false);
        assertEquals(1, ws.getJSONArray("metrics").length());
        assertEquals(1, ws.getJSONArray("metricEntries").length());
        assertEquals(0, ws.getJSONArray("tasks").length());
        assertEquals(
            ws.getJSONArray("metrics").getJSONObject(0).getString("id"),
            ws.getJSONArray("metricEntries").getJSONObject(0).getString("metric_id")
        );
    }

    public void testFindMissingActionIdsDetectsDeletedTargets() throws Exception {
        JSONArray actions = new JSONArray()
            .put(new JSONObject()
                .put("type", "task_update")
                .put("id", "nonexistent-task-id")
                .put("done", true));
        List<String> missing = helper.findMissingActionIds(actions);
        assertEquals(1, missing.size());
        assertEquals("task_update id=nonexistent-task-id", missing.get(0));
    }

    public void testAndroidBridgeJsonBaseUrlAndXmlToolHelpers() throws Exception {
        Method stripCommas = AndroidBridge.class.getDeclaredMethod("stripTrailingJsonCommas", String.class);
        stripCommas.setAccessible(true);
        String cleaned = (String) stripCommas.invoke(
            null,
            "{\"a\": \"hello, } \\\",]\", \"b\": [1, 2,],}"
        );
        JSONObject parsed = new JSONObject(cleaned);
        assertEquals("hello, } \",]", parsed.getString("a"));
        assertEquals(2, parsed.getJSONArray("b").length());

        Method normalizeUrl = AndroidBridge.class.getDeclaredMethod("normalizeBaseUrl", String.class);
        normalizeUrl.setAccessible(true);
        assertEquals("https://api.openai.com/v1", normalizeUrl.invoke(null, "https://api.openai.com/v1///"));
        assertNull(normalizeUrl.invoke(null, "http://127.0.0.1:8080/v1"));
        assertNull(normalizeUrl.invoke(null, "javascript:alert(1)"));

        Method parseXml = AndroidBridge.class.getDeclaredMethod("parseXmlToolCalls", String.class, String.class);
        parseXml.setAccessible(true);
        String xmlReply = "<tool_call>task<arg_key>title</arg_key><arg_value>Buy milk</arg_value></tool_call>";
        JSONObject xmlResult = (JSONObject) parseXml.invoke(null, xmlReply, "Asia/Kolkata");
        assertNotNull(xmlResult);
        assertEquals(1, xmlResult.getJSONArray("actions").length());
        assertEquals("Buy milk", xmlResult.getJSONArray("actions").getJSONObject(0).getString("title"));
    }
}
