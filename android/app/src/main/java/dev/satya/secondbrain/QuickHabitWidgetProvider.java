package dev.satya.secondbrain;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public class QuickHabitWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_LOG_QUICK_METRIC = "dev.satya.secondbrain.widget.ACTION_LOG_QUICK_METRIC";
    public static final String ACTION_ITEM_CLICK = "dev.satya.secondbrain.widget.ACTION_TRACKER_ITEM_CLICK";
    public static final String EXTRA_METRIC_ID = "metric_id";
    public static final String EXTRA_DELTA = "delta";
    public static final String EXTRA_SUB_ACTION = "sub_action";
    public static final String SUB_ACTION_LOG = "log";
    public static final String SUB_ACTION_OPEN_METRIC = "open_metric";
    public static final String SUB_ACTION_OPEN_TRACKER = "open_tracker";

    @Override
    public void onReceive(Context context, Intent intent) {
        // Mutating widget actions are routed exclusively through non-exported WidgetActionReceiver.
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_log);

        // Open Tracker page when tapping widget header/empty background
        views.setOnClickPendingIntent(
                R.id.widget_quick_root,
                WidgetUpdater.createActionPendingIntent(context, appWidgetId, 1, "open_tracker")
        );

        // "+ New tracker" pill opens Tracker tab + New Tracker modal
        views.setOnClickPendingIntent(
                R.id.widget_trackers_add,
                WidgetUpdater.createActionPendingIntent(context, appWidgetId, 3, "new_tracker")
        );

        // Bind scrollable ListView to QuickTrackersWidgetService and WidgetActionReceiver template
        WidgetUpdater.bindListAdapter(
                context,
                views,
                appWidgetId,
                R.id.widget_trackers_list,
                R.id.widget_trackers_empty,
                QuickTrackersWidgetService.class,
                ACTION_ITEM_CLICK,
                2
        );

        manager.updateAppWidget(appWidgetId, views);
        manager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_trackers_list);
    }
}
