package dev.satya.secondbrain;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;

public final class NotificationHelper {
    public static final String CHANNEL_TASKS = "daydesk_tasks";
    public static final String CHANNEL_AI = "daydesk_ai";

    private static final String PREFS_NAME = "daydesk_notif_prefs";
    private static final String KEY_TASK_REMINDERS = "task_reminders_enabled";
    private static final String KEY_AI_NOTIFICATIONS = "ai_notifications_enabled";
    private static final String KEY_PERMISSION_REQUESTED = "notif_permission_requested";

    private static final int TASK_NOTIF_BASE = 20000;
    private static final int AI_NOTIF_BASE = 40000;

    private NotificationHelper() { }

    public static void ensureChannels(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel taskChannel = new NotificationChannel(
                CHANNEL_TASKS,
                "Task Reminders",
                NotificationManager.IMPORTANCE_HIGH
        );
        taskChannel.setDescription("Reminders for scheduled tasks and events");
        taskChannel.enableVibration(true);
        nm.createNotificationChannel(taskChannel);

        NotificationChannel aiChannel = new NotificationChannel(
                CHANNEL_AI,
                "AI Briefings & Replies",
                NotificationManager.IMPORTANCE_DEFAULT
        );
        aiChannel.setDescription("Background AI automations and assistant replies");
        nm.createNotificationChannel(aiChannel);
    }

    public static boolean hasPermission(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean canExactAlarms(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    public static boolean isTaskRemindersEnabled(Context ctx) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_TASK_REMINDERS, true);
    }

    public static boolean isAiNotificationsEnabled(Context ctx) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_AI_NOTIFICATIONS, true);
    }

    public static boolean wasPermissionRequested(Context ctx) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_PERMISSION_REQUESTED, false);
    }

    public static void markPermissionRequested(Context ctx) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_PERMISSION_REQUESTED, true).apply();
    }

    public static JSONObject getSettingsJson(Context ctx) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("taskRemindersEnabled", isTaskRemindersEnabled(ctx));
            obj.put("aiNotificationsEnabled", isAiNotificationsEnabled(ctx));
            obj.put("hasPermission", hasPermission(ctx));
            obj.put("canExactAlarms", canExactAlarms(ctx));
        } catch (Exception ignored) { }
        return obj;
    }

    public static JSONObject saveSettingsJson(Context ctx, JSONObject json) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        if (json.has("taskRemindersEnabled")) {
            editor.putBoolean(KEY_TASK_REMINDERS, json.optBoolean("taskRemindersEnabled", true));
        }
        if (json.has("aiNotificationsEnabled")) {
            editor.putBoolean(KEY_AI_NOTIFICATIONS, json.optBoolean("aiNotificationsEnabled", true));
        }
        editor.apply();
        return getSettingsJson(ctx);
    }

    private static int immutableFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private static final int REQ_TASK_TAP_MASK = 0x10000000;
    private static final int REQ_TASK_DONE_MASK = 0x20000000;
    private static final int REQ_AI_TAP_MASK = 0x30000000;

    public static int taskNotificationId(String taskId) {
        return TASK_NOTIF_BASE + Math.floorMod((taskId == null ? "" : taskId).hashCode(), 19000);
    }

    public static int aiNotificationId(String key) {
        return AI_NOTIF_BASE + Math.floorMod((key == null ? "" : key).hashCode(), 19000);
    }

    private static PendingIntent openMainPendingIntent(Context ctx, String actionJson, int requestCode) {
        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra(TodayMomentumWidgetProvider.EXTRA_WIDGET_ACTION, actionJson);
        return PendingIntent.getActivity(ctx, requestCode, intent, immutableFlags());
    }

    public static void showTaskReminder(Context ctx, String taskId, String title, String subtitle) {
        if (ctx == null || !hasPermission(ctx) || !isTaskRemindersEnabled(ctx)) return;
        ensureChannels(ctx);

        int notifId = taskNotificationId(taskId);
        PendingIntent tapIntent = openMainPendingIntent(
                ctx,
                "{\"action\":\"open_today\"}",
                REQ_TASK_TAP_MASK | (notifId & 0x0FFFFFFF)
        );

        Intent doneIntent = new Intent(ctx, TaskReminderReceiver.class);
        doneIntent.setAction(TaskReminderReceiver.ACTION_COMPLETE_TASK_FROM_NOTIF);
        doneIntent.putExtra(TaskReminderReceiver.EXTRA_TASK_ID, taskId);
        PendingIntent donePendingIntent = PendingIntent.getBroadcast(
                ctx,
                REQ_TASK_DONE_MASK | (notifId & 0x0FFFFFFF),
                doneIntent,
                immutableFlags()
        );

        String safeTitle = (title == null || title.trim().isEmpty()) ? "Task due" : title.trim();
        String safeSubtitle = (subtitle == null || subtitle.trim().isEmpty()) ? "Scheduled in Daydesk" : subtitle.trim();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_TASKS)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(safeTitle)
                .setContentText(safeSubtitle)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setContentIntent(tapIntent)
                .addAction(0, "Mark Done", donePendingIntent);

        try {
            NotificationManagerCompat.from(ctx).notify(notifId, builder.build());
        } catch (SecurityException ignored) { }
    }

    public static void cancelTaskNotification(Context ctx, String taskId) {
        if (ctx == null || taskId == null) return;
        try {
            NotificationManagerCompat.from(ctx).cancel(taskNotificationId(taskId));
        } catch (Exception ignored) { }
    }

    public static void showAiNotification(Context ctx, String title, String bodyPreview) {
        showAiNotification(ctx, title, bodyPreview, 0);
    }

    public static void showAiNotification(Context ctx, String title, String bodyPreview, int proposalCount) {
        if (ctx == null || !hasPermission(ctx) || !isAiNotificationsEnabled(ctx)) return;
        ensureChannels(ctx);

        String safeTitle = (title == null || title.trim().isEmpty()) ? "Daydesk AI" : title.trim();
        String safeBody = previewText(bodyPreview, 420);
        int notifId = aiNotificationId(safeTitle);

        PendingIntent tapIntent = openMainPendingIntent(
                ctx,
                "{\"action\":\"open_ai\"}",
                REQ_AI_TAP_MASK | (notifId & 0x0FFFFFFF)
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_AI)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(safeTitle)
                .setContentText(previewText(safeBody, 110))
                .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(tapIntent);

        if (proposalCount > 0) {
            String reviewLabel = "Review " + proposalCount + (proposalCount == 1 ? " change" : " changes");
            builder.addAction(0, reviewLabel, tapIntent);
        }

        try {
            NotificationManagerCompat.from(ctx).notify(notifId, builder.build());
        } catch (SecurityException ignored) { }
    }

    public static String previewText(String raw, int maxLen) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("\\s+", " ").trim();
        if (cleaned.length() <= maxLen) return cleaned;
        return cleaned.substring(0, Math.max(0, maxLen - 1)).trim() + "…";
    }
}
