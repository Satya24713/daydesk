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
        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_LOG_QUICK_METRIC.equals(action)) {
                final Context appContext = context.getApplicationContext();
                final String metricId = intent.getStringExtra(EXTRA_METRIC_ID);
                final double delta = intent.getDoubleExtra(EXTRA_DELTA, 1.0);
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
            if (ACTION_ITEM_CLICK.equals(action)) {
                String subAction = intent.getStringExtra(EXTRA_SUB_ACTION);
                String metricId = intent.getStringExtra(EXTRA_METRIC_ID);
                if (SUB_ACTION_LOG.equals(subAction)) {
                    final Context appContext = context.getApplicationContext();
                    final double delta = intent.getDoubleExtra(EXTRA_DELTA, 1.0);
                    final PendingResult pendingResult = goAsync();
                    EXECUTOR.execute(() -> {
                        try {
                            logMetric(appContext, metricId, delta);
                        } finally {
                            pendingResult.finish();
                        }
                    });
                } else if (SUB_ACTION_OPEN_METRIC.equals(subAction) && metricId != null && !metricId.trim().isEmpty()) {
                    WidgetUpdater.launchMainWithAction(context, "log_metric", metricId);
                } else {
                    WidgetUpdater.launchMainWithAction(context, "open_tracker", null);
                }
                return;
            }
        }
        super.onReceive(context, intent);
    }

    private static void logMetric(Context context, String metricId, double delta) {
        if (metricId == null || metricId.trim().isEmpty() || !Double.isFinite(delta) || delta <= 0) return;
        DatabaseHelper dbHelper = new DatabaseHelper(context.getApplicationContext());
        try {
            JSONObject entry = new JSONObject();
            entry.put("metric_id", metricId);
            entry.put("value", delta);
            dbHelper.createMetricEntry(entry);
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

        // Explicit mutable PendingIntent template so fill-in extras survive on Android 12-16
        Intent templateIntent = new Intent(context, QuickHabitWidgetProvider.class);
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
