package dev.satya.secondbrain;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

public final class WidgetUpdater {
    private static final String PREFS_NAME = "daydesk_widget_prefs";
    private static final String KEY_MUTATED = "mutated_by_widget";

    private WidgetUpdater() {
    }

    public static void refreshAll(Context context) {
        if (context == null) return;
        Context appContext = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(appContext);
        if (manager == null) return;
        sendUpdate(appContext, manager, TodayMomentumWidgetProvider.class);
        sendUpdate(appContext, manager, QuickHabitWidgetProvider.class);
        sendUpdate(appContext, manager, QuickAiWidgetProvider.class);
    }

    private static void sendUpdate(Context context, AppWidgetManager manager, Class<?> providerClass) {
        ComponentName component = new ComponentName(context, providerClass);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids == null || ids.length == 0) return;
        Intent intent = new Intent(context, providerClass);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(intent);
    }

    public static int mutablePendingIntentFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        return flags;
    }

    public static PendingIntent createActionPendingIntent(
            Context context, int appWidgetId, int slot, String action) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, buildActionJson(action, null));
        intent.setData(Uri.parse("daydesk://widget/" + action + "/" + appWidgetId));
        return PendingIntent.getActivity(
                context,
                appWidgetId * 100 + slot,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    @SuppressWarnings("deprecation")
    public static void bindListAdapter(
            Context context,
            RemoteViews views,
            int appWidgetId,
            int listViewId,
            int emptyViewId,
            Class<?> serviceClass,
            String itemClickAction,
            int templateSlot) {
        Intent serviceIntent = new Intent(context, serviceClass);
        serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(listViewId, serviceIntent);
        views.setEmptyView(listViewId, emptyViewId);

        Intent templateIntent = new Intent(context, WidgetActionReceiver.class);
        templateIntent.setAction(itemClickAction);
        templateIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        PendingIntent templatePending = PendingIntent.getBroadcast(
                context,
                appWidgetId * 100 + templateSlot,
                templateIntent,
                mutablePendingIntentFlags()
        );
        views.setPendingIntentTemplate(listViewId, templatePending);
    }

    public static String buildActionJson(String action, String metricId) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("action", action);
            if (metricId != null && !metricId.trim().isEmpty()) {
                obj.put("metricId", metricId.trim());
            }
            return obj.toString();
        } catch (Exception ignored) {
            return action;
        }
    }

    public static void launchMainWithAction(Context context, String action, String metricId) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (action != null && !action.trim().isEmpty()) {
            intent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, buildActionJson(action, metricId));
        }
        context.startActivity(intent);
    }

    private static volatile Runnable activeMutationListener = null;

    public static void setMutationListener(Runnable listener) {
        activeMutationListener = listener;
    }

    public static void markMutated(Context context) {
        if (context == null) return;
        Runnable listener = activeMutationListener;
        if (listener != null) {
            listener.run();
            return;
        }
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_MUTATED, true).apply();
    }

    public static boolean consumeMutated(Context context) {
        if (context == null) return false;
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean changed = prefs.getBoolean(KEY_MUTATED, false);
        if (changed) {
            prefs.edit().putBoolean(KEY_MUTATED, false).apply();
        }
        return changed;
    }

    public static TimeZone getUserTimeZone(SQLiteDatabase db) {
        try (Cursor c = db.rawQuery(
                "SELECT timezone FROM users WHERE id = ?",
                new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
            if (c.moveToFirst() && !c.isNull(0)) {
                String tzId = c.getString(0);
                if (tzId != null && !tzId.trim().isEmpty()) {
                    return TimeZone.getTimeZone(tzId.trim());
                }
            }
        } catch (Exception ignored) {
        }
        return TimeZone.getDefault();
    }

    public static String formatUtc(long millis) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(millis));
    }

    public static long parseUtcMillis(String utcIso) {
        if (utcIso == null || utcIso.trim().isEmpty()) return -1L;
        try {
            String normalized = DatabaseHelper.validTimestamp(utcIso);
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            sdf.setLenient(false);
            Date parsed = sdf.parse(normalized);
            return parsed != null ? parsed.getTime() : -1L;
        } catch (Exception ignored) {
            return -1L;
        }
    }

    public static long[] todayBoundsMillis(TimeZone tz) {
        Calendar cal = Calendar.getInstance(tz != null ? tz : TimeZone.getDefault());
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        long start = cal.getTimeInMillis();
        cal.add(Calendar.DAY_OF_YEAR, 1);
        long end = cal.getTimeInMillis();
        return new long[]{start, end};
    }

    public static String formatClockTime(long millis, TimeZone tz) {
        SimpleDateFormat sdf = new SimpleDateFormat("HH:mm", Locale.US);
        sdf.setTimeZone(tz != null ? tz : TimeZone.getDefault());
        return sdf.format(new Date(millis));
    }
}
