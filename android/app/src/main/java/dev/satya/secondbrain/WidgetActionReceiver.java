package dev.satya.secondbrain;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Non-exported receiver handling mutating widget PendingIntent actions so
 * third-party apps cannot forge task-completion or metric-logging broadcasts.
 */
public class WidgetActionReceiver extends BroadcastReceiver {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        final Context appContext = context.getApplicationContext();

        if (TodayMomentumWidgetProvider.ACTION_TOGGLE_TASK.equals(action)) {
            final String taskId = intent.getStringExtra(TodayMomentumWidgetProvider.EXTRA_TASK_ID);
            final PendingResult pendingResult = goAsync();
            EXECUTOR.execute(() -> {
                try {
                    completeTask(appContext, taskId);
                } finally {
                    pendingResult.finish();
                }
            });
            return;
        }

        if (TodayMomentumWidgetProvider.ACTION_ITEM_CLICK.equals(action)) {
            String subAction = intent.getStringExtra(TodayMomentumWidgetProvider.EXTRA_SUB_ACTION);
            if (TodayMomentumWidgetProvider.SUB_ACTION_TOGGLE.equals(subAction)) {
                final String taskId = intent.getStringExtra(TodayMomentumWidgetProvider.EXTRA_TASK_ID);
                final PendingResult pendingResult = goAsync();
                EXECUTOR.execute(() -> {
                    try {
                        completeTask(appContext, taskId);
                    } finally {
                        pendingResult.finish();
                    }
                });
            } else {
                WidgetUpdater.launchMainWithAction(appContext, "open_today", null);
            }
            return;
        }

        if (QuickHabitWidgetProvider.ACTION_LOG_QUICK_METRIC.equals(action)) {
            final String metricId = intent.getStringExtra(QuickHabitWidgetProvider.EXTRA_METRIC_ID);
            final double delta = intent.getDoubleExtra(QuickHabitWidgetProvider.EXTRA_DELTA, 1.0);
            final PendingResult pendingResult = goAsync();
            EXECUTOR.execute(() -> {
                try {
                    logMetric(appContext, metricId, delta);
                } finally {
                    pendingResult.finish();
                }
            });
            return;
        }

        if (QuickHabitWidgetProvider.ACTION_ITEM_CLICK.equals(action)) {
            String subAction = intent.getStringExtra(QuickHabitWidgetProvider.EXTRA_SUB_ACTION);
            String metricId = intent.getStringExtra(QuickHabitWidgetProvider.EXTRA_METRIC_ID);
            if (QuickHabitWidgetProvider.SUB_ACTION_LOG.equals(subAction)) {
                final double delta = intent.getDoubleExtra(QuickHabitWidgetProvider.EXTRA_DELTA, 1.0);
                final PendingResult pendingResult = goAsync();
                EXECUTOR.execute(() -> {
                    try {
                        logMetric(appContext, metricId, delta);
                    } finally {
                        pendingResult.finish();
                    }
                });
            } else if (QuickHabitWidgetProvider.SUB_ACTION_OPEN_METRIC.equals(subAction)
                    && metricId != null && !metricId.trim().isEmpty()) {
                WidgetUpdater.launchMainWithAction(appContext, "log_metric", metricId);
            } else {
                WidgetUpdater.launchMainWithAction(appContext, "open_tracker", null);
            }
        }
    }

    private static void completeTask(Context appContext, String taskId) {
        if (taskId == null || taskId.trim().isEmpty()) return;
        DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
        try {
            JSONObject patch = new JSONObject();
            patch.put("done", true);
            dbHelper.updateTask(taskId, patch);
            AlarmScheduler.cancelTaskReminder(appContext, taskId);
            NotificationHelper.cancelTaskNotification(appContext, taskId);
            WidgetUpdater.markMutated(appContext);
        } catch (Exception ignored) {
        }
        WidgetUpdater.refreshAll(appContext);
    }

    private static void logMetric(Context appContext, String metricId, double delta) {
        if (metricId == null || metricId.trim().isEmpty() || !Double.isFinite(delta) || delta <= 0) return;
        DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
        try {
            JSONObject entry = new JSONObject();
            entry.put("metric_id", metricId);
            entry.put("value", delta);
            dbHelper.createMetricEntry(entry);
            WidgetUpdater.markMutated(appContext);
        } catch (Exception ignored) {
        }
        WidgetUpdater.refreshAll(appContext);
    }
}
