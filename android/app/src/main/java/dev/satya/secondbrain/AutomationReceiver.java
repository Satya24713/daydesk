package dev.satya.secondbrain;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.PersistableBundle;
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
                DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
                AlarmScheduler.AutomationRecord rec = null;
                boolean found = false;
                JSONObject auto = dbHelper.getAutomation(autoId);
                if (auto != null) {
                    found = true;
                    rec = AlarmScheduler.AutomationRecord.fromJson(auto);
                    if (rec != null && rec.enabled) {
                        AlarmScheduler.scheduleAutomation(appContext, rec);
                    }
                }
                if (!found || (rec != null && !rec.enabled)) return;

                boolean scheduled = false;
                JobScheduler scheduler = (JobScheduler) appContext.getSystemService(Context.JOB_SCHEDULER_SERVICE);
                if (scheduler != null) {
                    int jobId = AlarmScheduler.autoRequestCode(autoId);
                    PersistableBundle extras = new PersistableBundle();
                    extras.putString(EXTRA_AUTOMATION_ID, autoId);
                    JobInfo jobInfo = new JobInfo.Builder(jobId, new ComponentName(appContext, AutomationJobService.class))
                            .setExtras(extras)
                            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                            .setOverrideDeadline(15_000L)
                            .build();
                    scheduled = scheduler.schedule(jobInfo) == JobScheduler.RESULT_SUCCESS;
                }
                if (!scheduled) {
                    android.util.Log.w("DaydeskAuto", "JobScheduler rejected automation job; avoiding ANR in goAsync");
                }
            } catch (Exception e) {
                android.util.Log.w("DaydeskAuto", "Failed to schedule automation job: " + e.getMessage());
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

    static void executeAutomation(Context appContext, String autoId, boolean fromAlarm) {
        DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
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
            if (reply.isEmpty()) {
                android.util.Log.w("DaydeskAuto", "Automation '" + name + "' returned empty reply (recall=" + result.optJSONArray("recall") + "); skipping notification.");
                return;
            }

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
        }
    }
}
