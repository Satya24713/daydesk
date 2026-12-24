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
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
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
                        ? "SELECT id, title, type, unit, goal, aggregation, frequency FROM metrics " +
                          "WHERE user_id = ? AND pinned = 1 ORDER BY created_at ASC"
                        : "SELECT id, title, type, unit, goal, aggregation, frequency FROM metrics " +
                          "WHERE user_id = ? ORDER BY pinned DESC, created_at ASC";

                try (Cursor c = db.rawQuery(sql, new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                    while (c.moveToNext()) {
                        String id = c.getString(0);
                        String title = c.getString(1);
                        String type = c.isNull(2) ? "quantity" : c.getString(2);
                        String unit = c.isNull(3) ? "" : c.getString(3).trim();
                        Double goal = c.isNull(4) ? null : c.getDouble(4);
                        String aggregation = c.isNull(5) ? "sum" : c.getString(5);
                        String frequency = c.isNull(6) ? "daily" : c.getString(6);
                        next.add(buildRow(db, id, title, type, unit, goal, aggregation, frequency, tz, bounds[0], startIso, endIso));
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
                String frequency,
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

            if ("yes_no".equals(type)) {
                boolean doneToday = positiveToday > 0;
                return new TrackerRow(
                        id,
                        title,
                        doneToday ? "Done today" : "Not logged",
                        doneToday ? 100 : 0,
                        doneToday ? MODE_DONE : MODE_PILL,
                        doneToday ? "✓ Done" : "Done",
                        1.0
                );
            }

            Double displayValue = resolveDisplayValue(
                    db, id, goal, aggregation, frequency, tz, todayStartMillis, endIso,
                    countToday, sumToday, maxToday, latestToday, positiveToday
            );
            String valueText = formatValueText(displayValue, unit, goal, aggregation, frequency);
            int progress = computeProgress(displayValue, goal, aggregation);
            return buildActionRow(id, title, type, unit, aggregation, valueText, progress);
        }

        private static Double resolveDisplayValue(
                SQLiteDatabase db,
                String id,
                Double goal,
                String aggregation,
                String frequency,
                TimeZone tz,
                long todayStartMillis,
                String endIso,
                int countToday,
                double sumToday,
                double maxToday,
                double latestToday,
                int positiveToday
        ) {
            if ("streak".equals(aggregation)) {
                int streak = TrackerStats.computeStreakFromDb(db, id, frequency, goal, tz, todayStartMillis, endIso);
                return streak > 0 ? (double) streak : (countToday > 0 ? 0.0 : null);
            }
            if (countToday > 0) {
                switch (aggregation) {
                    case "count":
                        return (double) countToday;
                    case "average":
                        return sumToday / countToday;
                    case "max":
                        return maxToday;
                    case "latest":
                        return latestToday;
                    case "percentage":
                        return (positiveToday * 100.0) / countToday;
                    default:
                        return sumToday;
                }
            }
            if ("latest".equals(aggregation)) {
                try (Cursor last = db.rawQuery(
                        "SELECT value FROM metric_entries WHERE user_id = ? AND metric_id = ? " +
                                "ORDER BY COALESCE(end_at, recorded_at) DESC LIMIT 1",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID, id})) {
                    if (last.moveToFirst()) {
                        return last.getDouble(0);
                    }
                }
            }
            return null;
        }

        private static String formatValueText(
                Double displayValue,
                String unit,
                Double goal,
                String aggregation,
                String frequency
        ) {
            double numericVal = displayValue != null ? displayValue : 0.0;
            String valStr = formatNumber(numericVal);
            if ("streak".equals(aggregation)) {
                if (displayValue == null) return "Not logged";
                String streakUnit = unit.isEmpty() ? streakUnitLabel(frequency, numericVal) : unit;
                return valStr + " " + streakUnit;
            }
            if (goal != null && goal > 0) {
                String goalStr = formatNumber(goal);
                return unit.isEmpty()
                        ? valStr + " / " + goalStr
                        : valStr + " / " + goalStr + " " + unit;
            }
            if (displayValue == null) return "Not logged";
            return unit.isEmpty() ? valStr : valStr + " " + unit;
        }

        private static String streakUnitLabel(String frequency, double value) {
            boolean singular = value == 1.0;
            if ("weekly".equals(frequency)) return singular ? "week" : "weeks";
            if ("monthly".equals(frequency)) return singular ? "month" : "months";
            return singular ? "day" : "days";
        }

        private static int computeProgress(Double displayValue, Double goal, String aggregation) {
            double numericVal = displayValue != null ? displayValue : 0.0;
            if (!"streak".equals(aggregation) && goal != null && goal > 0) {
                return (int) Math.min(100, Math.max(0, Math.round((numericVal / goal) * 100.0)));
            }
            return displayValue != null && numericVal > 0 ? 100 : 0;
        }

        private static TrackerRow buildActionRow(
                String id,
                String title,
                String type,
                String unit,
                String aggregation,
                String valueText,
                int progress
        ) {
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
