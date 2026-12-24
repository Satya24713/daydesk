package dev.satya.secondbrain;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

public class QuickTrackersWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new QuickTrackersFactory(getApplicationContext());
    }

    private static final class TrackerRow {
        final String id;
        final String title;
        final String valueText;
        final int progress;
        final int buttonMode; // 0 = pill (log delta), 1 = done (green check), 2 = circle '+' (open editor)
        final String buttonLabel;
        final double delta;

        TrackerRow(String id, String title, String valueText, int progress, int buttonMode, String buttonLabel, double delta) {
            this.id = id;
            this.title = title;
            this.valueText = valueText;
            this.progress = progress;
            this.buttonMode = buttonMode;
            this.buttonLabel = buttonLabel;
            this.delta = delta;
        }
    }

    private static final class QuickTrackersFactory implements RemoteViewsFactory {
        private static final int MODE_PILL = 0;
        private static final int MODE_DONE = 1;
        private static final int MODE_PLUS = 2;

        private final Context context;
        private final List<TrackerRow> rows = new ArrayList<>();

        QuickTrackersFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
        }

        @Override
        public void onDataSetChanged() {
            List<TrackerRow> next = new ArrayList<>();
            DatabaseHelper dbHelper = DatabaseHelper.getInstance(context);
            try {
                SQLiteDatabase db = dbHelper.getReadableDatabase();
                TimeZone tz = WidgetUpdater.getUserTimeZone(db);
                long[] bounds = WidgetUpdater.todayBoundsMillis(tz);
                String startIso = WidgetUpdater.formatUtc(bounds[0]);
                String endIso = WidgetUpdater.formatUtc(bounds[1]);

                boolean hasPinned = false;
                try (Cursor c = db.rawQuery(
                        "SELECT COUNT(*) FROM metrics WHERE user_id = ? AND pinned = 1",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                    if (c.moveToFirst()) hasPinned = c.getInt(0) > 0;
                }

                String sql = hasPinned
                        ? "SELECT id, title, type, unit, goal, aggregation FROM metrics " +
                          "WHERE user_id = ? AND pinned = 1 ORDER BY created_at ASC"
                        : "SELECT id, title, type, unit, goal, aggregation FROM metrics " +
                          "WHERE user_id = ? ORDER BY pinned DESC, created_at ASC";

                try (Cursor c = db.rawQuery(sql, new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                    while (c.moveToNext()) {
                        String id = c.getString(0);
                        String title = c.getString(1);
                        String type = c.isNull(2) ? "quantity" : c.getString(2);
                        String unit = c.isNull(3) ? "" : c.getString(3).trim();
                        Double goal = c.isNull(4) ? null : c.getDouble(4);
                        String aggregation = c.isNull(5) ? "sum" : c.getString(5);
                        next.add(buildRow(db, id, title, type, unit, goal, aggregation, tz, bounds[0], startIso, endIso));
                    }
                }
            } catch (Exception ignored) {
            }

            synchronized (rows) {
                rows.clear();
                rows.addAll(next);
            }
        }

        private static TrackerRow buildRow(
                SQLiteDatabase db,
                String id,
                String title,
                String type,
                String unit,
                Double goal,
                String aggregation,
                TimeZone tz,
                long todayStartMillis,
                String startIso,
                String endIso
        ) {
            int countToday = 0;
            double sumToday = 0.0;
            double maxToday = Double.NEGATIVE_INFINITY;
            double latestToday = 0.0;
            String latestTodayTs = "";
            int positiveToday = 0;

            // Match lib/tracking.ts: completed intervals belong to the day they end (COALESCE(end_at, recorded_at))
            try (Cursor e = db.rawQuery(
                    "SELECT value, COALESCE(end_at, recorded_at) AS ts FROM metric_entries " +
                            "WHERE user_id = ? AND metric_id = ? AND COALESCE(end_at, recorded_at) >= ? AND COALESCE(end_at, recorded_at) < ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, id, startIso, endIso})) {
                while (e.moveToNext()) {
                    double v = e.getDouble(0);
                    String ts = e.isNull(1) ? "" : e.getString(1);
                    countToday++;
                    sumToday += v;
                    if (v > maxToday) maxToday = v;
                    if (v > 0) positiveToday++;
                    if (latestTodayTs.isEmpty() || ts.compareTo(latestTodayTs) >= 0) {
                        latestTodayTs = ts;
                        latestToday = v;
                    }
                }
            }

            Double displayValue = null;
            if (countToday > 0) {
                switch (aggregation) {
                    case "count":
                        displayValue = (double) countToday;
                        break;
                    case "average":
                        displayValue = sumToday / countToday;
                        break;
                    case "max":
                        displayValue = maxToday;
                        break;
                    case "latest":
                        displayValue = latestToday;
                        break;
                    case "percentage":
                        displayValue = (positiveToday * 100.0) / countToday;
                        break;
                    case "streak":
                        displayValue = (double) computeDailyStreak(db, id, goal, tz, todayStartMillis, endIso);
                        break;
                    default:
                        displayValue = sumToday;
                        break;
                }
            } else if ("streak".equals(aggregation)) {
                int streak = computeDailyStreak(db, id, goal, tz, todayStartMillis, endIso);
                if (streak > 0) {
                    displayValue = (double) streak;
                }
            } else if ("latest".equals(aggregation)) {
                // For latest trackers like Weight, show most recent recorded value when none logged today
                try (Cursor last = db.rawQuery(
                        "SELECT value FROM metric_entries WHERE user_id = ? AND metric_id = ? " +
                                "ORDER BY COALESCE(end_at, recorded_at) DESC LIMIT 1",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID, id})) {
                    if (last.moveToFirst()) {
                        displayValue = last.getDouble(0);
                    }
                }
            }

            String valueText;
            int progress = 0;

            if ("yes_no".equals(type)) {
                boolean doneToday = positiveToday > 0;
                valueText = doneToday ? "Done today" : "Not logged";
                progress = doneToday ? 100 : 0;
                return new TrackerRow(
                        id,
                        title,
                        valueText,
                        progress,
                        doneToday ? MODE_DONE : MODE_PILL,
                        doneToday ? "✓ Done" : "Done",
                        1.0
                );
            }

            double numericVal = displayValue != null ? displayValue : 0.0;
            String valStr = formatNumber(numericVal);
            String displayUnit = "streak".equals(aggregation) && unit.isEmpty()
                    ? (numericVal == 1.0 ? "day" : "days")
                    : unit;
            if ("streak".equals(aggregation)) {
                valueText = displayValue == null ? "Not logged" : valStr + " " + displayUnit;
                progress = displayValue != null && numericVal > 0 ? 100 : 0;
            } else if (goal != null && goal > 0) {
                String goalStr = formatNumber(goal);
                valueText = displayUnit.isEmpty()
                        ? valStr + " / " + goalStr
                        : valStr + " / " + goalStr + " " + displayUnit;
                progress = (int) Math.min(100, Math.max(0, Math.round((numericVal / goal) * 100.0)));
            } else {
                if (displayValue == null) {
                    valueText = "Not logged";
                } else {
                    valueText = displayUnit.isEmpty() ? valStr : valStr + " " + displayUnit;
                }
                progress = displayValue != null && numericVal > 0 ? 100 : 0;
            }

            // Decide smart action button per tracker type/unit/aggregation
            String unitLower = unit.toLowerCase(Locale.US);
            if ("time_interval".equals(type) || "latest".equals(aggregation) || "score".equals(type)) {
                return new TrackerRow(id, title, valueText, progress, MODE_PLUS, "+", 0.0);
            }
            if ("quantity".equals(type)) {
                if (unitLower.matches("ml|milliliter|milliliters|millilitre|millilitres")) {
                    return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+250ml", 250.0);
                }
                if (unitLower.matches("l|liter|liters|litre|litres")) {
                    return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+0.25L", 0.25);
                }
                return new TrackerRow(id, title, valueText, progress, MODE_PLUS, "+", 0.0);
            }
            if ("count".equals(type) || "event".equals(type)) {
                return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+1", 1.0);
            }
            if ("duration".equals(type)) {
                if (unitLower.matches("h|hr|hrs|hour|hours")) {
                    return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+1h", 1.0);
                }
                if (unitLower.matches("m|min|mins|minute|minutes")) {
                    return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+15m", 15.0);
                }
                if (unitLower.matches("s|sec|secs|second|seconds")) {
                    return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+60s", 60.0);
                }
                return new TrackerRow(id, title, valueText, progress, MODE_PILL, "+1", 1.0);
            }
            return new TrackerRow(id, title, valueText, progress, MODE_PLUS, "+", 0.0);
        }

        private static int computeDailyStreak(
                SQLiteDatabase db,
                String metricId,
                Double goal,
                TimeZone tz,
                long todayStartMillis,
                String endIso
        ) {
            Map<String, Double> dailyTotals = new HashMap<>();
            SimpleDateFormat utcMs = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            utcMs.setTimeZone(TimeZone.getTimeZone("UTC"));
            SimpleDateFormat utcSec = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            utcSec.setTimeZone(TimeZone.getTimeZone("UTC"));
            SimpleDateFormat localDay = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            localDay.setTimeZone(tz);

            String earliestDay = null;
            try (Cursor e = db.rawQuery(
                    "SELECT value, COALESCE(end_at, recorded_at) AS ts FROM metric_entries " +
                            "WHERE user_id = ? AND metric_id = ? AND COALESCE(end_at, recorded_at) < ?",
                    new String[]{DatabaseHelper.DEFAULT_USER_ID, metricId, endIso})) {
                while (e.moveToNext()) {
                    double v = e.getDouble(0);
                    String ts = e.isNull(1) ? "" : e.getString(1);
                    if (ts.isEmpty()) continue;
                    Date parsed = null;
                    try {
                        parsed = utcMs.parse(ts);
                    } catch (Exception ignored) {
                        try {
                            parsed = utcSec.parse(ts);
                        } catch (Exception ignored2) { }
                    }
                    if (parsed == null) continue;
                    String dayKey = localDay.format(parsed);
                    if (earliestDay == null || dayKey.compareTo(earliestDay) < 0) {
                        earliestDay = dayKey;
                    }
                    Double prev = dailyTotals.get(dayKey);
                    dailyTotals.put(dayKey, (prev == null ? 0.0 : prev) + v);
                }
            }

            if (earliestDay == null) return 0;

            Calendar cal = Calendar.getInstance(tz);
            cal.setTimeInMillis(todayStartMillis);
            int streak = 0;
            boolean isCurrent = true;
            for (int i = 0; i < 3660; i++) {
                String dayKey = localDay.format(cal.getTime());
                if (dayKey.compareTo(earliestDay) < 0) break;
                Double total = dailyTotals.get(dayKey);
                boolean success = total != null && (goal == null ? total > 0.0 : total >= goal);
                if (success) {
                    streak++;
                } else if (!isCurrent) {
                    break;
                }
                isCurrent = false;
                cal.add(Calendar.DAY_OF_YEAR, -1);
            }
            return streak;
        }

        private static String formatNumber(double value) {
            DecimalFormat df = new DecimalFormat("#,##0.##", DecimalFormatSymbols.getInstance(Locale.US));
            return df.format(value);
        }

        @Override
        public void onDestroy() {
            synchronized (rows) {
                rows.clear();
            }
        }

        @Override
        public int getCount() {
            synchronized (rows) {
                return rows.size();
            }
        }

        @Override
        public RemoteViews getViewAt(int position) {
            TrackerRow row;
            synchronized (rows) {
                if (position < 0 || position >= rows.size()) return null;
                row = rows.get(position);
            }

            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_tracker_item);
            rv.setTextViewText(R.id.widget_tracker_item_title, row.title);
            rv.setTextViewText(R.id.widget_tracker_item_value, row.valueText);
            rv.setProgressBar(R.id.widget_tracker_item_progress, 100, row.progress, false);

            // Row body opens the Trackers page inside Daydesk
            Intent openTrackerFill = new Intent();
            openTrackerFill.putExtra(QuickHabitWidgetProvider.EXTRA_SUB_ACTION, QuickHabitWidgetProvider.SUB_ACTION_OPEN_TRACKER);
            rv.setOnClickFillInIntent(R.id.widget_tracker_item_body, openTrackerFill);

            // Circular "+" opens EntryEditor for this specific tracker
            Intent openMetricFill = new Intent();
            openMetricFill.putExtra(QuickHabitWidgetProvider.EXTRA_SUB_ACTION, QuickHabitWidgetProvider.SUB_ACTION_OPEN_METRIC);
            openMetricFill.putExtra(QuickHabitWidgetProvider.EXTRA_METRIC_ID, row.id);

            if (row.buttonMode == MODE_PILL) {
                rv.setViewVisibility(R.id.widget_tracker_btn_pill, View.VISIBLE);
                rv.setViewVisibility(R.id.widget_tracker_btn_done, View.GONE);
                rv.setViewVisibility(R.id.widget_tracker_btn_plus, View.GONE);
                rv.setTextViewText(R.id.widget_tracker_btn_pill, row.buttonLabel);

                Intent logFill = new Intent();
                logFill.putExtra(QuickHabitWidgetProvider.EXTRA_SUB_ACTION, QuickHabitWidgetProvider.SUB_ACTION_LOG);
                logFill.putExtra(QuickHabitWidgetProvider.EXTRA_METRIC_ID, row.id);
                logFill.putExtra(QuickHabitWidgetProvider.EXTRA_DELTA, row.delta);
                rv.setOnClickFillInIntent(R.id.widget_tracker_btn_pill, logFill);
            } else if (row.buttonMode == MODE_DONE) {
                rv.setViewVisibility(R.id.widget_tracker_btn_pill, View.GONE);
                rv.setViewVisibility(R.id.widget_tracker_btn_done, View.VISIBLE);
                rv.setViewVisibility(R.id.widget_tracker_btn_plus, View.GONE);
                rv.setOnClickFillInIntent(R.id.widget_tracker_btn_done, openTrackerFill);
            } else {
                rv.setViewVisibility(R.id.widget_tracker_btn_pill, View.GONE);
                rv.setViewVisibility(R.id.widget_tracker_btn_done, View.GONE);
                rv.setViewVisibility(R.id.widget_tracker_btn_plus, View.VISIBLE);
                rv.setOnClickFillInIntent(R.id.widget_tracker_btn_plus, openMetricFill);
            }

            return rv;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
