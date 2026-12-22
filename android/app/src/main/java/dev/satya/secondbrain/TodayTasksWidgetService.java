package dev.satya.secondbrain;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

public class TodayTasksWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new TodayTasksFactory(getApplicationContext());
    }

    private static final class TaskItem {
        final String id;
        final String title;
        final String dueAt;
        final String tag;

        TaskItem(String id, String title, String dueAt, String tag) {
            this.id = id;
            this.title = title;
            this.dueAt = dueAt;
            this.tag = tag != null ? tag : "";
        }
    }

    private static final class TodayTasksFactory implements RemoteViewsFactory {
        private final Context context;
        private final List<TaskItem> items = new ArrayList<>();
        private TimeZone tz = TimeZone.getDefault();
        private long startOfTodayMs = 0L;
        private long nowMs = 0L;

        TodayTasksFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
        }

        @Override
        public void onDataSetChanged() {
            List<TaskItem> next = new ArrayList<>();
            TimeZone nextTz = TimeZone.getDefault();
            long nextStartOfToday = 0L;
            nowMs = System.currentTimeMillis();

            DatabaseHelper dbHelper = new DatabaseHelper(context);
            try {
                SQLiteDatabase db = dbHelper.getReadableDatabase();
                nextTz = WidgetUpdater.getUserTimeZone(db);
                long[] bounds = WidgetUpdater.todayBoundsMillis(nextTz);
                nextStartOfToday = bounds[0];
                String endIso = WidgetUpdater.formatUtc(bounds[1]);

                // All open tasks due today or overdue, ordered by due_at ascending
                try (Cursor c = db.rawQuery(
                        "SELECT id, title, due_at, tag FROM tasks " +
                                "WHERE user_id = ? AND done = 0 AND due_at IS NOT NULL AND due_at < ? " +
                                "ORDER BY due_at ASC",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID, endIso})) {
                    while (c.moveToNext()) {
                        next.add(new TaskItem(
                                c.getString(0),
                                c.getString(1),
                                c.isNull(2) ? null : c.getString(2),
                                c.isNull(3) ? "" : c.getString(3)
                        ));
                    }
                }

                // Append unscheduled open tasks if any
                try (Cursor c = db.rawQuery(
                        "SELECT id, title, tag FROM tasks " +
                                "WHERE user_id = ? AND done = 0 AND due_at IS NULL " +
                                "ORDER BY created_at ASC",
                        new String[]{DatabaseHelper.DEFAULT_USER_ID})) {
                    while (c.moveToNext()) {
                        next.add(new TaskItem(
                                c.getString(0),
                                c.getString(1),
                                null,
                                c.isNull(2) ? "" : c.getString(2)
                        ));
                    }
                }
            } catch (Exception ignored) {
            } finally {
                dbHelper.close();
            }

            synchronized (items) {
                items.clear();
                items.addAll(next);
                tz = nextTz;
                startOfTodayMs = nextStartOfToday;
            }
        }

        @Override
        public void onDestroy() {
            synchronized (items) {
                items.clear();
            }
        }

        @Override
        public int getCount() {
            synchronized (items) {
                return items.size();
            }
        }

        @Override
        public RemoteViews getViewAt(int position) {
            TaskItem item;
            TimeZone localTz;
            long localStartOfToday;
            synchronized (items) {
                if (position < 0 || position >= items.size()) return null;
                item = items.get(position);
                localTz = tz;
                localStartOfToday = startOfTodayMs;
            }

            RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.widget_today_item);
            rv.setInt(R.id.widget_today_item_root, "setBackgroundResource", cardBgForTag(item.tag));
            rv.setTextViewText(R.id.widget_today_item_title, item.title);

            if (item.dueAt == null || item.dueAt.trim().isEmpty()) {
                rv.setViewVisibility(R.id.widget_today_item_meta, View.GONE);
            } else {
                long dueMs = WidgetUpdater.parseUtcMillis(item.dueAt);
                if (dueMs < 0L) {
                    rv.setViewVisibility(R.id.widget_today_item_meta, View.GONE);
                } else if (dueMs < localStartOfToday || dueMs < nowMs) {
                    rv.setViewVisibility(R.id.widget_today_item_meta, View.VISIBLE);
                    rv.setTextViewText(R.id.widget_today_item_meta, "Overdue");
                    rv.setTextColor(R.id.widget_today_item_meta, Color.parseColor("#B42318"));
                } else {
                    rv.setViewVisibility(R.id.widget_today_item_meta, View.VISIBLE);
                    rv.setTextViewText(R.id.widget_today_item_meta, WidgetUpdater.formatClockTime(dueMs, localTz));
                    rv.setTextColor(R.id.widget_today_item_meta, Color.parseColor("#75716A"));
                }
            }

            // Completion circle toggles task done
            Intent toggleFill = new Intent();
            toggleFill.putExtra(TodayMomentumWidgetProvider.EXTRA_SUB_ACTION, TodayMomentumWidgetProvider.SUB_ACTION_TOGGLE);
            toggleFill.putExtra(TodayMomentumWidgetProvider.EXTRA_TASK_ID, item.id);
            rv.setOnClickFillInIntent(R.id.widget_today_item_check, toggleFill);

            // Row text opens Daydesk
            Intent openFill = new Intent();
            openFill.putExtra(TodayMomentumWidgetProvider.EXTRA_SUB_ACTION, TodayMomentumWidgetProvider.SUB_ACTION_OPEN);
            rv.setOnClickFillInIntent(R.id.widget_today_item_body, openFill);

            return rv;
        }

        private static int cardBgForTag(String tag) {
            if (tag == null) return R.drawable.widget_card_default;
            String t = tag.trim().toLowerCase(Locale.US);
            if (t.isEmpty()) return R.drawable.widget_card_default;
            if (t.contains("fit") || t.contains("gym") || t.contains("workout") || t.contains("health") || t.contains("run")) {
                return R.drawable.widget_card_fitness;
            }
            if (t.contains("acad") || t.contains("study") || t.contains("college") || t.contains("school") || t.contains("exam") || t.contains("class")) {
                return R.drawable.widget_card_academic;
            }
            if (t.contains("personal") || t.contains("life") || t.contains("home") || t.contains("habit") || t.contains("errand") || t.contains("journal")) {
                return R.drawable.widget_card_personal;
            }
            if (t.contains("tech") || t.contains("work") || t.contains("code") || t.contains("dev") || t.contains("project") || t.contains("build")) {
                return R.drawable.widget_card_tech;
            }
            return R.drawable.widget_card_default;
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
