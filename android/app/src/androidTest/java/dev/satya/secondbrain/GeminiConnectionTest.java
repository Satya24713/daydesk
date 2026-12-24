package dev.satya.secondbrain;

import android.content.Context;
import android.content.SharedPreferences;
import android.test.InstrumentationTestCase;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Explicit live diagnostic: synthetic context only; key stays on-device and goes only to Google.
 * Does not read, save, apply, or delete workspace records. Run this class explicitly. */
@SuppressWarnings("deprecation")
public class GeminiConnectionTest extends InstrumentationTestCase {
    public void testLiveReplyAndToolProposalWithSavedKey() throws Exception {
        checkTaskReply(false);
    }

    public void testLongMultiTaskReplyWithSyntheticMemoryContext() throws Exception {
        checkTaskReply(true);
    }

    public void testConsumeEventTreatsJsonNullFinishReasonAsIncomplete() throws Exception {
        StringBuilder raw = new StringBuilder();
        StringBuilder streamed = new StringBuilder();
        AndroidBridge.ChunkListener listener = new AndroidBridge.ChunkListener() {
            public void accept(String text) { streamed.append(text); }
        };
        String intermediateChunk = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hello \"}]},\"finishReason\":null}]}";
        String finalChunk = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"world\"}]},\"finishReason\":\"STOP\"}]}";

        String firstFinish = AndroidBridge.consumeEvent(intermediateChunk, raw, listener);
        assertEquals("JSON null finishReason must not coerce to literal 'null'", "", firstFinish);

        String secondFinish = AndroidBridge.consumeEvent(finalChunk, raw, listener);
        assertEquals("STOP", secondFinish);
        assertEquals("Hello world", raw.toString());
        assertEquals("Hello world", streamed.toString());
    }

    private static String loadSavedGeminiKey(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("second_brain_prefs", Context.MODE_PRIVATE);
        String encrypted = prefs.getString("gemini_api_key_enc", "");
        if (encrypted != null && !encrypted.isEmpty()) {
            int dot = encrypted.indexOf('.');
            if (dot > 0 && dot < encrypted.length() - 1) {
                byte[] iv = Base64.decode(encrypted.substring(0, dot), Base64.NO_WRAP);
                byte[] ciphertext = Base64.decode(encrypted.substring(dot + 1), Base64.NO_WRAP);
                KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                keyStore.load(null);
                if (keyStore.containsAlias("second_brain_gemini_key_v1")) {
                    Key secretKey = keyStore.getKey("second_brain_gemini_key_v1", null);
                    if (secretKey instanceof SecretKey) {
                        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                        cipher.init(Cipher.DECRYPT_MODE, (SecretKey) secretKey, new GCMParameterSpec(128, iv));
                        String decrypted = new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8).trim();
                        if (!decrypted.isEmpty()) return decrypted;
                    }
                }
            }
        }
        String legacy = prefs.getString("gemini_api_key", "");
        return legacy == null ? "" : legacy.trim();
    }

    private void checkTaskReply(boolean multiple) throws Exception {
        Context context = getInstrumentation().getTargetContext();
        String key = loadSavedGeminiKey(context);
        assertFalse("No saved key is available for the live diagnostic", key.isEmpty());
        // The helper remains unopened: callGeminiAssistant never accesses it.
        AndroidBridge bridge = new AndroidBridge(context, new DatabaseHelper(context), null);
        try {
            JSONObject fixture = new JSONObject().put("now", "2026-09-27T10:00:00Z")
                .put("message_sent_at", "2026-09-27T10:00:00Z").put("timezone", "Asia/Kolkata")
                .put("tasks", new JSONArray()).put("history", new JSONArray()).put("memoryCatalog", new JSONArray());
            String prompt = "Create exactly one undated task called Buy apples. No other actions or memory recalls.";
            if (multiple) {
                JSONArray tasks = fixture.getJSONArray("tasks");
                for (int i = 0; i < 100; i++) tasks.put(new JSONObject().put("id", "fixture-" + i)
                    .put("title", "Existing synthetic task " + i).put("done", false).put("notes", "Synthetic test context, unrelated to new tasks."));
                fixture.getJSONArray("memoryCatalog").put(new JSONObject().put("id", "synthetic-memory").put("filename", "fixture.md").put("title", "Test preferences").put("summary", "Synthetic test memory only."));
                fixture.put("recall_complete", true);
                StringBuilder request = new StringBuilder("Create exactly these twelve separate undated tasks. Preserve every title exactly. No journal, memory, tracker or profile actions. Do not merge tasks. Reply briefly.\n");
                for (int i = 1; i <= 12; i++) request.append(i).append(". Title: Batch task ").append(i)
                    .append(". Notes: Review the example project materials, collect the required documents, check the details, and prepare a short summary for the next planning session. This is an independent task; keep its notes and do not combine it with other items. Priority normal. No due date.\n");
                prompt = request.toString();
            }
            StringBuilder streamed = new StringBuilder();
            int[] progress = {0};
            AndroidBridge.ChunkListener listener = new AndroidBridge.ChunkListener() {
                public void accept(String text) { streamed.append(text); }
                public void progress() { progress[0]++; }
            };
            JSONObject result = bridge.callGeminiAssistant(key, prompt, fixture,
                multiple ? AndroidBridge.bufferedListener(listener) : listener);
            assertTrue("Stream progress was lost", progress[0] > 0);
            if (!multiple) assertTrue("Reply did not stream", streamed.length() > 0);
            assertFalse("Reply is empty", result.getString("reply").isEmpty());
            JSONArray actions = result.getJSONArray("actions");
            assertEquals(multiple ? 12 : 1, actions.length());
            for (int i = 0; i < actions.length(); i++) {
                assertEquals("task", actions.getJSONObject(i).getString("type"));
                assertEquals(multiple ? "Batch task " + (i + 1) : "Buy apples", actions.getJSONObject(i).getString("title"));
            }
        } finally { bridge.close(); }
    }
}
