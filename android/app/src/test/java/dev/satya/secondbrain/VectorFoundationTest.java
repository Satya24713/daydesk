package dev.satya.secondbrain;

import org.junit.Test;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutionException;

import static org.junit.Assert.*;

public class VectorFoundationTest {

    @Test
    public void int8CodecTruncatesTo256AndPreservesCosineSimilarity() {
        float[] a = new float[768];
        float[] b = new float[768];
        float[] c = new float[768];
        for (int i = 0; i < 768; i++) {
            a[i] = (float) Math.sin(i * 0.13 + 0.5);
            b[i] = (float) Math.sin(i * 0.13 + 0.52); // very similar
            c[i] = (float) Math.cos(i * 0.37 - 1.1);  // unrelated
        }

        byte[] blobA = Int8VectorCodec.encode(a, Int8VectorCodec.TARGET_DIM);
        byte[] blobB = Int8VectorCodec.encode(b, Int8VectorCodec.TARGET_DIM);
        byte[] blobC = Int8VectorCodec.encode(c, Int8VectorCodec.TARGET_DIM);

        assertEquals(260, blobA.length);
        assertEquals(256, Int8VectorCodec.dimOf(blobA));

        float[] qA = Int8VectorCodec.prepareQuery(a, Int8VectorCodec.TARGET_DIM);
        float selfSim = Int8VectorCodec.cosineWithBlob(qA, blobA);
        float nearSim = Int8VectorCodec.cosineWithBlob(qA, blobB);
        float farSim = Int8VectorCodec.cosineWithBlob(qA, blobC);

        assertTrue("Self similarity should be > 0.99, got " + selfSim, selfSim > 0.99f);
        assertTrue("Near similarity should exceed far similarity: " + nearSim + " vs " + farSim, nearSim > farSim + 0.5f);
        assertTrue("Blob-to-blob self similarity > 0.99", Int8VectorCodec.cosineBetweenBlobs(blobA, blobA) > 0.99f);
    }

    @Test
    public void int8CodecHandlesZeroAndEmptyVectorsSafely() {
        byte[] zero = Int8VectorCodec.encode(new float[256]);
        assertEquals(260, zero.length);
        assertEquals(0f, Int8VectorCodec.cosineWithBlob(new float[256], zero), 1e-6f);
        assertEquals(0, Int8VectorCodec.encode(new float[0]).length);
    }

    @Test
    public void textChunkerSplitsMarkdownByHeadingsAndWindowsWithOverlap() {
        StringBuilder longSec = new StringBuilder("## Deep Dive\n");
        for (int i = 0; i < 450; i++) {
            longSec.append("token").append(i).append(' ');
        }
        String md = "# Overview\nShort intro about Android battery drain.\n\n" + longSec;
        List<TextChunker.Chunk> chunks = TextChunker.chunkDocument("Battery Fix", "Summary line", md);

        assertTrue("Expected at least 3 chunks, got " + chunks.size(), chunks.size() >= 3);
        assertEquals("", chunks.get(0).heading);
        assertEquals("Overview", chunks.get(1).heading);
        assertEquals("Deep Dive", chunks.get(2).heading);
        assertFalse(chunks.get(0).contentHash.isEmpty());
        assertNotEquals(chunks.get(0).contentHash, chunks.get(1).contentHash);

        // Deterministic hash check
        List<TextChunker.Chunk> again = TextChunker.chunkDocument("Battery Fix", "Summary line", md);
        assertEquals(chunks.get(0).contentHash, again.get(0).contentHash);
    }

    @Test
    public void localEmbedderStatusMatchesWebContractKeys() throws Exception {
        LocalEmbedder embedder = new LocalEmbedder(new LocalEmbedder.VectorProvider() {
            @Override public boolean isAvailable() { return true; }
            @Override public float[] embedDocument(String title, String text) { return new float[256]; }
            @Override public float[] embedQuery(String query) { return new float[256]; }
            @Override public float[] embedSimilarity(String text) { return new float[256]; }
        });
        JSONObject status = embedder.getStatusJson(null, null);
        assertTrue(status.getBoolean("supported"));
        assertTrue(status.getBoolean("enabled"));
        assertTrue(status.getBoolean("downloaded"));
        assertFalse(status.getBoolean("downloading"));
        assertEquals(100, status.getInt("downloadPercent"));
        assertTrue(status.getInt("modelSizeMb") > 0);
        assertEquals("", status.getString("error"));
        assertEquals(0, status.getInt("indexedChunks"));
        assertEquals(0, status.getInt("indexedMemories"));
        assertEquals(0, status.getInt("indexedJournal"));
        assertFalse(status.getBoolean("indexing"));
        assertFalse(AndroidBridge.isErrorEnvelope(status));
        status.put("error", "Sample load warning");
        assertFalse(AndroidBridge.isErrorEnvelope(status));
        assertTrue(AndroidBridge.isErrorEnvelope(new JSONObject().put("error", "boom")));
    }

    @Test
    public void localEmbedderFormatThrowableUnwrapsExecutionException() {
        Throwable wrapped = new ExecutionException(new IllegalStateException("bad model header"));
        assertEquals("IllegalStateException: bad model header",
                LocalEmbedder.formatThrowable(wrapped, "fallback"));
        assertEquals("NoSuchMethodError: fallback",
                LocalEmbedder.formatThrowable(new NoSuchMethodError(), "fallback"));
    }
}
