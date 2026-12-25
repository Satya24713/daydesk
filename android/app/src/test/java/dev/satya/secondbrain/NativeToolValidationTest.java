package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.*;

public class NativeToolValidationTest {

    @Test
    public void unknownToolReturnsAvailableToolsAndTargetedHints() throws Exception {
        NativeToolValidation.ValidationResult res =
                NativeToolValidation.validate("create_task", new JSONObject().put("title", "Buy milk"));
        assertFalse(res.ok);
        assertTrue(res.unknownTool);
        assertFalse(res.errorPayload.getBoolean("ok"));
        assertTrue(res.errorPayload.getString("error").contains("Unknown tool 'create_task'"));
        assertTrue(res.errorPayload.getString("error").contains("propose_workspace_changes"));
        assertTrue(res.errorPayload.getString("hint").contains("propose_workspace_changes"));

        // Legacy journal_search redirects cleanly to workspace_search
        NativeToolValidation.ValidationResult legacyJournal =
                NativeToolValidation.validate("journal_search", new JSONObject().put("query", "sleep"));
        assertFalse(legacyJournal.ok);
        assertTrue(legacyJournal.unknownTool);
        assertTrue(legacyJournal.errorPayload.getString("hint").contains("workspace_search"));
        assertTrue(legacyJournal.errorPayload.getString("hint").contains("journal"));

        NativeToolValidation.ValidationResult generic =
                NativeToolValidation.validate("weather_lookup", new JSONObject());
        assertFalse(generic.ok);
        assertTrue(generic.unknownTool);
        assertTrue(generic.errorPayload.getString("error").contains("Available tools:"));
        assertFalse(generic.errorPayload.getString("hint").contains("propose_workspace_changes"));
    }

    @Test
    public void memoryReadRejectsUnexpectedParamsAndWrongTypes() throws Exception {
        NativeToolValidation.ValidationResult wrongKey = NativeToolValidation.validate(
                "memory_read", new JSONObject().put("id", "mem_1"));
        assertFalse(wrongKey.ok);
        assertTrue(wrongKey.errorPayload.getString("error").contains("unexpected parameter(s): [id]"));
        assertTrue(wrongKey.errorPayload.getString("error").contains("missing required parameter 'ids'"));
        assertTrue(wrongKey.errorPayload.getString("expected_format").contains("memory_read"));
        assertTrue(wrongKey.errorPayload.getString("example").contains("\"ids\""));

        NativeToolValidation.ValidationResult wrongType = NativeToolValidation.validate(
                "memory_read", new JSONObject().put("ids", "mem_1"));
        assertFalse(wrongType.ok);
        assertTrue(wrongType.errorPayload.getString("error").contains("'ids' must be a JSON array of strings (got string)"));

        NativeToolValidation.ValidationResult empty = NativeToolValidation.validate(
                "memory_read", new JSONObject().put("ids", new JSONArray()));
        assertFalse(empty.ok);
        assertTrue(empty.errorPayload.getString("error").contains("at least 1 memory ID"));

        NativeToolValidation.ValidationResult valid = NativeToolValidation.validate(
                "memory_read", new JSONObject().put("ids", new JSONArray().put(" mem_1 ").put("mem_2")));
        assertTrue(valid.ok);
        assertEquals(2, valid.ids.length());
        assertEquals("mem_1", valid.ids.getString(0));
    }

    @Test
    public void tasksQueryRejectsUnexpectedParamsBadStatusAndBadDates() throws Exception {
        JSONObject bad = new JSONObject()
                .put("filter", "today")
                .put("start_date", "2026-12-25")
                .put("status", "completed")
                .put("date_from", "today");
        NativeToolValidation.ValidationResult res = NativeToolValidation.validate("tasks_query", bad);
        assertFalse(res.ok);
        String err = res.errorPayload.getString("error");
        assertTrue(err.contains("unexpected parameter(s): [filter, start_date]"));
        assertTrue(err.contains("'status' must be one of 'open', 'done', or 'all'"));
        assertTrue(err.contains("'date_from' must be a valid calendar date in YYYY-MM-DD format"));

        NativeToolValidation.ValidationResult badCal = NativeToolValidation.validate(
                "tasks_query", new JSONObject().put("date_from", "2026-02-30"));
        assertFalse(badCal.ok);
        assertTrue(badCal.errorPayload.getString("error").contains("valid calendar date"));

        NativeToolValidation.ValidationResult reversed = NativeToolValidation.validate(
                "tasks_query", new JSONObject().put("date_from", "2026-12-31").put("date_to", "2026-12-01"));
        assertFalse(reversed.ok);
        assertTrue(reversed.errorPayload.getString("error").contains("cannot be after"));

        NativeToolValidation.ValidationResult fullOk = NativeToolValidation.validate(
                "tasks_query", new JSONObject()
                        .put("status", "ALL")
                        .put("date_from", "2024-02-29")
                        .put("date_to", "2024-03-05")
                        .put("tag", "Work"));
        assertTrue(fullOk.ok);
        assertEquals("all", fullOk.status);
        assertEquals("2024-02-29", fullOk.dateFrom);
        assertEquals("2024-03-05", fullOk.dateTo);
        assertEquals("Work", fullOk.tag);
    }

    @Test
    public void trackerHistoryRejectsWrongKeysAndInvalidDays() throws Exception {
        NativeToolValidation.ValidationResult wrongKey = NativeToolValidation.validate(
                "tracker_history", new JSONObject().put("tracker_id", "m1").put("days", "14"));
        assertFalse(wrongKey.ok);
        String err = wrongKey.errorPayload.getString("error");
        assertTrue(err.contains("unexpected parameter(s): [tracker_id]"));
        assertTrue(err.contains("missing required parameter 'metric_id'"));
        assertTrue(err.contains("'days' must be an integer between 1 and 90 (got string)"));

        NativeToolValidation.ValidationResult outOfRange = NativeToolValidation.validate(
                "tracker_history", new JSONObject().put("metric_id", "m1").put("days", 120));
        assertFalse(outOfRange.ok);
        assertTrue(outOfRange.errorPayload.getString("error").contains("'days' must be between 1 and 90"));

        NativeToolValidation.ValidationResult ok = NativeToolValidation.validate(
                "tracker_history", new JSONObject().put("metric_id", " metric_sleep ").put("days", 30));
        assertTrue(ok.ok);
        assertEquals("metric_sleep", ok.metricId);
        assertEquals(30, ok.days);
    }

    @Test
    public void workspaceSearchValidatesScopeDatesLimitAndEmptyQuery() throws Exception {
        NativeToolValidation.ValidationResult bad = NativeToolValidation.validate(
                "workspace_search", new JSONObject()
                        .put("keyword", "sleep")
                        .put("scope", "notes")
                        .put("limit", 50));
        assertFalse(bad.ok);
        String err = bad.errorPayload.getString("error");
        assertTrue(err.contains("unexpected parameter(s): [keyword]"));
        assertTrue(err.contains("missing required parameter 'query'"));
        assertTrue(err.contains("'scope' must be one of 'all', 'task', 'journal', or 'memory'"));
        assertTrue(err.contains("'limit' must be between 1 and 25"));

        NativeToolValidation.ValidationResult ok = NativeToolValidation.validate(
                "workspace_search", new JSONObject()
                        .put("query", "")
                        .put("scope", "journal")
                        .put("date_from", "2026-12-01")
                        .put("date_to", "2026-12-25")
                        .put("limit", 15));
        assertTrue(ok.ok);
        assertEquals("", ok.query);
        assertEquals("journal", ok.scope);
        assertEquals("2026-12-01", ok.dateFrom);
        assertEquals("2026-12-25", ok.dateTo);
        assertEquals(15, ok.limit);
    }

    @Test
    public void workspaceRecapValidatesRequiredDateWindowAndMaxSpan() throws Exception {
        NativeToolValidation.ValidationResult missing = NativeToolValidation.validate(
                "workspace_recap", new JSONObject().put("days", 7));
        assertFalse(missing.ok);
        String err = missing.errorPayload.getString("error");
        assertTrue(err.contains("unexpected parameter(s): [days]"));
        assertTrue(err.contains("missing required parameter 'date_from'"));
        assertTrue(err.contains("missing required parameter 'date_to'"));

        NativeToolValidation.ValidationResult tooWide = NativeToolValidation.validate(
                "workspace_recap", new JSONObject()
                        .put("date_from", "2026-10-01")
                        .put("date_to", "2026-12-25"));
        assertFalse(tooWide.ok);
        assertTrue(tooWide.errorPayload.getString("error").contains("cannot exceed 31 days"));

        NativeToolValidation.ValidationResult ok = NativeToolValidation.validate(
                "workspace_recap", new JSONObject()
                        .put("date_from", "2026-12-19")
                        .put("date_to", "2026-12-25"));
        assertTrue(ok.ok);
        assertEquals("2026-12-19", ok.dateFrom);
        assertEquals("2026-12-25", ok.dateTo);
    }

    @Test
    public void automationsListRejectsUnexpectedParameters() throws Exception {
        NativeToolValidation.ValidationResult bad = NativeToolValidation.validate(
                "automations_list", new JSONObject().put("enabled", true));
        assertFalse(bad.ok);
        assertTrue(bad.errorPayload.getString("error").contains("unexpected parameter(s): [enabled]"));

        NativeToolValidation.ValidationResult ok = NativeToolValidation.validate(
                "automations_list", new JSONObject());
        assertTrue(ok.ok);
    }

    @Test
    public void sleepIncidentRegressionValidatesIntervalStartEndTagsAndMetricRefType() throws Exception {
        // 1. Happy path with start_at alias + tags array coercion + time_interval + metric_ref: 0
        JSONArray validSleepPlan = new JSONArray()
                .put(new JSONObject()
                        .put("type", "metric")
                        .put("title", "Sleep")
                        .put("metric_type", "time_interval")
                        .put("unit", "hours")
                        .put("goal", 8)
                        .put("frequency", "daily")
                        .put("aggregation", "average")
                        .put("tags", new JSONArray().put("sleep").put("health")))
                .put(new JSONObject()
                        .put("type", "metric_entry")
                        .put("metric_ref", 0)
                        .put("start_at", "2026-12-25T01:00+05:30")
                        .put("end_at", "2026-12-25T10:38+05:30")
                        .put("tags", new JSONArray().put("sleep"))
                        .put("notes", "Slept from 1 AM to 10:38 AM"));
        JSONArray normalized = AssistantValidation.actions(validSleepPlan, "Asia/Kolkata");
        assertEquals(2, normalized.length());
        assertEquals("sleep, health", normalized.getJSONObject(0).getString("tags"));
        assertEquals("sleep", normalized.getJSONObject(1).getString("tags"));
        assertTrue(normalized.getJSONObject(1).has("recorded_at"));
        assertTrue(normalized.getJSONObject(1).has("end_at"));

        // 2. Exact incident failure: recorded_at = now (14:30) > end_at (10:38) gives clear START-time guidance
        JSONArray reversedSleep = new JSONArray()
                .put(new JSONObject()
                        .put("type", "metric")
                        .put("title", "Sleep")
                        .put("metric_type", "time_interval")
                        .put("unit", "hours"))
                .put(new JSONObject()
                        .put("type", "metric_entry")
                        .put("metric_ref", 0)
                        .put("recorded_at", "2026-12-25T14:30+05:30")
                        .put("end_at", "2026-12-25T10:38+05:30"));
        try {
            AssistantValidation.actions(reversedSleep, "Asia/Kolkata");
            fail("Expected PlanValidationException when end_at <= recorded_at");
        } catch (AssistantValidation.PlanValidationException ex) {
            assertTrue(ex.detail.contains("must be strictly after recorded_at"));
            assertTrue(ex.detail.contains("interval START time"));
        }

        // 3. Exact incident failure: metric_type='duration' + omitted value with end_at via metric_ref
        JSONArray durationWithoutValue = new JSONArray()
                .put(new JSONObject()
                        .put("type", "metric")
                        .put("title", "Sleep")
                        .put("metric_type", "duration")
                        .put("unit", "hours"))
                .put(new JSONObject()
                        .put("type", "metric_entry")
                        .put("metric_ref", 0)
                        .put("recorded_at", "2026-12-25T01:00+05:30")
                        .put("end_at", "2026-12-25T10:38+05:30"));
        try {
            AssistantValidation.actions(durationWithoutValue, "Asia/Kolkata");
            fail("Expected PlanValidationException when omitting value on non-time_interval metric_ref");
        } catch (AssistantValidation.PlanValidationException ex) {
            assertTrue(ex.detail.contains("time_interval"));
            assertTrue(ex.detail.contains("duration"));
        }
    }

    @Test
    public void automationActionsValidateCreateUpdateDelete() throws Exception {
        JSONArray valid = new JSONArray()
                .put(new JSONObject()
                        .put("type", "automation")
                        .put("name", "Sunday Weekly Review")
                        .put("time_hhmm", "20:00")
                        .put("days", new JSONArray().put("Sunday"))
                        .put("prompt", "Summarize my week and suggest priorities.")
                        .put("include_tasks", true)
                        .put("include_trackers", true)
                        .put("include_journal", true))
                .put(new JSONObject()
                        .put("type", "automation_update")
                        .put("id", "auto_1")
                        .put("enabled", false))
                .put(new JSONObject()
                        .put("type", "automation_delete")
                        .put("id", "auto_2"));
        JSONArray normalized = AssistantValidation.actions(valid, "UTC");
        assertEquals(3, normalized.length());
        assertEquals("sun", normalized.getJSONObject(0).getJSONArray("days").getString(0));

        try {
            AssistantValidation.actions(new JSONArray().put(
                    new JSONObject()
                            .put("type", "automation")
                            .put("name", "Bad Time")
                            .put("time_hhmm", "25:99")
                            .put("prompt", "Test")), "UTC");
            fail("Expected PlanValidationException for invalid time_hhmm");
        } catch (AssistantValidation.PlanValidationException ex) {
            assertTrue(ex.detail.contains("HH:MM"));
        }
    }

    @Test
    public void assistantValidationGivesClearActionTypeAndEmptyUpdateFeedback() throws Exception {
        try {
            AssistantValidation.actions(new JSONArray().put(
                    new JSONObject().put("type", "calendar_event").put("title", "Test")), "UTC");
            fail("Expected PlanValidationException for unsupported action type");
        } catch (AssistantValidation.PlanValidationException ex) {
            assertTrue(ex.detail.contains("actions[0]: Unsupported action type 'calendar_event'"));
            assertTrue(ex.detail.contains("automation"));
        }

        try {
            AssistantValidation.actions(new JSONArray().put(
                    new JSONObject().put("type", "task_update").put("id", "task_1")), "UTC");
            fail("Expected PlanValidationException for empty update");
        } catch (AssistantValidation.PlanValidationException ex) {
            assertTrue(ex.detail.contains("actions[0] (task_update) needs at least one changed field"));
        }
    }
}
