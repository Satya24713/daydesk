package dev.satya.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

public class TaskReminderReceiver extends BroadcastReceiver {
    public static final String ACTION_TASK_DUE = "dev.satya.secondbrain.ACTION_TASK_DUE";
    public static final String ACTION_COMPLETE_TASK_FROM_NOTIF = "dev.satya.secondbrain.ACTION_COMPLETE_TASK_FROM_NOTIF";

    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_TASK_TITLE = "task_title";
    public static final String EXTRA_TASK_CATEGORY = "task_category";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        if (taskId == null || taskId.trim().isEmpty()) return;

        Context appContext = context.getApplicationContext();
        DatabaseHelper dbHelper = new DatabaseHelper(appContext);
        try {
            if (ACTION_TASK_DUE.equals(action)) {
                if (!NotificationHelper.isTaskRemindersEnabled(appContext)) return;
                JSONObject task = dbHelper.getTaskById(taskId);
                if (task == null || task.optInt("done", 0) == 1 || task.optBoolean("done", false)) return;
                String title = task.optString("title", intent.getStringExtra(EXTRA_TASK_TITLE));
                String tag = task.optString("tag", intent.getStringExtra(EXTRA_TASK_CATEGORY));
                String subtitle = (tag != null && !tag.trim().isEmpty())
                        ? "Due now · " + tag.trim()
                        : "Due now in Daydesk";
                NotificationHelper.showTaskReminder(appContext, taskId, title, subtitle);
            } else if (ACTION_COMPLETE_TASK_FROM_NOTIF.equals(action)) {
                try {
                    dbHelper.updateTask(taskId, new JSONObject().put("done", true));
                } catch (Exception ignored) { }
                AlarmScheduler.cancelTaskReminder(appContext, taskId);
                NotificationHelper.cancelTaskNotification(appContext, taskId);
                WidgetUpdater.markMutated(appContext);
                WidgetUpdater.refreshAll(appContext);
            }
        } finally {
            dbHelper.close();
        }
    }
}
