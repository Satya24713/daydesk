package dev.satya.secondbrain;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobScheduler;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;

public final class AlarmScheduler {
    private static final int AUTO_TYPE_BIT = 0x40000000;
    private static final int REQUEST_CODE_MASK = 0x3FFFFFFF;

    private AlarmScheduler() { }

    public static final class AutomationRecord {
        public final String id;
        public final String name;
        public final boolean enabled;
        public final String timeHhmm;
        public final String daysJson;
        public final String prompt;
        public final boolean includeTasks;
        public final boolean includeTrackers;
        public final boolean includeJournal;
        public final String memoryIdsJson;

        public AutomationRecord(
                String id,
                String name,
                boolean enabled,
                String timeHhmm,
                String daysJson,
                String prompt,
                boolean includeTasks,
                boolean includeTrackers,
                boolean includeJournal,
                String memoryIdsJson) {
            this.id = id;
            this.name = name;
            this.enabled = enabled;
            this.timeHhmm = timeHhmm;
            this.daysJson = daysJson;
            this.prompt = prompt;
            this.includeTasks = includeTasks;
            this.includeTrackers = includeTrackers;
            this.includeJournal = includeJournal;
            this.memoryIdsJson = memoryIdsJson;
        }

        private static boolean readBool(JSONObject obj, String key, boolean fallback) {
            Object v = obj.opt(key);
            if (v instanceof Boolean) return (Boolean) v;
            if (v instanceof Number) return ((Number) v).intValue() != 0;
            if (v instanceof String) {
                String s = ((String) v).trim();
                if ("1".equals(s) || "true".equalsIgnoreCase(s)) return true;
                if ("0".equals(s) || "false".equalsIgnoreCase(s)) return false;
            }
            return fallback;
        }

        public static AutomationRecord fromJson(JSONObject obj) {
            if (obj == null) return null;
            String id = obj.optString("id", "").trim();
            if (id.isEmpty()) return null;
            return new AutomationRecord(
                    id,
                    obj.optString("name", "Automation"),
                    readBool(obj, "enabled", false),
                    obj.optString("time_hhmm", "08:00"),
                    obj.optString("days_json", "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\",\"sun\"]"),
                    obj.optString("prompt", ""),
                    readBool(obj, "include_tasks", true),
                    readBool(obj, "include_trackers", true),
                    readBool(obj, "include_journal", false),
                    obj.optString("memory_ids_json", "[]")
            );
        }
    }

    private static int immutableFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private static int stableRequestCode(String id, boolean isAutomation) {
        String key = (isAutomation ? "auto:" : "task:") + (id == null ? "" : id);
        long h = 0xcbf29ce484222325L;
        for (int i = 0; i < key.length(); i++) {
            h ^= key.charAt(i);
            h *= 0x100000001b3L;
        }
        int mixed = (int) ((h ^ (h >>> 32)) & REQUEST_CODE_MASK);
        return isAutomation ? (AUTO_TYPE_BIT | mixed) : mixed;
    }

    private static int taskRequestCode(String taskId) {
        return stableRequestCode(taskId, false);
    }

    static int autoRequestCode(String autoId) {
        return stableRequestCode(autoId, true);
    }

    private static PendingIntent buildTaskPendingIntent(
            Context ctx, String taskId, String title, String category) {
        Intent intent = new Intent(ctx, TaskReminderReceiver.class);
        intent.setAction(TaskReminderReceiver.ACTION_TASK_DUE);
        if (title != null || category != null) {
            intent.putExtra(TaskReminderReceiver.EXTRA_TASK_ID, taskId);
            intent.putExtra(TaskReminderReceiver.EXTRA_TASK_TITLE, title == null ? "" : title);
            intent.putExtra(TaskReminderReceiver.EXTRA_TASK_CATEGORY, category == null ? "" : category);
        }
        return PendingIntent.getBroadcast(ctx, taskRequestCode(taskId), intent, immutableFlags());
    }

    private static PendingIntent buildAutomationPendingIntent(
            Context ctx, String autoId, boolean includeExtra) {
        Intent intent = new Intent(ctx, AutomationReceiver.class);
        intent.setAction(AutomationReceiver.ACTION_RUN_AUTOMATION);
        if (includeExtra) {
            intent.putExtra(AutomationReceiver.EXTRA_AUTOMATION_ID, autoId);
        }
        return PendingIntent.getBroadcast(ctx, autoRequestCode(autoId), intent, immutableFlags());
    }

    private static void setAlarmSafe(AlarmManager am, long triggerAtMillis, PendingIntent pi) {
        if (am == null || pi == null) return;
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
            }
        } catch (SecurityException ignored) {
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi);
            } catch (Exception ignored2) { }
        }
    }

    public static void scheduleTaskReminder(Context ctx, String taskId, String title, String dueAtIso, String category) {
        if (ctx == null || taskId == null || taskId.trim().isEmpty()) return;
        if (!NotificationHelper.isTaskRemindersEnabled(ctx) || dueAtIso == null || dueAtIso.trim().isEmpty()) {
            cancelTaskReminder(ctx, taskId);
            return;
        }
        long dueMillis = WidgetUpdater.parseUtcMillis(dueAtIso);
        if (dueMillis <= System.currentTimeMillis()) {
            cancelTaskReminder(ctx, taskId);
            return;
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent pi = buildTaskPendingIntent(ctx, taskId, title == null ? "" : title, category == null ? "" : category);
        setAlarmSafe(am, dueMillis, pi);
    }

    public static void cancelTaskReminder(Context ctx, String taskId) {
        if (ctx == null || taskId == null || taskId.trim().isEmpty()) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent pi = buildTaskPendingIntent(ctx, taskId, null, null);
        try {
            am.cancel(pi);
        } catch (Exception ignored) { }
    }

    static int reminderRequestCode(String reminderId) {
        String key = "reminder:" + (reminderId == null ? "" : reminderId);
        return 30_000 + Math.abs(key.hashCode() % 10_000);
    }

    private static PendingIntent buildReminderPendingIntent(Context ctx, String reminderId, String title, String section) {
        Intent intent = new Intent(ctx, TaskReminderReceiver.class);
        intent.setAction(TaskReminderReceiver.ACTION_REMINDER_DUE);
        intent.putExtra(TaskReminderReceiver.EXTRA_REMINDER_ID, reminderId);
        intent.putExtra(TaskReminderReceiver.EXTRA_REMINDER_TITLE, title == null ? "" : title);
        intent.putExtra(TaskReminderReceiver.EXTRA_REMINDER_SECTION, section == null ? "" : section);
        return PendingIntent.getBroadcast(ctx, reminderRequestCode(reminderId), intent, immutableFlags());
    }

    public static void scheduleReminder(Context ctx, JSONObject reminder) {
        if (ctx == null || reminder == null) return;
        String id = reminder.optString("id", "").trim();
        if (id.isEmpty()) return;
        boolean enabled = reminder.optBoolean("enabled", reminder.optInt("enabled", 1) != 0);
        String nextAt = reminder.optString("next_trigger_at", "").trim();
        if (!NotificationHelper.isTaskRemindersEnabled(ctx) || !enabled || nextAt.isEmpty()) {
            cancelReminder(ctx, id);
            return;
        }
        long triggerMillis = WidgetUpdater.parseUtcMillis(nextAt);
        long leadMillis = Math.max(0L, reminder.optInt("lead_time_mins", 0)) * 60_000L;
        long alarmMillis = triggerMillis - leadMillis;
        if (alarmMillis <= System.currentTimeMillis()) {
            if (triggerMillis > System.currentTimeMillis()) {
                alarmMillis = triggerMillis;
            } else {
                cancelReminder(ctx, id);
                return;
            }
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = buildReminderPendingIntent(
                ctx,
                id,
                reminder.optString("title", ""),
                reminder.optString("section", "Reminders")
        );
        setAlarmSafe(am, alarmMillis, pi);
    }

    public static void cancelReminder(Context ctx, String reminderId) {
        if (ctx == null || reminderId == null || reminderId.trim().isEmpty()) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(buildReminderPendingIntent(ctx, reminderId, "", ""));
    }

    public static void scheduleAutomation(Context ctx, AutomationRecord auto) {
        if (ctx == null || auto == null || auto.id == null || auto.id.trim().isEmpty()) return;
        if (!auto.enabled) {
            cancelAutomation(ctx, auto.id);
            return;
        }
        TimeZone userTz = TimeZone.getDefault();
        try {
            userTz = WidgetUpdater.getUserTimeZone(
                    DatabaseHelper.getInstance(ctx.getApplicationContext()).getReadableDatabase());
        } catch (Exception ignored) { }
        scheduleAutomation(ctx, auto, userTz);
    }

    public static void scheduleAutomation(Context ctx, AutomationRecord auto, TimeZone userTz) {
        if (ctx == null || auto == null || auto.id == null || auto.id.trim().isEmpty()) return;
        if (!auto.enabled) {
            cancelAutomation(ctx, auto.id);
            return;
        }
        long nextTrigger = computeNextOccurrenceMillis(auto.timeHhmm, auto.daysJson, userTz);
        if (nextTrigger <= System.currentTimeMillis()) {
            cancelAutomation(ctx, auto.id);
            return;
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent pi = buildAutomationPendingIntent(ctx, auto.id, true);
        setAlarmSafe(am, nextTrigger, pi);
    }

    public static void cancelAutomation(Context ctx, String id) {
        if (ctx == null || id == null || id.trim().isEmpty()) return;
        int requestCode = autoRequestCode(id);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            PendingIntent pi = buildAutomationPendingIntent(ctx, id, false);
            try {
                am.cancel(pi);
            } catch (Exception ignored) { }
        }
        JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler != null) {
            try {
                scheduler.cancel(requestCode);
            } catch (Exception ignored) { }
        }
    }

    public static long computeNextOccurrenceMillis(String timeHhmm, String daysJson, TimeZone tz) {
        return computeNextOccurrenceMillis(timeHhmm, daysJson, tz, System.currentTimeMillis());
    }

    static long computeNextOccurrenceMillis(String timeHhmm, String daysJson, TimeZone tz, long nowMillis) {
        if (timeHhmm == null || !timeHhmm.matches("^([01]\\d|2[0-3]):[0-5]\\d$")) return -1L;
        int hour = Integer.parseInt(timeHhmm.substring(0, 2));
        int minute = Integer.parseInt(timeHhmm.substring(3, 5));

        Set<Integer> allowedDays = parseDaysOfWeek(daysJson);
        if (allowedDays.isEmpty()) return -1L;

        TimeZone zone = tz != null ? tz : TimeZone.getDefault();
        Calendar cal = Calendar.getInstance(zone);
        cal.setTimeInMillis(nowMillis);
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        for (int i = 0; i < 8; i++) {
            int dow = cal.get(Calendar.DAY_OF_WEEK);
            if (allowedDays.contains(dow) && cal.getTimeInMillis() > nowMillis + 1000L) {
                return cal.getTimeInMillis();
            }
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }
        return -1L;
    }

    static Set<Integer> parseDaysOfWeek(String daysSpec) {
        Set<Integer> set = new HashSet<>();
        if (daysSpec == null) return set;
        String trimmed = daysSpec.trim();
        if (trimmed.isEmpty()) return set;
        if (trimmed.startsWith("[")) {
            try {
                JSONArray arr = new JSONArray(trimmed);
                for (int i = 0; i < arr.length(); i++) {
                    addDayToken(set, arr.optString(i, ""));
                }
            } catch (Exception ignored) { }
            return set;
        }
        for (String token : trimmed.split(",")) {
            addDayToken(set, token);
        }
        return set;
    }

    private static void addDayToken(Set<Integer> set, String rawToken) {
        if (rawToken == null) return;
        switch (rawToken.trim().toLowerCase(Locale.US)) {
            case "sun":
                set.add(Calendar.SUNDAY);
                break;
            case "mon":
                set.add(Calendar.MONDAY);
                break;
            case "tue":
                set.add(Calendar.TUESDAY);
                break;
            case "wed":
                set.add(Calendar.WEDNESDAY);
                break;
            case "thu":
                set.add(Calendar.THURSDAY);
                break;
            case "fri":
                set.add(Calendar.FRIDAY);
                break;
            case "sat":
                set.add(Calendar.SATURDAY);
                break;
            default:
                break;
        }
    }

    public static void rescheduleAll(Context ctx) {
        if (ctx == null) return;
        Context appContext = ctx.getApplicationContext();
        DatabaseHelper dbHelper = DatabaseHelper.getInstance(appContext);
        JSONArray tasks = dbHelper.listFutureOpenTasks();
        boolean remindersEnabled = NotificationHelper.isTaskRemindersEnabled(appContext);
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t == null) continue;
            String id = t.optString("id", "");
            if (id.isEmpty()) continue;
            if (remindersEnabled && !t.isNull("due_at")) {
                scheduleTaskReminder(
                        appContext,
                        id,
                        t.optString("title", ""),
                        t.optString("due_at", ""),
                        t.optString("tag", "")
                );
            } else {
                cancelTaskReminder(appContext, id);
            }
        }

        JSONArray autos = dbHelper.listAutomations();
        TimeZone userTz = TimeZone.getDefault();
        if (autos.length() > 0) {
            try {
                userTz = WidgetUpdater.getUserTimeZone(dbHelper.getReadableDatabase());
            } catch (Exception ignored) { }
        }
        for (int i = 0; i < autos.length(); i++) {
            AutomationRecord rec = AutomationRecord.fromJson(autos.optJSONObject(i));
            if (rec == null) continue;
            if (rec.enabled) {
                scheduleAutomation(appContext, rec, userTz);
            } else {
                cancelAutomation(appContext, rec.id);
            }
        }

        try {
            JSONArray rems = dbHelper.listReminders();
            for (int i = 0; i < rems.length(); i++) {
                JSONObject rem = rems.optJSONObject(i);
                if (rem == null) continue;
                scheduleReminder(appContext, rem);
            }
        } catch (Exception ignored) { }
    }
}
