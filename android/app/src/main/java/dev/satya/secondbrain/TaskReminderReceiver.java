package dev.satya.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class TaskReminderReceiver extends BroadcastReceiver {
    public static final String ACTION_TASK_DUE = "dev.satya.secondbrain.ACTION_TASK_DUE";
    public static final String ACTION_COMPLETE_TASK_FROM_NOTIF = "dev.satya.secondbrain.ACTION_COMPLETE_TASK_FROM_NOTIF";

    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_TASK_TITLE = "task_title";
    public static final String EXTRA_TASK_CATEGORY = "task_category";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private static void handleTaskDue(
            Context appContext,
            DatabaseHelper dbHelper,
            String taskId,
            String fallbackTitle,
            String fallbackTag
    ) {
        if (!NotificationHelper.isTaskRemindersEnabled(appContext)) return;
        JSONObject task = dbHelper.getTaskById(taskId);
        if (task == null || task.optInt("done", 0) == 1 || task.optBoolean("done", false)) return;
        if (task.isNull("due_at")) return;
        String dueAt = task.optString("due_at", "").trim();
        if (dueAt.isEmpty()) return;
        long dueMillis = WidgetUpdater.parseUtcMillis(dueAt);
        if (dueMillis <= 0L || dueMillis > System.currentTimeMillis() + 60_000L) return;
        String title = task.optString("title", fallbackTitle);
        String tag = task.optString("tag", fallbackTag);
        String subtitle = (tag != null && !tag.trim().isEmpty())
                ? "Due now · " + tag.trim()
                : "Due now in Daydesk";
        NotificationHelper.showTaskReminder(appContext, taskId, title, subtitle);
    }

    private static void handleCompleteFromNotif(
            Context appContext,
            DatabaseHelper dbHelper,
            String taskId
    ) {
        try {
            dbHelper.updateTask(taskId, new JSONObject().put("done", true));
        } catch (Exception ignored) { }
        AlarmScheduler.cancelTaskReminder(appContext, taskId);
        NotificationHelper.cancelTaskNotification(appContext, taskId);
        WidgetUpdater.markMutated(appContext);
        WidgetUpdater.refreshAll(appContext);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        final String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        if (taskId == null || taskId.trim().isEmpty()) return;

        final String fallbackTitle = intent.getStringExtra(EXTRA_TASK_TITLE);
        final String fallbackTag = intent.getStringExtra(EXTRA_TASK_CATEGORY);
        final Context appContext = context.getApplicationContext();
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
            try {
                if (ACTION_TASK_DUE.equals(action)) {
                    handleTaskDue(appContext, dbHelper, taskId, fallbackTitle, fallbackTag);
                } else if (ACTION_COMPLETE_TASK_FROM_NOTIF.equals(action)) {
                    handleCompleteFromNotif(appContext, dbHelper, taskId);
                }
            } finally {
                pendingResult.finish();
            }
        });
    }
}
