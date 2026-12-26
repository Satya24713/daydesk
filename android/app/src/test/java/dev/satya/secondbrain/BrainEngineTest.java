package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.junit.Assert.*;

public class BrainEngineTest {

    @Test
    public void extractWikiLinksIgnoresCodeBlocksAndParsesAliases() {
        String md = "Check [[Gradle Fix]] and [[study-plan.md|Study Plan]].\n"
                + "Inline `[[ignore_me]]`\n"
                + "```java\nint[][] a = [[1]];\n```";
        List<String> links = BrainEngine.extractWikiLinks(md);
        assertEquals(2, links.size());
        assertEquals("Gradle Fix", links.get(0));
        assertEquals("study-plan.md", links.get(1));
    }

    @Test
    public void analyzeBrainDetectsBrokenLinksDuplicatesBacklinksAndOrphans() throws Exception {
        JSONArray pages = new JSONArray()
                .put(new JSONObject()
                        .put("id", "m1")
                        .put("filename", "gradle-fix.md")
                        .put("title", "Gradle Fix")
                        .put("area", "solution")
                        .put("summary", "Fix broken gradle wrapper")
                        .put("pinned", false)
                        .put("content", "Related to [[Study Plan]] and [[Missing Note]]."))
                .put(new JSONObject()
                        .put("id", "m2")
                        .put("filename", "study-plan.md")
                        .put("title", "Study Plan")
                        .put("area", "note")
                        .put("summary", "")
                        .put("pinned", false)
                        .put("content", "Focus blocks."))
                .put(new JSONObject()
                        .put("id", "m3")
                        .put("filename", "gradle-fix-2.md")
                        .put("title", "Gradle Fix")
                        .put("area", "solution")
                        .put("summary", "Duplicate gradle fix")
                        .put("pinned", false)
                        .put("content", "Unlinked duplicate page."));

        JSONObject report = BrainEngine.analyzeBrain(pages);
        assertEquals(3, report.getInt("totalPages"));
        assertEquals(2, report.getInt("solutionCount"));
        assertEquals(1, report.getInt("noteCount"));
        assertEquals(1, report.getJSONArray("brokenLinks").length());
        assertEquals("Missing Note", report.getJSONArray("brokenLinks").getJSONObject(0).getString("target"));
        assertEquals(1, report.getJSONArray("duplicates").length());
        assertEquals(1, report.getJSONArray("missingSummaries").length());
        assertEquals(1, report.getJSONArray("orphanPages").length());
        assertEquals("m3", report.getJSONArray("orphanPages").getJSONObject(0).getString("id"));
        assertTrue(report.getJSONObject("backlinks").has("m2"));
        assertEquals("m1", report.getJSONObject("backlinks").getJSONArray("m2").getJSONObject(0).getString("id"));
        assertTrue(report.getInt("healthScore") < 100);
    }

    @Test
    public void autoRecallPrioritizesSolutionsOnFixQueriesAndSkipsPinned() throws Exception {
        JSONArray pages = new JSONArray()
                .put(new JSONObject()
                        .put("id", "m1")
                        .put("filename", "gradle-notes.md")
                        .put("title", "Gradle Notes")
                        .put("area", "note")
                        .put("summary", "General gradle info")
                        .put("pinned", false)
                        .put("content", "Gradle build info."))
                .put(new JSONObject()
                        .put("id", "m2")
                        .put("filename", "gradle-fix.md")
                        .put("title", "Gradle Build Error Fix")
                        .put("area", "solution")
                        .put("summary", "How to fix gradle build error")
                        .put("pinned", false)
                        .put("content", "Set JAVA_HOME to Android Studio JBR."))
                .put(new JSONObject()
                        .put("id", "m3")
                        .put("filename", "pinned.md")
                        .put("title", "Pinned Gradle")
                        .put("area", "solution")
                        .put("summary", "Pinned")
                        .put("pinned", true)
                        .put("content", "Already in active memory."));

        Set<String> already = new HashSet<>();
        JSONArray recalled = BrainEngine.autoRecall(pages, "How do I fix the gradle build error?", already, 2, 3000);
        assertTrue(recalled.length() >= 1);
        assertEquals("m2", recalled.getJSONObject(0).getString("id"));
        assertTrue(recalled.getJSONObject(0).getBoolean("auto_recalled"));
        for (int i = 0; i < recalled.length(); i++) {
            assertNotEquals("m3", recalled.getJSONObject(i).getString("id"));
        }
    }

    @Test
    public void findSimilarPagesFlagsDuplicatesAndBrainLintValidates() throws Exception {
        JSONArray pages = new JSONArray()
                .put(new JSONObject()
                        .put("id", "m1")
                        .put("filename", "sleep-protocol.md")
                        .put("title", "Sleep Protocol")
                        .put("area", "note"));

        JSONArray sim = BrainEngine.findSimilarPages(pages, "Sleep Protocol", "sleep-protocol-new.md");
        assertEquals(1, sim.length());
        assertEquals("m1", sim.getJSONObject(0).getString("id"));

        NativeToolValidation.ValidationResult vr = NativeToolValidation.validate("brain_lint", new JSONObject());
        assertTrue(vr.ok);
    }
}
