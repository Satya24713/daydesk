package dev.satya.secondbrain;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.KeyStore;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class KeystoreHelper {
    static final String PREF_GEMINI_KEY = "gemini_api_key";
    static final String PREF_GEMINI_KEY_ENC = "gemini_api_key_enc";
    static final String PREF_AI_KEY_ENC = "ai_api_key_enc";
    static final String PREF_AI_BASE_URL = "ai_base_url";
    static final String PREF_GROQ_KEY_ENC = "groq_api_key_enc";
    static final String DEFAULT_AI_BASE_URL = "";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "second_brain_gemini_key_v1";
    private static final String AES_GCM_NOPADDING = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;
    static final Object KEY_LOCK = new Object();

    private KeystoreHelper() { }

    static SecretKey getOrCreateSecretKey(boolean createIfMissing) throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            Key existing = keyStore.getKey(KEY_ALIAS, null);
            if (existing instanceof SecretKey) {
                return (SecretKey) existing;
            }
        }
        if (!createIfMissing) return null;
        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    static String encryptKey(String plaintext) throws Exception {
        SecretKey secretKey = getOrCreateSecretKey(true);
        Cipher cipher = Cipher.getInstance(AES_GCM_NOPADDING);
        cipher.init(Cipher.ENCRYPT_MODE, secretKey);
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP)
                + "."
                + Base64.encodeToString(ciphertext, Base64.NO_WRAP);
    }

    static String decryptKey(String encoded) throws Exception {
        if (encoded == null) return null;
        int dot = encoded.indexOf('.');
        if (dot <= 0 || dot >= encoded.length() - 1) {
            throw new IllegalStateException("Malformed encrypted key");
        }
        byte[] iv = Base64.decode(encoded.substring(0, dot), Base64.NO_WRAP);
        byte[] ciphertext = Base64.decode(encoded.substring(dot + 1), Base64.NO_WRAP);
        SecretKey secretKey = getOrCreateSecretKey(false);
        if (secretKey == null) {
            throw new IllegalStateException("Missing Keystore key");
        }
        Cipher cipher = Cipher.getInstance(AES_GCM_NOPADDING);
        cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] plaintext = cipher.doFinal(ciphertext);
        return new String(plaintext, StandardCharsets.UTF_8);
    }

    static String getGeminiKey(SharedPreferences prefs) {
        synchronized (KEY_LOCK) {
            String encrypted = prefs.getString(PREF_GEMINI_KEY_ENC, null);
            if (encrypted != null && !encrypted.isEmpty()) {
                try {
                    String decrypted = decryptKey(encrypted);
                    return decrypted != null && !decrypted.trim().isEmpty() ? decrypted : null;
                } catch (Exception ignored) {
                    return null;
                }
            }
            String legacy = prefs.getString(PREF_GEMINI_KEY, null);
            if (legacy == null || legacy.trim().isEmpty()) {
                return null;
            }
            String trimmed = legacy.trim();
            try {
                String newlyEncrypted = encryptKey(trimmed);
                prefs.edit()
                        .putString(PREF_GEMINI_KEY_ENC, newlyEncrypted)
                        .remove(PREF_GEMINI_KEY)
                        .apply();
            } catch (Exception ignored) {
                // Keep the legacy value intact if Keystore encryption is unavailable here.
            }
            return trimmed;
        }
    }

    static boolean isValidGeminiKey(String key) {
        return key != null
                && key.length() >= 20
                && key.length() <= 256
                && key.matches("^[\\x21-\\x7E]{20,256}$");
    }

    static String getGroqKey(SharedPreferences prefs) {
        synchronized (KEY_LOCK) {
            String encrypted = prefs.getString(PREF_GROQ_KEY_ENC, null);
            if (encrypted != null && !encrypted.isEmpty()) {
                try {
                    String decrypted = decryptKey(encrypted);
                    return decrypted != null && !decrypted.trim().isEmpty() ? decrypted.trim() : null;
                } catch (Exception ignored) {
                    return null;
                }
            }
            return null;
        }
    }

    static boolean isValidGroqKey(String key) {
        return key != null
                && key.length() >= 16
                && key.length() <= 256
                && key.matches("^[\\x21-\\x7E]{16,256}$");
    }

    static String getAiKey(SharedPreferences prefs) {
        synchronized (KEY_LOCK) {
            String encrypted = prefs.getString(PREF_AI_KEY_ENC, null);
            if (encrypted != null && !encrypted.isEmpty()) {
                try {
                    String decrypted = decryptKey(encrypted);
                    return decrypted != null && !decrypted.trim().isEmpty() ? decrypted : null;
                } catch (Exception ignored) {
                    return null;
                }
            }
            return null;
        }
    }

    static String getAiBaseUrl(SharedPreferences prefs) {
        String stored = prefs.getString(PREF_AI_BASE_URL, DEFAULT_AI_BASE_URL);
        String normalized = normalizeBaseUrl(stored);
        return normalized != null ? normalized : DEFAULT_AI_BASE_URL;
    }

    static String normalizeBaseUrl(String raw) {
        return normalizeBaseUrl(raw, BuildConfig.DEBUG);
    }

    static String normalizeBaseUrl(String raw, boolean allowDebugLocalhost) {
        if (raw == null) return null;
        String url = stripTrailingSlashes(raw.trim());
        if (url.endsWith("/chat/completions")) {
            url = stripTrailingSlashes(url.substring(0, url.length() - "/chat/completions".length()));
        } else if (url.endsWith("/models")) {
            url = stripTrailingSlashes(url.substring(0, url.length() - "/models".length()));
        }
        if (url.isEmpty() || url.length() > 300) return null;
        if (url.matches("^https://\\S+$")) {
            return isAllowedExternalBaseUrl(url) ? url : null;
        }
        if (allowDebugLocalhost && isDebugLocalhostHttpUrl(url)) {
            return url;
        }
        return null;
    }

    static boolean isDebugLocalhostHttpUrl(String url) {
        if (!url.matches("^http://\\S+$")) return false;
        try {
            java.net.URI uri = new java.net.URI(url);
            if (!"http".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getRawUserInfo() != null) return false;
            String host = uri.getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.US);
            if (!"127.0.0.1".equals(lower) && !"localhost".equals(lower)) return false;
            int port = uri.getPort();
            return port >= 1 && port <= 65535;
        } catch (Exception ignored) {
            return false;
        }
    }

    static String stripTrailingSlashes(String value) {
        String out = value;
        while (out.endsWith("/")) out = out.substring(0, out.length() - 1);
        return out;
    }

    static boolean isAllowedExternalBaseUrl(String url) {
        try {
            String host = new java.net.URI(url).getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String lower = host.toLowerCase(Locale.US);
            String unbracketed = (lower.startsWith("[") && lower.endsWith("]"))
                    ? lower.substring(1, lower.length() - 1)
                    : lower;
            return !"localhost".equals(unbracketed)
                    && !"0.0.0.0".equals(unbracketed)
                    && !unbracketed.startsWith("127.")
                    && !"::1".equals(unbracketed)
                    && !"0:0:0:0:0:0:0:1".equals(unbracketed)
                    && !unbracketed.startsWith("169.254.");
        } catch (Exception ignored) {
            return false;
        }
    }

    static boolean isValidApiKey(String key) {
        return key != null
                && key.length() >= 8
                && key.length() <= 512
                && key.matches("^[\\x21-\\x7E]{8,512}$");
    }
}
