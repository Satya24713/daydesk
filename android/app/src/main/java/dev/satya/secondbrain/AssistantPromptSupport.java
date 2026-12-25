package dev.satya.secondbrain;

import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

final class AssistantPromptSupport {
    private AssistantPromptSupport() { }

    static String escapeXmlBrackets(String s) {
        if (s == null || s.isEmpty()) return "";
        return s.replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Slim <workspace_context> for native tool-calling mode: lightweight snapshot + sanitized memoryCatalog. */
    static JSONObject compactPromptContextForNativeTools(JSONObject rawContext) throws Exception {
        JSONObject enriched = new JSONObject(rawContext.toString());
        AssistantTime.addContext(enriched);
        JSONObject slim = new JSONObject();
        String[] scalarKeys = new String[] {
            "now", "message_sent_at", "timezone",
            "current_local_datetime", "current_local_display", "current_local_weekday",
            "message_local_date", "message_local_weekday",
            "tomorrow_local_date", "tomorrow_local_weekday",
            "yesterday_local_date", "yesterday_local_weekday"
        };
        for (String k : scalarKeys) {
            if (enriched.has(k)) slim.put(k, enriched.get(k));
        }
        if (enriched.has("profile")) slim.put("profile", enriched.get("profile"));
        if (enriched.optBoolean("profile_interview", false)) slim.put("profile_interview", true);
        if (enriched.has("ui_context")) slim.put("ui_context", enriched.get("ui_context"));
        if (enriched.has("task_counts")) slim.put("task_counts", enriched.get("task_counts"));

        JSONObject buckets = enriched.optJSONObject("task_buckets");
        if (buckets != null) {
            JSONObject slimBuckets = new JSONObject();
            if (buckets.has("overdue")) slimBuckets.put("overdue", buckets.get("overdue"));
            if (buckets.has("today_open")) slimBuckets.put("today_open", buckets.get("today_open"));
            if (buckets.has("today_done")) slimBuckets.put("today_done", buckets.get("today_done"));
            for (String bKey : new String[] { "upcoming", "unscheduled" }) {
                JSONArray arr = buckets.optJSONArray(bKey);
                if (arr != null) {
                    JSONArray capped = new JSONArray();
                    for (int i = 0; i < arr.length() && i < 8; i++) capped.put(arr.get(i));
                    slimBuckets.put(bKey, capped);
                }
            }
            slim.put("task_buckets", slimBuckets);
        }

        JSONArray summaries = enriched.optJSONArray("tracker_summaries");
        if (summaries != null && summaries.length() > 0) {
            JSONArray pinnedSummaries = new JSONArray();
            JSONArray otherTrackers = new JSONArray();
            for (int i = 0; i < summaries.length(); i++) {
                JSONObject s = summaries.optJSONObject(i);
                if (s == null) continue;
                boolean pinned = s.optBoolean("pinned", false) || s.optInt("pinned", 0) != 0;
                if (pinned) {
                    pinnedSummaries.put(s);
                } else {
                    otherTrackers.put(new JSONObject()
                            .put("id", s.optString("id", ""))
                            .put("title", s.optString("title", ""))
                            .put("metric_type", s.optString("metric_type", s.optString("type", "")))
                            .put("unit", s.optString("unit", "")));
                }
            }
            if (pinnedSummaries.length() > 0) slim.put("pinned_tracker_summaries", pinnedSummaries);
            if (otherTrackers.length() > 0) slim.put("other_trackers", otherTrackers);
        }

        JSONArray catalog = enriched.optJSONArray("memoryCatalog");
        if (catalog != null && catalog.length() > 0) {
            JSONArray safeCatalog = new JSONArray();
            for (int i = 0; i < catalog.length(); i++) {
                JSONObject m = catalog.optJSONObject(i);
                if (m == null) continue;
                safeCatalog.put(new JSONObject()
                        .put("id", m.optString("id", ""))
                        .put("filename", escapeXmlBrackets(m.optString("filename", "")))
                        .put("title", escapeXmlBrackets(m.optString("title", "")))
                        .put("summary", escapeXmlBrackets(m.optString("summary", ""))));
            }
            slim.put("memoryCatalog", safeCatalog);
        }

        JSONArray recalled = enriched.optJSONArray("recalled_memories");
        if (recalled != null && recalled.length() > 0) {
            slim.put("recalled_memories", recalled);
        }
        String activeMemory = enriched.optString("active_memory", "").trim();
        if (!activeMemory.isEmpty()) {
            slim.put("active_memory", activeMemory);
        }
        JSONArray attachedDocs = enriched.optJSONArray("attached_documents");
        if (attachedDocs != null && attachedDocs.length() > 0) {
            slim.put("attached_documents", attachedDocs);
        }
        return slim;
    }

    static JSONArray buildNativeToolDeclarations() throws Exception {
        JSONArray decls = new JSONArray();

        decls.put(new JSONObject()
                .put("name", "memory_read")
                .put("description", "Read full Markdown content of one or more saved memories by exact ID from memoryCatalog.")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("ids", new JSONObject()
                                        .put("type", "array")
                                        .put("description", "List of exact memory IDs to read (max 10).")
                                        .put("items", new JSONObject().put("type", "string"))))
                        .put("required", new JSONArray().put("ids"))));

        decls.put(new JSONObject()
                .put("name", "tasks_query")
                .put("description", "Query workspace tasks filtered by status, local due date range (YYYY-MM-DD), or tag. Includes linked tracker metric_id.")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("status", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Filter by status: 'open', 'done', or 'all'. Defaults to 'open'.")
                                        .put("enum", new JSONArray().put("open").put("done").put("all")))
                                .put("date_from", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional inclusive start local date (YYYY-MM-DD)."))
                                .put("date_to", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional inclusive end local date (YYYY-MM-DD)."))
                                .put("tag", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional exact tag name to filter by.")))));

        decls.put(new JSONObject()
                .put("name", "tracker_history")
                .put("description", "Fetch tracker metadata, pre-computed stats (total, average, min, max, goal_hit_days), and recent logged entries for a specific tracker metric ID.")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("metric_id", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Exact tracker metric ID from pinned_tracker_summaries or other_trackers."))
                                .put("days", new JSONObject()
                                        .put("type", "integer")
                                        .put("description", "Number of recent days to include (default 14, max 90).")))
                        .put("required", new JSONArray().put("metric_id"))));

        decls.put(new JSONObject()
                .put("name", "workspace_search")
                .put("description", "Full-text search across tasks, journal entries, and memories (or pass empty query with scope:'journal' to fetch recent journal entries).")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("query", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Keyword or phrase to search for; empty string returns most recent entries."))
                                .put("scope", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional scope: 'all' (default), 'task', 'journal', or 'memory'.")
                                        .put("enum", new JSONArray().put("all").put("task").put("journal").put("memory")))
                                .put("date_from", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional inclusive start local date (YYYY-MM-DD) for tasks and journal entries."))
                                .put("date_to", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Optional inclusive end local date (YYYY-MM-DD) for tasks and journal entries."))
                                .put("limit", new JSONObject()
                                        .put("type", "integer")
                                        .put("description", "Maximum entries per bucket to return (default 10, max 25).")))
                        .put("required", new JSONArray().put("query"))));

        decls.put(new JSONObject()
                .put("name", "workspace_recap")
                .put("description", "Fetch a combined daily or weekly recap of tasks, journal entries, and tracker stats for a local date window (max 31 days) in one call.")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("date_from", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Inclusive start local date (YYYY-MM-DD)."))
                                .put("date_to", new JSONObject()
                                        .put("type", "string")
                                        .put("description", "Inclusive end local date (YYYY-MM-DD).")))
                        .put("required", new JSONArray().put("date_from").put("date_to"))));

        decls.put(new JSONObject()
                .put("name", "automations_list")
                .put("description", "List all scheduled AI briefings and automations (id, name, enabled, time_hhmm, days, prompt, context flags).")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject())));

        decls.put(new JSONObject()
                .put("name", "propose_workspace_changes")
                .put("description", "Stage 1 to 12 workspace actions (tasks, trackers, metric entries, journal, profile, memories, automations) for the user to review and approve. Never auto-applies.")
                .put("parameters", new JSONObject()
                        .put("type", "object")
                        .put("properties", new JSONObject()
                                .put("actions", new JSONObject()
                                        .put("type", "array")
                                        .put("description", "Array of 1-12 flat Daydesk action objects, each with a valid 'type' field.")
                                        .put("items", new JSONObject().put("type", "object"))))
                        .put("required", new JSONArray().put("actions"))));

        return decls;
    }

    static JSONArray buildGeminiTools() throws Exception {
        return new JSONArray().put(new JSONObject().put("functionDeclarations", buildNativeToolDeclarations()));
    }

    static JSONArray buildOpenAiTools() throws Exception {
        JSONArray decls = buildNativeToolDeclarations();
        JSONArray tools = new JSONArray();
        for (int i = 0; i < decls.length(); i++) {
            tools.put(new JSONObject()
                    .put("type", "function")
                    .put("function", decls.getJSONObject(i)));
        }
        return tools;
    }

    static String toolPreparingLabel(String name) {
        if ("propose_workspace_changes".equals(name)) {
            return "Drafting workspace changes…";
        }
        return toolRunningLabel(name);
    }

    static String toolRunningLabel(String name) {
        switch (name == null ? "" : name) {
            case "memory_read": return "Reading memory…";
            case "tasks_query": return "Checking tasks…";
            case "tracker_history": return "Checking tracker history…";
            case "workspace_search": return "Searching workspace…";
            case "workspace_recap": return "Building recap…";
            case "automations_list": return "Checking automations…";
            case "propose_workspace_changes": return "Preparing plan…";
            default: return "Running tool…";
        }
    }

    static String toolDoneLabel(String name) {
        switch (name == null ? "" : name) {
            case "memory_read": return "Read memory";
            case "tasks_query": return "Checked tasks";
            case "tracker_history": return "Checked tracker history";
            case "workspace_search": return "Searched workspace";
            case "workspace_recap": return "Built recap";
            case "automations_list": return "Checked automations";
            case "propose_workspace_changes": return "Plan ready for review";
            default: return "Finished tool";
        }
    }

    static JSONObject compactPromptContext(JSONObject rawContext) throws Exception {
        JSONObject compact = new JSONObject(rawContext.toString());
        compact.remove("history");
        compact.remove("custom_instructions");
        compact.remove("open_tasks");
        compact.remove("metricEntryTotals");
        compactTasksIntoContext(compact);
        compactMetricsIntoContext(compact);
        trimMetricEntriesForPrompt(compact);
        JSONArray catalog = compact.optJSONArray("memoryCatalog");
        if (catalog != null && catalog.length() > 0) {
            JSONArray safeCatalog = new JSONArray();
            for (int i = 0; i < catalog.length(); i++) {
                JSONObject m = catalog.optJSONObject(i);
                if (m == null) continue;
                JSONObject copy = new JSONObject(m.toString());
                copy.put("filename", escapeXmlBrackets(m.optString("filename", "")));
                copy.put("title", escapeXmlBrackets(m.optString("title", "")));
                copy.put("summary", escapeXmlBrackets(m.optString("summary", "")));
                safeCatalog.put(copy);
            }
            compact.put("memoryCatalog", safeCatalog);
        }
        return compact;
    }

    static void compactTasksIntoContext(JSONObject compact) throws Exception {
        if (!compact.has("task_buckets") || !compact.has("tasks")) return;
        JSONArray tasks = compact.optJSONArray("tasks");
        JSONArray recentDone = new JSONArray();
        JSONObject taskNotes = new JSONObject();
        if (tasks != null) {
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                boolean done = t.optBoolean("done", false) || t.optInt("done", 0) != 0;
                if (done) {
                    if (recentDone.length() < 10) {
                        recentDone.put(new JSONObject()
                                .put("id", t.optString("id", ""))
                                .put("title", t.optString("title", ""))
                                .put("completed_date_local", t.isNull("completed_date_local") ? JSONObject.NULL : t.opt("completed_date_local")));
                    }
                } else {
                    String notes = t.optString("notes", "").trim();
                    String id = t.optString("id", "");
                    if (!notes.isEmpty() && !id.isEmpty()) taskNotes.put(id, notes);
                }
            }
        }
        compact.remove("tasks");
        if (recentDone.length() > 0) compact.put("recent_done", recentDone);
        if (taskNotes.length() > 0) compact.put("open_task_notes", taskNotes);
    }

    static void compactMetricsIntoContext(JSONObject compact) throws Exception {
        if (!compact.has("tracker_summaries") || !compact.has("metrics")) return;
        JSONArray metrics = compact.optJSONArray("metrics");
        JSONObject extraMeta = new JSONObject();
        if (metrics != null) {
            for (int i = 0; i < metrics.length(); i++) {
                JSONObject m = metrics.optJSONObject(i);
                if (m == null) continue;
                String id = m.optString("id", "");
                if (id.isEmpty()) continue;
                JSONObject extra = buildTrackerExtraMetadata(m);
                if (extra.length() > 0) extraMeta.put(id, extra);
            }
        }
        compact.remove("metrics");
        if (extraMeta.length() > 0) compact.put("tracker_metadata", extraMeta);
    }

    static JSONObject buildTrackerExtraMetadata(JSONObject m) throws Exception {
        JSONObject extra = new JSONObject();
        String cat = m.optString("category", "").trim();
        String tags = m.optString("tags", "").trim();
        String notes = m.optString("notes", "").trim();
        if (!cat.isEmpty()) extra.put("category", cat);
        if (!tags.isEmpty()) extra.put("tags", tags);
        if (!notes.isEmpty()) extra.put("notes", notes);
        return extra;
    }

    static void trimMetricEntriesForPrompt(JSONObject compact) throws Exception {
        JSONArray entries = compact.optJSONArray("metricEntries");
        if (entries == null || entries.length() <= 60) return;
        JSONArray trimmed = new JSONArray();
        java.util.HashMap<String, Integer> perMetric = new java.util.HashMap<>();
        for (int i = 0; i < entries.length() && trimmed.length() < 60; i++) {
            JSONObject e = entries.optJSONObject(i);
            if (e == null) continue;
            String mid = e.optString("metric_id", "");
            int count = perMetric.containsKey(mid) ? perMetric.get(mid) : 0;
            if (count >= 8) continue;
            perMetric.put(mid, count + 1);
            trimmed.put(e);
        }
        compact.put("metricEntries", trimmed);
    }

    static void appendAttachedDocumentsXml(StringBuilder sb, JSONArray attachedDocs) {
        if (attachedDocs == null || attachedDocs.length() == 0) return;
        for (int i = 0; i < attachedDocs.length(); i++) {
            JSONObject doc = attachedDocs.optJSONObject(i);
            if (doc == null) continue;
            String safeName = doc.optString("name", "document.txt")
                    .replace("\"", "'")
                    .replace("\n", " ")
                    .replace("\r", " ")
                    .trim();
            if (safeName.isEmpty()) safeName = "document.txt";
            String safeContent = doc.optString("content", "")
                    .replace("</attached_document>", "&lt;/attached_document&gt;");
            if (safeContent.trim().isEmpty()) continue;
            sb.append("<attached_document name=\"").append(safeName).append("\">\n")
                    .append(safeContent)
                    .append("\n</attached_document>\n\n");
        }
    }

    static String formatHistoryTurn(JSONObject h, boolean isAssistant, String timezone) {
        String text = h.optString("content", "").trim();
        String proposalSummary = h.optString("proposal_summary", "").trim();
        if (isAssistant) {
            if (text.isEmpty() && proposalSummary.isEmpty()) return "";
            try {
                JSONObject compactReply = new JSONObject().put("reply", text);
                if (!proposalSummary.isEmpty()) {
                    String status = h.optBoolean("applied", false) ? "applied" : "pending";
                    compactReply.put("proposal_status", status);
                    compactReply.put("proposal_summary", proposalSummary);
                }
                return compactReply.toString();
            } catch (Exception ignored) {
                return text;
            }
        }
        JSONArray attachedDocs = h.optJSONArray("attached_documents");
        boolean hasDocs = attachedDocs != null && attachedDocs.length() > 0;
        if (text.isEmpty() && !hasDocs) return "";
        StringBuilder sb = new StringBuilder();
        if (hasDocs) {
            appendAttachedDocumentsXml(sb, attachedDocs);
        }
        if (!text.isEmpty()) {
            String sentAt = h.optString("sent_at", "").trim();
            boolean prefixed = false;
            if (!sentAt.isEmpty()) {
                try {
                    String local = AssistantTime.localDateTime(sentAt, timezone);
                    sb.append("[Sent ").append(local.substring(0, 16).replace('T', ' ')).append("] ").append(text);
                    prefixed = true;
                } catch (Exception ignored) { }
            }
            if (!prefixed) sb.append(text);
        }
        return sb.toString().trim();
    }

    static String buildUserProfileContextBlock(JSONObject promptContext) {
        JSONObject profile = promptContext != null ? promptContext.optJSONObject("profile") : null;
        String profileMd = profile != null ? profile.optString("profile_md", "").trim() : "";
        String profileState = DatabaseHelper.classifyProfileMd(profileMd);
        boolean interview = promptContext != null && promptContext.optBoolean("profile_interview", false);

        StringBuilder sb = new StringBuilder();
        sb.append("<user_profile_context status=\"").append(profileState).append("\"");
        if (interview) sb.append(" interview=\"true\"");
        sb.append(">\n");

        if (interview) {
            sb.append("MODE: Build with AI Profile Interview.\n");
            if (!profileMd.isEmpty() && !"empty".equals(profileState)) {
                sb.append("Current Profile.md:\n").append(escapeXmlBrackets(profileMd)).append("\n\n");
            }
            sb.append("Instructions: Run a warm, concise interview asking 1-2 focused questions at a time across 3-4 short turns covering: ")
              .append("(1) About Me (role/background), (2) Daily Rhythm (wake/sleep/peak focus hours), ")
              .append("(3) Current Focus & Goals, and (4) Preferences & Setup (how they like reminders, tone, planning style). ")
              .append("Once you have enough context (or the user asks to wrap up), propose a SINGLE profile action with mode:'replace' ")
              .append("containing the finished Profile.md (<= 2,000 chars, using headings ## About Me, ## Daily Rhythm, ## Current Focus & Goals, ## Preferences & Setup) ")
              .append("so the user can review and tap Save to Profile.\n");
        } else if ("empty".equals(profileState)) {
            sb.append("The user's Profile.md is currently blank. ")
              .append("NEVER hijack a direct request (e.g. adding a task, logging a tracker, answering a question) — fulfill their request first, ")
              .append("and only optionally add a brief, low-key offer to help set up their profile.\n");
        } else if ("minimal".equals(profileState)) {
            sb.append("Profile.md (partial — strictly separate from Memories):\n")
              .append(escapeXmlBrackets(profileMd)).append("\n\n")
              .append("Progressive Enrichment: Use what is here, and whenever durable personal facts (role, daily rhythm, active goals, preferences) ")
              .append("come up naturally, propose a surgical profile action (mode:'append_section' or mode:'patch') without nagging.\n");
        } else {
            sb.append("Profile.md (always-on identity context — strictly separate from Memories):\n")
              .append(escapeXmlBrackets(profileMd)).append("\n\n")
              .append("Routing rule:\n")
              .append("- Identity, daily routine, active goals, preferences -> Profile.md (profile action with mode:'patch' or 'append_section')\n")
              .append("- Project notes, syllabi, specs, logs -> Memories (*.md)\n")
              .append("- Daily reflections/events -> Journal\n");
        }
        sb.append("</user_profile_context>");
        return sb.toString();
    }

    static String buildUserTurnWithContext(String userPrompt, JSONObject promptContext) {
        StringBuilder sb = new StringBuilder();
        String activeMemory = promptContext.optString("active_memory", "").trim();
        JSONArray attachedDocs = promptContext.optJSONArray("attached_documents");
        String profileBlock = buildUserProfileContextBlock(promptContext);

        JSONObject workspacePayload = promptContext;
        try {
            workspacePayload = new JSONObject(promptContext.toString());
            workspacePayload.remove("active_memory");
            workspacePayload.remove("attached_documents");
            workspacePayload.remove("profile_interview");
            JSONObject wsProfile = workspacePayload.optJSONObject("profile");
            if (wsProfile != null) {
                JSONObject slimProfile = new JSONObject();
                if (wsProfile.has("name")) slimProfile.put("name", wsProfile.get("name"));
                if (wsProfile.has("timezone")) slimProfile.put("timezone", wsProfile.get("timezone"));
                workspacePayload.put("profile", slimProfile);
            }
        } catch (Exception ignored) { }

        if (!profileBlock.isEmpty()) {
            sb.append(profileBlock).append("\n\n");
        }
        if (!activeMemory.isEmpty()) {
            sb.append("<active_memory_context>\n").append(activeMemory).append("\n</active_memory_context>\n\n");
        }
        sb.append("<workspace_context>\n").append(workspacePayload.toString()).append("\n</workspace_context>\n\n");
        appendAttachedDocumentsXml(sb, attachedDocs);
        String repairErr = promptContext.optString("validation_repair_error", "").trim();
        if (!repairErr.isEmpty()) {
            sb.append("<validation_fix_required>\n").append(repairErr).append("\n</validation_fix_required>\n\n");
        }
        sb.append("<user_message>\n").append(userPrompt).append("\n</user_message>");
        return sb.toString();
    }

    static final int IMAGE_TOKEN_BUDGET = 1024;
    static final int TOOL_SCHEMA_TOKEN_OVERHEAD = 1200;

    static int estimateTokens(String text) {
        if (text == null || text.isEmpty()) return 0;
        return (text.length() + 3) / 4;
    }

    static int estimateModelContextCeiling(String model) {
        String lower = model == null ? "" : model.toLowerCase(Locale.US);
        if (lower.startsWith("gemma-")) return 32_000;
        if (lower.startsWith("gemini-")) return 128_000;
        if (lower.startsWith("gpt-4o") || lower.startsWith("gpt-5")
                || lower.startsWith("o1") || lower.startsWith("o3") || lower.startsWith("o4")
                || lower.contains("claude")) {
            return 128_000;
        }
        return 32_000;
    }

    static JSONArray trimHistoryToBudget(JSONArray history, String timezone, int maxHistoryTokens) {
        JSONArray kept = new JSONArray();
        if (history == null || history.length() == 0 || maxHistoryTokens <= 0) return kept;
        java.util.ArrayList<JSONObject> selected = new java.util.ArrayList<>();
        int used = 0;
        for (int i = history.length() - 1; i >= 0; i--) {
            JSONObject h = history.optJSONObject(i);
            if (h == null) continue;
            boolean isAssistant = "assistant".equals(h.optString("role"));
            String text = formatHistoryTurn(h, isAssistant, timezone);
            if (text.isEmpty()) continue;
            int cost = estimateTokens(text) + 12;
            if (used + cost > maxHistoryTokens) break;
            used += cost;
            selected.add(h);
        }
        for (int i = selected.size() - 1; i >= 0; i--) {
            kept.put(selected.get(i));
        }
        return kept;
    }

    static int computeHistoryTokenBudget(
            String model,
            String systemPrompt,
            String finalUserTurn,
            JSONArray images,
            int maxOutputTokens,
            boolean withTools) {
        int ceiling = estimateModelContextCeiling(model);
        int fixed = estimateTokens(systemPrompt)
                + estimateTokens(finalUserTurn)
                + (images != null ? images.length() * IMAGE_TOKEN_BUDGET : 0)
                + (withTools ? TOOL_SCHEMA_TOKEN_OVERHEAD : 0)
                + maxOutputTokens
                + 512;
        return Math.max(0, ceiling - fixed);
    }

    // Matches vLLM/SGLang/Together/Fireworks OpenAI-compatible templates: send both enable_thinking and thinking.
    static JSONObject openAiThinkingKwargs(boolean thinkingEnabled) throws Exception {
        return new JSONObject()
            .put("enable_thinking", thinkingEnabled)
            .put("thinking", thinkingEnabled);
    }

    // Gemini 2.5 uses thinkingBudget (0 disables, capped at 2048 when on);
    // Gemini 3.x / 4.x / *-latest reject thinkingBudget and use thinkingLevel ("MINIMAL" when off, "MEDIUM" when on).
    static JSONObject geminiThinkingConfig(String modelId, boolean thinkingEnabled) throws Exception {
        String lower = modelId == null ? "" : modelId.toLowerCase(Locale.US);
        JSONObject cfg = new JSONObject().put("includeThoughts", thinkingEnabled);
        if (lower.startsWith("gemini-2.5")) {
            cfg.put("thinkingBudget", thinkingEnabled ? AndroidBridge.GEMINI_THINKING_BUDGET_ON : 0);
        } else {
            cfg.put("thinkingLevel", thinkingEnabled ? "MEDIUM" : "MINIMAL");
        }
        return cfg;
    }

}
