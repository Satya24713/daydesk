package dev.satya.secondbrain;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.os.SystemClock;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Pure-Java 16 kHz mono PCM microphone capture engine with real-time RMS metering,
 * silence trimming (Silero VAD when available, RMS fallback otherwise), and M4A/WAV encoding.
 */
final class VoiceCaptureEngine {
    static final int SAMPLE_RATE = 16_000;
    private static final int MAX_RECORD_SECONDS = 180;
    private static final int MAX_SAMPLES = SAMPLE_RATE * MAX_RECORD_SECONDS;
    private static final int RMS_FRAME_SAMPLES = 320; // 20 ms at 16 kHz
    private static final float SILENCE_RMS_THRESHOLD = 0.014f;
    private static final int PAD_SAMPLES = SAMPLE_RATE / 4; // 250 ms safety margin

    interface RmsListener {
        void onRms(float normalizedLevel);
    }

    private final AtomicBoolean recording = new AtomicBoolean(false);
    private Thread captureThread;
    private ByteArrayOutputStream pcmBuffer;
    private final Object bufferLock = new Object();

    boolean isRecording() {
        return recording.get();
    }

    @SuppressLint("MissingPermission")
    void start(RmsListener rmsListener, Runnable onReady, java.util.function.Consumer<String> onError) {
        if (!recording.compareAndSet(false, true)) return;
        synchronized (bufferLock) {
            pcmBuffer = new ByteArrayOutputStream(SAMPLE_RATE * 2 * 10);
        }
        captureThread = new Thread(() -> {
            AudioRecord recorder = null;
            try {
                int minBuf = AudioRecord.getMinBufferSize(
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT);
                int bufferSize = Math.max(minBuf * 2, SAMPLE_RATE / 2);
                recorder = new AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufferSize);
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    throw new IllegalStateException("Microphone could not be initialized.");
                }
                recorder.startRecording();
                if (onReady != null) onReady.run();

                short[] frame = new short[1024];
                byte[] byteFrame = new byte[frame.length * 2];
                long lastRmsEmit = 0L;
                int totalSamples = 0;

                while (recording.get() && totalSamples < MAX_SAMPLES) {
                    int read = recorder.read(frame, 0, frame.length);
                    if (read <= 0) continue;

                    int allowed = Math.min(read, MAX_SAMPLES - totalSamples);
                    long sumSq = 0L;
                    for (int i = 0; i < allowed; i++) {
                        short s = frame[i];
                        sumSq += (long) s * (long) s;
                        byteFrame[i * 2] = (byte) (s & 0xFF);
                        byteFrame[i * 2 + 1] = (byte) ((s >> 8) & 0xFF);
                    }
                    synchronized (bufferLock) {
                        if (pcmBuffer != null) {
                            pcmBuffer.write(byteFrame, 0, allowed * 2);
                        }
                    }
                    totalSamples += allowed;

                    long now = SystemClock.elapsedRealtime();
                    if (rmsListener != null && now - lastRmsEmit >= 60L) {
                        lastRmsEmit = now;
                        double rms = Math.sqrt((double) sumSq / Math.max(1, allowed)) / 32768.0;
                        float level = (float) Math.max(0.0, Math.min(1.0, rms * 5.2));
                        rmsListener.onRms(level);
                    }
                }
            } catch (Throwable t) {
                recording.set(false);
                if (onError != null) {
                    String msg = t.getMessage();
                    onError.accept(msg == null || msg.trim().isEmpty() ? "Audio recording error." : msg);
                }
            } finally {
                if (recorder != null) {
                    try {
                        if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                            recorder.stop();
                        }
                    } catch (Exception ignored) { }
                    try { recorder.release(); } catch (Exception ignored) { }
                }
            }
        }, "daydesk-voice-capture");
        captureThread.start();
    }

    /** Stops recording and returns captured 16 kHz mono PCM samples. */
    short[] stopAndCollectPcm() {
        recording.set(false);
        Thread t = captureThread;
        captureThread = null;
        if (t != null) {
            try { t.join(1200L); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        }
        byte[] rawBytes;
        synchronized (bufferLock) {
            rawBytes = pcmBuffer != null ? pcmBuffer.toByteArray() : new byte[0];
            pcmBuffer = null;
        }
        int sampleCount = rawBytes.length / 2;
        short[] pcm = new short[sampleCount];
        ByteBuffer.wrap(rawBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
        return pcm;
    }

    /** Discards any active recording immediately. */
    void cancel() {
        recording.set(false);
        Thread t = captureThread;
        captureThread = null;
        if (t != null) {
            try { t.join(500L); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
        }
        synchronized (bufferLock) {
            pcmBuffer = null;
        }
    }

    /**
     * Lightweight RMS leading/trailing silence trimmer (fallback when Silero VAD is not downloaded).
     * Returns an empty array if the entire recording was silence.
     */
    static short[] trimSilenceRms(short[] pcm) {
        if (pcm == null || pcm.length < RMS_FRAME_SAMPLES) return new short[0];
        int firstSpeech = -1;
        int lastSpeech = -1;
        for (int pos = 0; pos + RMS_FRAME_SAMPLES <= pcm.length; pos += RMS_FRAME_SAMPLES) {
            long sumSq = 0L;
            for (int i = 0; i < RMS_FRAME_SAMPLES; i++) {
                short s = pcm[pos + i];
                sumSq += (long) s * (long) s;
            }
            float rms = (float) (Math.sqrt((double) sumSq / RMS_FRAME_SAMPLES) / 32768.0);
            if (rms >= SILENCE_RMS_THRESHOLD) {
                if (firstSpeech < 0) firstSpeech = pos;
                lastSpeech = pos + RMS_FRAME_SAMPLES;
            }
        }
        if (firstSpeech < 0 || lastSpeech <= firstSpeech) {
            return new short[0];
        }
        int start = Math.max(0, firstSpeech - PAD_SAMPLES);
        int end = Math.min(pcm.length, lastSpeech + PAD_SAMPLES);
        int len = end - start;
        short[] trimmed = new short[len];
        System.arraycopy(pcm, start, trimmed, 0, len);
        return trimmed;
    }

    /** Encodes 16 kHz mono PCM to compact .m4a (AAC-LC), falling back to .wav if MediaCodec fails. */
    static File encodeForUpload(Context context, short[] pcm16k) throws Exception {
        File cacheDir = context.getCacheDir();
        File m4aFile = new File(cacheDir, "voice_" + System.currentTimeMillis() + ".m4a");
        try {
            encodePcmToM4a(pcm16k, m4aFile);
            if (m4aFile.isFile() && m4aFile.length() > 256) {
                return m4aFile;
            }
        } catch (Throwable ignored) {
            if (m4aFile.exists()) m4aFile.delete();
        }
        File wavFile = new File(cacheDir, "voice_" + System.currentTimeMillis() + ".wav");
        writeWavFile(pcm16k, wavFile);
        return wavFile;
    }

    private static void encodePcmToM4a(short[] pcm, File outFile) throws Exception {
        MediaFormat format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1);
        format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        format.setInteger(MediaFormat.KEY_BIT_RATE, 32_000);
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16_384);

        MediaCodec codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        MediaMuxer muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        boolean muxerStarted = false;
        int trackIndex = -1;
        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();

            byte[] pcmBytes = new byte[pcm.length * 2];
            ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(pcm);

            int inputOffset = 0;
            boolean inputDone = false;
            boolean outputDone = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

            while (!outputDone) {
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(10_000L);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        if (inBuf != null) {
                            inBuf.clear();
                            int remaining = pcmBytes.length - inputOffset;
                            if (remaining <= 0) {
                                codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                inputDone = true;
                            } else {
                                int chunk = Math.min(inBuf.capacity(), remaining);
                                inBuf.put(pcmBytes, inputOffset, chunk);
                                long ptsUs = ((long) (inputOffset / 2) * 1_000_000L) / SAMPLE_RATE;
                                inputOffset += chunk;
                                codec.queueInputBuffer(inIdx, 0, chunk, ptsUs, 0);
                            }
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(info, 10_000L);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    trackIndex = muxer.addTrack(codec.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                } else if (outIdx >= 0) {
                    ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        info.size = 0;
                    }
                    if (info.size > 0 && muxerStarted && outBuf != null) {
                        outBuf.position(info.offset);
                        outBuf.limit(info.offset + info.size);
                        muxer.writeSampleData(trackIndex, outBuf, info);
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true;
                    }
                }
            }
        } finally {
            try { codec.stop(); } catch (Exception ignored) { }
            try { codec.release(); } catch (Exception ignored) { }
            if (muxerStarted) {
                try { muxer.stop(); } catch (Exception ignored) { }
            }
            try { muxer.release(); } catch (Exception ignored) { }
        }
    }

    static void writeWavFile(short[] pcm, File outFile) throws Exception {
        int dataSize = pcm.length * 2;
        byte[] header = buildWavHeader(dataSize, SAMPLE_RATE, 1, 16);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(header);
            byte[] data = new byte[dataSize];
            ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(pcm);
            fos.write(data);
        }
    }

    static byte[] buildWavHeader(int pcmDataBytes, int sampleRate, int channels, int bitsPerSample) {
        int byteRate = sampleRate * channels * (bitsPerSample / 8);
        int blockAlign = channels * (bitsPerSample / 8);
        ByteBuffer buf = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        buf.put((byte) 'R').put((byte) 'I').put((byte) 'F').put((byte) 'F');
        buf.putInt(36 + pcmDataBytes);
        buf.put((byte) 'W').put((byte) 'A').put((byte) 'V').put((byte) 'E');
        buf.put((byte) 'f').put((byte) 'm').put((byte) 't').put((byte) ' ');
        buf.putInt(16);
        buf.putShort((short) 1); // PCM
        buf.putShort((short) channels);
        buf.putInt(sampleRate);
        buf.putInt(byteRate);
        buf.putShort((short) blockAlign);
        buf.putShort((short) bitsPerSample);
        buf.put((byte) 'd').put((byte) 'a').put((byte) 't').put((byte) 'a');
        buf.putInt(pcmDataBytes);
        return buf.array();
    }
}
