package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Local clock context and the narrow UTC-as-local task safeguard, shared by all native requests. */
final class AssistantTime {
    private AssistantTime() {}

    static String normalizeFlexibleTimestamp(String value, String timezone) throws Exception {
        String trimmed = value == null ? "" : value.trim();
        if (trimmed.isEmpty()) throw new Exception("Use a date and time.");
        String resolvedZone = (timezone == null || timezone.trim().isEmpty())
            ? TimeZone.getDefault().getID()
            : AssistantValidation.timezone(timezone.trim());

        if (trimmed.matches("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})$")) {
            DatabaseHelper.validTimestamp(trimmed);
            return trimmed;
        }

        String localClock;
        Matcher dateOnly = Pattern.compile("^(\\d{4}-\\d{2}-\\d{2})$").matcher(trimmed);
        Matcher localDateTime = Pattern.compile("^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?$").matcher(trimmed);
        if (dateOnly.matches()) {
            localClock = dateOnly.group(1) + "T23:59:00";
        } else if (localDateTime.matches()) {
            String sec = localDateTime.group(3) != null ? localDateTime.group(3) : "00";
            localClock = localDateTime.group(1) + "T" + localDateTime.group(2) + ":" + sec;
        } else {
            throw new Exception("Choose a valid date and time.");
        }

        TimeZone tz = TimeZone.getTimeZone(resolvedZone);
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
        parser.setLenient(false);
        parser.setTimeZone(tz);
        java.text.ParsePosition position = new java.text.ParsePosition(0);
        Date parsed = parser.parse(localClock, position);
        if (parsed == null || position.getIndex() != localClock.length()) {
            throw new Exception("Choose a valid date and time.");
        }
        SimpleDateFormat isoLocal = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
        isoLocal.setTimeZone(tz);
        String formatted = isoLocal.format(parsed);
        return formatted.endsWith("Z") ? formatted.substring(0, formatted.length() - 1) + "+00:00" : formatted;
    }

    static String localDateTime(String timestamp, String timezone) throws Exception {
        String normalized = DatabaseHelper.validTimestamp(timestamp);
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        SimpleDateFormat local = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
        local.setTimeZone(TimeZone.getTimeZone(AssistantValidation.timezone(timezone)));
        String result = local.format(utc.parse(normalized));
        return result.endsWith("Z") ? result.substring(0, result.length() - 1) + "+00:00" : result;
    }

    static void addContext(JSONObject context) throws Exception {
        JSONObject working = new JSONObject(context.toString());
        JSONObject profile = working.optJSONObject("profile");
        String profileZone = profile == null ? "" : profile.optString("timezone", "").trim();
        String timezone = AssistantValidation.timezone(profileZone.isEmpty() ? working.optString("timezone", TimeZone.getDefault().getID()) : profileZone);
        String now = DatabaseHelper.validTimestamp(working.getString("now"));
        String sent = DatabaseHelper.validTimestamp(working.optString("message_sent_at", now));
        String messageLocal = localDateTime(sent, timezone);
        String currentLocal = localDateTime(now, timezone);
        TimeZone tz = TimeZone.getTimeZone(timezone);
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        Date nowDate = utc.parse(now);
        Date sentDate = utc.parse(sent);
        SimpleDateFormat weekdayFmt = new SimpleDateFormat("EEEE", Locale.US);
        weekdayFmt.setTimeZone(tz);
        SimpleDateFormat displayFmt = new SimpleDateFormat("EEEE, MMMM d, yyyy 'at' h:mm a", Locale.US);
        displayFmt.setTimeZone(tz);
        SimpleDateFormat dayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        dayFmt.setTimeZone(tz);
        Calendar cal = Calendar.getInstance(tz);
        cal.setTime(sentDate);
        cal.add(Calendar.DAY_OF_YEAR, 1);
        String tomorrowDate = dayFmt.format(cal.getTime());
        String tomorrowWeekday = weekdayFmt.format(cal.getTime());
        cal.setTime(sentDate);
        cal.add(Calendar.DAY_OF_YEAR, -1);
        String yesterdayDate = dayFmt.format(cal.getTime());
        String yesterdayWeekday = weekdayFmt.format(cal.getTime());
        working.put("now", now).put("message_sent_at", sent).put("timezone", timezone)
            .put("current_local_datetime", currentLocal)
            .put("current_local_weekday", weekdayFmt.format(nowDate))
            .put("current_local_display", displayFmt.format(nowDate))
            .put("message_local_datetime", messageLocal)
            .put("message_local_date", messageLocal.substring(0, 10))
            .put("message_local_weekday", weekdayFmt.format(sentDate))
            .put("tomorrow_local_date", tomorrowDate)
            .put("tomorrow_local_weekday", tomorrowWeekday)
            .put("yesterday_local_date", yesterdayDate)
            .put("yesterday_local_weekday", yesterdayWeekday);
        localizeTaskTimes(working.optJSONArray("tasks"), timezone);
        localizeTaskTimes(working.optJSONArray("open_tasks"), timezone);
        localizeTaskTimes(working.optJSONArray("followups"), timezone);
        localizeEntryTimes(working.optJSONArray("metricEntries"), timezone);
        localizeJournalTimes(working.optJSONArray("journal"), timezone);
        addTaskBuckets(working, messageLocal.substring(0, 10));
        addTrackerSummaries(working, messageLocal.substring(0, 10));
        // Mirror enriched fields back to caller while preserving open_tasks and metricEntryTotals for multi-round calls.
        context.put("now", now).put("message_sent_at", sent).put("timezone", timezone)
            .put("current_local_datetime", currentLocal)
            .put("current_local_weekday", weekdayFmt.format(nowDate))
            .put("current_local_display", displayFmt.format(nowDate))
            .put("message_local_datetime", messageLocal)
            .put("message_local_date", messageLocal.substring(0, 10))
            .put("message_local_weekday", weekdayFmt.format(sentDate))
            .put("tomorrow_local_date", tomorrowDate)
            .put("tomorrow_local_weekday", tomorrowWeekday)
            .put("yesterday_local_date", yesterdayDate)
            .put("yesterday_local_weekday", yesterdayWeekday);
        localizeTaskTimes(context.optJSONArray("tasks"), timezone);
        localizeTaskTimes(context.optJSONArray("followups"), timezone);
        localizeEntryTimes(context.optJSONArray("metricEntries"), timezone);
        localizeJournalTimes(context.optJSONArray("journal"), timezone);
        if (working.has("task_counts")) context.put("task_counts", working.getJSONObject("task_counts"));
        if (working.has("task_buckets")) context.put("task_buckets", working.getJSONObject("task_buckets"));
        if (working.has("tracker_summaries")) context.put("tracker_summaries", working.getJSONArray("tracker_summaries"));
    }

    private static String clockLabel(String localIso) {
        int hour = Integer.parseInt(localIso.substring(11, 13));
        return String.format(Locale.US, "%d:%s %s", hour % 12 == 0 ? 12 : hour % 12, localIso.substring(14, 16), hour < 12 ? "AM" : "PM");
    }

    private static void localizeTimestampField(JSONObject record, String sourceField, String prefix, String timezone) {
        try {
            record.put(prefix + "_at_local", JSONObject.NULL)
                .put(prefix + "_date_local", JSONObject.NULL)
                .put(prefix + "_time_local", JSONObject.NULL);
            String value = record.optString(sourceField, "");
            if (value.isEmpty()) return;
            String local = localDateTime(value, timezone);
            record.put(prefix + "_at_local", local)
                .put(prefix + "_date_local", local.substring(0, 10))
                .put(prefix + "_time_local", clockLabel(local));
        } catch (Exception ignored) { }
    }

    static void localizeTaskTimes(JSONArray records, String timezone) throws Exception {
        if (records == null) return;
        AssistantValidation.timezone(timezone);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.optJSONObject(i);
            if (record == null) continue;
            localizeTimestampField(record, "due_at", "due", timezone);
            if (record.has("completed_at") && !record.isNull("completed_at")) {
                localizeTimestampField(record, "completed_at", "completed", timezone);
            }
        }
    }

    static void localizeEntryTimes(JSONArray entries, String timezone) throws Exception {
        if (entries == null) return;
        AssistantValidation.timezone(timezone);
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.optJSONObject(i);
            if (entry == null) continue;
            localizeTimestampField(entry, "recorded_at", "recorded", timezone);
            if (entry.has("end_at") && !entry.isNull("end_at")) {
                localizeTimestampField(entry, "end_at", "end", timezone);
            }
        }
    }

    static void localizeJournalTimes(JSONArray entries, String timezone) throws Exception {
        if (entries == null) return;
        AssistantValidation.timezone(timezone);
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.optJSONObject(i);
            if (entry == null) continue;
            localizeTimestampField(entry, "created_at", "created", timezone);
        }
    }

    private static JSONObject compactTask(JSONObject task) throws Exception {
        JSONObject item = new JSONObject();
        if (task.has("id")) item.put("id", task.opt("id"));
        if (task.has("title")) item.put("title", task.opt("title"));
        item.put("due_date", task.isNull("due_date_local") ? JSONObject.NULL : task.opt("due_date_local"));
        item.put("due_time", task.isNull("due_time_local") ? JSONObject.NULL : task.opt("due_time_local"));
        item.put("due_at_local", task.isNull("due_at_local") ? JSONObject.NULL : task.opt("due_at_local"));
        if (task.has("priority")) item.put("priority", task.optString("priority", "normal"));
        String tag = task.optString("tag", "");
        if (!tag.isEmpty()) item.put("tag", tag);
        if ("event".equals(task.optString("kind", "task"))) item.put("kind", "event");
        return item;
    }

    private static void addTaskBuckets(JSONObject context, String todayLocal) throws Exception {
        JSONArray source = context.optJSONArray("open_tasks");
        if (source == null) source = context.optJSONArray("tasks");
        if (source == null) return;
        JSONArray overdue = new JSONArray();
        JSONArray todayOpen = new JSONArray();
        JSONArray todayDone = new JSONArray();
        JSONArray upcoming = new JSONArray();
        JSONArray unscheduled = new JSONArray();
        for (int i = 0; i < source.length(); i++) {
            JSONObject task = source.optJSONObject(i);
            if (task == null) continue;
            boolean done = task.optBoolean("done", false) || (task.opt("done") instanceof Number && task.optInt("done") != 0);
            String dueDate = task.isNull("due_date_local") ? "" : task.optString("due_date_local", "");
            if (done) {
                if (todayLocal.equals(dueDate)) todayDone.put(compactTask(task));
                continue;
            }
            if (dueDate.isEmpty()) unscheduled.put(compactTask(task));
            else if (dueDate.compareTo(todayLocal) < 0) overdue.put(compactTask(task));
            else if (dueDate.equals(todayLocal)) todayOpen.put(compactTask(task));
            else upcoming.put(compactTask(task));
        }
        // Pull completed-today items from `tasks` when `open_tasks` was supplied separately.
        if (context.has("open_tasks") && context.optJSONArray("tasks") != null) {
            JSONArray all = context.getJSONArray("tasks");
            for (int i = 0; i < all.length(); i++) {
                JSONObject task = all.optJSONObject(i);
                if (task == null) continue;
                boolean done = task.optBoolean("done", false) || (task.opt("done") instanceof Number && task.optInt("done") != 0);
                String dueDate = task.isNull("due_date_local") ? "" : task.optString("due_date_local", "");
                if (done && todayLocal.equals(dueDate)) todayDone.put(compactTask(task));
            }
        }
        context.put("task_counts", new JSONObject()
            .put("overdue", overdue.length())
            .put("today_open", todayOpen.length())
            .put("today_done", todayDone.length())
            .put("upcoming", upcoming.length())
            .put("unscheduled", unscheduled.length()));
        context.put("task_buckets", new JSONObject()
            .put("overdue", overdue)
            .put("today_open", todayOpen)
            .put("today_done", todayDone)
            .put("upcoming", upcoming)
            .put("unscheduled", unscheduled));
        context.remove("open_tasks");
    }

    private static void addTrackerSummaries(JSONObject context, String todayLocal) throws Exception {
        JSONArray metrics = context.optJSONArray("metrics");
        if (metrics == null) return;
        JSONArray entries = context.optJSONArray("metricEntries");
        JSONObject totalCounts = context.optJSONObject("metricEntryTotals");
        SimpleDateFormat dayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        dayFmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.setTime(dayFmt.parse(todayLocal));
        int daysSinceMonday = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7;
        cal.add(Calendar.DAY_OF_MONTH, -daysSinceMonday);
        String weekStart = dayFmt.format(cal.getTime());
        int elapsedWeekDays = daysSinceMonday + 1;

        Map<String, double[]> sums = new HashMap<>(); // [todaySum, todayCount, todayMax, weekSum, weekCount, weekMax, todayPos, weekPos]
        Map<String, Double> latestVal = new HashMap<>();
        Map<String, String> latestKey = new HashMap<>();
        Map<String, String> latestLocal = new HashMap<>();
        Map<String, Set<String>> positiveDates = new HashMap<>();

        if (entries != null) {
            for (int i = 0; i < entries.length(); i++) {
                JSONObject e = entries.optJSONObject(i);
                if (e == null || !(e.opt("value") instanceof Number)) continue;
                String mid = e.optString("metric_id", "");
                if (mid.isEmpty()) continue;
                double val = e.getDouble("value");
                String effectiveDate = e.has("end_date_local") && !e.isNull("end_date_local")
                    ? e.optString("end_date_local", "")
                    : e.optString("recorded_date_local", "");
                String effectiveTs = e.has("end_at_local") && !e.isNull("end_at_local")
                    ? e.optString("end_at_local", "")
                    : e.optString("recorded_at_local", "");
                String sortTs = e.has("end_at") && !e.isNull("end_at")
                    ? e.optString("end_at", "")
                    : e.optString("recorded_at", "");
                String prevKey = latestKey.get(mid);
                if (prevKey == null || sortTs.compareTo(prevKey) > 0) {
                    latestKey.put(mid, sortTs);
                    latestVal.put(mid, val);
                    latestLocal.put(mid, effectiveTs);
                }
                double[] acc = sums.computeIfAbsent(mid, k -> new double[]{0, 0, Double.NEGATIVE_INFINITY, 0, 0, Double.NEGATIVE_INFINITY, 0, 0});
                if (todayLocal.equals(effectiveDate)) {
                    acc[0] += val; acc[1] += 1;
                    if (val > acc[2]) acc[2] = val;
                    if (val > 0) acc[6] += 1;
                }
                if (!effectiveDate.isEmpty() && effectiveDate.compareTo(weekStart) >= 0 && effectiveDate.compareTo(todayLocal) <= 0) {
                    acc[3] += val; acc[4] += 1;
                    if (val > acc[5]) acc[5] = val;
                    if (val > 0) acc[7] += 1;
                }
                if (val > 0 && !effectiveDate.isEmpty()) {
                    positiveDates.computeIfAbsent(mid, k -> new HashSet<>()).add(effectiveDate);
                }
            }
        }

        JSONArray summaries = new JSONArray();
        for (int i = 0; i < metrics.length(); i++) {
            JSONObject m = metrics.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            String agg = m.optString("aggregation", "sum");
            String freq = m.optString("frequency", "daily");
            double[] acc = sums.get(id);
            Double goal = m.isNull("goal") ? null : m.optDouble("goal");
            Double streakVal = "streak".equals(agg) ? (double) computeStreak(positiveDates.get(id), freq, todayLocal) : null;
            Double todayVal = computeAgg(agg, acc, true, latestVal.get(id), streakVal);
            Double weekVal = computeAgg(agg, acc, false, latestVal.get(id), streakVal);
            JSONObject s = new JSONObject()
                .put("id", id)
                .put("title", m.optString("title", ""))
                .put("type", m.optString("type", "quantity"))
                .put("unit", m.optString("unit", ""))
                .put("icon", m.optString("icon", ""))
                .put("pinned", m.optBoolean("pinned", false) || m.optInt("pinned", 0) == 1)
                .put("frequency", freq)
                .put("aggregation", agg)
                .put("goal", goal == null ? JSONObject.NULL : goal)
                .put("today_value", todayVal == null ? JSONObject.NULL : round2(todayVal))
                .put("week_value", weekVal == null ? JSONObject.NULL : round2(weekVal))
                .put("week_start", weekStart)
                .put("week_elapsed_days", elapsedWeekDays)
                .put("today_entries", acc == null ? 0 : (int) acc[1])
                .put("week_entries", acc == null ? 0 : (int) acc[4])
                .put("entry_count_total", totalCounts != null ? totalCounts.optInt(id, acc == null ? 0 : (int) acc[4]) : (acc == null ? 0 : (int) acc[4]))
                .put("last_entry_local", latestLocal.containsKey(id) ? latestLocal.get(id) : JSONObject.NULL);
            if (goal != null) {
                if ("daily".equals(freq) && todayVal != null) {
                    s.put("today_goal_met", todayVal >= goal);
                } else if ("weekly".equals(freq) && weekVal != null) {
                    s.put("week_goal_met", weekVal >= goal);
                }
            }
            if (goal != null && "daily".equals(freq) && ("sum".equals(agg) || "count".equals(agg))) {
                s.put("week_elapsed_target", round2(goal * elapsedWeekDays));
            }
            summaries.put(s);
        }
        context.put("tracker_summaries", summaries);
        context.remove("metricEntryTotals");
    }

    private static Double computeAgg(String agg, double[] acc, boolean isToday, Double latest, Double streak) {
        if ("latest".equals(agg)) return latest;
        if ("streak".equals(agg)) return streak;
        if (acc == null) return null;
        double sum = isToday ? acc[0] : acc[3];
        double count = isToday ? acc[1] : acc[4];
        double max = isToday ? acc[2] : acc[5];
        double pos = isToday ? acc[6] : acc[7];
        if (count == 0) return null;
        switch (agg) {
            case "average": return sum / count;
            case "count": return count;
            case "max": return max;
            case "percentage": return (pos / count) * 100.0;
            default: return sum;
        }
    }

    private static int computeStreak(Set<String> dates, String freq, String todayLocal) throws Exception {
        if (dates == null || dates.isEmpty() || todayLocal == null || todayLocal.isEmpty()) return 0;
        TimeZone tz = TimeZone.getTimeZone("UTC");
        SimpleDateFormat dayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        dayFmt.setTimeZone(tz);
        Date todayDate = dayFmt.parse(todayLocal);
        if (todayDate == null) return 0;
        Calendar cal = Calendar.getInstance(tz);
        cal.setTime(todayDate);
        if ("monthly".equals(freq)) {
            Set<String> months = new HashSet<>();
            for (String d : dates) {
                if (d.length() >= 7) months.add(d.substring(0, 7));
            }
            SimpleDateFormat monthFmt = new SimpleDateFormat("yyyy-MM", Locale.US);
            monthFmt.setTimeZone(tz);
            if (!months.contains(monthFmt.format(cal.getTime()))) {
                cal.add(Calendar.MONTH, -1);
            }
            int streak = 0;
            while (months.contains(monthFmt.format(cal.getTime()))) {
                streak++;
                cal.add(Calendar.MONTH, -1);
            }
            return streak;
        }
        if ("weekly".equals(freq)) {
            Set<String> weeks = new HashSet<>();
            Calendar parseCal = Calendar.getInstance(tz);
            for (String d : dates) {
                try {
                    Date parsed = dayFmt.parse(d);
                    if (parsed == null) continue;
                    parseCal.setTime(parsed);
                    int dow = parseCal.get(Calendar.DAY_OF_WEEK);
                    int sinceMon = (dow == Calendar.SUNDAY) ? 6 : (dow - Calendar.MONDAY);
                    parseCal.add(Calendar.DAY_OF_YEAR, -sinceMon);
                    weeks.add(dayFmt.format(parseCal.getTime()));
                } catch (Exception ignored) { }
            }
            int dow = cal.get(Calendar.DAY_OF_WEEK);
            int sinceMon = (dow == Calendar.SUNDAY) ? 6 : (dow - Calendar.MONDAY);
            cal.add(Calendar.DAY_OF_YEAR, -sinceMon);
            if (!weeks.contains(dayFmt.format(cal.getTime()))) {
                cal.add(Calendar.DAY_OF_YEAR, -7);
            }
            int streak = 0;
            while (weeks.contains(dayFmt.format(cal.getTime()))) {
                streak++;
                cal.add(Calendar.DAY_OF_YEAR, -7);
            }
            return streak;
        }
        if (!dates.contains(dayFmt.format(cal.getTime()))) {
            cal.add(Calendar.DAY_OF_YEAR, -1);
        }
        int streak = 0;
        while (dates.contains(dayFmt.format(cal.getTime()))) {
            streak++;
            cal.add(Calendar.DAY_OF_YEAR, -1);
        }
        return streak;
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    private static final Pattern NON_ALNUM_PATTERN = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final Pattern TASK_TIME_QUESTION_PATTERN = Pattern.compile("\\b(?:time|timing|when)\\b");
    private static final Pattern CLOCK_EXCLUDE_PATTERN = Pattern.compile(
        "\\b(?:UTC|GMT|IST|PST|PDT|EST|EDT|CST|CDT|MST|MDT|BST|CET|CEST|EET|EEST|JST|AEST|AEDT|ACST|ACDT|NZST|NZDT|time|timezone|instead|before|after|between|until|from|not)\\b|[A-Za-z_]+/[A-Za-z_]+|[+-]\\d{2}:\\d{2}",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern IN_PLACE_PATTERN = Pattern.compile("\\b[Ii]n\\s+\\p{Lu}");
    private static final Pattern CLOCK_MENTION_PATTERN = Pattern.compile(
        "\\b(?:\\d{1,2}:[0-5]\\d(?:\\s*(?:a\\.?m\\.?|p\\.?m\\.?))?|\\d{1,2}\\s*(?:a\\.?m\\.?|p\\.?m\\.?))\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CLOCK_CAPTURE_PATTERN = Pattern.compile(
        "\\b(\\d{1,2})(?::([0-5]\\d))?\\s*(a\\.?m\\.?|p\\.?m\\.?)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CLOCK_AT_PREFIX_PATTERN = Pattern.compile("\\bat\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern CLOCK_DAY_SUFFIX_PATTERN = Pattern.compile(
        "^(?:\\s*(?:today|tomorrow|yesterday))?\\s*[.!?,;]*\\s*$",
        Pattern.CASE_INSENSITIVE
    );

    private static String words(String value) {
        return NON_ALNUM_PATTERN.matcher(value.toLowerCase(Locale.US)).replaceAll(" ").trim();
    }

    static boolean isTaskTimeQuestion(String message) {
        return TASK_TIME_QUESTION_PATTERN.matcher(words(message)).find();
    }

    /** Simple exact-title lookups use the saved schedule, without model generation. */
    static String taskTimeReply(String message, JSONArray tasks, String timezone) throws Exception {
        String query = " " + words(message) + " ";
        JSONObject match = null;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.optJSONObject(i);
            if (task == null || task.optBoolean("done", false) || (task.opt("done") instanceof Number && task.optInt("done") != 0) || !(task.opt("title") instanceof String)) continue;
            String title = words(task.getString("title"));
            if (title.isEmpty() || !query.contains(" " + title + " ")) continue;
            if (match != null) return null;
            match = task;
        }
        if (match == null) return null;
        String title = match.getString("title");
        String request = query.replaceFirst(Pattern.quote(" " + words(title) + " "), " <task> ").trim()
            .replaceFirst("^please ", "").replaceFirst(" please$", "")
            .replaceFirst("^(?:(?:can|could|would) you )?(?:tell|show) me ", "");
        boolean simpleLookup = request.matches("^(?:upcoming )?(?:tasks? )?<task> (?:time|timing)$")
            || request.matches("^(?:the )?(?:time|timing) (?:of|for) (?:my |the )?(?:task )?<task>$")
            || request.matches("^(?:what time|when) is (?:my |the )?(?:task )?<task>(?: (?:scheduled|due)(?: (?:for|on|at))?)?$");
        if (!simpleLookup) return null;
        if (match.isNull("due_at") || match.optString("due_at", "").isEmpty()) return "“" + title + "” does not have a scheduled time.";
        if (!(match.opt("due_at") instanceof String)) return null;
        String due;
        try { due = DatabaseHelper.validTimestamp(match.getString("due_at")); }
        catch (Exception invalidDate) { return null; }
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        parser.setTimeZone(TimeZone.getTimeZone("UTC"));
        Date date = parser.parse(due);
        TimeZone zone = TimeZone.getTimeZone(AssistantValidation.timezone(timezone));
        SimpleDateFormat day = new SimpleDateFormat("EEEE, MMMM d, yyyy", Locale.US);
        SimpleDateFormat clock = new SimpleDateFormat("h:mm a", Locale.US);
        day.setTimeZone(zone);
        clock.setTimeZone(zone);
        return "“" + title + "” is scheduled for " + day.format(date) + " at " + clock.format(date) + " (" + timezone + ").";
    }

    private static String requestedClock(String message) {
        if (CLOCK_EXCLUDE_PATTERN.matcher(message).find()) return null;
        if (IN_PLACE_PATTERN.matcher(message).find()) return null;
        Matcher mentions = CLOCK_MENTION_PATTERN.matcher(message);
        if (!mentions.find() || mentions.find()) return null;
        Matcher clock = CLOCK_CAPTURE_PATTERN.matcher(message);
        if (!clock.find()) return null;
        int hour = Integer.parseInt(clock.group(1));
        if (hour < 1 || hour > 12 || !CLOCK_AT_PREFIX_PATTERN.matcher(message.substring(0, clock.start())).find()) return null;
        if (!CLOCK_DAY_SUFFIX_PATTERN.matcher(message.substring(clock.end())).matches()) return null;
        return String.format(Locale.US, "%02d:%s", hour % 12 + (clock.group(3).toLowerCase(Locale.US).startsWith("p") ? 12 : 0), clock.group(2) == null ? "00" : clock.group(2));
    }

    static void preserveRequestedTaskTime(JSONArray actions, String message, String timezone) throws Exception {
        String clock = requestedClock(message);
        if (clock == null) return;
        JSONObject task = null;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.getJSONObject(i);
            String type = action.optString("type");
            if (("task".equals(type) || "task_update".equals(type)) && action.has("due_at") && !action.isNull("due_at")) {
                if (task != null) return;
                task = action;
            }
        }
        if (task == null) return;
        String due = task.getString("due_at");
        if (!due.matches(".*(Z|\\+00:00)$") || !due.substring(11, 16).equals(clock) || localDateTime(due, timezone).substring(11, 16).equals(clock)) return;
        String local = due.substring(0, 10) + "T" + clock + ":00";
        SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
        parser.setLenient(false);
        parser.setTimeZone(TimeZone.getTimeZone(AssistantValidation.timezone(timezone)));
        Date parsed;
        try { parsed = parser.parse(local); }
        catch (java.text.ParseException invalidClock) { return; }
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        String corrected = utc.format(parsed);
        if (!localDateTime(corrected, timezone).substring(0, 19).equals(local)) return;
        // A repeated daylight-saving clock has two possible instants; keep the original proposal.
        for (long shift : new long[]{-3600000L, 3600000L}) {
            if (localDateTime(utc.format(new Date(parsed.getTime() + shift)), timezone).substring(0, 19).equals(local)) return;
        }
        task.put("due_at", corrected);
    }
}
