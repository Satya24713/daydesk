package dev.satya.secondbrain;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

public class QuickAiWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_ai_bar);

        // Left/body opens AI Chat drawer
        Intent aiIntent = new Intent(context, MainActivity.class);
        aiIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        aiIntent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("open_ai", null));
        aiIntent.setData(Uri.parse("daydesk://widget/open_ai/" + appWidgetId));
        PendingIntent aiPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 1,
                aiIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_ai_body, aiPending);

        // Right mic button opens Cream Voice Orb immediately
        Intent micIntent = new Intent(context, MainActivity.class);
        micIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        micIntent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, WidgetUpdater.buildActionJson("voice_orb", null));
        micIntent.setData(Uri.parse("daydesk://widget/voice_orb/" + appWidgetId));
        PendingIntent micPending = PendingIntent.getActivity(
                context,
                appWidgetId * 100 + 2,
                micIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_ai_mic, micPending);

        manager.updateAppWidget(appWidgetId, views);
    }
}
