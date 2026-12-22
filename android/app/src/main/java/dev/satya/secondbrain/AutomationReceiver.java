package dev.satya.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AutomationReceiver extends BroadcastReceiver {
    public static final String ACTION_RUN_AUTOMATION = "dev.satya.secondbrain.ACTION_RUN_AUTOMATION";
    public static final String EXTRA_AUTOMATION_ID = "automation_id";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!ACTION_RUN_AUTOMATION.equals(intent.getAction())) return;
        final String autoId = intent.getStringExtra(EXTRA_AUTOMATION_ID);
        if (autoId == null || autoId.trim().isEmpty()) return;

        final Context appContext = context.getApplicationContext();
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                executeAutomation(appContext, autoId, true);
            } finally {
                pendingResult.finish();
            }
        });
    }

    public static void runNow(Context context, String autoId) {
        if (context == null || autoId == null || autoId.trim().isEmpty()) return;
        final Context appContext = context.getApplicationContext();
        EXECUTOR.execute(() -> executeAutomation(appContext, autoId, false));
    }

    private static void executeAutomation(Context appContext, String autoId, boolean fromAlarm) {
        DatabaseHelper dbHelper = new DatabaseHelper(appContext);
        try {
            JSONObject auto = dbHelper.getAutomation(autoId);
            if (auto == null) return;

            AlarmScheduler.AutomationRecord rec = AlarmScheduler.AutomationRecord.fromJson(auto);
            if (fromAlarm && rec != null && !rec.enabled) return;

            String name = auto.optString("name", "Automation").trim();
            String prompt = auto.optString("prompt", "").trim();
            if (prompt.isEmpty()) return;

            JSONObject contextObj = dbHelper.getAutomationContext(auto);
            String nowIso = contextObj.getString("now");

            JSONObject result = AndroidBridge.runBackgroundAssistant(appContext, prompt, contextObj);
            String reply = result.optString("reply", "").trim();
            JSONArray actions = result.optJSONArray("actions");
            if (actions == null) actions = new JSONArray();
            if (reply.isEmpty()) return;

            String labeledPrompt = "[" + name + "]\n" + prompt;
            dbHelper.saveConversation(labeledPrompt, reply, actions, nowIso);
            dbHelper.updateAutomationLastRun(autoId, nowIso);
            WidgetUpdater.markMutated(appContext);
            WidgetUpdater.refreshAll(appContext);
            NotificationHelper.showAiNotification(appContext, name, reply);
        } catch (Exception e) {
            android.util.Log.w("DaydeskAuto", "Automation failed: " + e.getMessage());
        } finally {
            if (fromAlarm) {
                JSONObject latest = dbHelper.getAutomation(autoId);
                AlarmScheduler.AutomationRecord rec = AlarmScheduler.AutomationRecord.fromJson(latest);
                if (rec != null && rec.enabled) {
                    AlarmScheduler.scheduleAutomation(appContext, rec);
                }
            }
            dbHelper.close();
        }
    }
}
