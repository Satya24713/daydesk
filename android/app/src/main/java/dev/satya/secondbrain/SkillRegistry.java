package dev.satya.secondbrain;

import android.content.Context;
import android.content.res.AssetManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lazy-loaded AI workflow skills backed by bundled assets (assets/skills/*.md)
 * and user-defined override memories (memories with filename starting with "skill_").
 */
final class SkillRegistry {
    private static final String ASSETS_SKILLS_DIR = "skills";
    private static final String USER_SKILL_PREFIX = "skill_";
    private static final int MAX_CATALOG_SKILLS = 15;
    private static final int MAX_SKILL_INSTRUCTIONS_CHARS = 4000;
    private static final Pattern SLUG_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,47}$");
    private static final Pattern SLASH_COMMAND_PATTERN = Pattern.compile("^/([a-zA-Z0-9_-]{2,48})(?:\\s+(.*))?$", Pattern.DOTALL);

    private SkillRegistry() {}

    static final class ParsedSkill {
        final String slug;
        final String title;
        final String description;
        final String instructions;
        final String source;

        ParsedSkill(String slug, String title, String description, String instructions, String source) {
            this.slug = slug;
            this.title = title;
            this.description = description;
            this.instructions = instructions;
            this.source = source;
        }

        JSONObject toCatalogEntry() throws Exception {
            return new JSONObject()
                    .put("slug", slug)
                    .put("title", title)
                    .put("description", description)
                    .put("source", source);
        }

        JSONObject toFullPayload() throws Exception {
            return new JSONObject()
                    .put("ok", true)
                    .put("slug", slug)
                    .put("title", title)
                    .put("description", description)
                    .put("source", source)
                    .put("instructions", instructions);
        }
    }

    static final class SlashSkillMatch {
        final ParsedSkill skill;
        final String remainderPrompt;

        SlashSkillMatch(ParsedSkill skill, String remainderPrompt) {
            this.skill = skill;
            this.remainderPrompt = remainderPrompt;
        }
    }

    static String normalizeSlug(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.US);
        if (s.endsWith(".md")) s = s.substring(0, s.length() - 3);
        if (s.startsWith(USER_SKILL_PREFIX)) s = s.substring(USER_SKILL_PREFIX.length());
        s = s.replace('_', '-');
        return s;
    }

    static boolean isValidSlug(String slug) {
        return slug != null && SLUG_PATTERN.matcher(slug).matches();
    }

    static ParsedSkill parseSkillMarkdown(String raw, String fallbackSlug, String source) {
        String text = (raw == null ? "" : raw).replace("\r\n", "\n").trim();
        String slug = normalizeSlug(fallbackSlug);
        String title = "";
        String description = "";
        String body = text;

        if (text.startsWith("---\n")) {
            int endIdx = text.indexOf("\n---", 4);
            if (endIdx > 0) {
                String fm = text.substring(4, endIdx);
                int bodyStart = endIdx + 4;
                if (bodyStart < text.length() && text.charAt(bodyStart) == '\n') bodyStart++;
                body = text.substring(bodyStart).trim();
                for (String line : fm.split("\n")) {
                    int colon = line.indexOf(':');
                    if (colon <= 0) continue;
                    String key = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    String val = line.substring(colon + 1).trim();
                    if ((val.startsWith("\"") && val.endsWith("\"")) || (val.startsWith("'") && val.endsWith("'"))) {
                        if (val.length() >= 2) val = val.substring(1, val.length() - 1).trim();
                    }
                    if ("slug".equals(key) && isValidSlug(normalizeSlug(val))) {
                        slug = normalizeSlug(val);
                    } else if ("title".equals(key) && !val.isEmpty()) {
                        title = val;
                    } else if ("description".equals(key) && !val.isEmpty()) {
                        description = val;
                    }
                }
            }
        }

        if (title.isEmpty()) {
            title = humanizeSlug(slug);
        }
        if (description.isEmpty()) {
            description = firstSummaryLine(body);
        }
        if (body.length() > MAX_SKILL_INSTRUCTIONS_CHARS) {
            body = body.substring(0, MAX_SKILL_INSTRUCTIONS_CHARS).trim();
        }
        return new ParsedSkill(slug, title, description, body, source);
    }

    private static String humanizeSlug(String slug) {
        if (slug == null || slug.isEmpty()) return "Workflow";
        String[] parts = slug.split("[-_]+");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(Character.toUpperCase(p.charAt(0))).append(p.substring(1));
        }
        return sb.length() > 0 ? sb.toString() : "Workflow";
    }

    private static String firstSummaryLine(String body) {
        if (body == null || body.isEmpty()) return "Custom workspace workflow.";
        for (String line : body.split("\n")) {
            String t = line.trim().replaceFirst("^#+\\s*", "").trim();
            if (!t.isEmpty()) {
                return t.length() > 140 ? t.substring(0, 140) + "…" : t;
            }
        }
        return "Custom workspace workflow.";
    }

    private static Map<String, ParsedSkill> loadAllSkills(Context ctx, DatabaseHelper db) {
        Map<String, ParsedSkill> bySlug = new LinkedHashMap<>();

        // 1. Built-in skills from assets/skills/*.md
        if (ctx != null) {
            try {
                AssetManager am = ctx.getAssets();
                String[] files = am.list(ASSETS_SKILLS_DIR);
                if (files != null) {
                    List<String> sorted = new ArrayList<>();
                    for (String f : files) {
                        if (f != null && f.toLowerCase(Locale.US).endsWith(".md")) {
                            sorted.add(f);
                        }
                    }
                    Collections.sort(sorted);
                    for (String filename : sorted) {
                        String raw = readAssetText(am, ASSETS_SKILLS_DIR + "/" + filename);
                        if (raw.isEmpty()) continue;
                        ParsedSkill parsed = parseSkillMarkdown(raw, filename, "builtin");
                        if (isValidSlug(parsed.slug)) {
                            bySlug.put(parsed.slug, parsed);
                        }
                    }
                }
            } catch (Exception ignored) { }
        }

        // 2. User skills from memories table (filename starting with "skill_") override built-ins
        if (db != null) {
            try {
                JSONArray memories = db.listMemories(false);
                for (int i = 0; i < memories.length(); i++) {
                    JSONObject m = memories.optJSONObject(i);
                    if (m == null) continue;
                    String filename = m.optString("filename", "").trim();
                    if (!filename.toLowerCase(Locale.US).startsWith(USER_SKILL_PREFIX)) continue;
                    String id = m.optString("id", "").trim();
                    if (id.isEmpty()) continue;
                    try {
                        JSONObject full = db.getMemory(id);
                        String content = full.optString("content", "");
                        ParsedSkill parsed = parseSkillMarkdown(content, filename, "user");
                        String memTitle = full.optString("title", "").trim();
                        String memSummary = full.optString("summary", "").trim();
                        String finalTitle = !memTitle.isEmpty() && parsed.title.equals(humanizeSlug(parsed.slug))
                                ? memTitle : parsed.title;
                        String finalDesc = !memSummary.isEmpty() && "Custom workspace workflow.".equals(parsed.description)
                                ? memSummary : parsed.description;
                        if (isValidSlug(parsed.slug)) {
                            bySlug.put(parsed.slug, new ParsedSkill(parsed.slug, finalTitle, finalDesc, parsed.instructions, "user"));
                        }
                    } catch (Exception ignored) { }
                }
            } catch (Exception ignored) { }
        }

        return bySlug;
    }

    private static String readAssetText(AssetManager am, String path) {
        try (InputStream is = am.open(path);
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            }
            return sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

    static JSONArray listSkillCatalog(Context ctx, DatabaseHelper db) {
        JSONArray out = new JSONArray();
        Map<String, ParsedSkill> all = loadAllSkills(ctx, db);
        for (ParsedSkill skill : all.values()) {
            if (out.length() >= MAX_CATALOG_SKILLS) break;
            try {
                out.put(skill.toCatalogEntry());
            } catch (Exception ignored) { }
        }
        return out;
    }

    static List<String> listAvailableSlugs(Context ctx, DatabaseHelper db) {
        return new ArrayList<>(loadAllSkills(ctx, db).keySet());
    }

    static ParsedSkill findSkill(Context ctx, DatabaseHelper db, String rawSlug) {
        String slug = normalizeSlug(rawSlug);
        if (!isValidSlug(slug)) return null;
        return loadAllSkills(ctx, db).get(slug);
    }

    static JSONObject readSkillForAi(Context ctx, DatabaseHelper db, String rawSlug) throws Exception {
        ParsedSkill skill = findSkill(ctx, db, rawSlug);
        if (skill == null) {
            List<String> available = listAvailableSlugs(ctx, db);
            String hint = available.isEmpty()
                    ? "No workflow skills are currently available."
                    : "Available skill slugs: " + available + ". Call skill_read with one of these exact slugs.";
            return NativeToolValidation.buildErrorPayload(
                    "skill_read",
                    "Skill not found: '" + rawSlug + "'.",
                    hint);
        }
        return skill.toFullPayload();
    }

    static SlashSkillMatch detectSlashSkill(Context ctx, DatabaseHelper db, String userPrompt) {
        if (userPrompt == null) return null;
        String trimmed = userPrompt.trim();
        if (!trimmed.startsWith("/")) return null;
        Matcher m = SLASH_COMMAND_PATTERN.matcher(trimmed);
        if (!m.matches()) return null;
        String candidate = normalizeSlug(m.group(1));
        if ("t".equals(candidate) || "context".equals(candidate)) return null;
        ParsedSkill skill = findSkill(ctx, db, candidate);
        if (skill == null) return null;
        String rest = m.group(2) == null ? "" : m.group(2).trim();
        if (rest.isEmpty()) {
            rest = "Run the " + skill.title + " workflow on my workspace.";
        }
        return new SlashSkillMatch(skill, rest);
    }
}
