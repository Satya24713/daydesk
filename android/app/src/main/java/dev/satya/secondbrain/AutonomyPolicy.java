package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Locale;

/**
 * Granular per-category AI autonomy (auto-apply) settings and deterministic safety gate.
 * All categories default to false (ask before applying). Delete actions require both
 * the category flag and explicit auto_delete = true.
 */
final class AutonomyPolicy {
    private static final String PREFS_NAME = "daydesk_prefs";
    private static final String PREF_KEY = "autonomy_policy_json";

    static final String KEY_BRAIN = "brain";
    static final String KEY_TASKS = "tasks";
    static final String KEY_REMINDERS = "reminders";
    static final String KEY_TRACKERS = "trackers";
    static final String KEY_JOURNAL = "journal";
    static final String KEY_PROFILE = "profile";
    static final String KEY_AUTOMATIONS = "automations";
    static final String KEY_AUTO_DELETE = "auto_delete";

    private static final String[] ALL_KEYS = {
        KEY_BRAIN, KEY_TASKS, KEY_REMINDERS, KEY_TRACKERS,
        KEY_JOURNAL, KEY_PROFILE, KEY_AUTOMATIONS, KEY_AUTO_DELETE
    };

    private static final String[] EXPLICIT_ASK_PHRASES = {
        "ask me", "ask first", "before applying", "confirm first", "confirm before",
        "review first", "review before", "don't auto", "do not auto", "dont auto",
        "don't apply", "do not apply", "dont apply", "wait for my approval",
        "wait for approval", "show me first", "let me review", "let me approve",
        "pehle puch", "pehle dikha", "mat apply", "bina puche"
    };

    private AutonomyPolicy() {}

    static JSONObject defaultPolicy() {
        JSONObject obj = new JSONObject();
        for (String k : ALL_KEYS) {
            try { obj.put(k, false); } catch (Exception ignored) {}
        }
        return obj;
    }

    static JSONObject normalize(JSONObject raw) {
        JSONObject out = defaultPolicy();
        if (raw == null) return out;
        for (String k : ALL_KEYS) {
            if (raw.has(k) && !raw.isNull(k)) {
                try {
                    out.put(k, raw.optBoolean(k, raw.optInt(k, 0) != 0));
                } catch (Exception ignored) {}
            }
        }
        return out;
    }

    static JSONObject getPolicyJson(Context ctx) {
        if (ctx == null) return defaultPolicy();
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_KEY, "");
        if (raw == null || raw.trim().isEmpty()) return defaultPolicy();
        try {
            return normalize(new JSONObject(raw));
        } catch (Exception ignored) {
            return defaultPolicy();
        }
    }

    static JSONObject savePolicyJson(Context ctx, JSONObject incoming) {
        JSONObject current = getPolicyJson(ctx);
        if (incoming != null) {
            for (String k : ALL_KEYS) {
                if (incoming.has(k) && !incoming.isNull(k)) {
                    try {
                        current.put(k, incoming.optBoolean(k, incoming.optInt(k, 0) != 0));
                    } catch (Exception ignored) {}
                }
            }
        }
        if (ctx != null) {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(PREF_KEY, current.toString()).apply();
        }
        return current;
    }

    static boolean userExplicitlyAskedForApproval(String userPrompt) {
        if (userPrompt == null || userPrompt.trim().isEmpty()) return false;
        String lower = userPrompt.toLowerCase(Locale.US);
        for (String phrase : EXPLICIT_ASK_PHRASES) {
            if (lower.contains(phrase)) return true;
        }
        return false;
    }

    static String categoryForActionType(String type) {
        if (type == null) return null;
        switch (type) {
            case "memory":
            case "memory_update":
            case "memory_delete":
                return KEY_BRAIN;
            case "task":
            case "task_update":
            case "task_delete":
            case "tracker":
                return KEY_TASKS;
            case "reminder":
            case "reminder_update":
            case "reminder_delete":
                return KEY_REMINDERS;
            case "metric":
            case "metric_update":
            case "metric_delete":
            case "metric_entry":
            case "metric_entry_update":
            case "metric_entry_delete":
                return KEY_TRACKERS;
            case "journal":
            case "journal_update":
            case "journal_delete":
                return KEY_JOURNAL;
            case "profile":
                return KEY_PROFILE;
            case "automation":
            case "automation_update":
            case "automation_delete":
                return KEY_AUTOMATIONS;
            default:
                return null;
        }
    }

    static boolean canAutoApply(JSONObject policy, JSONArray actions, boolean requireApproval, String userPrompt) {
        if (policy == null || actions == null || actions.length() == 0) return false;
        if (requireApproval) return false;
        if (userExplicitlyAskedForApproval(userPrompt)) return false;

        boolean allowDelete = policy.optBoolean(KEY_AUTO_DELETE, false);
        for (int i = 0; i < actions.length(); i++) {
            JSONObject a = actions.optJSONObject(i);
            if (a == null) return false;
            String type = a.optString("type", "").trim();
            String category = categoryForActionType(type);
            if (category == null) return false;
            if (!policy.optBoolean(category, false)) return false;
            if (type.endsWith("_delete") && !allowDelete) return false;
            // Full-content replace on an existing Brain note is treated as high-impact:
            // require approval unless it is an explicit patch/append.
            if ("memory_update".equals(type)) {
                String mode = a.optString("mode", "replace").trim().toLowerCase(Locale.US);
                if (mode.isEmpty()) mode = "replace";
                if ("replace".equals(mode) && a.has("content")) {
                    return false;
                }
            }
        }
        return true;
    }
}
