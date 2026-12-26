package dev.satya.secondbrain;

import org.junit.Test;

import static org.junit.Assert.*;

public class VoicePipelineTest {

    @Test
    public void rmsSilenceTrimmerStripsLeadingAndTrailingSilence() {
        int sr = VoiceCaptureEngine.SAMPLE_RATE; // 16000
        short[] pcm = new short[sr * 3]; // 3 seconds: 1s silence, 1s tone, 1s silence
        for (int i = sr; i < sr * 2; i++) {
            pcm[i] = (short) (Math.sin(2.0 * Math.PI * 440.0 * i / sr) * 12000.0);
        }
        short[] trimmed = VoiceCaptureEngine.trimSilenceRms(pcm);
        assertTrue("Trimmed clip should keep speech (~1.5s with padding)", trimmed.length >= sr && trimmed.length <= (int) (sr * 1.7));
    }

    @Test
    public void rmsSilenceTrimmerReturnsEmptyForPureSilence() {
        short[] silence = new short[VoiceCaptureEngine.SAMPLE_RATE];
        assertEquals(0, VoiceCaptureEngine.trimSilenceRms(silence).length);
    }

    @Test
    public void wavHeaderHasValidRiffWaveSignature() {
        byte[] hdr = VoiceCaptureEngine.buildWavHeader(3200, 16000, 1, 16);
        assertEquals(44, hdr.length);
        assertEquals('R', (char) hdr[0]);
        assertEquals('I', (char) hdr[1]);
        assertEquals('F', (char) hdr[2]);
        assertEquals('F', (char) hdr[3]);
        assertEquals('W', (char) hdr[8]);
        assertEquals('A', (char) hdr[9]);
        assertEquals('V', (char) hdr[10]);
        assertEquals('E', (char) hdr[11]);
    }

    @Test
    public void groqResponseParserExtractsTextAndErrors() throws Exception {
        assertEquals("Kal subah 9 baje meeting hai.",
                GroqVoiceTranscriber.parseWhisperResponse("{\"text\":\"  Kal subah 9 baje meeting hai. \"}"));
        assertTrue(GroqVoiceTranscriber.extractGroqError("{\"error\":{\"message\":\"Invalid API Key\"}}", 401)
                .contains("Invalid API Key"));
    }

    @Test
    public void sherpaModelCatalogIncludesRecommendedMultilingualAndFastModels() {
        assertEquals(4, SherpaVoiceManager.MODEL_CATALOG.size());
        assertNotNull(SherpaVoiceManager.findSpec("whisper-small"));
        assertTrue(SherpaVoiceManager.findSpec("whisper-small").recommended);
        assertNotNull(SherpaVoiceManager.findSpec("moonshine-tiny-en"));
        assertNotNull(SherpaVoiceManager.findSpec("parakeet-tdt-0.6b"));
    }
}
