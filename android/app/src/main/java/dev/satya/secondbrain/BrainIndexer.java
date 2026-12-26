package dev.satya.secondbrain;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Incremental background indexer for Brain Markdown pages (memories) and Journal entries.
 * Uses SHA-256 content hashes per chunk so unchanged sections are never re-embedded,
 * and yields briefly between chunks to avoid CPU throttling or phone heating.
 */
final class BrainIndexer {
    private static final long CHUNK_YIELD_MS = 20L;
    private static volatile BrainIndexer instance;

    private final DatabaseHelper dbHelper;
    private final LocalEmbedder embedder;
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "daydesk-brain-indexer");
        t.setPriority(Thread.MIN_PRIORITY + 1);
        t.setDaemon(true);
        return t;
    });

    private final AtomicBoolean indexing = new AtomicBoolean(false);
    private final AtomicInteger processedCount = new AtomicInteger(0);
    private final AtomicInteger totalCount = new AtomicInteger(0);

    static BrainIndexer getInstance(Context context, DatabaseHelper dbHelper) {
        BrainIndexer local = instance;
        if (local == null) {
            synchronized (BrainIndexer.class) {
                local = instance;
                if (local == null) {
                    local = new BrainIndexer(dbHelper, LocalEmbedder.getInstance(context));
                    instance = local;
                }
            }
        }
        return local;
    }

    BrainIndexer(DatabaseHelper dbHelper, LocalEmbedder embedder) {
        this.dbHelper = dbHelper;
        this.embedder = embedder;
    }

    boolean isIndexing() {
        return indexing.get();
    }

    int getProcessedCount() {
        return processedCount.get();
    }

    int getTotalCount() {
        return totalCount.get();
    }

    void scheduleMemory(String memoryId) {
        if (memoryId == null || memoryId.trim().isEmpty()) return;
        if (!embedder.isReady()) return;
        executor.execute(() -> indexMemoryById(memoryId.trim(), false));
    }

    void scheduleJournal(String journalId) {
        if (journalId == null || journalId.trim().isEmpty()) return;
        if (!embedder.isReady()) return;
        executor.execute(() -> indexJournalById(journalId.trim(), false));
    }

    void scheduleFullReindex(boolean force) {
        if (!embedder.isReady()) return;
        executor.execute(() -> runFullReindexSync(force));
    }

    void runFullReindexSync(boolean force) {
        if (!embedder.isReady()) return;
        if (!indexing.compareAndSet(false, true)) return;
        try {
            if (force) {
                dbHelper.clearAllVectorChunks();
            }
            JSONArray memories = dbHelper.listMemories(true);
            JSONArray journals = dbHelper.listAllJournalEntriesForIndexing();
            int total = memories.length() + journals.length();
            totalCount.set(total);
            processedCount.set(0);

            for (int i = 0; i < memories.length(); i++) {
                if (!embedder.isReady()) break;
                JSONObject m = memories.optJSONObject(i);
                if (m != null) {
                    indexDocument(
                            "memory",
                            m.optString("id", ""),
                            m.optString("title", ""),
                            m.optString("summary", ""),
                            m.optString("content", ""),
                            m.optString("updated_at", DatabaseHelper.nowIso()),
                            force);
                }
                processedCount.incrementAndGet();
            }

            for (int i = 0; i < journals.length(); i++) {
                if (!embedder.isReady()) break;
                JSONObject j = journals.optJSONObject(i);
                if (j != null) {
                    indexDocument(
                            "journal",
                            j.optString("id", ""),
                            j.isNull("summary") ? "Journal Entry" : j.optString("summary", "Journal Entry"),
                            "",
                            j.optString("body", ""),
                            j.optString("created_at", DatabaseHelper.nowIso()),
                            force);
                }
                processedCount.incrementAndGet();
            }
        } catch (Exception ignored) {
        } finally {
            indexing.set(false);
        }
    }

    private void indexMemoryById(String id, boolean force) {
        try {
            JSONObject m = dbHelper.getMemory(id);
            indexDocument(
                    "memory",
                    id,
                    m.optString("title", ""),
                    m.optString("summary", ""),
                    m.optString("content", ""),
                    m.optString("updated_at", DatabaseHelper.nowIso()),
                    force);
        } catch (Exception ignored) {
            dbHelper.deleteVectorChunksForSource("memory", id);
        }
    }

    private void indexJournalById(String id, boolean force) {
        try {
            JSONArray journals = dbHelper.listAllJournalEntriesForIndexing();
            for (int i = 0; i < journals.length(); i++) {
                JSONObject j = journals.optJSONObject(i);
                if (j != null && id.equals(j.optString("id", ""))) {
                    indexDocument(
                            "journal",
                            id,
                            j.isNull("summary") ? "Journal Entry" : j.optString("summary", "Journal Entry"),
                            "",
                            j.optString("body", ""),
                            j.optString("created_at", DatabaseHelper.nowIso()),
                            force);
                    return;
                }
            }
            dbHelper.deleteVectorChunksForSource("journal", id);
        } catch (Exception ignored) { }
    }

    void indexDocument(
            String sourceType,
            String sourceId,
            String title,
            String summary,
            String body,
            String updatedAt,
            boolean force) {
        if (sourceId == null || sourceId.isEmpty() || !embedder.isReady()) return;
        List<TextChunker.Chunk> chunks = TextChunker.chunkDocument(title, summary, body);
        if (chunks.isEmpty()) {
            dbHelper.deleteVectorChunksForSource(sourceType, sourceId);
            return;
        }

        if (!force) {
            Map<String, String> existing = dbHelper.getVectorChunkHashesForSource(sourceType, sourceId);
            if (existing.size() == chunks.size()) {
                boolean allSame = true;
                for (TextChunker.Chunk c : chunks) {
                    String cid = sourceType + ":" + sourceId + ":" + c.index;
                    if (!c.contentHash.equals(existing.get(cid))) {
                        allSame = false;
                        break;
                    }
                }
                if (allSame) return;
            }
        }

        List<DatabaseHelper.VectorChunkRow> rows = new ArrayList<>(chunks.size());
        for (TextChunker.Chunk c : chunks) {
            String effectiveTitle = c.heading.isEmpty() ? title : (title + " — " + c.heading);
            float[] raw = embedder.embedDocument(effectiveTitle, c.text);
            if (raw == null || raw.length == 0) continue;
            byte[] encoded = Int8VectorCodec.encode(raw, Int8VectorCodec.TARGET_DIM);
            if (encoded.length == 0) continue;
            String cid = sourceType + ":" + sourceId + ":" + c.index;
            rows.add(new DatabaseHelper.VectorChunkRow(
                    cid,
                    sourceType,
                    sourceId,
                    c.index,
                    title == null ? "" : title,
                    c.heading,
                    c.snippet,
                    c.contentHash,
                    updatedAt,
                    encoded,
                    Int8VectorCodec.TARGET_DIM));
            if (CHUNK_YIELD_MS > 0) {
                try {
                    Thread.sleep(CHUNK_YIELD_MS);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
        if (!rows.isEmpty()) {
            dbHelper.replaceVectorChunksForSource(sourceType, sourceId, rows, LocalEmbedder.MODEL_VERSION);
        }
    }
}
