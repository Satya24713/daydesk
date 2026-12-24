package dev.satya.secondbrain;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/**
 * Canonical tracker streak and period-bucketing helpers shared across Android
 * widgets and assistant context builders, aligned with {@code lib/tracking.ts}.
 */
final class TrackerStats {
    private static final int MAX_STREAK_PERIODS = 3660;

    private TrackerStats() {
    }

    /**
     * Converts an ISO-8601 timestamp into a local {@code yyyy-MM-dd} day key
     * using {@link DatabaseHelper#validTimestamp(String)} for canonical parsing.
     */
    static String localDayKey(String isoTimestamp, TimeZone tz) {
        if (isoTimestamp == null || isoTimestamp.trim().isEmpty()) return "";
        try {
            String normalized = DatabaseHelper.validTimestamp(isoTimestamp);
            SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            utc.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date parsed = utc.parse(normalized);
            if (parsed == null) return "";
            SimpleDateFormat localDay = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            localDay.setTimeZone(tz);
            return localDay.format(parsed);
        } catch (Exception ignored) {
            return "";
        }
    }

    /**
     * Maps a {@code yyyy-MM-dd} local day key to its period bucket key:
     * day ({@code yyyy-MM-dd}), Monday-anchored week ({@code yyyy-MM-dd}), or month ({@code yyyy-MM}).
     */
    static String periodKey(String localDay, String frequency) {
        if (localDay == null || localDay.length() < 10) return "";
        if ("monthly".equals(frequency)) {
            return localDay.substring(0, 7);
        }
        if ("weekly".equals(frequency)) {
            try {
                TimeZone utc = TimeZone.getTimeZone("UTC");
                SimpleDateFormat dayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
                dayFmt.setTimeZone(utc);
                Date parsed = dayFmt.parse(localDay);
                if (parsed == null) return "";
                Calendar cal = Calendar.getInstance(utc);
                cal.setTime(parsed);
                int dow = cal.get(Calendar.DAY_OF_WEEK);
                int sinceMon = (dow == Calendar.SUNDAY) ? 6 : (dow - Calendar.MONDAY);
                cal.add(Calendar.DAY_OF_YEAR, -sinceMon);
                return dayFmt.format(cal.getTime());
            } catch (Exception ignored) {
                return "";
            }
        }
        return localDay;
    }

    private static String findEarliestKey(Map<String, Double> periodTotals) {
        String earliest = null;
        for (String key : periodTotals.keySet()) {
            if (key != null && !key.isEmpty() && (earliest == null || key.compareTo(earliest) < 0)) {
                earliest = key;
            }
        }
        return earliest;
    }

    private static void stepCalendarBack(Calendar cal, String freq) {
        if ("monthly".equals(freq)) {
            cal.add(Calendar.MONTH, -1);
        } else if ("weekly".equals(freq)) {
            cal.add(Calendar.DAY_OF_YEAR, -7);
        } else {
            cal.add(Calendar.DAY_OF_YEAR, -1);
        }
    }

    static int computePeriodStreak(
            Map<String, Double> periodTotals,
            Double goal,
            String frequency,
            String todayLocal
    ) {
        if (periodTotals == null || periodTotals.isEmpty()
                || todayLocal == null || todayLocal.length() < 10) {
            return 0;
        }
        String freq = frequency == null ? "daily" : frequency;
        String currentKey = periodKey(todayLocal, freq);
        String earliestKey = findEarliestKey(periodTotals);
        if (currentKey.isEmpty() || earliestKey == null) return 0;

        TimeZone utc = TimeZone.getTimeZone("UTC");
        SimpleDateFormat fmt = new SimpleDateFormat(
                "monthly".equals(freq) ? "yyyy-MM" : "yyyy-MM-dd",
                Locale.US
        );
        fmt.setTimeZone(utc);
        Date startDate;
        try {
            startDate = fmt.parse(currentKey);
        } catch (Exception ignored) {
            return 0;
        }
        if (startDate == null) return 0;

        Calendar cal = Calendar.getInstance(utc);
        cal.setTime(startDate);
        int streak = 0;
        boolean isCurrent = true;
        for (int i = 0; i < MAX_STREAK_PERIODS; i++) {
            String key = fmt.format(cal.getTime());
            if (key.compareTo(earliestKey) < 0) break;
            Double total = periodTotals.get(key);
            boolean success = total != null && (goal == null ? total > 0.0 : total >= goal);
            if (success) {
                streak++;
            } else if (!isCurrent) {
                break;
            }
            isCurrent = false;
            stepCalendarBack(cal, freq);
        }
        return streak;
    }

    /**
     * Queries historical entries for a metric up to {@code endIso} and computes its
     * active streak honoring {@code frequency} and optional {@code goal}.
     */
    static int computeStreakFromDb(
            SQLiteDatabase db,
            String metricId,
            String frequency,
            Double goal,
            TimeZone tz,
            long todayStartMillis,
            String endIso
    ) {
        Map<String, Double> periodTotals = new HashMap<>();
        String freq = frequency == null ? "daily" : frequency;
        SimpleDateFormat localDayFmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        localDayFmt.setTimeZone(tz);
        String todayLocal = localDayFmt.format(new Date(todayStartMillis));

        try (Cursor e = db.rawQuery(
                "SELECT value, COALESCE(end_at, recorded_at) AS ts FROM metric_entries " +
                        "WHERE user_id = ? AND metric_id = ? AND COALESCE(end_at, recorded_at) < ?",
                new String[]{DatabaseHelper.DEFAULT_USER_ID, metricId, endIso})) {
            while (e.moveToNext()) {
                double v = e.getDouble(0);
                String ts = e.isNull(1) ? "" : e.getString(1);
                String dayKey = localDayKey(ts, tz);
                if (dayKey.isEmpty()) continue;
                String bucket = periodKey(dayKey, freq);
                if (bucket.isEmpty()) continue;
                Double prev = periodTotals.get(bucket);
                periodTotals.put(bucket, (prev == null ? 0.0 : prev) + v);
            }
        }
        return computePeriodStreak(periodTotals, goal, freq, todayLocal);
    }
}
