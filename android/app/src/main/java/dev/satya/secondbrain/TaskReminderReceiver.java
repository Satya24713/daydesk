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
    public static final String ACTION_REMINDER_DUE = "dev.satya.secondbrain.ACTION_REMINDER_DUE";

    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_TASK_TITLE = "task_title";
    public static final String EXTRA_TASK_CATEGORY = "task_category";
    public static final String EXTRA_REMINDER_ID = "reminder_id";
    public static final String EXTRA_REMINDER_TITLE = "reminder_title";
    public static final String EXTRA_REMINDER_SECTION = "reminder_section";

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

    private static void handleReminderDue(
            Context appContext,
            DatabaseHelper dbHelper,
            String reminderId,
            String fallbackTitle,
            String fallbackSection
    ) {
        if (!NotificationHelper.isTaskRemindersEnabled(appContext)) return;
        try {
            JSONObject rem = dbHelper.getReminder(reminderId);
            boolean enabled = rem.optBoolean("enabled", rem.optInt("enabled", 1) != 0);
            if (!enabled) return;
            String title = rem.optString("title", fallbackTitle);
            String section = rem.optString("section", fallbackSection);
            String subtitle = (section != null && !section.trim().isEmpty())
                    ? section.trim() + " · Daydesk Reminder"
                    : "Daydesk Reminder";
            NotificationHelper.showTaskReminder(appContext, "rem:" + reminderId, title, subtitle);

            String repeat = rem.optString("repeat_rule", "once").trim().toLowerCase(java.util.Locale.US);
            long curMillis = WidgetUpdater.parseUtcMillis(rem.optString("next_trigger_at", ""));
            if (!"once".equals(repeat) && curMillis > 0L) {
                java.util.Calendar cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
                cal.setTimeInMillis(curMillis);
                long now = System.currentTimeMillis();
                int guard = 0;
                while (cal.getTimeInMillis() <= now && guard++ < 400) {
                    if ("daily".equals(repeat)) cal.add(java.util.Calendar.DAY_OF_YEAR, 1);
                    else if ("weekly".equals(repeat)) cal.add(java.util.Calendar.WEEK_OF_YEAR, 1);
                    else if ("monthly".equals(repeat)) cal.add(java.util.Calendar.MONTH, 1);
                    else if ("yearly".equals(repeat)) cal.add(java.util.Calendar.YEAR, 1);
                    else break;
                }
                JSONObject patch = new JSONObject().put("next_trigger_at", DatabaseHelper.formatUtc(cal.getTimeInMillis()));
                JSONObject updated = dbHelper.updateReminder(reminderId, patch);
                AlarmScheduler.scheduleReminder(appContext, updated);
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        final Context appContext = context.getApplicationContext();

        if (ACTION_REMINDER_DUE.equals(action)) {
            final String reminderId = intent.getStringExtra(EXTRA_REMINDER_ID);
            if (reminderId == null || reminderId.trim().isEmpty()) return;
            final String remTitle = intent.getStringExtra(EXTRA_REMINDER_TITLE);
            final String remSection = intent.getStringExtra(EXTRA_REMINDER_SECTION);
            final PendingResult pendingResult = goAsync();
            EXECUTOR.execute(() -> {
                DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
                try {
                    handleReminderDue(appContext, dbHelper, reminderId, remTitle, remSection);
                } finally {
                    pendingResult.finish();
                }
            });
            return;
        }

        final String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        if (taskId == null || taskId.trim().isEmpty()) return;

        final String fallbackTitle = intent.getStringExtra(EXTRA_TASK_TITLE);
        final String fallbackTag = intent.getStringExtra(EXTRA_TASK_CATEGORY);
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
