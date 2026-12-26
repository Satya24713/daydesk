package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Validates native AI tool calls before execution and returns clear, self-correcting
 * feedback (unexpected parameters, missing required fields, wrong types, out-of-range
 * values, and exact expected format + example) so the model can immediately retry
 * using the tool properly.
 */
final class NativeToolValidation {

    static final String AVAILABLE_TOOLS =
            "memory_read, brain_lint, tasks_query, reminders_query, tracker_history, workspace_search, workspace_recap, automations_list, skill_read, propose_workspace_changes";

    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    private static final Set<String> MEMORY_READ_KEYS = setOf("ids");
    private static final Set<String> TASKS_QUERY_KEYS = setOf("status", "date_from", "date_to", "tag");
    private static final Set<String> TRACKER_HISTORY_KEYS = setOf("metric_id", "days");
    private static final Set<String> WORKSPACE_SEARCH_KEYS = setOf("query", "scope", "date_from", "date_to", "limit");
    private static final Set<String> WORKSPACE_RECAP_KEYS = setOf("date_from", "date_to");
    private static final Set<String> AUTOMATIONS_LIST_KEYS = Collections.emptySet();
    private static final Set<String> REMINDERS_QUERY_KEYS = setOf("section", "query");
    private static final Set<String> SKILL_READ_KEYS = setOf("slug");
    private static final Set<String> PROPOSE_CHANGES_KEYS = setOf("actions", "require_approval");

    private static final Set<String> VALID_TASK_STATUSES = setOf("open", "done", "all");
    private static final Set<String> VALID_SEARCH_SCOPES = setOf("all", "task", "journal", "memory", "reminder");

    private NativeToolValidation() {}

    static final class ValidationResult {
        final boolean ok;
        final boolean unknownTool;
        final JSONObject errorPayload;
        final String uiDetail;

        final JSONArray ids;
        final String status;
        final String dateFrom;
        final String dateTo;
        final String tag;
        final String metricId;
        final int days;
        final String query;
        final String scope;
        final int limit;
        final String slug;
        final String section;
        final boolean requireApproval;
        final JSONArray actions;

        private ValidationResult(
                boolean ok,
                boolean unknownTool,
                JSONObject errorPayload,
                String uiDetail,
                JSONArray ids,
                String status,
                String dateFrom,
                String dateTo,
                String tag,
                String metricId,
                int days,
                String query,
                String scope,
                int limit,
                String slug,
                String section,
                boolean requireApproval,
                JSONArray actions) {
            this.ok = ok;
            this.unknownTool = unknownTool;
            this.errorPayload = errorPayload;
            this.uiDetail = uiDetail;
            this.ids = ids;
            this.status = status;
            this.dateFrom = dateFrom;
            this.dateTo = dateTo;
            this.tag = tag;
            this.metricId = metricId;
            this.days = days;
            this.query = query;
            this.scope = scope;
            this.limit = limit;
            this.slug = slug;
            this.section = section;
            this.requireApproval = requireApproval;
            this.actions = actions;
        }

        static ValidationResult failure(String toolName, boolean unknownTool, String errorMessage, String uiDetail, String hintOverride) throws Exception {
            JSONObject payload = buildErrorPayload(toolName, errorMessage, hintOverride);
            return new ValidationResult(false, unknownTool, payload, uiDetail, null, null, null, null, null, null, 0, null, null, 0, null, null, false, null);
        }

        static ValidationResult okMemoryRead(JSONArray ids) {
            return new ValidationResult(true, false, null, null, ids, null, null, null, null, null, 0, null, null, 0, null, null, false, null);
        }

        static ValidationResult okTasksQuery(String status, String dateFrom, String dateTo, String tag) {
            return new ValidationResult(true, false, null, null, null, status, dateFrom, dateTo, tag, null, 0, null, null, 0, null, null, false, null);
        }

        static ValidationResult okRemindersQuery(String section, String query) {
            return new ValidationResult(true, false, null, null, null, null, null, null, null, null, 0, query, null, 0, null, section, false, null);
        }

        static ValidationResult okTrackerHistory(String metricId, int days) {
            return new ValidationResult(true, false, null, null, null, null, null, null, null, metricId, days, null, null, 0, null, null, false, null);
        }

        static ValidationResult okWorkspaceSearch(String query, String scope, String dateFrom, String dateTo, int limit) {
            return new ValidationResult(true, false, null, null, null, null, dateFrom, dateTo, null, null, 0, query, scope, limit, null, null, false, null);
        }

        static ValidationResult okWorkspaceRecap(String dateFrom, String dateTo) {
            return new ValidationResult(true, false, null, null, null, null, dateFrom, dateTo, null, null, 0, null, null, 0, null, null, false, null);
        }

        static ValidationResult okAutomationsList() {
            return new ValidationResult(true, false, null, null, null, null, null, null, null, null, 0, null, null, 0, null, null, false, null);
        }

        static ValidationResult okSkillRead(String slug) {
            return new ValidationResult(true, false, null, null, null, null, null, null, null, null, 0, null, null, 0, slug, null, false, null);
        }

        static ValidationResult okProposeChanges(JSONArray actions) {
            return okProposeChanges(actions, false);
        }

        static ValidationResult okProposeChanges(JSONArray actions, boolean requireApproval) {
            return new ValidationResult(true, false, null, null, null, null, null, null, null, null, 0, null, null, 0, null, null, requireApproval, actions);
        }
    }

    static ValidationResult validate(String toolName, JSONObject args) throws Exception {
        String name = toolName == null ? "" : toolName.trim();
        JSONObject safeArgs = args != null ? args : new JSONObject();

        switch (name) {
            case "memory_read":
                return validateMemoryRead(safeArgs);
            case "tasks_query":
                return validateTasksQuery(safeArgs);
            case "reminders_query":
                return validateRemindersQuery(safeArgs);
            case "tracker_history":
                return validateTrackerHistory(safeArgs);
            case "workspace_search":
                return validateWorkspaceSearch(safeArgs);
            case "workspace_recap":
                return validateWorkspaceRecap(safeArgs);
            case "brain_lint":
                return validateAutomationsList(safeArgs);
            case "automations_list":
                return validateAutomationsList(safeArgs);
            case "skill_read":
                return validateSkillRead(safeArgs);
            case "propose_workspace_changes":
                return validateProposeWorkspaceChanges(safeArgs);
            default:
                String displayName = name.isEmpty() ? "<empty>" : name;
                String error = "Unknown tool '" + displayName + "'. Available tools: " + AVAILABLE_TOOLS + ".";
                String hint;
                if ("journal_search".equals(name)) {
                    hint = "journal_search was merged into workspace_search. Call workspace_search with {\"query\":\"...\",\"scope\":\"journal\",\"limit\":10}.";
                } else if (looksLikeMutationTool(name)) {
                    hint = "To create, update, or delete workspace items, call propose_workspace_changes with an 'actions' array.";
                } else {
                    hint = "Call one of the available tools using its exact name and expected parameters.";
                }
                return ValidationResult.failure(name, true, error, "Unknown tool: " + displayName, hint);
        }
    }

    static JSONObject buildErrorPayload(String toolName, String errorMessage, String hintOverride) throws Exception {
        String name = toolName == null ? "" : toolName.trim();
        JSONObject payload = new JSONObject()
                .put("ok", false)
                .put("error", errorMessage);
        String expected = expectedFormatFor(name);
        if (expected != null) {
            payload.put("expected_format", expected);
        }
        String example = exampleFor(name);
        if (example != null) {
            payload.put("example", example);
        }
        String hint = hintOverride != null && !hintOverride.trim().isEmpty()
                ? hintOverride
                : defaultHintFor(name);
        if (hint != null) {
            payload.put("hint", hint);
        }
        return payload;
    }

    private static ValidationResult validateMemoryRead(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, MEMORY_READ_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (only 'ids' is allowed)");
        }

        JSONArray cleanIds = new JSONArray();
        if (!args.has("ids") || args.isNull("ids")) {
            issues.add("missing required parameter 'ids' (must be an array of 1-10 memory ID strings)");
        } else {
            Object rawIds = args.opt("ids");
            if (!(rawIds instanceof JSONArray)) {
                issues.add("'ids' must be a JSON array of strings (got " + jsonTypeName(rawIds) + ")");
            } else {
                JSONArray arr = (JSONArray) rawIds;
                if (arr.length() == 0) {
                    issues.add("'ids' must contain at least 1 memory ID");
                } else if (arr.length() > 10) {
                    issues.add("'ids' accepts at most 10 memory IDs (got " + arr.length() + ")");
                } else {
                    for (int i = 0; i < arr.length(); i++) {
                        Object item = arr.opt(i);
                        if (!(item instanceof String)) {
                            issues.add("ids[" + i + "] must be a string (got " + jsonTypeName(item) + ")");
                        } else {
                            String trimmed = ((String) item).trim();
                            if (trimmed.isEmpty()) {
                                issues.add("ids[" + i + "] must be a non-empty memory ID string");
                            } else {
                                cleanIds.put(trimmed);
                            }
                        }
                    }
                }
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "memory_read",
                    false,
                    "Invalid arguments for memory_read: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okMemoryRead(cleanIds);
    }

    private static ValidationResult validateTasksQuery(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, TASKS_QUERY_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: status, date_from, date_to, tag)");
        }

        String status = "open";
        if (args.has("status") && !args.isNull("status")) {
            Object rawStatus = args.opt("status");
            if (!(rawStatus instanceof String)) {
                issues.add("'status' must be a string ('open', 'done', or 'all'; got " + jsonTypeName(rawStatus) + ")");
            } else {
                String norm = ((String) rawStatus).trim().toLowerCase(Locale.US);
                if (!VALID_TASK_STATUSES.contains(norm)) {
                    issues.add("'status' must be one of 'open', 'done', or 'all' (got '" + rawStatus + "')");
                } else {
                    status = norm;
                }
            }
        }

        String dateFrom = parseOptionalIsoDate(args, "date_from", issues);
        String dateTo = parseOptionalIsoDate(args, "date_to", issues);
        if (!dateFrom.isEmpty() && !dateTo.isEmpty() && dateFrom.compareTo(dateTo) > 0) {
            issues.add("'date_from' (" + dateFrom + ") cannot be after 'date_to' (" + dateTo + ")");
        }

        String tag = "";
        if (args.has("tag") && !args.isNull("tag")) {
            Object rawTag = args.opt("tag");
            if (!(rawTag instanceof String)) {
                issues.add("'tag' must be a string (got " + jsonTypeName(rawTag) + ")");
            } else {
                tag = ((String) rawTag).trim();
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "tasks_query",
                    false,
                    "Invalid arguments for tasks_query: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okTasksQuery(status, dateFrom, dateTo, tag);
    }

    private static ValidationResult validateTrackerHistory(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, TRACKER_HISTORY_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: metric_id, days)");
        }

        String metricId = "";
        if (!args.has("metric_id") || args.isNull("metric_id")) {
            issues.add("missing required parameter 'metric_id' (exact tracker metric ID string)");
        } else {
            Object rawMetricId = args.opt("metric_id");
            if (!(rawMetricId instanceof String)) {
                issues.add("'metric_id' must be a string (got " + jsonTypeName(rawMetricId) + ")");
            } else {
                String trimmed = ((String) rawMetricId).trim();
                if (trimmed.isEmpty()) {
                    issues.add("'metric_id' must be a non-empty string");
                } else {
                    metricId = trimmed;
                }
            }
        }

        int days = 14;
        if (args.has("days") && !args.isNull("days")) {
            Integer parsed = parseWholeInteger(args.opt("days"));
            if (parsed == null) {
                issues.add("'days' must be an integer between 1 and 90 (got " + jsonTypeName(args.opt("days")) + ")");
            } else if (parsed < 1 || parsed > 90) {
                issues.add("'days' must be between 1 and 90 (got " + parsed + ")");
            } else {
                days = parsed;
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "tracker_history",
                    false,
                    "Invalid arguments for tracker_history: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okTrackerHistory(metricId, days);
    }

    private static ValidationResult validateWorkspaceSearch(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, WORKSPACE_SEARCH_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: query, scope, date_from, date_to, limit)");
        }

        String query = "";
        if (!args.has("query") || args.isNull("query")) {
            issues.add("missing required parameter 'query' (string keyword, or \"\" for recent entries)");
        } else {
            Object rawQuery = args.opt("query");
            if (!(rawQuery instanceof String)) {
                issues.add("'query' must be a string (got " + jsonTypeName(rawQuery) + ")");
            } else {
                query = (String) rawQuery;
            }
        }

        String scope = "all";
        if (args.has("scope") && !args.isNull("scope")) {
            Object rawScope = args.opt("scope");
            if (!(rawScope instanceof String)) {
                issues.add("'scope' must be a string ('all', 'task', 'journal', or 'memory'; got " + jsonTypeName(rawScope) + ")");
            } else {
                String norm = ((String) rawScope).trim().toLowerCase(Locale.US);
                if (!VALID_SEARCH_SCOPES.contains(norm)) {
                    issues.add("'scope' must be one of 'all', 'task', 'journal', or 'memory' (got '" + rawScope + "')");
                } else {
                    scope = norm;
                }
            }
        }

        String dateFrom = parseOptionalIsoDate(args, "date_from", issues);
        String dateTo = parseOptionalIsoDate(args, "date_to", issues);
        if (!dateFrom.isEmpty() && !dateTo.isEmpty() && dateFrom.compareTo(dateTo) > 0) {
            issues.add("'date_from' (" + dateFrom + ") cannot be after 'date_to' (" + dateTo + ")");
        }

        int limit = 10;
        if (args.has("limit") && !args.isNull("limit")) {
            Integer parsed = parseWholeInteger(args.opt("limit"));
            if (parsed == null) {
                issues.add("'limit' must be an integer between 1 and 25 (got " + jsonTypeName(args.opt("limit")) + ")");
            } else if (parsed < 1 || parsed > 25) {
                issues.add("'limit' must be between 1 and 25 (got " + parsed + ")");
            } else {
                limit = parsed;
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "workspace_search",
                    false,
                    "Invalid arguments for workspace_search: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okWorkspaceSearch(query, scope, dateFrom, dateTo, limit);
    }

    private static ValidationResult validateWorkspaceRecap(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, WORKSPACE_RECAP_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: date_from, date_to)");
        }

        String dateFrom = parseRequiredIsoDate(args, "date_from", issues);
        String dateTo = parseRequiredIsoDate(args, "date_to", issues);
        if (!dateFrom.isEmpty() && !dateTo.isEmpty()) {
            if (dateFrom.compareTo(dateTo) > 0) {
                issues.add("'date_from' (" + dateFrom + ") cannot be after 'date_to' (" + dateTo + ")");
            } else if (daysBetweenIsoDates(dateFrom, dateTo) > 31) {
                issues.add("date range cannot exceed 31 days (got " + dateFrom + " to " + dateTo + ")");
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "workspace_recap",
                    false,
                    "Invalid arguments for workspace_recap: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okWorkspaceRecap(dateFrom, dateTo);
    }

    private static ValidationResult validateAutomationsList(JSONObject args) throws Exception {
        List<String> unexpected = findUnexpectedKeys(args, AUTOMATIONS_LIST_KEYS);
        if (!unexpected.isEmpty()) {
            String err = "Invalid arguments for automations_list: unexpected parameter(s): " + unexpected + " (this tool takes no parameters; pass {}).";
            return ValidationResult.failure("automations_list", false, err, "Unexpected parameters: " + unexpected, null);
        }
        return ValidationResult.okAutomationsList();
    }

    private static ValidationResult validateSkillRead(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, SKILL_READ_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (only 'slug' is allowed)");
        }
        String slug = "";
        if (!args.has("slug") || args.isNull("slug")) {
            issues.add("missing required parameter 'slug' (exact workflow slug from skillCatalog)");
        } else {
            Object rawSlug = args.opt("slug");
            if (!(rawSlug instanceof String)) {
                issues.add("'slug' must be a string (got " + jsonTypeName(rawSlug) + ")");
            } else {
                String normalized = SkillRegistry.normalizeSlug((String) rawSlug);
                if (!SkillRegistry.isValidSlug(normalized)) {
                    issues.add("'slug' must match [a-z0-9_-]{1,48} (got '" + rawSlug + "')");
                } else {
                    slug = normalized;
                }
            }
        }
        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "skill_read",
                    false,
                    "Invalid arguments for skill_read: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okSkillRead(slug);
    }

    private static ValidationResult validateProposeWorkspaceChanges(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, PROPOSE_CHANGES_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: actions, require_approval)");
        }
        boolean requireApproval = false;
        if (args.has("require_approval") && !args.isNull("require_approval")) {
            Object rawReq = args.opt("require_approval");
            if (rawReq instanceof Boolean) {
                requireApproval = (Boolean) rawReq;
            } else {
                issues.add("'require_approval' must be a boolean");
            }
        }

        JSONArray actions = null;
        if (!args.has("actions") || args.isNull("actions")) {
            issues.add("missing required parameter 'actions' (array of 1-12 flat Daydesk action objects)");
        } else {
            Object rawActions = args.opt("actions");
            if (!(rawActions instanceof JSONArray)) {
                issues.add("'actions' must be a JSON array of action objects (got " + jsonTypeName(rawActions) + ")");
            } else {
                JSONArray arr = (JSONArray) rawActions;
                if (arr.length() == 0) {
                    issues.add("'actions' must contain at least 1 action object");
                } else if (arr.length() > 12) {
                    issues.add("'actions' accepts at most 12 action objects per turn (got " + arr.length() + ")");
                } else {
                    for (int i = 0; i < arr.length(); i++) {
                        if (!(arr.opt(i) instanceof JSONObject)) {
                            issues.add("actions[" + i + "] must be a JSON object (got " + jsonTypeName(arr.opt(i)) + ")");
                        }
                    }
                    actions = arr;
                }
            }
        }

        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "propose_workspace_changes",
                    false,
                    "Invalid arguments for propose_workspace_changes: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okProposeChanges(actions, requireApproval);
    }

    private static ValidationResult validateRemindersQuery(JSONObject args) throws Exception {
        List<String> issues = new ArrayList<>();
        List<String> unexpected = findUnexpectedKeys(args, REMINDERS_QUERY_KEYS);
        if (!unexpected.isEmpty()) {
            issues.add("unexpected parameter(s): " + unexpected + " (allowed: section, query)");
        }
        String section = "";
        if (args.has("section") && !args.isNull("section")) {
            Object rawSec = args.opt("section");
            if (!(rawSec instanceof String)) issues.add("'section' must be a string");
            else section = ((String) rawSec).trim();
        }
        String query = "";
        if (args.has("query") && !args.isNull("query")) {
            Object rawQ = args.opt("query");
            if (!(rawQ instanceof String)) issues.add("'query' must be a string");
            else query = ((String) rawQ).trim();
        }
        if (!issues.isEmpty()) {
            return ValidationResult.failure(
                    "reminders_query",
                    false,
                    "Invalid arguments for reminders_query: " + joinIssues(issues) + ".",
                    summarizeIssues(issues),
                    null);
        }
        return ValidationResult.okRemindersQuery(section, query);
    }

    static String expectedFormatFor(String toolName) {
        switch (toolName == null ? "" : toolName) {
            case "memory_read":
                return "memory_read({ \"ids\": [\"<memory_id>\"] }) — required 'ids' array of 1-10 exact memory ID strings from memoryCatalog.";
            case "tasks_query":
                return "tasks_query({ \"status\": \"open\"|\"done\"|\"all\", \"date_from\": \"YYYY-MM-DD\", \"date_to\": \"YYYY-MM-DD\", \"tag\": \"<tag>\" }) — all parameters optional.";
            case "reminders_query":
                return "reminders_query({ \"section\": \"Birthdays\", \"query\": \"<name or keyword>\" }) — both parameters optional.";
            case "tracker_history":
                return "tracker_history({ \"metric_id\": \"<metric_id>\", \"days\": 14 }) — required 'metric_id' string; optional integer 'days' (1-90, default 14). Returns entries + pre-computed stats.";
            case "workspace_search":
                return "workspace_search({ \"query\": \"<keyword or empty string>\", \"scope\": \"all\"|\"task\"|\"journal\"|\"memory\", \"date_from\": \"YYYY-MM-DD\", \"date_to\": \"YYYY-MM-DD\", \"limit\": 10 }) — required 'query' string; other parameters optional.";
            case "workspace_recap":
                return "workspace_recap({ \"date_from\": \"YYYY-MM-DD\", \"date_to\": \"YYYY-MM-DD\" }) — both required local dates (max 31-day span).";
            case "brain_lint":
                return "brain_lint({}) — takes no parameters; audits Brain pages for broken [[wikilinks]], duplicates, missing summaries, and orphans.";
            case "automations_list":
                return "automations_list({}) — takes no parameters; returns all scheduled automations.";
            case "skill_read":
                return "skill_read({ \"slug\": \"<skill_slug>\" }) — required exact workflow slug from skillCatalog.";
            case "propose_workspace_changes":
                return "propose_workspace_changes({ \"actions\": [ { \"type\": \"<action_type>\", ... } ] }) — required 'actions' array of 1-12 flat Daydesk action objects.";
            default:
                return null;
        }
    }

    static String exampleFor(String toolName) {
        switch (toolName == null ? "" : toolName) {
            case "memory_read":
                return "{\"ids\":[\"mem_123\"]}";
            case "tasks_query":
                return "{\"status\":\"open\",\"date_from\":\"2026-12-25\",\"date_to\":\"2026-12-31\"}";
            case "reminders_query":
                return "{\"section\":\"Birthdays\",\"query\":\"Rahul\"}";
            case "tracker_history":
                return "{\"metric_id\":\"metric_123\",\"days\":14}";
            case "workspace_search":
                return "{\"query\":\"sleep\",\"scope\":\"journal\",\"limit\":10}";
            case "workspace_recap":
                return "{\"date_from\":\"2026-12-19\",\"date_to\":\"2026-12-25\"}";
            case "brain_lint":
            case "automations_list":
                return "{}";
            case "skill_read":
                return "{\"slug\":\"weekly-review\"}";
            case "propose_workspace_changes":
                return "{\"actions\":[{\"type\":\"metric\",\"title\":\"Sleep\",\"metric_type\":\"time_interval\",\"unit\":\"hours\"},{\"type\":\"metric_entry\",\"metric_ref\":0,\"recorded_at\":\"2026-12-25T01:00\",\"end_at\":\"2026-12-25T10:38\"}]}";
            default:
                return null;
        }
    }

    private static String defaultHintFor(String toolName) {
        if (expectedFormatFor(toolName) == null) {
            return "Call one of the available tools (" + AVAILABLE_TOOLS + ") using its exact name and schema.";
        }
        return "Fix the arguments to match expected_format and call " + toolName + " again.";
    }

    private static String parseOptionalIsoDate(JSONObject args, String key, List<String> issues) {
        if (!args.has(key) || args.isNull(key)) return "";
        Object raw = args.opt(key);
        if (!(raw instanceof String)) {
            issues.add("'" + key + "' must be a YYYY-MM-DD string (got " + jsonTypeName(raw) + ")");
            return "";
        }
        String trimmed = ((String) raw).trim();
        if (!trimmed.isEmpty() && !isValidIsoDate(trimmed)) {
            issues.add("'" + key + "' must be a valid calendar date in YYYY-MM-DD format (got '" + trimmed + "')");
            return "";
        }
        return trimmed;
    }

    private static String parseRequiredIsoDate(JSONObject args, String key, List<String> issues) {
        if (!args.has(key) || args.isNull(key)) {
            issues.add("missing required parameter '" + key + "' (YYYY-MM-DD)");
            return "";
        }
        Object raw = args.opt(key);
        if (!(raw instanceof String)) {
            issues.add("'" + key + "' must be a YYYY-MM-DD string (got " + jsonTypeName(raw) + ")");
            return "";
        }
        String trimmed = ((String) raw).trim();
        if (!isValidIsoDate(trimmed)) {
            issues.add("'" + key + "' must be a valid calendar date in YYYY-MM-DD format (got '" + trimmed + "')");
            return "";
        }
        return trimmed;
    }

    private static long daysBetweenIsoDates(String from, String to) {
        return epochDay(to) - epochDay(from);
    }

    private static long epochDay(String isoDate) {
        int y = Integer.parseInt(isoDate.substring(0, 4));
        int m = Integer.parseInt(isoDate.substring(5, 7));
        int d = Integer.parseInt(isoDate.substring(8, 10));
        if (m <= 2) {
            y--;
            m += 12;
        }
        return 365L * y + y / 4 - y / 100 + y / 400 + (153L * m - 457) / 5 + d - 719468L;
    }

    private static boolean looksLikeMutationTool(String toolName) {
        String lower = toolName == null ? "" : toolName.toLowerCase(Locale.US);
        return lower.contains("create")
                || lower.contains("add")
                || lower.contains("update")
                || lower.contains("edit")
                || lower.contains("delete")
                || lower.contains("remove")
                || lower.contains("log")
                || lower.contains("save")
                || lower.contains("complete")
                || lower.contains("schedule")
                || lower.contains("propose");
    }

    private static List<String> findUnexpectedKeys(JSONObject args, Set<String> allowed) {
        List<String> unexpected = new ArrayList<>();
        Iterator<String> keys = args.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (!allowed.contains(key)) {
                unexpected.add(key);
            }
        }
        Collections.sort(unexpected);
        return unexpected;
    }

    private static Integer parseWholeInteger(Object raw) {
        if (raw instanceof Integer) {
            return (Integer) raw;
        }
        if (raw instanceof Long) {
            long v = (Long) raw;
            if (v >= Integer.MIN_VALUE && v <= Integer.MAX_VALUE) return (int) v;
            return null;
        }
        if (raw instanceof Double || raw instanceof Float) {
            double d = ((Number) raw).doubleValue();
            if (!Double.isFinite(d) || Math.floor(d) != d) return null;
            if (d < Integer.MIN_VALUE || d > Integer.MAX_VALUE) return null;
            return (int) d;
        }
        return null;
    }

    static boolean isValidIsoDate(String value) {
        if (value == null || !ISO_DATE.matcher(value).matches()) return false;
        int year = Integer.parseInt(value.substring(0, 4));
        int month = Integer.parseInt(value.substring(5, 7));
        int day = Integer.parseInt(value.substring(8, 10));
        if (month < 1 || month > 12 || day < 1) return false;
        int maxDay;
        switch (month) {
            case 2:
                boolean leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
                maxDay = leap ? 29 : 28;
                break;
            case 4:
            case 6:
            case 9:
            case 11:
                maxDay = 30;
                break;
            default:
                maxDay = 31;
                break;
        }
        return day <= maxDay;
    }

    private static String jsonTypeName(Object value) {
        if (value == null || value == JSONObject.NULL) return "null";
        if (value instanceof String) return "string";
        if (value instanceof Boolean) return "boolean";
        if (value instanceof Number) return "number";
        if (value instanceof JSONArray) return "array";
        if (value instanceof JSONObject) return "object";
        return value.getClass().getSimpleName();
    }

    private static String joinIssues(List<String> issues) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < issues.size(); i++) {
            if (i > 0) sb.append("; ");
            sb.append(issues.get(i));
        }
        return sb.toString();
    }

    private static String summarizeIssues(List<String> issues) {
        if (issues.isEmpty()) return "Invalid parameters";
        String first = issues.get(0);
        if (issues.size() == 1) return first;
        return first + " (+" + (issues.size() - 1) + " more)";
    }

    private static Set<String> setOf(String... values) {
        return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(values)));
    }
}
