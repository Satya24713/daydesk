package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;

import static org.junit.Assert.*;

public class HybridSearchEngineTest {

    private static float[] basisVec(int hotIndex) {
        float[] v = new float[256];
        v[hotIndex % 256] = 1.0f;
        return v;
    }

    @Test
    public void hybridAutoRecallFindsSemanticMatchEvenWithZeroKeywordOverlap() throws Exception {
        JSONArray memories = new JSONArray();
        memories.put(new JSONObject()
                .put("id", "m1")
                .put("title", "Android Power Drain Fix")
                .put("filename", "power-drain.md")
                .put("summary", "How to stop background wake locks")
                .put("content", "Disable rogue wakelocks and limit background sync.")
                .put("area", "solution")
                .put("pinned", false));
        memories.put(new JSONObject()
                .put("id", "m2")
                .put("title", "Grocery List")
                .put("filename", "groceries.md")
                .put("summary", "Weekly shopping")
                .put("content", "Milk, eggs, spinach")
                .put("area", "note")
                .put("pinned", false));

        List<DatabaseHelper.VectorChunkRow> chunks = Arrays.asList(
                new DatabaseHelper.VectorChunkRow(
                        "memory:m1:0", "memory", "m1", 0, "Android Power Drain Fix", "",
                        "Disable rogue wakelocks", "h1", "2026-12-26T00:00:00.000Z",
                        Int8VectorCodec.encode(basisVec(7)), 256),
                new DatabaseHelper.VectorChunkRow(
                        "memory:m2:0", "memory", "m2", 0, "Grocery List", "",
                        "Milk, eggs, spinach", "h2", "2026-12-26T00:00:00.000Z",
                        Int8VectorCodec.encode(basisVec(42)), 256)
        );

        // Query has zero overlapping tokens with "Android Power Drain Fix", but matches vector basis 7
        JSONArray recalled = HybridSearchEngine.hybridAutoRecallWithVectors(
                memories,
                chunks,
                basisVec(7),
                "mera phone bahut jaldi discharge ho raha hai",
                new HashSet<>(),
                2,
                3000);

        assertEquals(1, recalled.length());
        assertEquals("m1", recalled.getJSONObject(0).getString("id"));
        assertTrue(recalled.getJSONObject(0).optDouble("semantic_score", 0.0) > 0.95);
    }

    @Test
    public void mergeSemanticSimilarPagesCatchesDifferentTitleDuplicates() throws Exception {
        JSONArray memories = new JSONArray();
        memories.put(new JSONObject()
                .put("id", "m-groq")
                .put("title", "Fast Cloud Audio Keys")
                .put("filename", "cloud-audio.md")
                .put("area", "note"));

        List<DatabaseHelper.VectorChunkRow> chunks = Arrays.asList(
                new DatabaseHelper.VectorChunkRow(
                        "memory:m-groq:0", "memory", "m-groq", 0, "Fast Cloud Audio Keys", "",
                        "Groq whisper api setup", "h1", "2026-12-26T00:00:00.000Z",
                        Int8VectorCodec.encode(basisVec(19)), 256)
        );

        JSONArray merged = HybridSearchEngine.mergeSemanticSimilarPages(
                new JSONArray(),
                memories,
                chunks,
                basisVec(19));

        assertEquals(1, merged.length());
        assertEquals("m-groq", merged.getJSONObject(0).getString("id"));
    }

    @Test
    public void calibratedVectorCutoffRejectsAnisotropicNoiseFloorAndKeepsMatches() {
        float[] query = new float[256];
        query[0] = 1.0f;

        // Build unit vector with cosine ~0.65 (below 0.70, simulating unrelated EmbeddingGemma noise)
        float[] noisyDoc = new float[256];
        noisyDoc[0] = 0.65f;
        noisyDoc[1] = (float) Math.sqrt(1.0 - 0.65 * 0.65);

        // Build unit vector with cosine ~0.75 (above 0.70, simulating a real synonym match)
        float[] matchDoc = new float[256];
        matchDoc[0] = 0.75f;
        matchDoc[2] = (float) Math.sqrt(1.0 - 0.75 * 0.75);

        List<DatabaseHelper.VectorChunkRow> chunks = Arrays.asList(
                new DatabaseHelper.VectorChunkRow(
                        "memory:noise:0", "memory", "noise", 0, "Noise", "", "unrelated",
                        "hn", "2026-12-26T00:00:00.000Z", Int8VectorCodec.encode(noisyDoc), 256),
                new DatabaseHelper.VectorChunkRow(
                        "memory:match:0", "memory", "match", 0, "Match", "", "relevant",
                        "hm", "2026-12-26T00:00:00.000Z", Int8VectorCodec.encode(matchDoc), 256)
        );

        List<HybridSearchEngine.ScoredHit> hits = HybridSearchEngine.searchVectors(
                chunks, query, "memory", 5, HybridSearchEngine.MIN_VECTOR_SIMILARITY);
        assertEquals(1, hits.size());
        assertEquals("match", hits.get(0).sourceId);
    }
}
