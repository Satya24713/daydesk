package dev.satya.secondbrain;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class QuickHabitWidgetProvider extends AppWidgetProvider {
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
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

    @SuppressWarnings("deprecation")
    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick_log);

        // Open Tracker page when tapping widget header/empty background
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("open_tracker", null));
        openIntent.setData(Uri.parse("daydesk://widget/open_tracker/" + appWidgetId));
        PendingIntent openPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 1,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_quick_root, openPending);

        // "+ New tracker" pill opens Tracker tab + New Tracker modal
        Intent addIntent = new Intent(context, MainActivity.class);
        addIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        addIntent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("new_tracker", null));
        addIntent.setData(Uri.parse("daydesk://widget/new_tracker/" + appWidgetId));
        PendingIntent addPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 3,
                addIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_trackers_add, addPending);

        // Bind scrollable ListView to QuickTrackersWidgetService
        Intent serviceIntent = new Intent(context, QuickTrackersWidgetService.class);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_trackers_list, serviceIntent);
        views.setEmptyView(R.id.widget_trackers_list, R.id.widget_trackers_empty);

        // Explicit mutable PendingIntent template routed to non-exported WidgetActionReceiver
        Intent templateIntent = new Intent(context, WidgetActionReceiver.class);
        templateIntent.setAction(ACTION_ITEM_CLICK);
        templateIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent templatePending = PendingIntent.getBroadcast(
                context,
                appWidgetId * 100 + 2,
                templateIntent,
                WidgetUpdater.mutablePendingIntentFlags()
        );
        views.setPendingIntentTemplate(R.id.widget_trackers_list, templatePending);

        manager.updateAppWidget(appWidgetId, views);
        manager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_trackers_list);
    }
}
