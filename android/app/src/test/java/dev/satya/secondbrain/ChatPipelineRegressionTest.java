package dev.satya.secondbrain;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class ChatPipelineRegressionTest {

    @Test
    public void compactPromptContextForNativeToolsPreservesAttachedDocuments() throws Exception {
        JSONObject raw = new JSONObject()
                .put("now", "2026-12-24T14:30:00.000Z")
                .put("message_sent_at", "2026-12-24T14:30:00.000Z")
                .put("timezone", "Asia/Kolkata")
                .put("attached_documents", new JSONArray()
                        .put(new JSONObject()
                                .put("name", "notes.md")
                                .put("content", "# Roadmap\nFix native tool attachment drop")));

        JSONObject slim = AndroidBridge.compactPromptContextForNativeTools(raw);
        assertTrue(slim.has("attached_documents"));
        assertEquals(1, slim.getJSONArray("attached_documents").length());

        String userTurn = AndroidBridge.buildUserTurnWithContext("Read my roadmap", slim);
        assertTrue(userTurn.contains("<attached_document name=\"notes.md\">"));
        assertTrue(userTurn.contains("Fix native tool attachment drop"));
        assertTrue(userTurn.contains("</attached_document>"));
        assertFalse(userTurn.contains("\"attached_documents\""));
    }

    @Test
    public void taskDueAtNormalizesOffsetWithoutSecondsAndLocalClockAndAliases() throws Exception {
        JSONArray rawActions = new JSONArray()
                .put(new JSONObject()
                        .put("type", "task")
                        .put("title", "Evening DSA")
                        .put("due_at", "2026-12-25T19:00+05:30"))
                .put(new JSONObject()
                        .put("type", "task")
                        .put("title", "Local Clock Task")
                        .put("due_at", "2026-12-25T19:00"))
                .put(new JSONObject()
                        .put("type", "task")
                        .put("title", "Scheduled Alias Task")
                        .put("scheduled_at", "2026-12-25T19:00+05:30"));

        JSONArray validated = AssistantValidation.actions(rawActions, "Asia/Kolkata");
        assertEquals(3, validated.length());
        for (int i = 0; i < validated.length(); i++) {
            String due = validated.getJSONObject(i).getString("due_at");
            assertEquals("2026-12-25T13:30:00.000Z", DatabaseHelper.validTimestamp(due));
        }
    }

    @Test
    public void geminiFailureSurfacesConciseSanitized400Reason() {
        GeminiFailure f1 = GeminiFailure.parse(
                400,
                "{\"error\":{\"message\":\"Invalid tool schema for Bearer sk-live-secret999\"}}",
                "sk-live-secret999"
        );
        assertTrue(f1.message.contains("HTTP 400"));
        assertTrue(f1.message.contains("Invalid tool schema"));
        assertFalse(f1.message.contains("sk-live-secret999"));
        assertTrue(f1.message.contains("[redacted]"));

        GeminiFailure f2 = GeminiFailure.parse(
                400,
                "{\"detail\":\"Conversation roles must alternate user/assistant\"}",
                ""
        );
        assertTrue(f2.message.contains("HTTP 400"));
        assertTrue(f2.message.contains("Conversation roles must alternate"));
    }

    @Test
    public void openAiHistorySkipsLeadingAssistantAndAutoRouterSupportsImages() throws Exception {
        JSONArray messages = new JSONArray();
        JSONArray history = new JSONArray()
                .put(new JSONObject().put("role", "assistant").put("content", "Leading orphan"))
                .put(new JSONObject().put("role", "user").put("content", "Turn 1"))
                .put(new JSONObject().put("role", "assistant").put("content", "Reply 1"));

        String lastRole = AndroidBridge.appendOpenAiHistory(messages, history, "Asia/Kolkata");
        assertEquals("assistant", lastRole);
        assertEquals(2, messages.length());
        assertEquals("user", messages.getJSONObject(0).getString("role"));
        assertEquals("assistant", messages.getJSONObject(1).getString("role"));

        assertTrue(AndroidBridge.isAutoRouterModel("auto"));
        assertTrue(AndroidBridge.isAutoRouterModel("openrouter/auto"));
        assertTrue(AndroidBridge.isAutoRouterModel("auto/vision"));
        assertFalse(AndroidBridge.isAutoRouterModel("cheaperinference/beam-contributor"));
    }

    @Test
    public void turn2HistoryPreservesAttachedDocumentsWhileUiContentStaysClean() throws Exception {
        JSONArray docs = new JSONArray()
                .put(new JSONObject()
                        .put("name", "Timetable_memory.md")
                        .put("content", "# Timetable\n07:00 Deep Work\n19:00 DSA Practice"));
        String serialized = DatabaseHelper.serializeAttachedDocumentsForHistory(docs);
        assertTrue(serialized != null && serialized.contains("Timetable_memory.md"));

        // Turn 1 user row keeps clean UI content; attached_documents is stored separately.
        JSONObject turn1User = new JSONObject()
                .put("role", "user")
                .put("content", "Update my timetable from this file")
                .put("sent_at", "2026-12-24T14:30:00.000Z")
                .put("attached_documents", new JSONArray(serialized));
        JSONObject turn1Assistant = new JSONObject()
                .put("role", "assistant")
                .put("content", "Should I apply (1) weekday blocks or (2) full week?");

        // UI content remains clean (no raw file text).
        assertEquals("Update my timetable from this file", turn1User.getString("content"));
        assertFalse(turn1User.getString("content").contains("<attached_document"));

        // Turn 2 OpenAI history includes <attached_document name="Timetable_memory.md"> from Turn 1.
        JSONArray history = new JSONArray().put(turn1User).put(turn1Assistant);
        JSONArray openAiMessages = new JSONArray();
        AndroidBridge.appendOpenAiHistory(openAiMessages, history, "Asia/Kolkata");
        assertEquals(2, openAiMessages.length());
        String turn1OpenAiContent = openAiMessages.getJSONObject(0).getString("content");
        assertTrue(turn1OpenAiContent.contains("<attached_document name=\"Timetable_memory.md\">"));
        assertTrue(turn1OpenAiContent.contains("07:00 Deep Work"));
        assertTrue(turn1OpenAiContent.contains("Update my timetable from this file"));

        // Turn 2 Gemini history (formatHistoryTurn) also includes the attached document.
        String geminiTurn1 = AndroidBridge.formatHistoryTurn(turn1User, false, "Asia/Kolkata");
        assertTrue(geminiTurn1.contains("<attached_document name=\"Timetable_memory.md\">"));
        assertTrue(geminiTurn1.contains("19:00 DSA Practice"));

        // Bounded serialization caps oversized docs safely at MAX_HISTORY_DOC_CHARS.
        StringBuilder huge = new StringBuilder();
        for (int i = 0; i < DatabaseHelper.MAX_HISTORY_DOC_CHARS + 500; i++) huge.append('A');
        String capped = DatabaseHelper.serializeAttachedDocumentsForHistory(
                new JSONArray().put(new JSONObject().put("name", "big.md").put("content", huge.toString())));
        JSONArray cappedArr = new JSONArray(capped);
        assertTrue(cappedArr.getJSONObject(0).getString("content").endsWith("…[truncated]"));
    }

    @Test
    public void openAiNativeStreamEmitsToolPhaseAndProgressOnToolCallDeltas() throws Exception {
        String c1 = new JSONObject().put("choices", new JSONArray().put(
                new JSONObject().put("delta", new JSONObject().put("reasoning_content", "Planning update...")))).toString();
        String c2 = new JSONObject().put("choices", new JSONArray().put(
                new JSONObject().put("delta", new JSONObject().put("tool_calls", new JSONArray().put(
                        new JSONObject()
                                .put("index", 0)
                                .put("id", "call_abc")
                                .put("type", "function")
                                .put("function", new JSONObject()
                                        .put("name", "propose_workspace_changes")
                                        .put("arguments", "{\"actions\":"))))))).toString();
        String c3 = new JSONObject().put("choices", new JSONArray().put(
                new JSONObject()
                        .put("delta", new JSONObject().put("tool_calls", new JSONArray().put(
                                new JSONObject()
                                        .put("index", 0)
                                        .put("function", new JSONObject().put("arguments", "[]}")))))
                        .put("finish_reason", "tool_calls"))).toString();
        String sse = "data: " + c1 + "\ndata: " + c2 + "\ndata: " + c3 + "\ndata: [DONE]\n";

        java.util.List<String> phases = new java.util.ArrayList<>();
        java.util.List<String> toolStarts = new java.util.ArrayList<>();
        int[] progressCount = new int[] { 0 };
        AndroidBridge.ChunkListener listener = new AndroidBridge.ChunkListener() {
            public void accept(String text) { }
            public void progress() { progressCount[0]++; }
            public void phase(String phase) { phases.add(phase); }
            public void toolStart(String id, String name, String label) {
                toolStarts.add(id + "|" + name + "|" + label);
            }
        };

        java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.StringReader(sse));
        AndroidBridge.NativeStreamTurn turn = AndroidBridge.readOpenAiNativeStream(
                reader, listener, () -> false, null, "mock-thinking", 0);

        assertTrue(phases.contains("thinking"));
        assertTrue(phases.contains("tool_running"));
        assertEquals(1, toolStarts.size());
        assertEquals("call_abc|propose_workspace_changes|Drafting workspace changes…", toolStarts.get(0));
        assertTrue(progressCount[0] >= 5);
        assertEquals(1, turn.toolCalls.size());
        assertEquals("call_abc", turn.toolCalls.get(0).id);
        assertFalse(turn.toolCalls.get(0).malformed);

        // Truncated tool call with finish_reason == "length" produces a clear recovery error.
        String truncChunk = new JSONObject().put("choices", new JSONArray().put(
                new JSONObject()
                        .put("delta", new JSONObject().put("tool_calls", new JSONArray().put(
                                new JSONObject()
                                        .put("index", 0)
                                        .put("id", "call_trunc")
                                        .put("type", "function")
                                        .put("function", new JSONObject()
                                                .put("name", "propose_workspace_changes")
                                                .put("arguments", "{\"actions\":[{")))))
                        .put("finish_reason", "length"))).toString();
        String truncatedSse = "data: " + truncChunk + "\ndata: [DONE]\n";
        boolean caughtLength = false;
        try {
            AndroidBridge.readOpenAiNativeStream(
                    new java.io.BufferedReader(new java.io.StringReader(truncatedSse)),
                    listener, () -> false, null, "mock-thinking", 0);
        } catch (Exception ex) {
            caughtLength = ex.getMessage() != null && ex.getMessage().contains("output limit");
        }
        assertTrue(caughtLength);
    }

    @Test
    public void emptyErrorTurnRollsBackAndRound1ToolMessagesAreCompliant() throws Exception {
        assertTrue(AndroidBridge.shouldRollbackEmptyErrorTurn("error", ""));
        assertTrue(AndroidBridge.shouldRollbackEmptyErrorTurn("error", "   "));
        assertTrue(AndroidBridge.shouldRollbackEmptyErrorTurn("error", null));
        assertFalse(AndroidBridge.shouldRollbackEmptyErrorTurn("error", "Partial streamed reply"));
        assertFalse(AndroidBridge.shouldRollbackEmptyErrorTurn("stopped", ""));

        AndroidBridge.NativeToolCall tc = new AndroidBridge.NativeToolCall(
                "call_1", "memory_read", "{\"ids\":[]}", null, false, null);
        JSONObject assistantMsg = AndroidBridge.buildOpenAiAssistantToolCallMessage("", java.util.Collections.singletonList(tc));
        assertEquals("assistant", assistantMsg.getString("role"));
        assertFalse(assistantMsg.has("content"));
        assertEquals("function", assistantMsg.getJSONArray("tool_calls").getJSONObject(0).getString("type"));
        assertEquals("call_1", assistantMsg.getJSONArray("tool_calls").getJSONObject(0).getString("id"));

        JSONObject toolMsg = AndroidBridge.buildOpenAiToolResultMessage(tc, new JSONObject().put("ok", true));
        assertEquals("tool", toolMsg.getString("role"));
        assertEquals("call_1", toolMsg.getString("tool_call_id"));
        assertEquals("memory_read", toolMsg.getString("name"));
    }


    @Test
    public void normalizeBaseUrlAllowsLoopbackHttpOnlyInDebug() {
        String loopback = "http://127.0.0.1:8765/v1";
        String externalHttps = "https://api.example.com/v1";
        String localhost = loopback.replace("127.0.0.1", "localhost");
        String noPort = loopback.replace(":8765", "");
        String externalHttp = externalHttps.replace("https", "http");
        String loopbackHttps = loopback.replace("http", "https");
        String lookalike = loopback.replace("127.0.0.1", "127.0.0.1.example.com");
        String withUserInfo = loopback.replace("127.0.0.1", "user@127.0.0.1");

        assertEquals(loopback, AndroidBridge.normalizeBaseUrl(loopback + "/", true));
        assertEquals(loopback, AndroidBridge.normalizeBaseUrl(loopback + "/models", true));
        assertEquals(loopback, AndroidBridge.normalizeBaseUrl(loopback + "/chat/completions", true));
        assertEquals(localhost, AndroidBridge.normalizeBaseUrl(localhost, true));
        assertEquals(externalHttps, AndroidBridge.normalizeBaseUrl(externalHttps, true));

        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(noPort, true));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(externalHttp, true));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(lookalike, true));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(withUserInfo, true));

        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(loopback, false));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(localhost, false));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(loopbackHttps, false));
        org.junit.Assert.assertNull(AndroidBridge.normalizeBaseUrl(externalHttp, false));
        assertEquals(externalHttps, AndroidBridge.normalizeBaseUrl(externalHttps, false));
    }

    @Test
    public void assistantTimeMarksPastDueTodayAndDisambiguatesOpenCounts() throws Exception {
        JSONObject ctx = new JSONObject()
                .put("now", "2026-12-26T09:25:00.000Z") // 2:55 PM IST
                .put("timezone", "Asia/Kolkata")
                .put("open_tasks", new JSONArray()
                        .put(new JSONObject().put("id", "t1").put("title", "Morning Lab").put("due_at", "2026-12-26T04:30:00.000Z").put("done", false))
                        .put(new JSONObject().put("id", "t2").put("title", "Evening DSA").put("due_at", "2026-12-26T13:00:00.000Z").put("done", false))
                        .put(new JSONObject().put("id", "t3").put("title", "Tomorrow Plan").put("due_at", "2026-12-27T13:00:00.000Z").put("done", false))
                        .put(new JSONObject().put("id", "t4").put("title", "Someday Idea").put("due_at", JSONObject.NULL).put("done", false)));
        AssistantTime.addContext(ctx);
        JSONObject counts = ctx.getJSONObject("task_counts");
        assertEquals(2, counts.getInt("open_today_count"));
        assertEquals(4, counts.getInt("open_total_count"));
        assertEquals(1, counts.getInt("past_due_today"));
        JSONArray todayOpen = ctx.getJSONObject("task_buckets").getJSONArray("today_open");
        assertTrue(todayOpen.getJSONObject(0).optBoolean("past_due_today", false));
        assertFalse(todayOpen.getJSONObject(1).optBoolean("past_due_today", false));
    }

    @Test
    public void nativePromptEnforcesNoUuidsCapabilitiesAndMissedToday() throws Exception {
        String p = AndroidBridge.NATIVE_TOOLS_SYSTEM_PROMPT;
        assertTrue(p.contains("NO INTERNAL IDS IN REPLIES"));
        assertTrue(p.contains("EmbeddingGemma 2"));
        assertTrue(p.contains("past_due_today"));
        assertTrue(p.contains("open_today_count"));
        assertTrue(p.contains("open_total_count"));
        assertTrue(p.contains("REASONING VOICE"));
        assertTrue(p.contains("PARTIAL BATCHES"));
        assertTrue(p.contains("LIVE SELF-TESTS"));
        String tools = AssistantPromptSupport.buildGeminiTools().toString();
        assertTrue(tools.contains("EmbeddingGemma 2"));

        // All three system prompts share the exact canonical action schemas so they cannot drift.
        String coreSchemas = AssistantPromptSupport.buildActionSchemasBlock(false);
        String fullSchemas = AssistantPromptSupport.buildActionSchemasBlock(true);
        assertTrue(AndroidBridge.STATIC_SYSTEM_PROMPT.contains(AssistantPromptSupport.CORE_ACTION_TYPES));
        assertTrue(AndroidBridge.STATIC_SYSTEM_PROMPT.contains(coreSchemas));
        assertTrue(AndroidBridge.NATIVE_TOOLS_SYSTEM_PROMPT.contains(AssistantPromptSupport.ALL_ACTION_TYPES));
        assertTrue(AndroidBridge.NATIVE_TOOLS_SYSTEM_PROMPT.contains(fullSchemas));
        assertTrue(AssistantPromptSupport.DEBUG_WEB_PROXY_SYSTEM_PROMPT.contains(AssistantPromptSupport.ALL_ACTION_TYPES));
        assertTrue(AssistantPromptSupport.DEBUG_WEB_PROXY_SYSTEM_PROMPT.contains(fullSchemas));
    }

    @Test
    public void stubOlderToolResultCompactsBulkyArraysAndPreservesSmallResults() throws Exception {
        JSONObject small = new JSONObject().put("ok", true).put("count", 1);
        assertEquals(small.toString(), NativeToolExecutor.stubOlderToolResult("tasks_query", small).toString());

        JSONArray tasks = new JSONArray();
        for (int i = 0; i < 20; i++) {
            tasks.put(new JSONObject()
                    .put("id", "task-" + i)
                    .put("title", "Detailed task number " + i)
                    .put("notes", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
        }
        JSONObject bulky = new JSONObject().put("ok", true).put("tasks", tasks);
        JSONObject stub = NativeToolExecutor.stubOlderToolResult("tasks_query", bulky);
        assertTrue(stub.optBoolean("stubbed", false));
        assertEquals(20, stub.getInt("tasks_count"));
        assertEquals(12, stub.getJSONArray("tasks_index").length());
        assertTrue(stub.toString().length() < bulky.toString().length());

        // propose_workspace_changes is never stubbed
        assertFalse(NativeToolExecutor.stubOlderToolResult("propose_workspace_changes", bulky).optBoolean("stubbed", false));
    }

    @Test
    public void databaseV17AndToolTraceSanitizationAndRecordingWork() throws Exception {
        assertTrue(
                "DATABASE_VERSION must remain >= 17 (found " + DatabaseHelper.DATABASE_VERSION + ")",
                DatabaseHelper.DATABASE_VERSION >= 17);
        assertEquals("[]", DatabaseHelper.sanitizeToolTraceJson(""));
        assertEquals("[]", DatabaseHelper.sanitizeToolTraceJson("{broken"));

        java.util.List<JSONObject> trace = new java.util.ArrayList<>();
        java.util.Map<String, Long> starts = new java.util.HashMap<>();
        starts.put("call-1", System.currentTimeMillis() - 50L);
        AndroidBridge.recordToolTraceEntry(trace, starts, "call-1", "workspace_search", "Searching workspace", "done", "3 hits\nline 2");
        AndroidBridge.recordToolTraceEntry(trace, starts, "call-1", "workspace_search", "Searching workspace", "error", "Timeout");
        assertEquals(1, trace.size());
        String json = AndroidBridge.serializeToolTrace(trace);
        JSONArray parsed = DatabaseHelper.parseToolTraceArray(json);
        assertEquals(1, parsed.length());
        assertEquals("error", parsed.getJSONObject(0).getString("status"));
        assertEquals("Timeout", parsed.getJSONObject(0).getString("summary"));

        JSONArray huge = new JSONArray();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 260; i++) sb.append('z');
        for (int i = 0; i < 30; i++) {
            huge.put(new JSONObject()
                    .put("id", "id-" + i)
                    .put("name", "tasks_query")
                    .put("label", "Query " + i)
                    .put("status", "weird")
                    .put("summary", sb.toString())
                    .put("durationMs", -5));
        }
        JSONArray sanitized = DatabaseHelper.parseToolTraceArray(huge.toString());
        assertEquals(24, sanitized.length());
        assertEquals("done", sanitized.getJSONObject(0).getString("status"));
        assertFalse(sanitized.getJSONObject(0).has("durationMs"));
        assertTrue(sanitized.getJSONObject(0).getString("summary").length() <= 160);
    }

    @Test
    public void subtaskBooleanParsingAndChecklistExtractionWork() throws Exception {
        assertTrue(DatabaseHelper.parseSubtaskDone(Boolean.TRUE));
        assertTrue(DatabaseHelper.parseSubtaskDone(1));
        assertTrue(DatabaseHelper.parseSubtaskDone("true"));
        assertTrue(DatabaseHelper.parseSubtaskDone("TRUE"));
        assertTrue(DatabaseHelper.parseSubtaskDone("1"));
        assertTrue(DatabaseHelper.parseSubtaskDone("yes"));
        assertFalse(DatabaseHelper.parseSubtaskDone(Boolean.FALSE));
        assertFalse(DatabaseHelper.parseSubtaskDone(0));
        assertFalse(DatabaseHelper.parseSubtaskDone("false"));
        assertFalse(DatabaseHelper.parseSubtaskDone("0"));
        assertFalse(DatabaseHelper.parseSubtaskDone(null));

        DatabaseHelper.ExtractedNoteSubtasks parsed =
                DatabaseHelper.extractChecklistSubtasksFromNotes(
                        "Overview\nSubtasks:\n- [ ] Draft outline\n* [x] Share link");
        assertEquals("Overview", parsed.cleanedNotes);
        assertEquals(2, parsed.subtasks.length());
        assertEquals("Draft outline", parsed.subtasks.getJSONObject(0).getString("title"));
        assertFalse(parsed.subtasks.getJSONObject(0).getBoolean("done"));
        assertEquals("Share link", parsed.subtasks.getJSONObject(1).getString("title"));
        assertTrue(parsed.subtasks.getJSONObject(1).getBoolean("done"));
    }

    @Test
    public void geminiStreamErrorAndBlockHandlingIgnoresNullsRetriesTransientAndRedactsKeys() throws Exception {
        // Null/empty error or blockReason must NOT abort a healthy stream.
        StringBuilder raw = new StringBuilder();
        java.util.List<AndroidBridge.NativeToolCall> calls = new java.util.ArrayList<>();
        boolean[] sawThinking = new boolean[] { false };
        String[] sig = new String[] { null };
        AndroidBridge.ChunkListener noop = text -> { };
        String healthy = new JSONObject()
                .put("error", JSONObject.NULL)
                .put("promptFeedback", new JSONObject().put("blockReason", JSONObject.NULL))
                .put("candidates", new JSONArray().put(new JSONObject()
                        .put("content", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", "Hello"))))
                        .put("finishReason", "STOP")))
                .toString();
        assertEquals("STOP", NativeToolExecutor.consumeGeminiNativeEvent(healthy, raw, calls, sawThinking, sig, noop));
        assertEquals("Hello", raw.toString());

        String unspecified = new JSONObject()
                .put("promptFeedback", new JSONObject().put("blockReason", "BLOCK_REASON_UNSPECIFIED"))
                .toString();
        assertEquals("", NativeToolExecutor.consumeGeminiNativeEvent(unspecified, raw, calls, sawThinking, sig, noop));

        // Transient 500 INTERNAL error packet throws retryable GeminiStreamTransientException.
        String internalErr = new JSONObject()
                .put("error", new JSONObject().put("code", 500).put("status", "INTERNAL").put("message", "Internal error encountered."))
                .toString();
        Exception caughtTransient = null;
        try {
            NativeToolExecutor.consumeGeminiNativeEvent(internalErr, raw, calls, sawThinking, sig, noop);
        } catch (Exception ex) {
            caughtTransient = ex;
        }
        assertTrue(caughtTransient instanceof GeminiStreamClient.GeminiStreamTransientException);
        assertTrue(AndroidBridge.isRetryableSseOrIncompleteError(caughtTransient));
        assertTrue(caughtTransient.getMessage().contains("INTERNAL"));

        // Non-transient error redacts keys and surfaces real message.
        String badKey = "AIzaSySecretTestKey12345";
        String badReq = new JSONObject()
                .put("error", new JSONObject().put("code", 400).put("status", "INVALID_ARGUMENT").put("message", "Bad key " + badKey))
                .toString();
        Exception caughtPerm = null;
        try {
            NativeToolExecutor.consumeGeminiNativeEvent(badReq, raw, calls, sawThinking, sig, noop);
        } catch (Exception ex) {
            caughtPerm = ex;
        }
        assertFalse(caughtPerm instanceof GeminiStreamClient.GeminiStreamTransientException);
        assertFalse(caughtPerm.getMessage().contains(badKey));
        assertTrue(caughtPerm.getMessage().contains("[redacted]"));

        // Genuine blockReason names the exact reason.
        String blocked = new JSONObject()
                .put("promptFeedback", new JSONObject().put("blockReason", "RECITATION"))
                .toString();
        Exception caughtBlocked = null;
        try {
            NativeToolExecutor.consumeGeminiNativeEvent(blocked, raw, calls, sawThinking, sig, noop);
        } catch (Exception ex) {
            caughtBlocked = ex;
        }
        assertTrue(caughtBlocked.getMessage().contains("RECITATION"));
    }
}
