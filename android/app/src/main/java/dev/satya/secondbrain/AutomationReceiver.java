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
                            .setBackoffCriteria(60_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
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

    static boolean executeAutomation(Context appContext, String autoId, boolean requireEnabled) {
        DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
        try {
            JSONObject auto = dbHelper.getAutomation(autoId);
            if (auto == null) return false;

            AlarmScheduler.AutomationRecord rec = AlarmScheduler.AutomationRecord.fromJson(auto);
            if (requireEnabled && rec != null && !rec.enabled) return false;

            String name = auto.optString("name", "Automation").trim();
            String prompt = auto.optString("prompt", "").trim();
            if (prompt.isEmpty()) return false;

            boolean allowProposals = auto.optInt("allow_proposals", 0) != 0;
            String skillSlug = auto.optString("skill_slug", "").trim();

            JSONObject contextObj = dbHelper.getAutomationContext(auto);
            String nowIso = contextObj.getString("now");
            if (!skillSlug.isEmpty()) {
                SkillRegistry.ParsedSkill skill = SkillRegistry.findSkill(appContext, dbHelper, skillSlug);
                if (skill != null) {
                    contextObj.put("active_skill", skill.toFullPayload());
                }
            }

            JSONObject result = AndroidBridge.runBackgroundAssistant(appContext, prompt, contextObj, allowProposals);
            String reply = result.optString("reply", "").trim();
            JSONArray actions = result.optJSONArray("actions");
            if (actions == null) actions = new JSONArray();
            if (!allowProposals && actions.length() > 0) {
                actions = new JSONArray();
            }
            if (reply.isEmpty()) {
                android.util.Log.w("DaydeskAuto", "Automation '" + name + "' returned empty reply (recall=" + result.optJSONArray("recall") + "); skipping notification.");
                return false;
            }

            String labeledPrompt = "[" + name + "]\n" + prompt;
            dbHelper.saveConversation(labeledPrompt, reply, actions, nowIso);
            dbHelper.updateAutomationLastRun(autoId, nowIso);
            WidgetUpdater.markMutated(appContext);
            WidgetUpdater.refreshAll(appContext);
            NotificationHelper.showAiNotification(appContext, name, reply, actions.length());
            return false;
        } catch (Exception e) {
            android.util.Log.w("DaydeskAuto", "Automation failed: " + e.getMessage());
            return isTransientError(e);
        }
    }

    private static boolean isTransientError(Exception e) {
        if (e instanceof java.io.IOException) return true;
        String msg = e.getMessage();
        if (msg == null) return false;
        String lower = msg.toLowerCase(java.util.Locale.US);
        if (lower.contains("no ai provider configured")) return false;
        return lower.contains("timeout")
                || lower.contains("timed out")
                || lower.contains("network")
                || lower.contains("unreachable")
                || lower.contains("connection")
                || lower.contains("temporarily")
                || lower.contains("429")
                || lower.contains("502")
                || lower.contains("503")
                || lower.contains("504");
    }
}
