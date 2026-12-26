package dev.satya.secondbrain;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Hybrid retrieval engine fusing SQLite FTS5 keyword hits + 256-dim int8 vector cosine similarity
 * using Reciprocal Rank Fusion (RRF), recency decay, and Daydesk's 1.35x solution boost.
 *
 * Gracefully degrades to existing BrainEngine / WorkspaceSearch FTS5 when the local embedding
 * model is not downloaded or no vectors exist yet.
 */
final class HybridSearchEngine {
    private static final double RRF_K = 60.0;
    // Calibrated on-device with EmbeddingGemma 2 (256-dim int8) against real workspace corpus:
    // unrelated controls peaked at 0.6589 ("zebra telescope"), while true matches scored 0.7036-0.7632.
    static final float MIN_VECTOR_SIMILARITY = 0.70f;
    private static final float STRONG_VECTOR_SIMILARITY = 0.74f;
    // Related-but-distinct Brain pages peaked at 0.7737; 0.80 reserves duplicate flags for true overlaps.
    static final float SEMANTIC_DUP_THRESHOLD = 0.80f;

    private HybridSearchEngine() {}

    static final class ScoredHit {
        final String sourceType;
        final String sourceId;
        final double score;
        final float vectorSim;
        final String snippet;

        ScoredHit(String sourceType, String sourceId, double score, float vectorSim, String snippet) {
            this.sourceType = sourceType;
            this.sourceId = sourceId;
            this.score = score;
            this.vectorSim = vectorSim;
            this.snippet = snippet;
        }
    }

    /**
     * Scans stored int8 vector chunks for the top matching sources (deduplicated by best chunk per source).
     */
    static List<ScoredHit> searchVectors(
            List<DatabaseHelper.VectorChunkRow> chunks,
            float[] rawQueryVec,
            String sourceTypeFilter,
            int limit,
            float minSimilarity) {
        List<ScoredHit> out = new ArrayList<>();
        if (chunks == null || chunks.isEmpty() || rawQueryVec == null || rawQueryVec.length == 0) {
            return out;
        }
        float[] unitQuery = Int8VectorCodec.prepareQuery(rawQueryVec, Int8VectorCodec.TARGET_DIM);
        if (unitQuery.length == 0) return out;

        Map<String, ScoredHit> bestBySource = new HashMap<>();
        for (DatabaseHelper.VectorChunkRow row : chunks) {
            if (row == null || row.embedding == null) continue;
            if (sourceTypeFilter != null && !sourceTypeFilter.isEmpty() && !sourceTypeFilter.equals(row.sourceType)) {
                continue;
            }
            float sim = Int8VectorCodec.cosineWithBlob(unitQuery, row.embedding);
            if (sim < minSimilarity) continue;
            String key = row.sourceType + ":" + row.sourceId;
            ScoredHit prev = bestBySource.get(key);
            if (prev == null || sim > prev.vectorSim) {
                bestBySource.put(key, new ScoredHit(row.sourceType, row.sourceId, sim, sim, row.snippet));
            }
        }
        out.addAll(bestBySource.values());
        Collections.sort(out, (a, b) -> Float.compare(b.vectorSim, a.vectorSim));
        if (limit > 0 && out.size() > limit) {
            return new ArrayList<>(out.subList(0, limit));
        }
        return out;
    }

    /**
     * Hybrid auto-recall for BrainEngine: combines token-overlap/FTS rankings with 256d int8 vector
     * similarity via RRF, preserving the 2-page / 3,000-char budget and 1.35x solution boost.
     */
    static JSONArray hybridAutoRecall(
            DatabaseHelper dbHelper,
            LocalEmbedder embedder,
            JSONArray fullMemories,
            String userMessage,
            Set<String> alreadyRecalledIds,
            int maxPages,
            int maxTotalChars) throws Exception {
        if (fullMemories == null || fullMemories.length() == 0 || userMessage == null || userMessage.trim().isEmpty()) {
            return new JSONArray();
        }
        if (dbHelper == null || embedder == null || !embedder.isReady()) {
            return BrainEngine.autoRecall(fullMemories, userMessage, alreadyRecalledIds, maxPages, maxTotalChars);
        }
        List<DatabaseHelper.VectorChunkRow> memoryChunks = dbHelper.listVectorChunks("memory");
        if (memoryChunks.isEmpty()) {
            return BrainEngine.autoRecall(fullMemories, userMessage, alreadyRecalledIds, maxPages, maxTotalChars);
        }
        float[] queryVec = embedder.embedQuery(userMessage);
        if (queryVec == null || queryVec.length == 0) {
            return BrainEngine.autoRecall(fullMemories, userMessage, alreadyRecalledIds, maxPages, maxTotalChars);
        }

        return hybridAutoRecallWithVectors(
                fullMemories,
                memoryChunks,
                queryVec,
                userMessage,
                alreadyRecalledIds,
                maxPages,
                maxTotalChars);
    }

    /** Pure, testable RRF auto-recall core (no Android SQLite dependency). */
    static JSONArray hybridAutoRecallWithVectors(
            JSONArray fullMemories,
            List<DatabaseHelper.VectorChunkRow> memoryChunks,
            float[] queryVec,
            String userMessage,
            Set<String> alreadyRecalledIds,
            int maxPages,
            int maxTotalChars) throws Exception {
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < fullMemories.length(); i++) {
            JSONObject m = fullMemories.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            if (id.isEmpty() || m.optBoolean("pinned", false)) continue;
            if (alreadyRecalledIds != null && alreadyRecalledIds.contains(id)) continue;
            byId.put(id, m);
        }
        if (byId.isEmpty()) return new JSONArray();

        // 1. Keyword rank from existing BrainEngine.autoRecall (unlimited chars to collect candidates)
        Set<String> tempRecalled = alreadyRecalledIds == null ? new HashSet<>() : new HashSet<>(alreadyRecalledIds);
        JSONArray kwCandidates = BrainEngine.autoRecall(fullMemories, userMessage, tempRecalled, 10, 100_000);
        Map<String, Double> rrfScores = new HashMap<>();
        for (int i = 0; i < kwCandidates.length(); i++) {
            JSONObject m = kwCandidates.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            if (!byId.containsKey(id)) continue;
            rrfScores.put(id, rrfScores.getOrDefault(id, 0.0) + (1.0 / (RRF_K + i + 1)));
        }

        // 2. Semantic vector rank
        List<ScoredHit> vecHits = searchVectors(memoryChunks, queryVec, "memory", 12, MIN_VECTOR_SIMILARITY);
        Map<String, Float> vecSimById = new HashMap<>();
        for (int i = 0; i < vecHits.size(); i++) {
            ScoredHit h = vecHits.get(i);
            if (!byId.containsKey(h.sourceId)) continue;
            vecSimById.put(h.sourceId, h.vectorSim);
            // Weight semantic rank slightly higher when similarity is strong (>= 0.74)
            double weight = h.vectorSim >= STRONG_VECTOR_SIMILARITY ? 1.25 : 1.0;
            rrfScores.put(h.sourceId, rrfScores.getOrDefault(h.sourceId, 0.0) + (weight / (RRF_K + i + 1)));
        }

        if (rrfScores.isEmpty()) return new JSONArray();

        // 3. Apply Daydesk's 1.35x solution intent boost
        boolean solutionIntent = hasSolutionIntent(userMessage);
        List<Map.Entry<String, Double>> ranked = new ArrayList<>();
        for (Map.Entry<String, Double> entry : rrfScores.entrySet()) {
            JSONObject m = byId.get(entry.getKey());
            double score = entry.getValue();
            if (solutionIntent && m != null && "solution".equals(m.optString("area"))) {
                score *= 1.35;
            }
            ranked.add(new java.util.AbstractMap.SimpleEntry<>(entry.getKey(), score));
        }
        Collections.sort(ranked, (a, b) -> Double.compare(b.getValue(), a.getValue()));

        JSONArray result = new JSONArray();
        int usedChars = 0;
        for (Map.Entry<String, Double> entry : ranked) {
            if (result.length() >= maxPages) break;
            JSONObject orig = byId.get(entry.getKey());
            if (orig == null) continue;
            String content = orig.optString("content", "");
            int remaining = maxTotalChars - usedChars;
            if (remaining <= 160) break;
            JSONObject copy = new JSONObject(orig.toString());
            if (content.length() > remaining) {
                copy.put("content", content.substring(0, remaining) + "\n...[truncated; call memory_read for full page]");
            }
            copy.put("auto_recalled", true);
            if (vecSimById.containsKey(entry.getKey())) {
                copy.put("semantic_score", Math.round(vecSimById.get(entry.getKey()) * 100.0) / 100.0);
            }
            usedChars += copy.optString("content", "").length();
            result.put(copy);
            if (alreadyRecalledIds != null) alreadyRecalledIds.add(entry.getKey());
        }
        return result;
    }

    /**
     * Hybrid write-time duplicate detection: merges Jaccard title/filename matches with
     * semantic similarity matches against indexed Brain vectors.
     */
    static JSONArray hybridFindSimilarPages(
            DatabaseHelper dbHelper,
            LocalEmbedder embedder,
            JSONArray fullMemories,
            String proposedTitle,
            String proposedFilename,
            String proposedContent) throws Exception {
        JSONArray base = BrainEngine.findSimilarPages(fullMemories, proposedTitle, proposedFilename);
        if (dbHelper == null || embedder == null || !embedder.isReady()) return base;
        List<DatabaseHelper.VectorChunkRow> chunks = dbHelper.listVectorChunks("memory");
        if (chunks.isEmpty()) return base;

        String probeText = ((proposedTitle == null ? "" : proposedTitle.trim()) + "\n"
                + (proposedContent == null ? "" : proposedContent.trim())).trim();
        if (probeText.isEmpty()) return base;
        if (probeText.length() > 1200) probeText = probeText.substring(0, 1200);
        float[] probeVec = embedder.embedSimilarity(probeText);
        if (probeVec == null || probeVec.length == 0) return base;

        return mergeSemanticSimilarPages(base, fullMemories, chunks, probeVec);
    }

    static JSONArray mergeSemanticSimilarPages(
            JSONArray baseMatches,
            JSONArray fullMemories,
            List<DatabaseHelper.VectorChunkRow> chunks,
            float[] probeVec) throws Exception {
        Set<String> seenIds = new HashSet<>();
        JSONArray merged = new JSONArray();
        if (baseMatches != null) {
            for (int i = 0; i < baseMatches.length(); i++) {
                JSONObject item = baseMatches.optJSONObject(i);
                if (item != null) {
                    seenIds.add(item.optString("id", ""));
                    merged.put(item);
                }
            }
        }
        Map<String, JSONObject> byId = new HashMap<>();
        if (fullMemories != null) {
            for (int i = 0; i < fullMemories.length(); i++) {
                JSONObject m = fullMemories.optJSONObject(i);
                if (m != null) byId.put(m.optString("id", ""), m);
            }
        }
        List<ScoredHit> hits = searchVectors(chunks, probeVec, "memory", 5, SEMANTIC_DUP_THRESHOLD);
        for (ScoredHit h : hits) {
            if (seenIds.contains(h.sourceId)) continue;
            JSONObject m = byId.get(h.sourceId);
            if (m == null) continue;
            seenIds.add(h.sourceId);
            merged.put(new JSONObject()
                    .put("id", h.sourceId)
                    .put("title", m.optString("title", ""))
                    .put("filename", m.optString("filename", ""))
                    .put("area", m.optString("area", "note"))
                    .put("semantic_similarity", Math.round(h.vectorSim * 100.0) / 100.0));
        }
        return merged;
    }

    /**
     * Enhances BrainEngine.analyzeBrain report with semantic duplicate pairs detected from stored
     * int8 vector chunks (zero model inference needed — compares stored BLOBs directly!).
     */
    static JSONObject enrichBrainHealthWithSemanticDuplicates(
            JSONObject healthReport,
            DatabaseHelper dbHelper,
            JSONArray fullMemories) {
        if (healthReport == null || dbHelper == null || fullMemories == null || fullMemories.length() < 2) {
            return healthReport;
        }
        try {
            List<DatabaseHelper.VectorChunkRow> chunks = dbHelper.listVectorChunks("memory");
            if (chunks.size() < 2) return healthReport;

            // Representative chunk (chunk_index == 0) per memory
            Map<String, byte[]> repBlob = new LinkedHashMap<>();
            for (DatabaseHelper.VectorChunkRow row : chunks) {
                if (row.chunkIndex == 0 || !repBlob.containsKey(row.sourceId)) {
                    repBlob.put(row.sourceId, row.embedding);
                }
            }
            if (repBlob.size() < 2) return healthReport;

            Map<String, JSONObject> byId = new HashMap<>();
            for (int i = 0; i < fullMemories.length(); i++) {
                JSONObject m = fullMemories.optJSONObject(i);
                if (m != null) byId.put(m.optString("id", ""), m);
            }

            JSONArray dupArr = healthReport.optJSONArray("near_duplicates");
            if (dupArr == null) {
                dupArr = new JSONArray();
                healthReport.put("near_duplicates", dupArr);
            }
            Set<String> existingPairs = new HashSet<>();
            for (int i = 0; i < dupArr.length(); i++) {
                JSONObject d = dupArr.optJSONObject(i);
                if (d != null) {
                    String a = d.optString("a_id", "");
                    String b = d.optString("b_id", "");
                    existingPairs.add(a + "|" + b);
                    existingPairs.add(b + "|" + a);
                }
            }

            List<String> ids = new ArrayList<>(repBlob.keySet());
            int added = 0;
            for (int i = 0; i < ids.size() && added < 8; i++) {
                String idA = ids.get(i);
                byte[] blobA = repBlob.get(idA);
                for (int j = i + 1; j < ids.size() && added < 8; j++) {
                    String idB = ids.get(j);
                    if (existingPairs.contains(idA + "|" + idB)) continue;
                    float sim = Int8VectorCodec.cosineBetweenBlobs(blobA, repBlob.get(idB));
                    if (sim >= SEMANTIC_DUP_THRESHOLD) {
                        JSONObject mA = byId.get(idA);
                        JSONObject mB = byId.get(idB);
                        if (mA == null || mB == null) continue;
                        dupArr.put(new JSONObject()
                                .put("a_id", idA)
                                .put("a_title", mA.optString("title", ""))
                                .put("b_id", idB)
                                .put("b_title", mB.optString("title", ""))
                                .put("similarity", Math.round(sim * 100.0) / 100.0)
                                .put("match_type", "semantic"));
                        existingPairs.add(idA + "|" + idB);
                        added++;
                    }
                }
            }
        } catch (Exception ignored) { }
        return healthReport;
    }

    /**
     * Enhances WorkspaceSearch FTS results with semantic vector hits for memories and journal notes.
     */
    static JSONObject hybridSearchWorkspace(
            DatabaseHelper dbHelper,
            LocalEmbedder embedder,
            String rawQuery,
            String scope,
            int limit) throws Exception {
        JSONObject ftsResult = dbHelper.searchWorkspaceFts(rawQuery, scope, limit);
        if (embedder == null || !embedder.isReady() || rawQuery == null || rawQuery.trim().isEmpty()) {
            return ftsResult;
        }
        String normScope = scope == null ? "all" : scope.trim().toLowerCase(Locale.US);
        boolean wantMemories = "all".equals(normScope) || "memory".equals(normScope) || "memories".equals(normScope);
        boolean wantNotes = "all".equals(normScope) || "note".equals(normScope) || "notes".equals(normScope) || "journal".equals(normScope);
        if (!wantMemories && !wantNotes) return ftsResult;

        List<DatabaseHelper.VectorChunkRow> chunks = dbHelper.listVectorChunks(null);
        if (chunks.isEmpty()) return ftsResult;
        float[] qVec = embedder.embedQuery(rawQuery);
        if (qVec == null || qVec.length == 0) return ftsResult;


        if (wantMemories) {
            List<ScoredHit> memHits = searchVectors(chunks, qVec, "memory", Math.max(5, limit), MIN_VECTOR_SIMILARITY);
            mergeHybridMemories(dbHelper, ftsResult, memHits, limit);
        }
        if (wantNotes) {
            List<ScoredHit> journalHits = searchVectors(chunks, qVec, "journal", Math.max(5, limit), MIN_VECTOR_SIMILARITY);
            mergeHybridJournal(dbHelper, ftsResult, journalHits, limit);
        }
        ftsResult.put("hybrid", true);
        return ftsResult;
    }

    private static void mergeHybridMemories(
            DatabaseHelper dbHelper,
            JSONObject ftsResult,
            List<ScoredHit> vecHits,
            int limit) throws Exception {
        if (vecHits.isEmpty()) return;
        JSONArray existing = ftsResult.optJSONArray("memories");
        if (existing == null) existing = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject obj = existing.optJSONObject(i);
            if (obj != null) seen.add(obj.optString("id", ""));
        }
        for (ScoredHit h : vecHits) {
            if (existing.length() >= Math.max(1, limit)) break;
            if (seen.contains(h.sourceId)) continue;
            try {
                JSONObject full = dbHelper.getMemory(h.sourceId);
                full.put("semantic_score", Math.round(h.vectorSim * 100.0) / 100.0);
                if (!h.snippet.isEmpty()) full.put("matched_snippet", h.snippet);
                existing.put(full);
                seen.add(h.sourceId);
            } catch (Exception ignored) { }
        }
        ftsResult.put("memories", existing);
    }

    private static void mergeHybridJournal(
            DatabaseHelper dbHelper,
            JSONObject ftsResult,
            List<ScoredHit> vecHits,
            int limit) throws Exception {
        if (vecHits.isEmpty()) return;
        JSONArray existing = ftsResult.optJSONArray("notes");
        if (existing == null) existing = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject obj = existing.optJSONObject(i);
            if (obj != null) seen.add(obj.optString("id", ""));
        }
        JSONArray allJournals = dbHelper.listAllJournalEntriesForIndexing();
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < allJournals.length(); i++) {
            JSONObject j = allJournals.optJSONObject(i);
            if (j != null) byId.put(j.optString("id", ""), j);
        }
        for (ScoredHit h : vecHits) {
            if (existing.length() >= Math.max(1, limit)) break;
            if (seen.contains(h.sourceId)) continue;
            JSONObject j = byId.get(h.sourceId);
            if (j == null) continue;
            JSONObject copy = new JSONObject(j.toString());
            copy.put("semantic_score", Math.round(h.vectorSim * 100.0) / 100.0);
            existing.put(copy);
            seen.add(h.sourceId);
        }
        ftsResult.put("notes", existing);
    }

    private static boolean hasSolutionIntent(String userMessage) {
        if (userMessage == null) return false;
        String lower = userMessage.toLowerCase(Locale.US);
        return lower.contains("fix") || lower.contains("error") || lower.contains("bug")
                || lower.contains("solve") || lower.contains("issue") || lower.contains("problem")
                || lower.contains("how") || lower.contains("crash") || lower.contains("fail")
                || lower.contains("drain") || lower.contains("broken");
    }
}
