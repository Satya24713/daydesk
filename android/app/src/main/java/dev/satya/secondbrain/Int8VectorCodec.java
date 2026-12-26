package dev.satya.secondbrain;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Compact 256-dim Matryoshka (MRL) int8 vector codec for on-device EmbeddingGemma 2 retrieval.
 *
 * Wire format (260 bytes for 256 dims):
 *   - bytes [0..3]: little-endian IEEE-754 float maxAbs (quantization scale = maxAbs / 127.0f)
 *   - bytes [4..4+dim-1]: signed int8 values in [-127, 127] representing the L2-normalized vector
 *
 * Cosine similarity between two encoded unit vectors reduces to a single integer dot-product loop
 * multiplied by their stored scales, allowing 10,000+ chunks to scan in < 10 ms on ARM64.
 */
final class Int8VectorCodec {
    static final int TARGET_DIM = 256;
    private static final int HEADER_BYTES = 4;

    private Int8VectorCodec() {}

    /**
     * Truncates a full (e.g. 768-dim) or 256-dim embedding to {@code targetDim}, L2-normalizes it,
     * and encodes it as [4-byte maxAbs float][targetDim signed int8 bytes].
     */
    static byte[] encode(float[] raw, int targetDim) {
        if (raw == null || raw.length == 0 || targetDim <= 0) return new byte[0];
        int dim = Math.min(raw.length, targetDim);

        double normSq = 0.0;
        for (int i = 0; i < dim; i++) {
            float v = raw[i];
            if (!Float.isFinite(v)) v = 0f;
            normSq += (double) v * (double) v;
        }
        float invNorm = normSq > 1e-12 ? (float) (1.0 / Math.sqrt(normSq)) : 0f;

        float maxAbs = 0f;
        float[] unit = new float[dim];
        for (int i = 0; i < dim; i++) {
            float v = Float.isFinite(raw[i]) ? raw[i] * invNorm : 0f;
            unit[i] = v;
            float a = Math.abs(v);
            if (a > maxAbs) maxAbs = a;
        }

        byte[] out = new byte[HEADER_BYTES + dim];
        ByteBuffer.wrap(out, 0, HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).putFloat(maxAbs);
        if (maxAbs > 1e-12f) {
            float scale = 127.0f / maxAbs;
            for (int i = 0; i < dim; i++) {
                int q = Math.round(unit[i] * scale);
                if (q > 127) q = 127;
                else if (q < -127) q = -127;
                out[HEADER_BYTES + i] = (byte) q;
            }
        }
        return out;
    }

    static byte[] encode(float[] raw) {
        return encode(raw, TARGET_DIM);
    }

    /**
     * Truncates and L2-normalizes a query vector into float[] for fast repeated scoring against
     * stored int8 BLOBs.
     */
    static float[] prepareQuery(float[] raw, int targetDim) {
        if (raw == null || raw.length == 0 || targetDim <= 0) return new float[0];
        int dim = Math.min(raw.length, targetDim);
        double normSq = 0.0;
        for (int i = 0; i < dim; i++) {
            float v = Float.isFinite(raw[i]) ? raw[i] : 0f;
            normSq += (double) v * (double) v;
        }
        float invNorm = normSq > 1e-12 ? (float) (1.0 / Math.sqrt(normSq)) : 0f;
        float[] unit = new float[dim];
        for (int i = 0; i < dim; i++) {
            unit[i] = Float.isFinite(raw[i]) ? raw[i] * invNorm : 0f;
        }
        return unit;
    }

    static float[] prepareQuery(float[] raw) {
        return prepareQuery(raw, TARGET_DIM);
    }

    /**
     * Computes cosine similarity between a pre-normalized float[] query vector and a stored int8 BLOB.
     */
    static float cosineWithBlob(float[] unitQuery, byte[] blob) {
        if (unitQuery == null || blob == null || blob.length <= HEADER_BYTES) return 0f;
        int dim = Math.min(unitQuery.length, blob.length - HEADER_BYTES);
        if (dim <= 0) return 0f;
        float maxAbs = ByteBuffer.wrap(blob, 0, HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).getFloat();
        if (!Float.isFinite(maxAbs) || maxAbs <= 1e-12f) return 0f;
        float dequantScale = maxAbs / 127.0f;
        float dot = 0f;
        for (int i = 0; i < dim; i++) {
            dot += unitQuery[i] * (blob[HEADER_BYTES + i] * dequantScale);
        }
        if (dot > 1f) return 1f;
        if (dot < -1f) return -1f;
        return dot;
    }

    /**
     * Computes cosine similarity directly between two encoded int8 BLOBs.
     */
    static float cosineBetweenBlobs(byte[] a, byte[] b) {
        if (a == null || b == null || a.length <= HEADER_BYTES || b.length <= HEADER_BYTES) return 0f;
        int dim = Math.min(a.length, b.length) - HEADER_BYTES;
        if (dim <= 0) return 0f;
        float maxA = ByteBuffer.wrap(a, 0, HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).getFloat();
        float maxB = ByteBuffer.wrap(b, 0, HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).getFloat();
        if (!Float.isFinite(maxA) || !Float.isFinite(maxB) || maxA <= 1e-12f || maxB <= 1e-12f) return 0f;
        long dot = 0L;
        for (int i = 0; i < dim; i++) {
            dot += (long) a[HEADER_BYTES + i] * (long) b[HEADER_BYTES + i];
        }
        float sim = (float) (dot * ((double) maxA / 127.0) * ((double) maxB / 127.0));
        if (sim > 1f) return 1f;
        if (sim < -1f) return -1f;
        return sim;
    }

    static int dimOf(byte[] blob) {
        if (blob == null || blob.length <= HEADER_BYTES) return 0;
        return blob.length - HEADER_BYTES;
    }
}
