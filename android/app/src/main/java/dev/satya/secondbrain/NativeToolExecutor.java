package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Runs native function-calling loops (Gemini & OpenAI-compatible) for {@link AndroidBridge}. */
final class NativeToolExecutor {
    private static final int MAX_NATIVE_TOOL_ROUNDS = 5;
    private static final int MAX_AUTOMATION_TOOL_ROUNDS = 3;
    private static final long TOOL_REJECTION_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final ConcurrentHashMap<String, Long> toolRejectedModels = new ConcurrentHashMap<>();

    private final Context appContext;
    private final DatabaseHelper dbHelper;
    private final SharedPreferences prefs;
    private final AndroidBridge bridge;

    NativeToolExecutor(Context appContext, DatabaseHelper dbHelper, SharedPreferences prefs, AndroidBridge bridge) {
        this.appContext = appContext != null ? appContext.getApplicationContext() : null;
        this.dbHelper = dbHelper;
        this.prefs = prefs;
        this.bridge = bridge;
    }

    static boolean isToolRejectionFresh(String cacheKey) {
        Long rejectedAt = toolRejectedModels.get(cacheKey);
        if (rejectedAt == null) return false;
        if (System.currentTimeMillis() - rejectedAt < TOOL_REJECTION_TTL_MS) return true;
        toolRejectedModels.remove(cacheKey, rejectedAt);
        return false;
    }

    static void recordToolRejection(String cacheKey) {
        if (cacheKey != null && !cacheKey.isEmpty()) {
            toolRejectedModels.put(cacheKey, System.currentTimeMillis());
        }
    }

    static boolean looksLikeToolRejection(int statusCode, String errBody) {
        if (statusCode < 400 || statusCode >= 500 || statusCode == 401 || statusCode == 403 || statusCode == 429) {
            return false;
        }
        String lower = errBody == null ? "" : errBody.toLowerCase(Locale.US);
        return lower.contains("tool") || lower.contains("function") || lower.contains("declaration")
                || lower.contains("not support") || lower.contains("unsupported");
    }

    static boolean shouldAttemptNativeTools(boolean useGemini, String requestedModel, String baseUrl) {
        String lowerModel = requestedModel == null ? "" : requestedModel.toLowerCase(Locale.US);
        if (useGemini && lowerModel.startsWith("gemma-")) return false;
        String cacheKey = (useGemini ? "gemini:" : ("openai:" + (baseUrl == null ? "" : baseUrl) + ":")) + lowerModel;
        return !isToolRejectionFresh(cacheKey);
    }



    private static String buildCallSignature(String name, String rawArgs) {
        String safeName = name == null ? "" : name.trim().toLowerCase(Locale.US);
        String trimmed = rawArgs == null ? "{}" : rawArgs.trim();
        try {
            return safeName + ":" + new JSONObject(trimmed).toString();
        } catch (Exception ignored) {
            return safeName + ":" + trimmed;
        }
    }

    JSONObject executeNativeToolCall(
            AndroidBridge.NativeToolCall call,
            String userPrompt,
            String timezone,
            JSONArray[] stagedActionsHolder,
            AndroidBridge.ChunkListener listener) throws Exception {
        return executeNativeToolCall(call, userPrompt, timezone, stagedActionsHolder, listener, new java.util.HashSet<>(), true, null, new boolean[]{false});
    }

    JSONObject executeNativeToolCall(
            AndroidBridge.NativeToolCall call,
            String userPrompt,
            String timezone,
            JSONArray[] stagedActionsHolder,
            AndroidBridge.ChunkListener listener,
            java.util.Set<String> failedCallSignatures,
            boolean allowProposals,
            JSONObject autonomyPolicy,
            boolean[] autoApplyHolder) throws Exception {
        String label = AndroidBridge.toolRunningLabel(call.name);
        listener.phase("tool_running");
        listener.toolStart(call.id, call.name, label);

        String callSignature = buildCallSignature(call.name, call.argumentsJson);
        if (failedCallSignatures != null && failedCallSignatures.contains(callSignature)) {
            String err = "Repeated identical failing tool call for " + call.name + ".";
            listener.toolError(call.id, call.name, "Skipped duplicate call", err);
            return NativeToolValidation.buildErrorPayload(
                    call.name,
                    err,
                    "You already attempted this exact tool call with identical arguments and it failed. Change the arguments, try a different tool, or explain the limitation to the user.");
        }

        if (call.malformed) {
            String reason = call.malformedReason != null ? call.malformedReason : "Malformed tool call arguments";
            listener.toolError(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), reason);
            if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
            return NativeToolValidation.buildErrorPayload(call.name, reason, null);
        }

        JSONObject args;
        try {
            String rawArgs = call.argumentsJson == null || call.argumentsJson.trim().isEmpty() ? "{}" : call.argumentsJson;
            args = new JSONObject(rawArgs);
        } catch (org.json.JSONException e) {
            String err = "Tool arguments must be a valid JSON object: " + e.getMessage();
            listener.toolError(call.id, call.name, "Invalid tool arguments", err);
            if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
            return NativeToolValidation.buildErrorPayload(call.name, err, null);
        }

        NativeToolValidation.ValidationResult validation = NativeToolValidation.validate(call.name, args);
        if (!validation.ok) {
            String pillLabel = validation.unknownTool ? "Unknown tool" : "Retrying tool…";
            listener.toolError(call.id, call.name, pillLabel, validation.uiDetail);
            if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
            return validation.errorPayload;
        }

        try {
            switch (call.name) {
                case "memory_read": {
                    JSONObject res = dbHelper.readMemoriesForAi(validation.ids);
                    int count = res.optJSONArray("memories") != null ? res.optJSONArray("memories").length() : 0;
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), count + (count == 1 ? " memory" : " memories"));
                    return res.put("ok", true);
                }
                case "tasks_query": {
                    JSONObject res = dbHelper.queryTasksForAi(validation.status, validation.dateFrom, validation.dateTo, validation.tag, timezone);
                    int count = res.optInt("count", 0);
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), count + (count == 1 ? " task" : " tasks"));
                    return res.put("ok", true);
                }
                case "brain_lint": {
                    JSONArray allBrainMems = dbHelper.listMemories(true);
                    JSONObject report = BrainEngine.analyzeBrain(allBrainMems);
                    HybridSearchEngine.enrichBrainHealthWithSemanticDuplicates(report, dbHelper, allBrainMems);
                    int score = report.optInt("healthScore", 100);
                    int pages = report.optInt("totalPages", 0);
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name),
                            pages + " pages · " + score + "% health");
                    return report.put("ok", true);
                }
                case "reminders_query": {
                    JSONObject res = dbHelper.queryRemindersForAi(validation.section, validation.query, timezone);
                    int count = res.optInt("count", 0);
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), count + (count == 1 ? " reminder" : " reminders"));
                    return res.put("ok", true);
                }
                case "tracker_history": {
                    JSONObject res = dbHelper.queryTrackerHistoryForAi(validation.metricId, validation.days, timezone);
                    int count = res.optInt("count", 0);
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), count + (count == 1 ? " entry" : " entries"));
                    return res.put("ok", true);
                }
                case "workspace_search": {
                    JSONObject res = dbHelper.searchWorkspaceForAi(validation.query, validation.scope, validation.dateFrom, validation.dateTo, validation.limit, timezone, LocalEmbedder.getInstance(appContext));
                    int count = res.optInt("count", 0);
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), count + (count == 1 ? " match" : " matches"));
                    return res.put("ok", true);
                }
                case "workspace_recap": {
                    JSONObject res = dbHelper.queryWorkspaceRecapForAi(validation.dateFrom, validation.dateTo, timezone);
                    JSONObject counts = res.optJSONObject("counts");
                    int tCount = counts != null ? counts.optInt("tasks", 0) : 0;
                    int jCount = counts != null ? counts.optInt("journal", 0) : 0;
                    int mCount = counts != null ? counts.optInt("trackers", 0) : 0;
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name),
                            tCount + " tasks · " + jCount + " journal · " + mCount + " trackers");
                    return res.put("ok", true);
                }
                case "automations_list": {
                    JSONArray automations = dbHelper.listAutomations();
                    int count = automations.length();
                    listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name),
                            count + (count == 1 ? " automation" : " automations"));
                    return new JSONObject()
                            .put("ok", true)
                            .put("automations", automations)
                            .put("count", count);
                }
                case "skill_read": {
                    JSONObject res = SkillRegistry.readSkillForAi(appContext, dbHelper, validation.slug);
                    if (res.optBoolean("ok", false)) {
                        listener.toolDone(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), res.optString("title", validation.slug));
                    } else {
                        listener.toolError(call.id, call.name, "Skill not found", res.optString("error", "Skill not found"));
                        if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
                    }
                    return res;
                }
                case "propose_workspace_changes": {
                    if (!allowProposals) {
                        String err = "Proposals are disabled for this background automation.";
                        listener.toolError(call.id, call.name, "Proposals disabled", err);
                        if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
                        return NativeToolValidation.buildErrorPayload(
                                call.name,
                                err,
                                "Reply with a text-only briefing without calling propose_workspace_changes.");
                    }
                    JSONArray validated;
                    try {
                        validated = AssistantValidation.actions(validation.actions, timezone);
                    } catch (AssistantValidation.PlanValidationException valErr) {
                        String err = "Action validation failed: " + valErr.detail;
                        listener.toolError(call.id, call.name, "Retrying plan…", valErr.detail);
                        if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
                        return NativeToolValidation.buildErrorPayload(
                                call.name,
                                err,
                                "Fix the invalid action fields and call propose_workspace_changes again.");
                    }
                    java.util.List<String> missingIds = dbHelper.findMissingActionIds(validated);
                    if (!missingIds.isEmpty()) {
                        String err = "Referenced non-existent IDs: " + missingIds + ".";
                        listener.toolError(call.id, call.name, "Retrying plan…", "Missing IDs: " + missingIds);
                        if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
                        return NativeToolValidation.buildErrorPayload(
                                call.name,
                                err,
                                "Copy exact IDs from <workspace_context> or read tools and call propose_workspace_changes again.");
                    }
                    AssistantTime.preserveRequestedTaskTime(validated, userPrompt, timezone);
                    boolean replacedPrevious = stagedActionsHolder[0] != null && stagedActionsHolder[0].length() > 0;
                    stagedActionsHolder[0] = validated;
                    JSONArray consolidationHints = new JSONArray();
                    try {
                        JSONArray allMems = null;
                        for (int idx = 0; idx < validated.length(); idx++) {
                            JSONObject act = validated.optJSONObject(idx);
                            if (act != null && "memory".equals(act.optString("type"))) {
                                if (allMems == null) allMems = dbHelper.listMemories(true);
                                JSONArray similar = HybridSearchEngine.hybridFindSimilarPages(
                                        dbHelper, LocalEmbedder.getInstance(appContext), allMems,
                                        act.optString("title", ""), act.optString("filename", ""), act.optString("content", ""));
                                if (similar.length() > 0) {
                                    consolidationHints.put(new JSONObject()
                                            .put("proposedTitle", act.optString("title", ""))
                                            .put("similarExisting", similar));
                                }
                            }
                        }
                    } catch (Exception ignored) { }
                    boolean forceApprovalForDuplicates = consolidationHints.length() > 0;
                    boolean willAutoApply = !forceApprovalForDuplicates
                            && autonomyPolicy != null
                            && AutonomyPolicy.canAutoApply(autonomyPolicy, validated, validation.requireApproval, userPrompt);
                    if (autoApplyHolder != null && autoApplyHolder.length > 0) {
                        autoApplyHolder[0] = willAutoApply;
                    }
                    int count = validated.length();
                    String doneLabel = willAutoApply ? "Applied automatically" : AndroidBridge.toolDoneLabel(call.name);
                    listener.toolDone(call.id, call.name, doneLabel, count + (count == 1 ? " change" : " changes"));
                    String executionMode = willAutoApply ? "auto_applied" : "staged_for_review";
                    String note = willAutoApply
                            ? "Changes will be applied automatically under the user's AI Autonomy policy (with 1-tap Undo). Confirm concisely in past tense."
                            : (forceApprovalForDuplicates
                                ? "Similar Brain page(s) already exist (see consolidation_hints). Proposal staged for user review — mention the existing page and ask whether to merge/patch or create a separate page."
                                : (replacedPrevious
                                    ? "Proposal staged for user review (replaced the earlier proposal from this turn). Do not auto-apply; now reply concisely in plain Markdown describing all staged changes prospectively."
                                    : "Proposal staged for user review. Do not auto-apply; now reply concisely in plain Markdown describing the proposed changes prospectively."));
                    JSONObject toolResp = new JSONObject()
                            .put("ok", true)
                            .put("staged_count", count)
                            .put("execution_mode", executionMode)
                            .put("note", note);
                    if (consolidationHints.length() > 0) {
                        toolResp.put("consolidation_hints", consolidationHints);
                    }
                    return toolResp;
                }
                default: {
                    String err = "Unknown tool: " + call.name;
                    listener.toolError(call.id, call.name, "Unknown tool", err);
                    if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
                    return NativeToolValidation.buildErrorPayload(call.name, err, null);
                }
            }
        } catch (Exception ex) {
            String err = ex.getMessage() != null ? ex.getMessage() : "Tool execution failed";
            listener.toolError(call.id, call.name, AndroidBridge.toolDoneLabel(call.name), err);
            if (failedCallSignatures != null) failedCallSignatures.add(callSignature);
            String hint = "tracker_history".equals(call.name) && err.startsWith("Tracker metric not found:")
                    ? "Copy the exact metric_id from pinned_tracker_summaries or other_trackers in <workspace_context> and call tracker_history again."
                    : null;
            return NativeToolValidation.buildErrorPayload(call.name, err, hint);
        }
    }

    JSONObject runNativeToolLoop(
            boolean useGemini,
            String geminiKey,
            String baseUrl,
            String openAiKey,
            String userPrompt,
            JSONObject contextObj,
            AndroidBridge.ChunkListener activeListener,
            long deadlineAt,
            int expectedGen,
            int expectedAssistantGen,
            String requestedModel,
            JSONArray images,
            boolean thinkingEnabled) throws Exception {
        AndroidBridge.CancelCheck cancelCheck = () -> bridge.closed || bridge.bridgeGeneration.get() != expectedGen || bridge.assistantGeneration.get() != expectedAssistantGen;
        String timezone = contextObj.optString("timezone", TimeZone.getDefault().getID());
        JSONObject slimContext = AndroidBridge.compactPromptContextForNativeTools(contextObj);
        JSONArray history = contextObj.optJSONArray("history");
        String finalUserTurn = AssistantPromptSupport.buildUserTurnWithContext(userPrompt, slimContext);
        JSONArray[] stagedActionsHolder = new JSONArray[] { new JSONArray() };
        boolean[] autoApplyHolder = new boolean[] { false };
        JSONObject autonomyPolicy = contextObj.optJSONObject("autonomy_policy");

        String baseSystemPrompt = AssistantPromptSupport.isLocalWebProxyMode(BuildConfig.DEBUG, useGemini, baseUrl)
                ? AssistantPromptSupport.DEBUG_WEB_PROXY_SYSTEM_PROMPT
                : AndroidBridge.NATIVE_TOOLS_SYSTEM_PROMPT;
        String effectiveSystemPrompt = AndroidBridge.buildEffectiveSystemPrompt(baseSystemPrompt, bridge.getCustomInstructions());
        if (useGemini) {
            return runGeminiNativeToolLoop(geminiKey, userPrompt, timezone, history, finalUserTurn, images, requestedModel, thinkingEnabled, stagedActionsHolder, autoApplyHolder, autonomyPolicy, activeListener, deadlineAt, cancelCheck, MAX_NATIVE_TOOL_ROUNDS, effectiveSystemPrompt, AndroidBridge.buildGeminiTools(), true, bridge.deadlines, bridge.activeAssistantConn);
        }
        return runOpenAiNativeToolLoop(baseUrl, openAiKey, userPrompt, timezone, history, finalUserTurn, images, requestedModel, thinkingEnabled, stagedActionsHolder, autoApplyHolder, autonomyPolicy, activeListener, deadlineAt, cancelCheck, MAX_NATIVE_TOOL_ROUNDS, effectiveSystemPrompt, AndroidBridge.buildOpenAiTools(), true, bridge.deadlines, bridge.activeAssistantConn);
    }

    static JSONObject runHeadlessAutomationLoop(
            Context ctx,
            DatabaseHelper dbHelper,
            SharedPreferences prefs,
            boolean useGemini,
            String geminiKey,
            String baseUrl,
            String openAiKey,
            String userPrompt,
            JSONObject contextObj,
            boolean allowProposals,
            long deadlineAt,
            ScheduledExecutorService scheduler) throws Exception {
        NativeToolExecutor executor = new NativeToolExecutor(ctx, dbHelper, prefs, null);
        String timezone = contextObj.optString("timezone", TimeZone.getDefault().getID());
        JSONObject slimContext = AndroidBridge.compactPromptContextForNativeTools(contextObj);
        String finalUserTurn = AssistantPromptSupport.buildUserTurnWithContext(userPrompt, slimContext);
        JSONArray[] stagedActionsHolder = new JSONArray[] { new JSONArray() };
        boolean[] autoApplyHolder = new boolean[] { false };
        AndroidBridge.ChunkListener noopListener = text -> { };
        AndroidBridge.CancelCheck neverCancelled = () -> false;
        String systemPrompt = AssistantPromptSupport.AUTOMATION_SYSTEM_PROMPT;
        String defaultModel = AndroidBridge.CANDIDATE_MODELS[0];
        if (useGemini) {
            return executor.runGeminiNativeToolLoop(
                    geminiKey, userPrompt, timezone, new JSONArray(), finalUserTurn, new JSONArray(), defaultModel, false,
                    stagedActionsHolder, autoApplyHolder, null, noopListener, deadlineAt, neverCancelled,
                    MAX_AUTOMATION_TOOL_ROUNDS, systemPrompt, AssistantPromptSupport.buildGeminiAutomationTools(allowProposals), allowProposals, scheduler, null);
        }
        return executor.runOpenAiNativeToolLoop(
                baseUrl, openAiKey, userPrompt, timezone, new JSONArray(), finalUserTurn, new JSONArray(), defaultModel, false,
                stagedActionsHolder, autoApplyHolder, null, noopListener, deadlineAt, neverCancelled,
                MAX_AUTOMATION_TOOL_ROUNDS, systemPrompt, AssistantPromptSupport.buildOpenAiAutomationTools(allowProposals), allowProposals, scheduler, null);
    }

    private JSONObject runGeminiNativeToolLoop(
            String key,
            String userPrompt,
            String timezone,
            JSONArray history,
            String finalUserTurn,
            JSONArray images,
            String requestedModel,
            boolean thinkingEnabled,
            JSONArray[] stagedActionsHolder,
            boolean[] autoApplyHolder,
            JSONObject autonomyPolicy,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            AndroidBridge.CancelCheck cancelCheck,
            int maxRounds,
            String effectiveSystemPrompt,
            JSONArray geminiTools,
            boolean allowProposals,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef) throws Exception {
        String modelHint = (requestedModel == null || requestedModel.isEmpty() || "auto".equalsIgnoreCase(requestedModel))
                ? AndroidBridge.CANDIDATE_MODELS[0] : requestedModel;
        java.util.Set<String> failedCallSignatures = new java.util.HashSet<>();
        int historyBudget = AndroidBridge.computeHistoryTokenBudget(modelHint, effectiveSystemPrompt, finalUserTurn, images, 12000, true);
        JSONArray budgetedHistory = AndroidBridge.trimHistoryToBudget(history, timezone, historyBudget);
        JSONArray contents = new JSONArray();
        String lastRole = null;
        if (budgetedHistory != null) {
            history = budgetedHistory;
            for (int i = 0; i < history.length(); i++) {
                JSONObject h = history.optJSONObject(i);
                if (h == null) continue;
                boolean isAssistant = "assistant".equals(h.optString("role"));
                String role = isAssistant ? "model" : "user";
                String text = AssistantPromptSupport.formatHistoryTurn(h, isAssistant, timezone);
                if (text.isEmpty()) continue;
                if (contents.length() == 0 && "model".equals(role)) continue;
                if (role.equals(lastRole)) {
                    JSONObject prev = contents.getJSONObject(contents.length() - 1);
                    JSONArray prevParts = prev.getJSONArray("parts");
                    prevParts.getJSONObject(0).put("text", prevParts.getJSONObject(0).getString("text") + "\n\n" + text);
                } else {
                    contents.put(new JSONObject().put("role", role)
                            .put("parts", new JSONArray().put(new JSONObject().put("text", text))));
                    lastRole = role;
                }
            }
        }
        if ("user".equals(lastRole)) {
            JSONObject prev = contents.getJSONObject(contents.length() - 1);
            JSONArray prevParts = prev.getJSONArray("parts");
            prevParts.getJSONObject(0).put("text", prevParts.getJSONObject(0).getString("text") + "\n\n" + finalUserTurn);
        } else {
            contents.put(new JSONObject().put("role", "user")
                    .put("parts", new JSONArray().put(new JSONObject().put("text", finalUserTurn))));
        }
        JSONObject baseRoot = new JSONObject()
                .put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", effectiveSystemPrompt))))
                .put("contents", contents)
                .put("tools", geminiTools)
                .put("generationConfig", new JSONObject().put("temperature", 0.35).put("maxOutputTokens", 12000));
        AndroidBridge.attachGeminiImages(baseRoot, images);

        boolean isAuto = requestedModel == null || requestedModel.isEmpty() || "auto".equalsIgnoreCase(requestedModel);
        String[] modelsToTry = AndroidBridge.resolveGeminiModelsToTry(requestedModel, isAuto);
        String pinnedModel = null;

        StringBuilder accumulatedReply = new StringBuilder();
        boolean anyThinking = false;

        java.util.List<JSONArray> geminiToolResponseRounds = new java.util.ArrayList<>();
        for (int round = 0; round <= maxRounds; round++) {
            if (round >= 2) {
                stubOlderGeminiToolRound(geminiToolResponseRounds.get(round - 2));
            }
            boolean allowTools = round < maxRounds;
            if (!allowTools) baseRoot.remove("tools");
            AndroidBridge.NativeStreamTurn turn = streamGeminiNativeRound(baseRoot, key, modelsToTry, pinnedModel, isAuto, thinkingEnabled, listener, deadlineAt, cancelCheck, round == 0, scheduler, activeConnRef);
            pinnedModel = turn.modelUsed;
            if (turn.sawThinking) anyThinking = true;
            if (turn.toolCalls.isEmpty()) {
                String finalReply = (accumulatedReply.length() > 0 && !turn.reply.isEmpty())
                        ? (accumulatedReply.toString().trim() + "\n\n" + turn.reply.trim())
                        : (accumulatedReply.length() > 0 ? accumulatedReply.toString().trim() : turn.reply.trim());
                boolean willAutoApply = autoApplyHolder != null && autoApplyHolder.length > 0 && autoApplyHolder[0];
                if (finalReply.isEmpty() && stagedActionsHolder[0].length() > 0) {
                    finalReply = willAutoApply
                            ? "I've applied the requested changes."
                            : "I've prepared the requested changes for your review.";
                }
                if (finalReply.isEmpty() && anyThinking) {
                    throw new Exception("The model stopped after reasoning without producing an answer. Retry, or lower or disable thinking for this model.");
                }
                if (finalReply.isEmpty()) {
                    throw new Exception(AssistantValidation.INVALID_PLAN);
                }
                return new JSONObject()
                        .put("reply", finalReply)
                        .put("actions", stagedActionsHolder[0])
                        .put("auto_apply", willAutoApply)
                        .put("recall", new JSONArray());
            }
            if (!turn.reply.trim().isEmpty()) {
                if (accumulatedReply.length() > 0) accumulatedReply.append("\n\n");
                accumulatedReply.append(turn.reply.trim());
            }
            JSONArray modelParts = new JSONArray();
            if (!turn.reply.isEmpty()) modelParts.put(new JSONObject().put("text", turn.reply));
            JSONArray responseParts = new JSONArray();
            for (AndroidBridge.NativeToolCall tc : turn.toolCalls) {
                JSONObject fcArgs;
                try {
                    fcArgs = new JSONObject(tc.argumentsJson == null || tc.argumentsJson.isEmpty() ? "{}" : tc.argumentsJson);
                } catch (Exception ignored) {
                    fcArgs = new JSONObject();
                }
                JSONObject fcPart = new JSONObject().put("functionCall", new JSONObject().put("name", tc.name).put("args", fcArgs));
                if (tc.thoughtSignature != null && !tc.thoughtSignature.isEmpty()) {
                    fcPart.put("thoughtSignature", tc.thoughtSignature);
                }
                modelParts.put(fcPart);
                JSONObject toolRes = executeNativeToolCall(tc, userPrompt, timezone, stagedActionsHolder, listener, failedCallSignatures, allowProposals, autonomyPolicy, autoApplyHolder);
                responseParts.put(new JSONObject().put("functionResponse", new JSONObject()
                        .put("name", tc.name)
                        .put("response", toolRes)));
            }
            contents.put(new JSONObject().put("role", "model").put("parts", modelParts));
            contents.put(new JSONObject().put("role", "user").put("parts", responseParts));
            geminiToolResponseRounds.add(responseParts);
        }
        throw new Exception("The model could not finish its tool calls. Please try again.");
    }

    static JSONObject stubOlderToolResult(String toolName, JSONObject fullRes) {
        if (fullRes == null) return new JSONObject();
        if ("propose_workspace_changes".equals(toolName) || "skill_read".equals(toolName)) {
            return fullRes;
        }
        String raw = fullRes.toString();
        if (raw.length() <= 1200 || fullRes.optBoolean("stubbed", false)) {
            return fullRes;
        }
        JSONObject stub = new JSONObject();
        try {
            stub.put("ok", fullRes.optBoolean("ok", true));
            stub.put("stubbed", true);
            stub.put("original_chars", raw.length());
            String[] arrayKeys = new String[] { "tasks", "memories", "notes", "entries", "reminders", "results", "automations", "near_duplicates" };
            for (String key : arrayKeys) {
                JSONArray arr = fullRes.optJSONArray(key);
                if (arr == null || arr.length() == 0) continue;
                JSONArray index = new JSONArray();
                for (int i = 0; i < arr.length() && i < 12; i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item == null) continue;
                    String id = item.optString("id", "");
                    String label = item.optString("title", item.optString("name", item.optString("summary", "")));
                    if (label.length() > 60) label = label.substring(0, 60);
                    JSONObject mini = new JSONObject();
                    if (!id.isEmpty()) mini.put("id", id);
                    if (!label.isEmpty()) mini.put("label", label);
                    if (mini.length() > 0) index.put(mini);
                }
                stub.put(key + "_count", arr.length());
                if (index.length() > 0) stub.put(key + "_index", index);
            }
            stub.put("note", "Compact stub of an earlier-round tool output; call the tool again if full details are needed.");
        } catch (Exception ignored) {
            return fullRes;
        }
        return stub;
    }

    private static void stubOlderGeminiToolRound(JSONArray responseParts) {
        if (responseParts == null) return;
        for (int i = 0; i < responseParts.length(); i++) {
            JSONObject part = responseParts.optJSONObject(i);
            if (part == null) continue;
            JSONObject fr = part.optJSONObject("functionResponse");
            if (fr == null) continue;
            String name = fr.optString("name", "");
            JSONObject resp = fr.optJSONObject("response");
            if (resp != null) {
                try { fr.put("response", stubOlderToolResult(name, resp)); } catch (Exception ignored) { }
            }
        }
    }

    private static void stubOlderOpenAiToolRound(java.util.List<JSONObject> toolMsgs) {
        if (toolMsgs == null) return;
        for (JSONObject msg : toolMsgs) {
            String name = msg.optString("name", "");
            String content = msg.optString("content", "");
            if (content.length() <= 1200) continue;
            try {
                JSONObject parsed = new JSONObject(content);
                msg.put("content", stubOlderToolResult(name, parsed).toString());
            } catch (Exception ignored) { }
        }
    }

    private AndroidBridge.NativeStreamTurn streamGeminiNativeRound(
            JSONObject baseRoot,
            String key,
            String[] modelsToTry,
            String pinnedModel,
            boolean isAuto,
            boolean thinkingEnabled,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            AndroidBridge.CancelCheck cancelCheck,
            boolean allowToolFallback,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef) throws Exception {
        String[] candidates = pinnedModel != null ? new String[] { pinnedModel } : modelsToTry;
        int start = (pinnedModel == null && isAuto && AndroidBridge.preferredModelIndex >= 0 && AndroidBridge.preferredModelIndex < candidates.length) ? AndroidBridge.preferredModelIndex : 0;
        String lastError = null;
        int maxAttempts = GeminiFailure.MAX_SAME_MODEL_ATTEMPTS;

        for (int offset = 0; offset < candidates.length; offset++) {
            int modelIdx = (start + offset) % candidates.length;
            String model = candidates[modelIdx];
            if (model.toLowerCase(Locale.US).startsWith("gemma-")) {
                if (allowToolFallback) throw new AndroidBridge.ToolsUnsupportedException("Gemma model uses JSON fallback");
                continue;
            }
            boolean hasMore = offset < candidates.length - 1;
            boolean omitThinking = false;
            boolean reasoningRecovered = false;
            int attempt = 0;

            while (attempt < maxAttempts) {
                attempt++;
                JSONObject req = new JSONObject(baseRoot.toString());
                JSONObject gc = req.optJSONObject("generationConfig");
                if (gc != null && model.toLowerCase(Locale.US).startsWith("gemini-")) {
                    if (omitThinking) {
                        AndroidBridge.stripGeminiThinkingConfig(req);
                    } else {
                        gc.put("thinkingConfig", AndroidBridge.geminiThinkingConfig(model, thinkingEnabled));
                    }
                }
                byte[] postBytes = req.toString().getBytes(StandardCharsets.UTF_8);
                HttpURLConnection conn = null;
                AndroidBridge.StreamWatchdog watchdog = null;
                try {
                    int initialWait = AndroidBridge.computeInitialWaitMs(deadlineAt, cancelCheck);
                    conn = AndroidBridge.openGeminiStreamConnection(model, key, initialWait, activeConnRef, cancelCheck);
                    watchdog = new AndroidBridge.StreamWatchdog(scheduler, conn, deadlineAt);
                    watchdog.start();
                    try (OutputStream os = conn.getOutputStream()) { os.write(postBytes); }
                    int statusCode = conn.getResponseCode();
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    if (statusCode != 200) {
                        String retryAfter = conn.getHeaderField("Retry-After");
                        GeminiFailure failure = GeminiFailure.read(statusCode, conn.getErrorStream(), key);
                        if (!omitThinking && !reasoningRecovered
                                && GeminiFailure.rejectsReasoningParameters(statusCode, failure.rawBody)) {
                            omitThinking = true;
                            reasoningRecovered = true;
                            attempt--;
                            continue;
                        }
                        if (allowToolFallback && looksLikeToolRejection(statusCode, failure.message)) {
                            throw new AndroidBridge.ToolsUnsupportedException(failure.message);
                        }
                        lastError = model + " -> " + failure.message;
                        if (GeminiFailure.shouldRetryHttpStatus(statusCode, failure.rawBody) && attempt < maxAttempts) {
                            long now = android.os.SystemClock.elapsedRealtime();
                            long delayMs = GeminiFailure.computeRetryDelayMillis(attempt, retryAfter, now, deadlineAt);
                            if (delayMs > 0L) {
                                GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + failure.message);
                                listener.retrying(attempt + 1, maxAttempts, "HTTP " + statusCode);
                                AndroidBridge.sleepCancellable(delayMs, cancelCheck);
                                continue;
                            }
                        }
                        if (AndroidBridge.isRetryableGeminiStatus(statusCode) && hasMore) {
                            if (isAuto) AndroidBridge.preferredModelIndex = (modelIdx + 1) % AndroidBridge.CANDIDATE_MODELS.length;
                            break;
                        }
                        throw new Exception(lastError);
                    }
                    AndroidBridge.ChunkListener watched = AndroidBridge.wrapWatchedListener(watchdog, listener);
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        AndroidBridge.NativeStreamTurn turn = readGeminiNativeStream(reader, watched, cancelCheck, conn, model);
                        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                        if (isAuto && pinnedModel == null) AndroidBridge.preferredModelIndex = modelIdx;
                        return turn;
                    }
                } catch (AndroidBridge.CancelledByReloadException | AndroidBridge.ToolsUnsupportedException pass) {
                    throw pass;
                } catch (IOException networkError) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (GeminiFailure.isTransientTransportError(networkError) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + networkError.getClass().getSimpleName() + " " + networkError.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, "connection interrupted");
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    if (AndroidBridge.handleStreamIoError("Gemini", networkError, watchdog, deadlineAt, hasMore, cancelCheck)) {
                        lastError = model + " -> stalled waiting for first chunk";
                        if (isAuto) AndroidBridge.preferredModelIndex = (modelIdx + 1) % AndroidBridge.CANDIDATE_MODELS.length;
                        break;
                    }
                } catch (Exception parseOrStreamErr) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (AndroidBridge.isRetryableSseOrIncompleteError(parseOrStreamErr) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        String reason = parseOrStreamErr instanceof GeminiStreamClient.GeminiStreamTransientException ? "temporary server error" : "incomplete stream";
                        GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + parseOrStreamErr.getClass().getSimpleName() + " " + parseOrStreamErr.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, reason);
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    throw parseOrStreamErr;
                } finally {
                    AndroidBridge.cleanupStreamConnection(watchdog, conn, activeConnRef);
                }
            }
        }
        throw new Exception(lastError != null ? lastError : "No Gemini model responded.");
    }

    static AndroidBridge.NativeStreamTurn readGeminiNativeStream(
            BufferedReader reader,
            AndroidBridge.ChunkListener listener,
            AndroidBridge.CancelCheck cancelCheck,
            HttpURLConnection conn,
            String modelUsed) throws Exception {
        StringBuilder raw = new StringBuilder();
        StringBuilder event = new StringBuilder();
        java.util.List<AndroidBridge.NativeToolCall> toolCalls = new java.util.ArrayList<>();
        boolean[] sawThinking = new boolean[] { false };
        String[] currentSignature = new String[] { null };
        String finish = "";
        boolean sawDone = false;
        Long terminalDeadlineNanos = null;

        while (true) {
            if (terminalDeadlineNanos != null) {
                long remainingNanos = terminalDeadlineNanos - System.nanoTime();
                if (remainingNanos <= 0L) break;
                if (conn != null) {
                    int remainingMs = (int) Math.max(1L, TimeUnit.NANOSECONDS.toMillis(remainingNanos));
                    try { conn.setReadTimeout(remainingMs); } catch (Exception ignored) { }
                }
            }
            String line;
            try {
                line = reader.readLine();
            } catch (java.net.SocketTimeoutException timeout) {
                if (terminalDeadlineNanos != null) break;
                throw timeout;
            }
            if (line == null) break;
            if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
            listener.progress();
            if (line.isEmpty() && event.length() > 0) {
                String data = event.toString().trim();
                event.setLength(0);
                if ("[DONE]".equals(data)) { sawDone = true; break; }
                String chunkFinish = consumeGeminiNativeEvent(data, raw, toolCalls, sawThinking, currentSignature, listener);
                if (!chunkFinish.isEmpty()) {
                    finish = chunkFinish;
                    break;
                }
            } else if (line.startsWith("data:")) {
                if (event.length() > 0) event.append('\n');
                event.append(line.substring(5).trim());
            }
        }
        if (event.length() > 0) {
            String data = event.toString().trim();
            if ("[DONE]".equals(data)) sawDone = true;
            else {
                String chunkFinish = consumeGeminiNativeEvent(data, raw, toolCalls, sawThinking, currentSignature, listener);
                if (!chunkFinish.isEmpty()) finish = chunkFinish;
            }
        }
        if (!finish.isEmpty() && !"STOP".equals(finish) && !"MAX_TOKENS".equals(finish)) {
            GeminiStreamClient.logWarn("Gemini native non-STOP finishReason=" + finish);
        }
        if ("MAX_TOKENS".equals(finish)) throw new Exception("The reply exceeded the model output limit. Please try a smaller request.");
        if (!sawDone && finish.isEmpty() && toolCalls.isEmpty()) {
            throw new Exception("The reply was interrupted. Please try again.");
        }
        return new AndroidBridge.NativeStreamTurn(raw.toString(), toolCalls, sawThinking[0], modelUsed);
    }

    static String consumeGeminiNativeEvent(
            String event,
            StringBuilder raw,
            java.util.List<AndroidBridge.NativeToolCall> toolCalls,
            boolean[] sawThinking,
            String[] currentSignature,
            AndroidBridge.ChunkListener listener) throws Exception {
        JSONObject packet;
        try {
            packet = new JSONObject(event);
        } catch (org.json.JSONException malformed) {
            android.util.Log.w("DaydeskAI", "Malformed Gemini native SSE payload: " + malformed.getMessage());
            throw new Exception("Received malformed streaming data from Gemini. Please try again.");
        }
        GeminiStreamClient.checkGeminiErrorOrBlock(packet);
        JSONArray candidates = packet.optJSONArray("candidates");
        if (candidates == null || candidates.length() == 0) return "";
        JSONObject candidate = candidates.getJSONObject(0);
        JSONObject content = candidate.optJSONObject("content");
        JSONArray parts = content == null ? null : content.optJSONArray("parts");
        if (parts != null) {
            for (int i = 0; i < parts.length(); i++) {
                JSONObject part = parts.getJSONObject(i);
                String partSig = part.optString("thoughtSignature", "");
                if (!partSig.isEmpty()) currentSignature[0] = partSig;
                Object rawThought = part.opt("thought");
                if (rawThought instanceof String) {
                    String t = (String) rawThought;
                    if (!t.isEmpty()) {
                        sawThinking[0] = true;
                        listener.phase("thinking");
                        listener.thinking(t);
                    }
                    continue;
                }
                if (Boolean.TRUE.equals(rawThought)) {
                    String t = part.optString("text", "");
                    if (!t.isEmpty()) {
                        sawThinking[0] = true;
                        listener.phase("thinking");
                        listener.thinking(t);
                    }
                    continue;
                }
                JSONObject fc = part.optJSONObject("functionCall");
                if (fc != null) {
                    String fcName = fc.optString("name", "").trim();
                    JSONObject fcArgs = fc.optJSONObject("args");
                    String argsStr = fcArgs != null ? fcArgs.toString() : "{}";
                    String fcId = fc.optString("id", "").trim();
                    if (fcId.isEmpty()) {
                        fcId = (fcName.isEmpty() ? "tool" : fcName) + "_" + toolCalls.size();
                    }
                    String sig = !partSig.isEmpty() ? partSig : currentSignature[0];
                    boolean malformed = fcName.isEmpty();
                    listener.phase("tool_running");
                    if (!fcName.isEmpty()) {
                        listener.toolStart(fcId, fcName, AndroidBridge.toolPreparingLabel(fcName));
                    }
                    toolCalls.add(new AndroidBridge.NativeToolCall(fcId, fcName, argsStr, sig, malformed, malformed ? "Missing tool name" : null));
                    currentSignature[0] = null;
                    continue;
                }
                String text = part.optString("text", "");
                if (!text.isEmpty()) {
                    raw.append(text);
                    if (raw.length() > 100000) throw new Exception("The reply was too long. Try a smaller request.");
                    if (!text.trim().isEmpty()) listener.phase("answering");
                    listener.accept(text);
                }
            }
        }
        return candidate.isNull("finishReason") ? "" : candidate.optString("finishReason", "");
    }

    private JSONObject runOpenAiNativeToolLoop(
            String baseUrl,
            String key,
            String userPrompt,
            String timezone,
            JSONArray history,
            String finalUserTurn,
            JSONArray images,
            String requestedModel,
            boolean thinkingEnabled,
            JSONArray[] stagedActionsHolder,
            boolean[] autoApplyHolder,
            JSONObject autonomyPolicy,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            AndroidBridge.CancelCheck cancelCheck,
            int maxRounds,
            String effectiveSystemPrompt,
            JSONArray openAiTools,
            boolean allowProposals,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef) throws Exception {
        String[] modelsToTry = AndroidBridge.resolveOpenAiModelsToTry(prefs, requestedModel);
        String primaryModel = modelsToTry.length > 0 ? modelsToTry[0] : requestedModel;
        int maxTokens = thinkingEnabled ? 16384 : 8192;
        java.util.Set<String> failedCallSignatures = new java.util.HashSet<>();
        int historyBudget = AndroidBridge.computeHistoryTokenBudget(primaryModel, effectiveSystemPrompt, finalUserTurn, images, maxTokens, true);
        JSONArray budgetedHistory = AndroidBridge.trimHistoryToBudget(history, timezone, historyBudget);
        JSONArray messages = new JSONArray();
        messages.put(new JSONObject().put("role", "system").put("content", effectiveSystemPrompt));
        String lastRole = AndroidBridge.appendOpenAiHistory(messages, budgetedHistory, timezone);
        AndroidBridge.appendOpenAiUserTurn(messages, lastRole, finalUserTurn, images);

        String pinnedModel = null;
        StringBuilder accumulatedReply = new StringBuilder();
        boolean anyThinking = false;
        java.util.List<java.util.List<JSONObject>> openAiToolRounds = new java.util.ArrayList<>();

        for (int round = 0; round <= maxRounds; round++) {
            if (round >= 2) {
                stubOlderOpenAiToolRound(openAiToolRounds.get(round - 2));
            }
            boolean allowTools = round < maxRounds;
            boolean allowToolFallback = round == 0 || accumulatedReply.length() == 0;
            AndroidBridge.NativeStreamTurn turn = streamOpenAiNativeRound(baseUrl, key, modelsToTry, pinnedModel, messages, allowTools, openAiTools, thinkingEnabled, listener, deadlineAt, cancelCheck, allowToolFallback, round, scheduler, activeConnRef);
            pinnedModel = turn.modelUsed;
            if (turn.sawThinking) anyThinking = true;
            if (turn.toolCalls.isEmpty()) {
                String finalReply = (accumulatedReply.length() > 0 && !turn.reply.isEmpty())
                        ? (accumulatedReply.toString().trim() + "\n\n" + turn.reply.trim())
                        : (accumulatedReply.length() > 0 ? accumulatedReply.toString().trim() : turn.reply.trim());
                boolean willAutoApply = autoApplyHolder != null && autoApplyHolder.length > 0 && autoApplyHolder[0];
                if (finalReply.isEmpty() && stagedActionsHolder[0].length() > 0) {
                    finalReply = willAutoApply
                            ? "I've applied the requested changes."
                            : "I've prepared the requested changes for your review.";
                }
                if (finalReply.isEmpty() && anyThinking) {
                    throw new Exception("The model stopped after reasoning without producing an answer. Retry, or lower or disable thinking for this model.");
                }
                if (finalReply.isEmpty()) {
                    throw new Exception(AssistantValidation.INVALID_PLAN);
                }
                return new JSONObject()
                        .put("reply", finalReply)
                        .put("actions", stagedActionsHolder[0])
                        .put("auto_apply", willAutoApply)
                        .put("recall", new JSONArray());
            }
            if (!turn.reply.trim().isEmpty()) {
                if (accumulatedReply.length() > 0) accumulatedReply.append("\n\n");
                accumulatedReply.append(turn.reply.trim());
            }
            messages.put(buildOpenAiAssistantToolCallMessage(turn.reply, turn.toolCalls));
            java.util.List<JSONObject> roundMsgs = new java.util.ArrayList<>();
            for (AndroidBridge.NativeToolCall tc : turn.toolCalls) {
                JSONObject toolRes = executeNativeToolCall(tc, userPrompt, timezone, stagedActionsHolder, listener, failedCallSignatures, allowProposals, autonomyPolicy, autoApplyHolder);
                JSONObject toolMsg = buildOpenAiToolResultMessage(tc, toolRes);
                messages.put(toolMsg);
                roundMsgs.add(toolMsg);
            }
            openAiToolRounds.add(roundMsgs);
        }
        throw new Exception("The model could not finish its tool calls. Please try again.");
    }

    static JSONObject buildOpenAiAssistantToolCallMessage(String reply, java.util.List<AndroidBridge.NativeToolCall> toolCalls) throws Exception {
        JSONArray assistantToolCalls = new JSONArray();
        for (AndroidBridge.NativeToolCall tc : toolCalls) {
            String safeId = (tc.id == null || tc.id.trim().isEmpty()) ? "tool_call" : tc.id.trim();
            String safeArgs = (tc.argumentsJson == null || tc.argumentsJson.trim().isEmpty()) ? "{}" : tc.argumentsJson;
            assistantToolCalls.put(new JSONObject()
                    .put("id", safeId)
                    .put("type", "function")
                    .put("function", new JSONObject()
                            .put("name", tc.name == null ? "" : tc.name)
                            .put("arguments", safeArgs)));
        }
        JSONObject assistantMsg = new JSONObject()
                .put("role", "assistant")
                .put("tool_calls", assistantToolCalls);
        if (reply != null && !reply.trim().isEmpty()) {
            assistantMsg.put("content", reply);
        }
        return assistantMsg;
    }

    static JSONObject buildOpenAiToolResultMessage(AndroidBridge.NativeToolCall tc, JSONObject toolRes) throws Exception {
        String safeId = (tc.id == null || tc.id.trim().isEmpty()) ? "tool_call" : tc.id.trim();
        JSONObject msg = new JSONObject()
                .put("role", "tool")
                .put("tool_call_id", safeId)
                .put("content", toolRes != null ? toolRes.toString() : "{}");
        if (tc.name != null && !tc.name.trim().isEmpty()) {
            msg.put("name", tc.name.trim());
        }
        return msg;
    }

    private AndroidBridge.NativeStreamTurn streamOpenAiNativeRound(
            String baseUrl,
            String key,
            String[] modelsToTry,
            String pinnedModel,
            JSONArray messages,
            boolean allowTools,
            JSONArray openAiTools,
            boolean thinkingEnabled,
            AndroidBridge.ChunkListener listener,
            long deadlineAt,
            AndroidBridge.CancelCheck cancelCheck,
            boolean allowToolFallback,
            int round,
            ScheduledExecutorService scheduler,
            AtomicReference<HttpURLConnection> activeConnRef) throws Exception {
        String[] candidates = pinnedModel != null ? new String[] { pinnedModel } : modelsToTry;
        int maxAttempts = GeminiFailure.MAX_SAME_MODEL_ATTEMPTS;

        for (int idx = 0; idx < candidates.length; idx++) {
            String model = candidates[idx];
            boolean hasMore = idx < candidates.length - 1;
            boolean omitThinking = false;
            boolean reasoningRecovered = false;
            int attempt = 0;

            while (attempt < maxAttempts) {
                attempt++;
                JSONObject payload = new JSONObject()
                        .put("model", model)
                        .put("messages", messages)
                        .put("temperature", 0.35)
                        .put("max_tokens", thinkingEnabled ? 16384 : 8192)
                        .put("stream", true);
                if (allowTools) payload.put("tools", openAiTools);
                if (!omitThinking) {
                    AndroidBridge.applyOpenAiThinkingConfig(payload, baseUrl, model, thinkingEnabled);
                } else {
                    AndroidBridge.stripOpenAiThinkingConfig(payload);
                }
                boolean sentThinkingParams = payload.has("reasoning")
                        || payload.has("reasoning_effort")
                        || payload.has("chat_template_kwargs");
                byte[] postBytes = payload.toString().getBytes(StandardCharsets.UTF_8);

                HttpURLConnection conn = null;
                AndroidBridge.StreamWatchdog watchdog = null;
                try {
                    int initialWait = AndroidBridge.computeInitialWaitMs(deadlineAt, cancelCheck);
                    conn = AndroidBridge.openOpenAiStreamConnection(baseUrl, key, initialWait, activeConnRef, cancelCheck);
                    watchdog = new AndroidBridge.StreamWatchdog(scheduler, conn, deadlineAt);
                    watchdog.start();
                    try (OutputStream os = conn.getOutputStream()) { os.write(postBytes); }
                    int statusCode = conn.getResponseCode();
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    if (statusCode != 200) {
                        String retryAfter = conn.getHeaderField("Retry-After");
                        GeminiFailure failure = GeminiFailure.read(statusCode, conn.getErrorStream(), key);
                        boolean nonPermanentBadRequest = (statusCode == 400 || statusCode == 422)
                                && !GeminiFailure.isPermanentAccountOrContextError(failure.rawBody);
                        if (!omitThinking && !reasoningRecovered
                                && (GeminiFailure.rejectsReasoningParameters(statusCode, failure.rawBody)
                                        || (sentThinkingParams && nonPermanentBadRequest))) {
                            omitThinking = true;
                            reasoningRecovered = true;
                            attempt--;
                            continue;
                        }
                        if (allowToolFallback && (allowTools || round > 0)
                                && (looksLikeToolRejection(statusCode, failure.message) || nonPermanentBadRequest)) {
                            throw new AndroidBridge.ToolsUnsupportedException(failure.message);
                        }
                        if (GeminiFailure.shouldRetryHttpStatus(statusCode, failure.rawBody) && attempt < maxAttempts) {
                            long now = android.os.SystemClock.elapsedRealtime();
                            long delayMs = GeminiFailure.computeRetryDelayMillis(attempt, retryAfter, now, deadlineAt);
                            if (delayMs > 0L) {
                                GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + failure.message);
                                listener.retrying(attempt + 1, maxAttempts, "HTTP " + statusCode);
                                AndroidBridge.sleepCancellable(delayMs, cancelCheck);
                                continue;
                            }
                        }
                        if ((statusCode == 429 || statusCode == 503) && hasMore) {
                            break;
                        }
                        throw new Exception(model + " -> " + failure.message);
                    }
                    AndroidBridge.ChunkListener watched = AndroidBridge.wrapWatchedListener(watchdog, listener);
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                        AndroidBridge.NativeStreamTurn turn = readOpenAiNativeStream(reader, watched, cancelCheck, conn, model, round);
                        if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                        return turn;
                    }
                } catch (AndroidBridge.CancelledByReloadException | AndroidBridge.ToolsUnsupportedException pass) {
                    throw pass;
                } catch (IOException networkError) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (GeminiFailure.isTransientTransportError(networkError) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + networkError.getClass().getSimpleName() + " " + networkError.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, "connection interrupted");
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    if (AndroidBridge.handleStreamIoError("The model", networkError, watchdog, deadlineAt, hasMore, cancelCheck)) {
                        break;
                    }
                } catch (Exception parseOrStreamErr) {
                    if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (AndroidBridge.isRetryableSseOrIncompleteError(parseOrStreamErr) && attempt < maxAttempts && now < deadlineAt - 2000L) {
                        String reason = parseOrStreamErr instanceof GeminiStreamClient.GeminiStreamTransientException ? "temporary server error" : "incomplete stream";
                        GeminiStreamClient.logWarn("Native retry " + (attempt + 1) + "/" + maxAttempts + " on " + model + ": " + parseOrStreamErr.getClass().getSimpleName() + " " + parseOrStreamErr.getMessage());
                        if (watchdog != null && watchdog.hasSeenData()) listener.resetStream();
                        listener.retrying(attempt + 1, maxAttempts, reason);
                        AndroidBridge.sleepCancellable(GeminiFailure.computeRetryDelayMillis(attempt, null, now, deadlineAt), cancelCheck);
                        continue;
                    }
                    throw parseOrStreamErr;
                } finally {
                    AndroidBridge.cleanupStreamConnection(watchdog, conn, activeConnRef);
                }
            }
        }
        throw new Exception("All OpenAI-compatible models failed. Please try again.");
    }

    static AndroidBridge.NativeStreamTurn readOpenAiNativeStream(
            BufferedReader reader,
            AndroidBridge.ChunkListener listener,
            AndroidBridge.CancelCheck cancelCheck,
            HttpURLConnection conn,
            String modelUsed,
            int round) throws Exception {
        StringBuilder raw = new StringBuilder();
        StringBuilder nonSseHead = new StringBuilder();
        AndroidBridge.ThinkTagRouter thinkRouter = new AndroidBridge.ThinkTagRouter();
        boolean[] sawThinking = new boolean[] { false };
        boolean[] announcedToolPhase = new boolean[] { false };
        java.util.LinkedHashMap<Integer, String[]> pendingCalls = new java.util.LinkedHashMap<>();
        java.util.LinkedHashMap<Integer, StringBuilder> pendingArgs = new java.util.LinkedHashMap<>();

        AndroidBridge.ChunkListener trackingListener = new AndroidBridge.ChunkListener() {
            public void accept(String text) { listener.accept(text); }
            public void thinking(String text) {
                if (text != null && !text.isEmpty()) sawThinking[0] = true;
                listener.thinking(text);
            }
            public void resetStream() { listener.resetStream(); }
            public void progress() { listener.progress(); }
            public void phase(String phase) { listener.phase(phase); }
            public void retrying(int attempt, int maxAttempts, String reason) { listener.retrying(attempt, maxAttempts, reason); }
            public void toolStart(String id, String name, String label) { listener.toolStart(id, name, label); }
            public void toolDone(String id, String name, String label, String detail) { listener.toolDone(id, name, label, detail); }
            public void toolError(String id, String name, String label, String detail) { listener.toolError(id, name, label, detail); }
        };

        String finish = "";
        boolean sawDone = false;
        boolean sawData = false;
        Long terminalDeadlineNanos = null;

        while (true) {
            if (terminalDeadlineNanos != null) {
                long remainingNanos = terminalDeadlineNanos - System.nanoTime();
                if (remainingNanos <= 0L) break;
                if (conn != null) {
                    int remainingMs = (int) Math.max(1L, TimeUnit.NANOSECONDS.toMillis(remainingNanos));
                    try { conn.setReadTimeout(remainingMs); } catch (Exception ignored) { }
                }
            }
            String line;
            try {
                line = reader.readLine();
            } catch (java.net.SocketTimeoutException timeout) {
                if (terminalDeadlineNanos != null) break;
                throw timeout;
            }
            if (line == null) break;
            if (cancelCheck.isCancelled()) throw new AndroidBridge.CancelledByReloadException();
            trackingListener.progress();
            if (!line.startsWith("data:")) {
                if (!sawData && nonSseHead.length() < 1024 && !line.trim().isEmpty()) {
                    nonSseHead.append(line.trim()).append(' ');
                }
                continue;
            }
            sawData = true;
            String data = line.substring(5).trim();
            if (data.isEmpty()) continue;
            if ("[DONE]".equals(data)) { sawDone = true; break; }

            JSONObject packet;
            try {
                packet = new JSONObject(data);
            } catch (org.json.JSONException malformed) {
                android.util.Log.w("DaydeskAI", "Malformed OpenAI native SSE payload: " + malformed.getMessage());
                throw new Exception("Received malformed streaming data from the model. Please try again.");
            }
            if (packet.has("error")) {
                JSONObject err = packet.optJSONObject("error");
                String msg = err != null ? err.optString("message", "") : packet.optString("error", "");
                throw new Exception(!msg.isEmpty() ? msg : "The model returned an error.");
            }
            JSONArray choices = packet.optJSONArray("choices");
            if (choices == null || choices.length() == 0) continue;
            JSONObject choice = choices.getJSONObject(0);
            JSONObject delta = choice.optJSONObject("delta");
            if (delta != null) {
                String reasoning = delta.isNull("reasoning_content") ? "" : delta.optString("reasoning_content", "");
                if (reasoning.isEmpty() && !delta.isNull("reasoning")) {
                    reasoning = delta.optString("reasoning", "");
                }
                if (!reasoning.isEmpty()) {
                    trackingListener.phase("thinking");
                    trackingListener.thinking(reasoning);
                }
                String text = delta.isNull("content") ? "" : delta.optString("content", "");
                if (!text.isEmpty()) {
                    thinkRouter.push(text, raw, trackingListener);
                }
                JSONArray tcArr = delta.optJSONArray("tool_calls");
                if (tcArr != null && tcArr.length() > 0) {
                    trackingListener.progress();
                    if (!announcedToolPhase[0]) {
                        announcedToolPhase[0] = true;
                        trackingListener.phase("tool_running");
                    }
                    for (int i = 0; i < tcArr.length(); i++) {
                        JSONObject tc = tcArr.optJSONObject(i);
                        if (tc == null) continue;
                        int idx = tc.optInt("index", pendingCalls.size());
                        String[] meta = pendingCalls.get(idx);
                        if (meta == null) {
                            meta = new String[] { "", "", "" };
                            pendingCalls.put(idx, meta);
                            pendingArgs.put(idx, new StringBuilder());
                        }
                        String idPart = tc.isNull("id") ? "" : tc.optString("id", "").trim();
                        if (!idPart.isEmpty()) meta[0] = idPart;
                        JSONObject fn = tc.optJSONObject("function");
                        if (fn != null) {
                            String namePart = fn.isNull("name") ? "" : fn.optString("name", "").trim();
                            if (!namePart.isEmpty()) meta[1] = namePart;
                            String argsPart = fn.isNull("arguments") ? "" : fn.optString("arguments", "");
                            if (!argsPart.isEmpty()) pendingArgs.get(idx).append(argsPart);
                        }
                        if (!meta[1].isEmpty() && meta[2].isEmpty()) {
                            String pendingId = !meta[0].isEmpty()
                                    ? meta[0]
                                    : (meta[1] + "_" + round + "_" + idx);
                            meta[2] = pendingId;
                            trackingListener.toolStart(pendingId, meta[1], AndroidBridge.toolPreparingLabel(meta[1]));
                        }
                    }
                }
            }
            String finishReason = choice.optString("finish_reason", "");
            if (!finishReason.isEmpty() && !"null".equals(finishReason)) {
                finish = finishReason;
                if (terminalDeadlineNanos == null) {
                    terminalDeadlineNanos = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(AndroidBridge.AI_POST_FINISH_GRACE_MS);
                }
            }
        }
        thinkRouter.flush(raw, trackingListener);
        if ("length".equalsIgnoreCase(finish)) {
            if (!pendingCalls.isEmpty()) {
                throw new Exception("The model hit its output limit while drafting a large workspace change. Try breaking the request into smaller parts or disabling thinking.");
            }
            throw new Exception("The reply exceeded the model output limit. Please try a smaller request.");
        }
        boolean sawTerminal = sawDone || !finish.isEmpty();
        if (!sawTerminal) {
            if (!sawData && nonSseHead.length() > 0) {
                try {
                    JSONObject body = new JSONObject(nonSseHead.toString().trim());
                    JSONObject err = body.optJSONObject("error");
                    String msg = err != null ? err.optString("message", "") : body.optString("error", "");
                    if (!msg.isEmpty()) throw new Exception(msg);
                } catch (org.json.JSONException ignored) { }
            }
            throw new Exception("The reply was interrupted. Please try again.");
        }

        java.util.List<AndroidBridge.NativeToolCall> toolCalls = new java.util.ArrayList<>();
        java.util.HashSet<String> seenIds = new java.util.HashSet<>();
        int callOrdinal = 0;
        for (java.util.Map.Entry<Integer, String[]> entry : pendingCalls.entrySet()) {
            String[] meta = entry.getValue();
            String name = meta[1] == null ? "" : meta[1].trim();
            String rawId = meta[0] == null ? "" : meta[0].trim();
            String announcedId = meta.length > 2 && meta[2] != null ? meta[2].trim() : "";
            String preferredId = !rawId.isEmpty() ? rawId : announcedId;
            String id = (!preferredId.isEmpty() && seenIds.add(preferredId))
                    ? preferredId
                    : ((name.isEmpty() ? "tool" : name) + "_" + round + "_" + callOrdinal);
            seenIds.add(id);
            callOrdinal++;
            String argsStr = pendingArgs.get(entry.getKey()).toString().trim();
            if (argsStr.isEmpty()) argsStr = "{}";
            boolean validObj = false;
            try {
                new JSONObject(argsStr);
                validObj = true;
            } catch (Exception ignored) { }
            boolean malformed = name.isEmpty() || !validObj;
            String reason = name.isEmpty()
                    ? "Provider ended before tool name was complete"
                    : (!validObj ? "Provider ended before tool arguments formed a complete JSON object" : null);
            toolCalls.add(new AndroidBridge.NativeToolCall(id, name, argsStr, null, malformed, reason));
        }

        return new AndroidBridge.NativeStreamTurn(raw.toString(), toolCalls, sawThinking[0] || thinkRouter.sawThinking(), modelUsed);
    }

}
