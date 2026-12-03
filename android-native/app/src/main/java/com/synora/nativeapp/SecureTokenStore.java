package com.synora.nativeapp;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Stores the user's SYNORA API token encrypted with an Android Keystore AES key.
 * The token is never bundled into the APK or written to source code.
 */
final class SecureTokenStore {
    private static final String KEY_ALIAS = "synora_native_api_token_v1";
    private static final String PREFS = "synora_secure_preferences";
    private static final String TOKEN_CIPHER = "token_ciphertext";
    private static final String TOKEN_IV = "token_iv";

    private SecureTokenStore() { }

    static void save(Context context, String token) throws Exception {
        SecretKey key = getOrCreateKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] encrypted = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
            .putString(TOKEN_CIPHER, android.util.Base64.encodeToString(encrypted, android.util.Base64.NO_WRAP))
            .putString(TOKEN_IV, android.util.Base64.encodeToString(cipher.getIV(), android.util.Base64.NO_WRAP))
            .apply();
        Arrays.fill(encrypted, (byte) 0);
    }

    static String read(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String encodedCipher = prefs.getString(TOKEN_CIPHER, null);
        String encodedIv = prefs.getString(TOKEN_IV, null);
        if (encodedCipher == null || encodedIv == null) return null;
        byte[] encrypted = android.util.Base64.decode(encodedCipher, android.util.Base64.NO_WRAP);
        byte[] iv = android.util.Base64.decode(encodedIv, android.util.Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        byte[] clear = cipher.doFinal(encrypted);
        String token = new String(clear, StandardCharsets.UTF_8);
        Arrays.fill(clear, (byte) 0);
        Arrays.fill(encrypted, (byte) 0);
        return token;
    }

    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) { }
    }

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) {
            return (SecretKey) store.getKey(KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }
}
