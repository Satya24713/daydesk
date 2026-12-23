package dev.satya.secondbrain;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class TodayMomentumWidgetProvider extends AppWidgetProvider {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    public static final String ACTION_TOGGLE_TASK = "dev.satya.secondbrain.widget.ACTION_TOGGLE_TASK";
    public static final String ACTION_ITEM_CLICK = "dev.satya.secondbrain.widget.ACTION_TODAY_ITEM_CLICK";
    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_WIDGET_ACTION = "widget_action";
    public static final String EXTRA_SUB_ACTION = "sub_action";
    public static final String SUB_ACTION_TOGGLE = "toggle";
    public static final String SUB_ACTION_OPEN = "open";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_TOGGLE_TASK.equals(action)) {
                final Context appContext = context.getApplicationContext();
                final String taskId = intent.getStringExtra(EXTRA_TASK_ID);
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
            if (ACTION_ITEM_CLICK.equals(action)) {
                String subAction = intent.getStringExtra(EXTRA_SUB_ACTION);
                if (SUB_ACTION_TOGGLE.equals(subAction)) {
                    final Context appContext = context.getApplicationContext();
                    final String taskId = intent.getStringExtra(EXTRA_TASK_ID);
                    final PendingResult pendingResult = goAsync();
                    EXECUTOR.execute(() -> {
                        try {
                            completeTask(appContext, taskId);
                        } finally {
                            pendingResult.finish();
                        }
                    });
                } else {
                    WidgetUpdater.launchMainWithAction(context, "open_today", null);
                }
                return;
            }
        }
        super.onReceive(context, intent);
    }

    private static void completeTask(Context context, String taskId) {
        if (taskId == null || taskId.trim().isEmpty()) return;
        Context appContext = context.getApplicationContext();
        DatabaseHelper dbHelper = new DatabaseHelper(appContext);
        try {
            JSONObject patch = new JSONObject();
            patch.put("done", true);
            dbHelper.updateTask(taskId, patch);
            AlarmScheduler.cancelTaskReminder(appContext, taskId);
            NotificationHelper.cancelTaskNotification(appContext, taskId);
            WidgetUpdater.markMutated(context);
        } catch (Exception ignored) {
        } finally {
            dbHelper.close();
        }
        WidgetUpdater.refreshAll(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        final Context appContext = context.getApplicationContext();
        final int[] idsCopy = appWidgetIds.clone();
        final PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                for (int appWidgetId : idsCopy) {
                    updateWidget(appContext, appWidgetManager, appWidgetId);
                }
            } finally {
                pendingResult.finish();
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);

        // Open Today page when tapping widget container header/empty space
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra(EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("open_today", null));
        openIntent.setData(Uri.parse("daydesk://widget/open_today/" + appWidgetId));
        PendingIntent openPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 1,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_today_root, openPending);

        // Quick-add "+" button opens New Task modal inside MainActivity
        Intent addIntent = new Intent(context, MainActivity.class);
        addIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        addIntent.putExtra(EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("new_task", null));
        addIntent.setData(Uri.parse("daydesk://widget/new_task/" + appWidgetId));
        PendingIntent addPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 2,
                addIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_today_add, addPending);

        // Bind scrollable ListView to TodayTasksWidgetService
        Intent serviceIntent = new Intent(context, TodayTasksWidgetService.class);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_today_list, serviceIntent);
        views.setEmptyView(R.id.widget_today_list, R.id.widget_today_empty);

        // Explicit mutable PendingIntent template so ListView fill-in extras survive on Android 12-16
        Intent templateIntent = new Intent(context, TodayMomentumWidgetProvider.class);
        templateIntent.setAction(ACTION_ITEM_CLICK);
        templateIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent templatePending = PendingIntent.getBroadcast(
                context,
                appWidgetId * 100 + 3,
                templateIntent,
                WidgetUpdater.mutablePendingIntentFlags()
        );
        views.setPendingIntentTemplate(R.id.widget_today_list, templatePending);

        // Compute completedToday vs totalToday badge
        int openDueCount = 0;
        int unscheduledOpenCount = 0;
        int completedToday = 0;

        DatabaseHelper dbHelper = new DatabaseHelper(context.getApplicationContext());
        try {
            SQLiteDatabase db = dbHelper.getReadableDatabase();
            TimeZone tz = WidgetUpdater.getUserTimeZone(db);
            long[] bounds = WidgetUpdater.todayBoundsMillis(tz);
            String startIso = WidgetUpdater.formatUtc(bounds[0]);
            String endIso = WidgetUpdater.formatUtc(bounds[1]);

            try (Cursor c = db.rawQuery(
                    "SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done = 0 AND due_at IS NOT NULL AND due_at < ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, endIso})) {
                if (c.moveToFirst()) openDueCount = c.getInt(0);
            }

            try (Cursor c = db.rawQuery(
                    "SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done = 0 AND due_at IS NULL",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                if (c.moveToFirst()) unscheduledOpenCount = c.getInt(0);
            }

            try (Cursor c = db.rawQuery(
                    "SELECT COUNT(*) FROM tasks WHERE user_id = ? AND done = 1 AND (" +
                            "(due_at IS NOT NULL AND due_at >= ? AND due_at < ?) OR " +
                            "(due_at IS NULL AND completed_at IS NOT NULL AND completed_at >= ? AND completed_at < ?)" +
                            ")",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, startIso, endIso, startIso, endIso})) {
                if (c.moveToFirst()) completedToday = c.getInt(0);
            }
        } catch (Exception ignored) {
        } finally {
            dbHelper.close();
        }

        int totalToday = openDueCount + completedToday;
        String badgeText;
        if (openDueCount == 0 && unscheduledOpenCount == 0) {
            badgeText = totalToday > 0 ? completedToday + "/" + totalToday + " done" : "All clear";
        } else if (totalToday > 0) {
            badgeText = completedToday + "/" + totalToday + " done";
        } else {
            badgeText = unscheduledOpenCount + " open";
        }
        views.setTextViewText(R.id.widget_today_badge, badgeText);

        manager.updateAppWidget(appWidgetId, views);
        manager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_today_list);
    }
}
