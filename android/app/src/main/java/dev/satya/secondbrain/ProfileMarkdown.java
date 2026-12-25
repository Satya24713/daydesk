package dev.satya.secondbrain;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ProfileMarkdown {
    private ProfileMarkdown() { }

    static String migrateLegacyProfileToMarkdown(String role, String context, String goals) {
        String r = role == null ? "" : role.trim();
        String c = context == null ? "" : context.trim();
        String g = goals == null ? "" : goals.trim();
        if (r.isEmpty() && c.isEmpty() && g.isEmpty()) return "";

        StringBuilder about = new StringBuilder();
        if (!r.isEmpty()) {
            about.append("- Role: ").append(r).append("\n");
        }
        if (!c.isEmpty()) {
            for (String line : c.replace("\r\n", "\n").split("\n")) {
                String t = line.trim();
                if (!t.isEmpty()) {
                    about.append(t.startsWith("-") ? t : "- " + t).append("\n");
                }
            }
        }

        StringBuilder goalBuf = new StringBuilder();
        if (!g.isEmpty()) {
            for (String line : g.replace("\r\n", "\n").split("\n")) {
                String t = line.trim();
                if (!t.isEmpty()) {
                    goalBuf.append(t.startsWith("-") ? t : "- " + t).append("\n");
                }
            }
        }

        StringBuilder sb = new StringBuilder();
        sb.append("## About Me\n");
        if (about.length() > 0) sb.append(about);
        sb.append("\n## Daily Rhythm\n\n");
        sb.append("## Current Focus & Goals\n");
        if (goalBuf.length() > 0) sb.append(goalBuf);
        sb.append("\n## Preferences & Setup");

        String built = sb.toString().replaceAll("\n{3,}", "\n\n").trim();
        if (built.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
            built = built.substring(0, DatabaseHelper.PROFILE_MD_MAX_CHARS).trim();
        }
        return built;
    }

    static String stripProfileBoilerplate(String profileMd) {
        if (profileMd == null || profileMd.isEmpty()) return "";
        String withoutComments = profileMd.replaceAll("(?s)<!--.*?-->", "");
        StringBuilder sb = new StringBuilder();
        for (String raw : withoutComments.replace("\r\n", "\n").split("\n")) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.matches("^#{1,6}\\s+.*$")) continue;
            if (line.matches("^(-{3,}|\\*{3,}|_{3,})$")) continue;
            if (sb.length() > 0) sb.append("\n");
            sb.append(line);
        }
        return sb.toString().trim();
    }

    static String classifyProfileMd(String profileMd) {
        int realChars = stripProfileBoilerplate(profileMd).length();
        if (realChars == 0) return "empty";
        if (realChars < DatabaseHelper.PROFILE_MINIMAL_THRESHOLD) return "minimal";
        return "populated";
    }

    static String applyProfileMdPatch(String current, String oldText, String newText) throws Exception {
        String source = (current == null ? "" : current).replace("\r\n", "\n");
        String target = (oldText == null ? "" : oldText).replace("\r\n", "\n");
        String replacement = (newText == null ? "" : newText).replace("\r\n", "\n");
        if (target.trim().isEmpty()) {
            throw new Exception("profile patch requires a non-empty old_text.");
        }
        int firstIdx = source.indexOf(target);
        if (firstIdx < 0) {
            throw new Exception("Could not find old_text in Profile.md.");
        }
        if (source.indexOf(target, firstIdx + 1) >= 0) {
            throw new Exception("old_text matched multiple places in Profile.md; provide a more specific snippet.");
        }
        String next = source.substring(0, firstIdx) + replacement + source.substring(firstIdx + target.length());
        if (next.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
            throw new Exception("Updated Profile.md exceeds " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters.");
        }
        return next;
    }

    static String applyProfileMdAppendSection(String current, String section, String content) throws Exception {
        String cleanSection = section == null ? "" : section.trim().replaceFirst("^#{1,6}\\s+", "").trim();
        String rawContent = content == null ? "" : content.replace("\r\n", "\n").trim();
        if (cleanSection.isEmpty()) {
            throw new Exception("profile append_section requires a section heading.");
        }
        if (rawContent.isEmpty()) {
            throw new Exception("profile append_section requires non-empty content.");
        }
        StringBuilder formatted = new StringBuilder();
        for (String line : rawContent.split("\n")) {
            String t = line.trim();
            if (t.isEmpty()) continue;
            if (formatted.length() > 0) formatted.append("\n");
            if (t.matches("^([-*+]|\\d+\\.)\\s+.*$")) formatted.append(t);
            else formatted.append("- ").append(t);
        }
        String formattedStr = formatted.toString();

        String source = (current != null && !current.trim().isEmpty() ? current : DatabaseHelper.PROFILE_MD_TEMPLATE)
                .replace("\r\n", "\n");
        String[] lineArr = source.split("\n", -1);
        List<String> lines = new ArrayList<>();
        for (String l : lineArr) lines.add(l);

        int headingIdx = -1;
        String targetLower = cleanSection.toLowerCase(Locale.US);
        Pattern h2Pattern = Pattern.compile("^##\\s+(.+)$");
        for (int i = 0; i < lines.size(); i++) {
            Matcher m = h2Pattern.matcher(lines.get(i).trim());
            if (m.matches() && m.group(1).trim().toLowerCase(Locale.US).equals(targetLower)) {
                headingIdx = i;
                break;
            }
        }

        String next;
        if (headingIdx == -1) {
            String base = source.replaceAll("\\s+$", "");
            next = base + (base.isEmpty() ? "" : "\n\n") + "## " + cleanSection + "\n" + formattedStr;
        } else {
            int nextHeadingIdx = lines.size();
            for (int i = headingIdx + 1; i < lines.size(); i++) {
                if (lines.get(i).trim().startsWith("## ")) {
                    nextHeadingIdx = i;
                    break;
                }
            }
            int insertAt = nextHeadingIdx;
            while (insertAt > headingIdx + 1 && lines.get(insertAt - 1).trim().isEmpty()) {
                insertAt--;
            }
            lines.add(insertAt, formattedStr);
            StringBuilder merged = new StringBuilder();
            for (int i = 0; i < lines.size(); i++) {
                if (i > 0) merged.append("\n");
                merged.append(lines.get(i));
            }
            next = merged.toString().replaceAll("\n{3,}", "\n\n");
        }

        if (next.length() > DatabaseHelper.PROFILE_MD_MAX_CHARS) {
            throw new Exception("Updated Profile.md exceeds " + DatabaseHelper.PROFILE_MD_MAX_CHARS + " characters.");
        }
        return next;
    }
}
