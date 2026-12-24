package dev.satya.secondbrain;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.widget.RemoteViews;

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
        // Mutating widget actions are routed exclusively through non-exported WidgetActionReceiver.
        super.onReceive(context, intent);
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

    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);

        // Open Today page when tapping widget container header/empty space
        views.setOnClickPendingIntent(
                R.id.widget_today_root,
                WidgetUpdater.createActionPendingIntent(context, appWidgetId, 1, "open_today")
        );

        // Quick-add "+" button opens New Task modal inside MainActivity
        views.setOnClickPendingIntent(
                R.id.widget_today_add,
                WidgetUpdater.createActionPendingIntent(context, appWidgetId, 2, "new_task")
        );

        // Bind scrollable ListView to TodayTasksWidgetService and WidgetActionReceiver template
        WidgetUpdater.bindListAdapter(
                context,
                views,
                appWidgetId,
                R.id.widget_today_list,
                R.id.widget_today_empty,
                TodayTasksWidgetService.class,
                ACTION_ITEM_CLICK,
                3
        );

        // Compute completedToday vs totalToday badge in a single scan
        int openDueCount = 0;
        int unscheduledOpenCount = 0;
        int completedToday = 0;

        DatabaseHelper dbHelper = DatabaseHelper.getInstance(context.getApplicationContext());
        try {
            SQLiteDatabase db = dbHelper.getReadableDatabase();
            TimeZone tz = WidgetUpdater.getUserTimeZone(db);
            long[] bounds = WidgetUpdater.todayBoundsMillis(tz);
            String startIso = WidgetUpdater.formatUtc(bounds[0]);
            String endIso = WidgetUpdater.formatUtc(bounds[1]);

            try (Cursor c = db.rawQuery(
                    "SELECT " +
                            "COALESCE(SUM(CASE WHEN done = 0 AND due_at IS NOT NULL AND due_at < ? THEN 1 ELSE 0 END), 0), " +
                            "COALESCE(SUM(CASE WHEN done = 0 AND due_at IS NULL THEN 1 ELSE 0 END), 0), " +
                            "COALESCE(SUM(CASE WHEN done = 1 AND (" +
                            "(completed_at IS NOT NULL AND completed_at >= ? AND completed_at < ?) OR " +
                            "(completed_at IS NULL AND due_at IS NOT NULL AND due_at >= ? AND due_at < ?)" +
                            ") THEN 1 ELSE 0 END), 0) " +
                            "FROM tasks WHERE user_id = ?",
                    new String[]{endIso, startIso, endIso, startIso, endIso, DatabaseHelper.DEFAULT_USER_ID})) {
                if (c.moveToFirst()) {
                    openDueCount = c.getInt(0);
                    unscheduledOpenCount = c.getInt(1);
                    completedToday = c.getInt(2);
                }
            }
        } catch (Exception ignored) {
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
