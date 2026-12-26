package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Phase 2 Brain Engine:
 * - Karpathy-style wiki-link parsing, backlinks, and Brain Lint / Health audit.
 * - Agent Zero-style local auto-recall (prioritizing Solutions for how-to/fix queries)
 *   and write-time duplicate/consolidation detection.
 */
final class BrainEngine {
    private static final Pattern CODE_FENCE_RE = Pattern.compile("```[\\s\\S]*?```");
    private static final Pattern INLINE_CODE_RE = Pattern.compile("`[^`\\n]+`");
    private static final Pattern WIKILINK_RE = Pattern.compile("\\[\\[([^\\[\\]\\n|]{1,160})(?:\\|[^\\[\\]\\n]{0,160})?\\]\\]");
    private static final Pattern TOKEN_RE = Pattern.compile("[a-z0-9]{3,}");

    private static final Set<String> STOP_WORDS = new HashSet<>(Arrays.asList(
            "the", "and", "for", "with", "that", "this", "from", "have", "what", "when",
            "where", "which", "who", "will", "would", "could", "should", "about", "into",
            "your", "you", "are", "was", "were", "can", "please", "tell", "show", "give",
            "make", "add", "update", "create", "delete", "list", "check", "today", "tomorrow",
            "mera", "meri", "mere", "karo", "karna", "hai", "hain", "kya", "mein", "aur"
    ));

    private static final Set<String> SOLUTION_INTENT_WORDS = new HashSet<>(Arrays.asList(
            "fix", "error", "bug", "issue", "crash", "fail", "failed", "failing", "solve",
            "solution", "how", "setup", "install", "command", "gradle", "build", "debug",
            "broken", "workaround", "recipe", "steps", "kaise", "theek", "troubleshoot"
    ));

    private BrainEngine() {}

    static String normalizeKey(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.US);
        if (s.endsWith(".md")) s = s.substring(0, s.length() - 3);
        return s.replaceAll("[^a-z0-9]+", " ").trim();
    }

    static List<String> extractWikiLinks(String markdown) {
        if (markdown == null || markdown.isEmpty()) return Collections.emptyList();
        String cleaned = CODE_FENCE_RE.matcher(markdown).replaceAll(" ");
        cleaned = INLINE_CODE_RE.matcher(cleaned).replaceAll(" ");
        Matcher m = WIKILINK_RE.matcher(cleaned);
        LinkedHashSet<String> targets = new LinkedHashSet<>();
        while (m.find()) {
            String target = m.group(1) == null ? "" : m.group(1).trim();
            if (!target.isEmpty()) targets.add(target);
        }
        return new ArrayList<>(targets);
    }

    static Set<String> tokenize(String text) {
        if (text == null || text.isEmpty()) return Collections.emptySet();
        Set<String> out = new HashSet<>();
        Matcher m = TOKEN_RE.matcher(text.toLowerCase(Locale.US));
        while (m.find()) {
            String tok = m.group();
            if (!STOP_WORDS.contains(tok)) out.add(tok);
        }
        return out;
    }

    private static double jaccard(Set<String> a, Set<String> b) {
        if (a.isEmpty() || b.isEmpty()) return 0.0;
        int inter = 0;
        for (String s : a) {
            if (b.contains(s)) inter++;
        }
        if (inter == 0) return 0.0;
        int union = a.size() + b.size() - inter;
        return union == 0 ? 0.0 : (double) inter / (double) union;
    }

    /**
     * Runs a complete Brain Lint / Health audit over all Brain pages (with full content).
     */
    static JSONObject analyzeBrain(JSONArray fullMemories) throws Exception {
        int total = fullMemories == null ? 0 : fullMemories.length();
        int noteCount = 0;
        int solutionCount = 0;
        int pinnedCount = 0;
        int totalLinks = 0;

        Map<String, JSONObject> keyToPage = new HashMap<>();
        List<JSONObject> pages = new ArrayList<>();
        Map<String, Set<String>> pageTokens = new HashMap<>();
        Map<String, List<JSONObject>> backlinksMap = new HashMap<>();
        Map<String, Integer> outgoingCount = new HashMap<>();

        for (int i = 0; i < total; i++) {
            JSONObject m = fullMemories.optJSONObject(i);
            if (m == null) continue;
            pages.add(m);
            String id = m.optString("id", "");
            String title = m.optString("title", "");
            String filename = m.optString("filename", "");
            String area = "solution".equals(m.optString("area")) ? "solution" : "note";
            boolean pinned = m.optBoolean("pinned", false);
            if ("solution".equals(area)) solutionCount++;
            else noteCount++;
            if (pinned) pinnedCount++;

            String titleKey = normalizeKey(title);
            String fileKey = normalizeKey(filename);
            if (!titleKey.isEmpty()) keyToPage.putIfAbsent(titleKey, m);
            if (!fileKey.isEmpty()) keyToPage.putIfAbsent(fileKey, m);
            backlinksMap.put(id, new ArrayList<>());
            outgoingCount.put(id, 0);
            pageTokens.put(id, tokenize(title + " " + m.optString("summary", "")));
        }

        JSONArray brokenLinks = new JSONArray();
        JSONArray missingSummaries = new JSONArray();

        for (JSONObject m : pages) {
            String sourceId = m.optString("id", "");
            String sourceTitle = m.optString("title", "");
            String sourceFilename = m.optString("filename", "");
            String sourceArea = "solution".equals(m.optString("area")) ? "solution" : "note";
            String summary = m.optString("summary", "").trim();
            if (summary.isEmpty()) {
                missingSummaries.put(new JSONObject()
                        .put("id", sourceId)
                        .put("title", sourceTitle)
                        .put("filename", sourceFilename));
            }
            List<String> links = extractWikiLinks(m.optString("content", ""));
            for (String target : links) {
                totalLinks++;
                JSONObject resolved = keyToPage.get(normalizeKey(target));
                if (resolved == null) {
                    brokenLinks.put(new JSONObject()
                            .put("sourceId", sourceId)
                            .put("sourceTitle", sourceTitle)
                            .put("target", target));
                } else {
                    String targetId = resolved.optString("id", "");
                    if (!targetId.equals(sourceId)) {
                        outgoingCount.put(sourceId, outgoingCount.getOrDefault(sourceId, 0) + 1);
                        List<JSONObject> incoming = backlinksMap.get(targetId);
                        if (incoming != null) {
                            boolean already = false;
                            for (JSONObject b : incoming) {
                                if (sourceId.equals(b.optString("id"))) {
                                    already = true;
                                    break;
                                }
                            }
                            if (!already) {
                                incoming.add(new JSONObject()
                                        .put("id", sourceId)
                                        .put("title", sourceTitle)
                                        .put("filename", sourceFilename)
                                        .put("area", sourceArea));
                            }
                        }
                    }
                }
            }
        }

        JSONArray duplicates = new JSONArray();
        for (int i = 0; i < pages.size(); i++) {
            JSONObject a = pages.get(i);
            String idA = a.optString("id", "");
            String titleKeyA = normalizeKey(a.optString("title", ""));
            Set<String> tokA = pageTokens.get(idA);
            for (int j = i + 1; j < pages.size(); j++) {
                JSONObject b = pages.get(j);
                String idB = b.optString("id", "");
                String titleKeyB = normalizeKey(b.optString("title", ""));
                boolean exactTitle = !titleKeyA.isEmpty() && titleKeyA.equals(titleKeyB);
                double sim = exactTitle ? 1.0 : jaccard(tokA, pageTokens.get(idB));
                if (exactTitle || sim >= 0.70) {
                    duplicates.put(new JSONObject()
                            .put("firstId", idA)
                            .put("firstTitle", a.optString("title", ""))
                            .put("secondId", idB)
                            .put("secondTitle", b.optString("title", ""))
                            .put("similarity", Math.round(sim * 100.0) / 100.0));
                }
            }
        }

        JSONArray orphanPages = new JSONArray();
        if (pages.size() >= 3) {
            for (JSONObject m : pages) {
                String id = m.optString("id", "");
                boolean pinned = m.optBoolean("pinned", false);
                int inCount = backlinksMap.getOrDefault(id, Collections.emptyList()).size();
                int outCount = outgoingCount.getOrDefault(id, 0);
                if (!pinned && inCount == 0 && outCount == 0) {
                    orphanPages.put(new JSONObject()
                            .put("id", id)
                            .put("title", m.optString("title", ""))
                            .put("filename", m.optString("filename", "")));
                }
            }
        }

        JSONObject backlinksJson = new JSONObject();
        for (Map.Entry<String, List<JSONObject>> entry : backlinksMap.entrySet()) {
            if (!entry.getValue().isEmpty()) {
                JSONArray arr = new JSONArray();
                for (JSONObject ref : entry.getValue()) arr.put(ref);
                backlinksJson.put(entry.getKey(), arr);
            }
        }

        int penalty = brokenLinks.length() * 12
                + duplicates.length() * 15
                + missingSummaries.length() * 5
                + Math.min(orphanPages.length() * 3, 18);
        int healthScore = Math.max(0, 100 - penalty);

        return new JSONObject()
                .put("totalPages", pages.size())
                .put("noteCount", noteCount)
                .put("solutionCount", solutionCount)
                .put("pinnedCount", pinnedCount)
                .put("linkCount", totalLinks)
                .put("healthScore", healthScore)
                .put("brokenLinks", brokenLinks)
                .put("duplicates", duplicates)
                .put("missingSummaries", missingSummaries)
                .put("orphanPages", orphanPages)
                .put("backlinks", backlinksJson);
    }

    /**
     * Agent Zero-style auto-recall: selects the top relevant Brain pages for the user's message
     * without requiring a separate LLM tool round. Prioritizes Solutions on fix/how-to prompts.
     */
    static JSONArray autoRecall(
            JSONArray fullMemories,
            String userMessage,
            Set<String> alreadyRecalledIds,
            int maxPages,
            int maxTotalChars) throws Exception {
        JSONArray result = new JSONArray();
        if (fullMemories == null || fullMemories.length() == 0 || userMessage == null || userMessage.trim().isEmpty()) {
            return result;
        }
        Set<String> queryTokens = tokenize(userMessage);
        if (queryTokens.isEmpty()) return result;

        boolean solutionIntent = false;
        for (String t : queryTokens) {
            if (SOLUTION_INTENT_WORDS.contains(t)) {
                solutionIntent = true;
                break;
            }
        }

        List<ScoredPage> scored = new ArrayList<>();
        for (int i = 0; i < fullMemories.length(); i++) {
            JSONObject m = fullMemories.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            if (id.isEmpty() || (alreadyRecalledIds != null && alreadyRecalledIds.contains(id))) continue;
            // Pinned pages are already injected into <active_memory_context>
            if (m.optBoolean("pinned", false)) continue;

            Set<String> titleTok = tokenize(m.optString("title", ""));
            Set<String> summaryTok = tokenize(m.optString("summary", ""));
            Set<String> fileTok = tokenize(m.optString("filename", ""));
            Set<String> bodyTok = tokenize(m.optString("content", ""));

            double score = 0.0;
            for (String q : queryTokens) {
                if (titleTok.contains(q)) score += 3.0;
                if (fileTok.contains(q)) score += 2.0;
                if (summaryTok.contains(q)) score += 2.0;
                if (bodyTok.contains(q)) score += 1.0;
            }
            if (score <= 0.0) continue;
            if (solutionIntent && "solution".equals(m.optString("area"))) {
                score *= 1.35;
            }
            // Require meaningful match (>= 2.5 points, e.g., title hit or multiple body/summary hits)
            if (score >= 2.5) {
                scored.add(new ScoredPage(m, score));
            }
        }

        Collections.sort(scored, (a, b) -> Double.compare(b.score, a.score));
        int usedChars = 0;
        for (ScoredPage sp : scored) {
            if (result.length() >= maxPages) break;
            String content = sp.page.optString("content", "");
            int remaining = maxTotalChars - usedChars;
            if (remaining <= 160) break;
            JSONObject copy = new JSONObject(sp.page.toString());
            if (content.length() > remaining) {
                copy.put("content", content.substring(0, remaining) + "\n...[truncated; call memory_read for full page]");
            }
            copy.put("auto_recalled", true);
            usedChars += copy.optString("content", "").length();
            result.put(copy);
            if (alreadyRecalledIds != null) alreadyRecalledIds.add(sp.page.optString("id", ""));
        }
        return result;
    }

    /**
     * Write-time consolidation check: returns existing pages that look like near-duplicates of a proposed new page.
     */
    static JSONArray findSimilarPages(JSONArray fullMemories, String proposedTitle, String proposedFilename) throws Exception {
        JSONArray matches = new JSONArray();
        if (fullMemories == null || fullMemories.length() == 0) return matches;
        String normTitle = normalizeKey(proposedTitle);
        String normFile = normalizeKey(proposedFilename);
        Set<String> propTokens = tokenize((proposedTitle == null ? "" : proposedTitle) + " " + (proposedFilename == null ? "" : proposedFilename));
        for (int i = 0; i < fullMemories.length(); i++) {
            JSONObject m = fullMemories.optJSONObject(i);
            if (m == null) continue;
            String existingTitle = m.optString("title", "");
            String existingFile = m.optString("filename", "");
            boolean sameTitle = !normTitle.isEmpty() && normTitle.equals(normalizeKey(existingTitle));
            boolean sameFile = !normFile.isEmpty() && normFile.equals(normalizeKey(existingFile));
            double sim = jaccard(propTokens, tokenize(existingTitle + " " + existingFile));
            if (sameTitle || sameFile || sim >= 0.65) {
                matches.put(new JSONObject()
                        .put("id", m.optString("id", ""))
                        .put("title", existingTitle)
                        .put("filename", existingFile)
                        .put("area", m.optString("area", "note")));
            }
        }
        return matches;
    }

    private static final class ScoredPage {
        final JSONObject page;
        final double score;
        ScoredPage(JSONObject page, double score) {
            this.page = page;
            this.score = score;
        }
    }
}
