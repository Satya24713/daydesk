package dev.satya.secondbrain;

import java.io.File;

/** Unified speech-to-text contract shared by Groq online Whisper and sherpa-onnx offline models. */
interface VoiceTranscriber {
    String transcribe(short[] pcm16k, File encodedAudioOrNull) throws Exception;
}
