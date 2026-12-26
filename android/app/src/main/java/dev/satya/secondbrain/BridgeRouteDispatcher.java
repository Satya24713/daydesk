package dev.satya.secondbrain;

import android.content.Context;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;

/** Handles CRUD, workspace, automation, notification, and link routes for {@link AndroidBridge}. */
final class BridgeRouteDispatcher {
    private final Context context;
    private final DatabaseHelper dbHelper;
    private final ExecutorService dbExecutor;
    private final AndroidBridge bridge;

    BridgeRouteDispatcher(
            Context context,
            DatabaseHelper dbHelper,
            ExecutorService dbExecutor,
            AndroidBridge bridge) {
        this.context = context;
        this.dbHelper = dbHelper;
        this.dbExecutor = dbExecutor;
        this.bridge = bridge;
    }

    String handleCoreDataRoute(String route, String method, Uri uri, JSONObject body) throws Exception {
        if ("workspace".equals(route) && "GET".equals(method)) {
            boolean busy = bridge.isAssistantBusy();
            if (!busy) {
                dbHelper.recoverInterruptedStreamingMessages();
            }
            JSONObject ws = dbHelper.getWorkspaceData(bridge.hasGeminiKey(), bridge.hasAiKey(), bridge.getAiBaseUrl(), true, busy);
            ws.put("customInstructions", bridge.getCustomInstructions());
            ws.put("autonomyPolicy", AutonomyPolicy.getPolicyJson(context));
            return ws.toString();
        }
        if ("search".equals(route) && "GET".equals(method)) {
            String q = uri.getQueryParameter("q");
            String scope = uri.getQueryParameter("scope");
            int limit = parseQueryInt(uri.getQueryParameter("limit"), 40);
            return HybridSearchEngine.hybridSearchWorkspace(
                    dbHelper, LocalEmbedder.getInstance(context), q, scope, limit).toString();
        }
        if ("tasks/archive".equals(route) && "GET".equals(method)) {
            String before = uri.getQueryParameter("before");
            int limit = parseQueryInt(uri.getQueryParameter("limit"), 50);
            return dbHelper.listArchivedTasks(before, limit).toString();
        }
        if ("tasks".equals(route) && "POST".equals(method)) {
            JSONObject created = dbHelper.createTask(body);
            bridge.syncTaskAlarm(created.optString("id", ""));
            WidgetUpdater.refreshAll(context);
            return created.toString();
        }
        if (route.startsWith("tasks/")) {
            return handleTaskItemRoute(route.substring("tasks/".length()), method, body);
        }
        if ("journal/page".equals(route) && "GET".equals(method)) {
            String before = uri.getQueryParameter("before");
            String beforeId = uri.getQueryParameter("beforeId");
            int limit = parseQueryInt(uri.getQueryParameter("limit"), 30);
            return dbHelper.listJournalPage(before, beforeId, limit).toString();
        }
        if ("journal".equals(route) && "POST".equals(method)) {
            JSONObject created = dbHelper.createJournal(body);
            BrainIndexer.getInstance(context, dbHelper).scheduleJournal(created.optString("id", ""));
            return created.toString();
        }
        if (route.startsWith("journal/")) {
            String id = route.substring("journal/".length());
            if ("PATCH".equals(method)) {
                String res = dbHelper.updateJournal(id, body).toString();
                BrainIndexer.getInstance(context, dbHelper).scheduleJournal(id);
                return res;
            }
            if ("DELETE".equals(method)) return dbHelper.deleteJournal(id).toString();
        }
        if ("profile".equals(route) && ("POST".equals(method) || "PATCH".equals(method))) {
            String res = dbHelper.updateProfile(body).toString();
            if (body.has("timezone")) {
                dbExecutor.execute(() -> AlarmScheduler.rescheduleAll(context.getApplicationContext()));
                WidgetUpdater.refreshAll(context);
            }
            return res;
        }
        return null;
    }

    private String handleTaskItemRoute(String id, String method, JSONObject body) throws Exception {
        if ("PATCH".equals(method)) {
            String res = dbHelper.updateTask(id, body).toString();
            bridge.syncTaskAlarm(id);
            WidgetUpdater.refreshAll(context);
            return res;
        }
        if ("DELETE".equals(method)) {
            String res = dbHelper.deleteTask(id).toString();
            AlarmScheduler.cancelTaskReminder(context, id);
            NotificationHelper.cancelTaskNotification(context, id);
            WidgetUpdater.refreshAll(context);
            return res;
        }
        return null;
    }

    String handleMetricsAndMemoriesRoute(String route, String method, Uri uri, JSONObject body) throws Exception {
        if ("metrics".equals(route)) {
            if ("GET".equals(method)) return dbHelper.listMetrics().toString();
            if ("POST".equals(method)) {
                String res = dbHelper.createMetric(body).toString();
                WidgetUpdater.refreshAll(context);
                return res;
            }
        }
        if (route.startsWith("metrics/")) {
            return handleMetricItemRoute(route.substring("metrics/".length()), method, body);
        }
        if ("metric-entries".equals(route)) {
            return handleMetricEntriesCollectionRoute(method, uri, body);
        }
        if (route.startsWith("metric-entries/")) {
            return handleMetricEntryItemRoute(route.substring("metric-entries/".length()), method, body);
        }
        if ("brain/health".equals(route) || "brain/lint".equals(route)) {
            if ("GET".equals(method) || "POST".equals(method)) {
                JSONArray allMems = dbHelper.listMemories(true);
                JSONObject report = BrainEngine.analyzeBrain(allMems);
                HybridSearchEngine.enrichBrainHealthWithSemanticDuplicates(report, dbHelper, allMems);
                return report.toString();
            }
        }
        if ("brain/embeddings/status".equals(route) && "GET".equals(method)) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            BrainIndexer indexer = BrainIndexer.getInstance(context, dbHelper);
            return embedder.getStatusJson(dbHelper, indexer).toString();
        }
        if ("brain/embeddings/toggle".equals(route) && "POST".equals(method)) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            boolean enabled = body != null && body.optBoolean("enabled", true);
            embedder.setEnabled(enabled);
            BrainIndexer indexer = BrainIndexer.getInstance(context, dbHelper);
            if (enabled && embedder.isModelDownloaded()) {
                indexer.scheduleFullReindex(false);
            }
            return embedder.getStatusJson(dbHelper, indexer).toString();
        }
        if ("brain/embeddings/download".equals(route) && "POST".equals(method)) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            BrainIndexer indexer = BrainIndexer.getInstance(context, dbHelper);
            embedder.startDownload(() -> indexer.scheduleFullReindex(false));
            return embedder.getStatusJson(dbHelper, indexer).toString();
        }
        if ("brain/embeddings/cancel".equals(route) && "POST".equals(method)) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            embedder.cancelDownload();
            return embedder.getStatusJson(dbHelper, BrainIndexer.getInstance(context, dbHelper)).toString();
        }
        if ("brain/embeddings/reindex".equals(route) && "POST".equals(method)) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            BrainIndexer indexer = BrainIndexer.getInstance(context, dbHelper);
            boolean force = body != null && body.optBoolean("force", false);
            indexer.scheduleFullReindex(force);
            return embedder.getStatusJson(dbHelper, indexer).toString();
        }
        if ("brain/embeddings/delete".equals(route) && ("POST".equals(method) || "DELETE".equals(method))) {
            LocalEmbedder embedder = LocalEmbedder.getInstance(context);
            embedder.deleteModel();
            dbHelper.clearAllVectorChunks();
            return embedder.getStatusJson(dbHelper, BrainIndexer.getInstance(context, dbHelper)).toString();
        }
        if ("memories".equals(route)) {
            if ("GET".equals(method)) return dbHelper.listMemories(false).toString();
            if ("POST".equals(method)) {
                JSONObject created = dbHelper.createMemory(body);
                BrainIndexer.getInstance(context, dbHelper).scheduleMemory(created.optString("id", ""));
                return created.toString();
            }
        }
        if (route.startsWith("memories/")) {
            String id = route.substring("memories/".length());
            if ("GET".equals(method)) return dbHelper.getMemory(id).toString();
            if ("PATCH".equals(method)) {
                String res = dbHelper.updateMemory(id, body).toString();
                BrainIndexer.getInstance(context, dbHelper).scheduleMemory(id);
                return res;
            }
            if ("DELETE".equals(method)) return dbHelper.deleteMemory(id).toString();
        }
        if ("reminders".equals(route)) {
            if ("GET".equals(method)) return dbHelper.listReminders().toString();
            if ("POST".equals(method)) {
                JSONObject created = dbHelper.createReminder(body);
                AlarmScheduler.scheduleReminder(context.getApplicationContext(), created);
                return created.toString();
            }
        }
        if (route.startsWith("reminders/")) {
            String id = route.substring("reminders/".length());
            if ("GET".equals(method)) return dbHelper.getReminder(id).toString();
            if ("PATCH".equals(method)) {
                JSONObject updated = dbHelper.updateReminder(id, body);
                AlarmScheduler.scheduleReminder(context.getApplicationContext(), updated);
                return updated.toString();
            }
            if ("DELETE".equals(method)) {
                AlarmScheduler.cancelReminder(context.getApplicationContext(), id);
                return dbHelper.deleteReminder(id).toString();
            }
        }
        return null;
    }

    private String handleMetricItemRoute(String id, String method, JSONObject body) throws Exception {
        if ("PATCH".equals(method)) {
            String res = dbHelper.updateMetric(id, body).toString();
            WidgetUpdater.refreshAll(context);
            return res;
        }
        if ("DELETE".equals(method)) {
            String res = dbHelper.deleteMetric(id).toString();
            WidgetUpdater.refreshAll(context);
            return res;
        }
        return null;
    }

    private String handleMetricEntriesCollectionRoute(String method, Uri uri, JSONObject body) throws Exception {
        if ("GET".equals(method)) {
            String metricId = uri.getQueryParameter("metricId");
            String daysParam = uri.getQueryParameter("days");
            if (metricId != null || daysParam != null) {
                int days = parseQueryInt(daysParam, 0);
                return dbHelper.listMetricEntriesWindow(metricId, days).toString();
            }
            return dbHelper.listMetricEntries().toString();
        }
        if ("POST".equals(method)) {
            String res = dbHelper.createMetricEntry(body).toString();
            WidgetUpdater.refreshAll(context);
            return res;
        }
        return null;
    }

    private String handleMetricEntryItemRoute(String id, String method, JSONObject body) throws Exception {
        if ("PATCH".equals(method)) {
            String res = dbHelper.updateMetricEntry(id, body).toString();
            WidgetUpdater.refreshAll(context);
            return res;
        }
        if ("DELETE".equals(method)) {
            String res = dbHelper.deleteMetricEntry(id).toString();
            WidgetUpdater.refreshAll(context);
            return res;
        }
        return null;
    }

    String handleAssistantApplyRoute(JSONObject body) throws Exception {
        String messageId = body.optString("messageId", "").trim();
        if (messageId.isEmpty()) throw new Exception("Choose a plan to apply.");
        JSONObject applyResult = dbHelper.applyProposal(messageId, body.optJSONArray("selectedIndices"));
        JSONArray affectedTasks = applyResult.optJSONArray("affectedTaskIds");
        if (affectedTasks != null) {
            for (int i = 0; i < affectedTasks.length(); i++) {
                bridge.syncTaskAlarm(affectedTasks.optString(i, ""));
            }
            applyResult.remove("affectedTaskIds");
        }
        dbExecutor.execute(() -> AlarmScheduler.rescheduleAll(context.getApplicationContext()));
        WidgetUpdater.refreshAll(context);
        return applyResult.toString();
    }

    String handleAssistantUndoRoute(JSONObject body) throws Exception {
        String messageId = body.optString("messageId", "").trim();
        if (messageId.isEmpty()) throw new Exception("Choose a change to undo.");
        JSONObject undoResult = dbHelper.undoProposal(messageId);
        JSONArray affectedTasks = undoResult.optJSONArray("affectedTaskIds");
        if (affectedTasks != null) {
            for (int i = 0; i < affectedTasks.length(); i++) {
                bridge.syncTaskAlarm(affectedTasks.optString(i, ""));
            }
            undoResult.remove("affectedTaskIds");
        }
        BrainIndexer indexer = BrainIndexer.getInstance(context, dbHelper);
        JSONArray affectedMemories = undoResult.optJSONArray("affectedMemoryIds");
        if (affectedMemories != null) {
            for (int i = 0; i < affectedMemories.length(); i++) {
                indexer.scheduleMemory(affectedMemories.optString(i, ""));
            }
            undoResult.remove("affectedMemoryIds");
        }
        JSONArray affectedJournal = undoResult.optJSONArray("affectedJournalIds");
        if (affectedJournal != null) {
            for (int i = 0; i < affectedJournal.length(); i++) {
                indexer.scheduleJournal(affectedJournal.optString(i, ""));
            }
            undoResult.remove("affectedJournalIds");
        }
        dbExecutor.execute(() -> AlarmScheduler.rescheduleAll(context.getApplicationContext()));
        WidgetUpdater.refreshAll(context);
        return undoResult.toString();
    }

    String handleAutomationsAndLinksRoute(String route, String method, JSONObject body) throws Exception {
        if ("skills".equals(route) && "GET".equals(method)) {
            return SkillRegistry.listSkillCatalog(context, dbHelper).toString();
        }
        if ("automations".equals(route)) {
            if ("GET".equals(method)) return dbHelper.listAutomations().toString();
            if ("POST".equals(method)) {
                JSONObject saved = dbHelper.saveAutomation(body);
                AlarmScheduler.AutomationRecord rec = AlarmScheduler.AutomationRecord.fromJson(saved);
                if (rec != null) {
                    if (rec.enabled) {
                        AlarmScheduler.scheduleAutomation(context, rec);
                    } else {
                        AlarmScheduler.cancelAutomation(context, rec.id);
                    }
                }
                return saved.toString();
            }
        }
        if (route.startsWith("automations/")) {
            return handleAutomationItemRoute(route, method);
        }
        if ("notifications/settings".equals(route)) {
            return handleNotificationSettingsRoute(method, body);
        }
        if (route.startsWith("task-tracker-links")) {
            return handleTaskTrackerLinksRoute(route, method, body);
        }
        return null;
    }

    private String handleAutomationItemRoute(String route, String method) throws Exception {
        if (route.endsWith("/run") && "POST".equals(method)) {
            String id = route.substring("automations/".length(), route.length() - "/run".length()).trim();
            if (id.isEmpty()) return bridge.errorJson("Choose an automation to run.");
            AutomationReceiver.runNow(context, id);
            return new JSONObject().put("ok", true).toString();
        }
        String id = route.substring("automations/".length()).trim();
        if ("DELETE".equals(method)) {
            if (id.isEmpty()) return bridge.errorJson("Choose an automation to delete.");
            AlarmScheduler.cancelAutomation(context, id);
            return dbHelper.deleteAutomation(id).toString();
        }
        return null;
    }

    private String handleNotificationSettingsRoute(String method, JSONObject body) {
        if ("GET".equals(method)) {
            return NotificationHelper.getSettingsJson(context).toString();
        }
        if ("PATCH".equals(method) || "PUT".equals(method) || "POST".equals(method)) {
            boolean wasTaskEnabled = NotificationHelper.isTaskRemindersEnabled(context);
            JSONObject updated = NotificationHelper.saveSettingsJson(context, body);
            boolean nowTaskEnabled = NotificationHelper.isTaskRemindersEnabled(context);
            if (wasTaskEnabled != nowTaskEnabled) {
                dbExecutor.execute(() -> AlarmScheduler.rescheduleAll(context.getApplicationContext()));
            }
            return updated.toString();
        }
        return null;
    }

    private String handleTaskTrackerLinksRoute(String route, String method, JSONObject body) throws Exception {
        if ("task-tracker-links".equals(route) && "GET".equals(method)) {
            return dbHelper.getTaskTrackerLinks().toString();
        }
        if ("task-tracker-links/replace".equals(route) && "POST".equals(method)) {
            dbHelper.replaceTaskTrackerLinks(body.optJSONObject("links"));
            return dbHelper.getTaskTrackerLinks().toString();
        }
        if ("task-tracker-links/merge".equals(route) && "POST".equals(method)) {
            return dbHelper.mergeTaskTrackerLinks(body.optJSONObject("links")).toString();
        }
        if (route.startsWith("task-tracker-links/") && "PUT".equals(method)) {
            String taskId = route.substring("task-tracker-links/".length()).trim();
            if (taskId.isEmpty()) return bridge.errorJson("Choose a task.");
            String metricId = body.isNull("metricId") ? "" : body.optString("metricId", "");
            dbHelper.setTaskTrackerLink(taskId, metricId);
            return dbHelper.getTaskTrackerLinks().toString();
        }
        return null;
    }

    private static int parseQueryInt(String value, int fallback) {
        if (value == null || value.trim().isEmpty()) return fallback;
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }
}
