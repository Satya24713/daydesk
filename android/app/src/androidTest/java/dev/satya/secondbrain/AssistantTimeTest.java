package dev.satya.secondbrain;

import android.test.InstrumentationTestCase;
import org.json.JSONArray;
import org.json.JSONObject;

/** Synthetic clock fixtures only; no Gemini key, network requests or workspace mutations. */
@SuppressWarnings("deprecation")
public class AssistantTimeTest extends InstrumentationTestCase {
    public void testLocalMessageDateAndActualCurrentClock() throws Exception {
        for (String zone : new String[]{"Asia/Kolkata", "Asia/Calcutta"}) {
            JSONObject context = new JSONObject().put("timezone", zone).put("now", "2026-09-30T18:31:00Z")
                .put("message_sent_at", "2026-09-30T18:29:59.500Z");
            AssistantTime.addContext(context);
            assertEquals("2026-09-30T23:59:59+05:30", context.getString("message_local_datetime"));
            assertEquals("2026-09-30", context.getString("message_local_date"));
            assertEquals("2026-10-01T00:01:00+05:30", context.getString("current_local_datetime"));
        }
        assertEquals("2026-01-15T07:00:00-05:00", AssistantTime.localDateTime("2026-01-15T12:00:00Z", "America/New_York"));
        assertEquals("2026-07-15T08:00:00-04:00", AssistantTime.localDateTime("2026-07-15T12:00:00Z", "America/New_York"));
    }

    public void testSavedTaskContextUsesTheProfileClockAndLocalDate() throws Exception {
        JSONArray tasks = new JSONArray()
            .put(new JSONObject().put("id", "call-fixture").put("title", "Call Raj Bhai").put("due_at", "2026-10-02T13:30:00Z"))
            .put(new JSONObject().put("id", "rollover-fixture").put("title", "Early morning").put("due_at", "2026-10-02T21:30:00Z"))
            .put(new JSONObject().put("id", "undated-fixture").put("title", "Undated").put("due_at", JSONObject.NULL))
            .put(new JSONObject().put("id", "invalid-fixture").put("title", "Invalid historical date").put("due_at", "tomorrow"));
        JSONObject context = new JSONObject().put("profile", new JSONObject().put("timezone", "Asia/Kolkata"))
            .put("timezone", "UTC").put("now", "2026-09-30T04:30:00Z").put("message_sent_at", "2026-09-30T04:25:00Z")
            .put("tasks", tasks).put("followups", new JSONArray().put(new JSONObject().put("due_at", "2026-10-02T00:00:00Z")));
        AssistantTime.addContext(context);
        assertEquals("The stored planning timezone overrides the request/device timezone", "Asia/Kolkata", context.getString("timezone"));
        assertEquals("2026-09-30T10:00:00+05:30", context.getString("current_local_datetime"));
        assertEquals("2026-09-30T09:55:00+05:30", context.getString("message_local_datetime"));
        JSONObject call = tasks.getJSONObject(0);
        assertEquals("The saved UTC instant is unchanged", "2026-10-02T13:30:00Z", call.getString("due_at"));
        assertEquals("2026-10-02T19:00:00+05:30", call.getString("due_at_local"));
        assertEquals("2026-10-02", call.getString("due_date_local"));
        assertEquals("7:00 PM", call.getString("due_time_local"));
        assertEquals("2026-10-03", tasks.getJSONObject(1).getString("due_date_local"));
        assertEquals("3:00 AM", tasks.getJSONObject(1).getString("due_time_local"));
        for (int i : new int[]{2, 3}) {
            assertTrue(tasks.getJSONObject(i).isNull("due_at_local"));
            assertTrue(tasks.getJSONObject(i).isNull("due_date_local"));
            assertTrue(tasks.getJSONObject(i).isNull("due_time_local"));
        }
        assertEquals("5:30 AM", context.getJSONArray("followups").getJSONObject(0).getString("due_time_local"));
        JSONObject fallback = new JSONObject().put("timezone", "America/New_York").put("now", "2026-10-02T02:00:00Z")
            .put("tasks", new JSONArray().put(new JSONObject().put("due_at", "2026-10-02T02:00:00Z")));
        AssistantTime.addContext(fallback);
        assertEquals("America/New_York", fallback.getString("timezone"));
        assertEquals("2026-10-01", fallback.getJSONArray("tasks").getJSONObject(0).getString("due_date_local"));
        assertEquals("10:00 PM", fallback.getJSONArray("tasks").getJSONObject(0).getString("due_time_local"));
    }

    public void testTaskTimingRequestContainsTheSavedLocalClockWithoutNetwork() throws Exception {
        JSONObject task = new JSONObject().put("id", "raj-fixture").put("title", "Call Raj Bhai").put("due_at", "2026-10-02T13:30:00Z");
        JSONObject context = new JSONObject().put("profile", new JSONObject().put("timezone", "Asia/Kolkata"))
            .put("timezone", "UTC").put("now", "2026-09-30T12:00:00Z").put("tasks", new JSONArray().put(task));
        String question = "Upcoming tasks call Raj Bhai timing !";
        JSONObject request = AndroidBridge.assistantRequest(question, context);
        String instructions = request.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text");
        String userTurn = request.getJSONArray("contents").getJSONObject(0).getJSONArray("parts").getJSONObject(0).getString("text");
        assertTrue(instructions.contains("SAVED TASK TIMES"));
        assertTrue(instructions.contains("never the raw UTC clock"));
        assertFalse("System instruction must stay static for prompt caching", instructions.contains("raj-fixture"));
        assertTrue(userTurn.contains("<workspace_context>"));
        assertTrue(userTurn.contains("\"due_at_local\":\"2026-10-02T19:00:00+05:30\""));
        assertTrue(userTurn.contains("\"due_date\":\"2026-10-02\"") || userTurn.contains("\"due_date_local\":\"2026-10-02\""));
        assertTrue(userTurn.contains("\"due_time\":\"7:00 PM\"") || userTurn.contains("\"due_time_local\":\"7:00 PM\""));
        assertFalse("An old debugging example must not bias timing answers", instructions.contains("today at 1:30 PM means"));
        assertTrue(userTurn.contains("<user_message>\n" + question + "\n</user_message>"));
        assertEquals("2026-10-02T13:30:00Z", task.getString("due_at"));
    }

    public void testExactSavedTaskTimingLookupAvoidsEditsAndAmbiguousQueries() throws Exception {
        JSONObject task = new JSONObject().put("title", "Call Raj Bhai").put("due_at", "2026-10-02T13:30:00Z").put("done", false);
        JSONArray tasks = new JSONArray().put(task);
        assertEquals("“Call Raj Bhai” is scheduled for Friday, October 2, 2026 at 7:00 PM (Asia/Kolkata).",
            AssistantTime.taskTimeReply("Upcoming tasks call Raj Bhai timing !", tasks, "Asia/Kolkata"));
        assertEquals("2026-10-02T13:30:00Z", task.getString("due_at"));
        for (String message : new String[]{"When is Call Raj Bhai in UTC?", "Change Call Raj Bhai time to 1:30 PM", "When is Call Raj Bhai and move it?", "When is Call Raj Bhai and DSA?", "What time is Call Raj Bhai? Show my upcoming tasks.", "Call Raj Bhai timing! Could you show my tasks?", "Upcoming call Raj timing", "Call Raj Bhai"})
            assertNull(message, AssistantTime.taskTimeReply(message, tasks, "Asia/Kolkata"));
        for (String message : new String[]{"What time is my task Call Raj Bhai scheduled for?", "Could you tell me what time is Call Raj Bhai?", "Please show me the timing of Call Raj Bhai"})
            assertNotNull(message, AssistantTime.taskTimeReply(message, tasks, "Asia/Kolkata"));
        assertNull(AssistantTime.taskTimeReply("Call Raj Bhai timing", new JSONArray().put(task).put(new JSONObject(task.toString())), "Asia/Kolkata"));
        JSONObject completed = new JSONObject(task.toString()).put("done", true);
        assertNotNull(AssistantTime.taskTimeReply("When is Call Raj Bhai?", new JSONArray().put(task).put(completed), "Asia/Kolkata"));
        JSONObject rollover = new JSONObject(task.toString()).put("due_at", "2026-10-02T21:30:00Z");
        assertEquals("“Call Raj Bhai” is scheduled for Saturday, October 3, 2026 at 3:00 AM (Asia/Kolkata).",
            AssistantTime.taskTimeReply("Call Raj Bhai timing", new JSONArray().put(rollover), "Asia/Kolkata"));
        JSONObject undated = new JSONObject(task.toString()).put("due_at", JSONObject.NULL);
        assertEquals("“Call Raj Bhai” does not have a scheduled time.", AssistantTime.taskTimeReply("Call Raj Bhai timing", new JSONArray().put(undated), "Asia/Kolkata"));
        assertNull(AssistantTime.taskTimeReply("Call Raj Bhai timing", new JSONArray().put(new JSONObject(task.toString()).put("due_at", "tomorrow")), "Asia/Kolkata"));
    }

    public void testRequestedOneThirtyPmStaysOneThirtyPm() throws Exception {
        for (String zone : new String[]{"Asia/Kolkata", "Asia/Calcutta"}) {
            JSONArray actions = AssistantValidation.actions(new JSONArray("[{\"type\":\"task\",\"title\":\"Call Raj Bhai\",\"due_at\":\"2026-09-30T13:30:00Z\"}]"));
            AssistantTime.preserveRequestedTaskTime(actions, "Your next task today is to call Raj Bhai at 1:30 PM.", zone);
            assertEquals("2026-09-30T08:00:00.000Z", actions.getJSONObject(0).getString("due_at"));
            assertEquals("2026-09-30T13:30:00+05:30", AssistantTime.localDateTime(actions.getJSONObject(0).getString("due_at"), zone));
        }
    }

    public void testNamedZonesAmbiguousClocksAndMultipleTasksStayIntact() throws Exception {
        for (String message : new String[]{"Call at 1:30 PM UTC", "Using America/New_York, call at 1:30 PM", "In London, call at 1:30 PM", "Call at 1:30 PM London time", "Call at 1:30 PM or 2:30 PM", "At 10:00, prepare to call at 1:30 PM", "Do not call at 1:30 PM"}) {
            JSONArray actions = new JSONArray("[{\"type\":\"task\",\"title\":\"Call\",\"due_at\":\"2026-09-30T13:30:00Z\"}]");
            String original = actions.toString();
            AssistantTime.preserveRequestedTaskTime(actions, message, "Asia/Kolkata");
            assertEquals(message, original, actions.toString());
        }
        JSONArray many = new JSONArray("[{\"type\":\"task\",\"due_at\":\"2026-09-30T13:30:00Z\"},{\"type\":\"task\",\"due_at\":\"2026-09-30T13:30:00Z\"}]");
        String original = many.toString();
        AssistantTime.preserveRequestedTaskTime(many, "Call at 1:30 PM", "Asia/Kolkata");
        assertEquals(original, many.toString());
    }

    public void testDaylightSavingAmbiguityIsNotGuessed() throws Exception {
        JSONArray repeated = new JSONArray("[{\"type\":\"task\",\"due_at\":\"2026-11-01T01:30:00Z\"}]");
        String original = repeated.toString();
        AssistantTime.preserveRequestedTaskTime(repeated, "Call at 1:30 AM", "America/New_York");
        assertEquals(original, repeated.toString());
        JSONArray missing = new JSONArray("[{\"type\":\"task\",\"due_at\":\"2026-03-08T02:30:00Z\"}]");
        original = missing.toString();
        AssistantTime.preserveRequestedTaskTime(missing, "Call at 2:30 AM", "America/New_York");
        assertEquals(original, missing.toString());
    }

    public void testAddContextPreservesOpenTasksAndMetricEntryTotalsAcrossRounds() throws Exception {
        JSONArray openTasks = new JSONArray()
            .put(new JSONObject().put("id", "open-1").put("title", "Open today task").put("done", false).put("due_at", "2026-09-30T10:00:00Z"))
            .put(new JSONObject().put("id", "open-2").put("title", "Open unscheduled task").put("done", false).put("due_at", JSONObject.NULL));
        JSONArray tasksSubset = new JSONArray()
            .put(new JSONObject().put("id", "done-1").put("title", "Done today task").put("done", true).put("due_at", "2026-09-30T08:00:00Z"));
        JSONArray metrics = new JSONArray()
            .put(new JSONObject().put("id", "m-water").put("title", "Water").put("type", "quantity").put("unit", "ml")
                .put("frequency", "daily").put("aggregation", "sum").put("goal", 2000));
        JSONArray entries = new JSONArray()
            .put(new JSONObject().put("id", "e-1").put("metric_id", "m-water").put("value", 500).put("recorded_at", "2026-09-30T08:00:00Z"));
        JSONObject context = new JSONObject()
            .put("timezone", "Asia/Kolkata")
            .put("now", "2026-09-30T10:00:00Z")
            .put("message_sent_at", "2026-09-30T10:00:00Z")
            .put("tasks", tasksSubset)
            .put("open_tasks", openTasks)
            .put("metrics", metrics)
            .put("metricEntries", entries)
            .put("metricEntryTotals", new JSONObject().put("m-water", 42));

        // Round 1 (initial call)
        AssistantTime.addContext(context);
        assertTrue("open_tasks must remain on caller context", context.has("open_tasks"));
        assertTrue("metricEntryTotals must remain on caller context", context.has("metricEntryTotals"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("today_open"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("unscheduled"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("today_done"));
        assertEquals(42, context.getJSONArray("tracker_summaries").getJSONObject(0).getInt("entry_count_total"));

        // Round 2 (memory recall or validation self-repair retry reusing the same contextObj)
        AssistantTime.addContext(context);
        assertTrue("open_tasks must survive Round 2", context.has("open_tasks"));
        assertTrue("metricEntryTotals must survive Round 2", context.has("metricEntryTotals"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("today_open"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("unscheduled"));
        assertEquals(1, context.getJSONObject("task_counts").getInt("today_done"));
        assertEquals(42, context.getJSONArray("tracker_summaries").getJSONObject(0).getInt("entry_count_total"));
    }
}
