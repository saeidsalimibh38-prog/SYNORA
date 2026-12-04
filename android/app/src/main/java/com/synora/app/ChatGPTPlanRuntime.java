package com.synora.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.RSAPublicKeySpec;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import java.net.URL;

/**
 * Device-local Sign in with ChatGPT runtime for the SYNORA Android client.
 * OAuth credentials never leave this Android application.
 */
public final class ChatGPTPlanRuntime {
    public interface Callback {
        void onSuccess(String value);
        void onError(String message);
    }

    private static final String AUTH_BASE = "https://auth.openai.com";
    private static final String RESOURCE = "https://api.openai.com/v1";
    private static final String RESPONSE_URL = RESOURCE + "/responses";
    private static final String PREFS = "synora_chatgpt_local_v1";
    private static final String CREDENTIALS = "encrypted_credentials";
    private static final String PENDING_CLIENT_ID = "pending_oauth_client_id";
    private static final String HOST_ID = "ext_agent_host_id";
    private static final String KEY_ALIAS = "synora_chatgpt_oauth_aes_v1";
    private static final String REQUIRED_SCOPE = "chatgpt.tokens.use.direct";
    private static final ExecutorService EXECUTOR = Executors.newCachedThreadPool();

    private final Context appContext;

    public ChatGPTPlanRuntime(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public String statusJson() {
        try {
            JSONObject credentials = readCredentials();
            JSONObject status = new JSONObject();
            status.put("available", true);
            status.put("connected", credentials != null);
            status.put("plan_usage_enabled", credentials != null && hasScope(credentials.optString("scopes", ""), REQUIRED_SCOPE));
            status.put("email", credentials == null ? JSONObject.NULL : credentials.optString("email", ""));
            status.put("provider_id", "chatgpt_local");
            status.put("runtime", "android_device");
            return status.toString();
        } catch (Exception e) {
            return "{\"available\":true,\"connected\":false,\"plan_usage_enabled\":false,\"provider_id\":\"chatgpt_local\",\"error\":\"status_unavailable\"}";
        }
    }

    public void connect(Activity activity, Callback callback) {
        AuthCallbackService.start(activity);
        EXECUTOR.execute(() -> {
            try {
                String hostId = getOrCreateHostId();
                JSONObject old = readCredentials();
                String savedClientId = old == null ? "" : old.optString("client_id", "");
                String pendingClientId = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                        .getString(PENDING_CLIENT_ID, "");
                String registeredClientId = savedClientId.isEmpty() ? pendingClientId : savedClientId;
                String clientIdSource = !savedClientId.isEmpty() ? "saved" : (!pendingClientId.isEmpty() ? "pending" : "dynamic_registration");
                String savedIdToken = old == null ? "" : old.optString("id_token", "");

                String verifier = randomUrlSafe(48);
                String state = randomUrlSafe(32);
                String nonce = randomUrlSafe(32);
                String challenge = base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));

                try (ServerSocket listener = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
                    listener.setReuseAddress(true);
                    listener.setSoTimeout(300000);
                    String redirectUri = "http://127.0.0.1:" + listener.getLocalPort() + "/auth/callback";
                    String requestedClientId = registeredClientId.isEmpty() ? "dynamic_agent_client" : registeredClientId;
                    boolean registeringNewClient = "dynamic_agent_client".equals(requestedClientId);
                    String authUrl = buildAuthorizationUrl(requestedClientId, hostId, redirectUri, state, nonce, challenge, savedIdToken);
                    activity.runOnUiThread(() -> {
                        try {
                            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
                            activity.startActivity(intent);
                        } catch (Exception e) {
                            callback.onError("مرورگر برای ورود به ChatGPT باز نشد.");
                        }
                    });

                    Map<String, String> query = receiveCallback(listener);
                    if (!state.equals(query.get("state"))) throw new Exception("اعتبارسنجی OAuth ناموفق بود؛ state مطابقت ندارد.");
                    if (query.containsKey("error")) {
                        throw new Exception("ورود یا اجازهٔ استفاده از طرح ChatGPT تأیید نشد: " + safeError(query.get("error")));
                    }

                    String code = query.get("code");
                    String issuedClientId = query.get("client_id");
                    if (code == null || code.isEmpty()) throw new Exception("کد مجوز از OpenAI دریافت نشد.");
                    if (registeringNewClient) {
                        if (issuedClientId == null || !issuedClientId.startsWith("oaiapp_")) {
                            throw new Exception("ثبت اولیهٔ کلاینت کامل نشد؛ شناسهٔ صادرشده دریافت نشد.");
                        }
                        // Keep the issued client ID if code exchange fails with invalid_grant.
                        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                                .putString(PENDING_CLIENT_ID, issuedClientId).apply();
                    } else if (issuedClientId != null && !registeredClientId.equals(issuedClientId)) {
                        throw new Exception("شناسهٔ کلاینت برگشتی با حساب متصل‌شده مطابقت ندارد.");
                    }
                    if (issuedClientId == null || issuedClientId.isEmpty()) issuedClientId = registeredClientId;

                    JSONObject tokenResponse;
                    try {
                        tokenResponse = exchangeCode(code, issuedClientId, verifier, redirectUri);
                    } catch (Exception exchangeError) {
                        // Safe diagnostics only: never include the authorization code, verifier,
                        // tokens, full client ID, or complete callback URL in user-visible errors.
                        String diagnostic = " تشخیص امن: client_id_source=" + clientIdSource
                                + "؛ callback_client_id=" + ((query.get("client_id") == null || query.get("client_id").isEmpty()) ? "missing" : "present")
                                + "؛ state=valid؛ code=received؛ redirect=127.0.0.1/auth/callback؛ pkce=S256.";
                        throw new Exception(cleanMessage(exchangeError.getMessage()) + diagnostic, exchangeError);
                    }
                    String scopes = tokenResponse.optString("scope", "");
                    if (!hasScope(scopes, REQUIRED_SCOPE)) {
                        throw new Exception("ورود انجام شد، اما اجازهٔ استفاده از سهمیهٔ ChatGPT صادر نشد. مجوز استفاده از طرح را فعال کن و دوباره متصل شو.");
                    }

                    String idToken = tokenResponse.optString("id_token", "");
                    JSONObject identity = validateIdToken(idToken, issuedClientId, nonce);
                    if (old != null && !old.optString("subject", "").isEmpty()
                            && !old.optString("subject", "").equals(identity.optString("sub", ""))) {
                        throw new Exception("حساب ChatGPT انتخاب‌شده با حساب قبلی متفاوت است؛ اتصال قبلی حفظ شد.");
                    }

                    JSONObject saved = new JSONObject();
                    saved.put("client_id", issuedClientId);
                    saved.put("subject", identity.optString("sub"));
                    saved.put("email", identity.optString("email", ""));
                    saved.put("id_token", idToken);
                    saved.put("access_token", tokenResponse.getString("access_token"));
                    saved.put("refresh_token", tokenResponse.getString("refresh_token"));
                    saved.put("scopes", scopes);
                    saved.put("expires_at", System.currentTimeMillis() + tokenResponse.optLong("expires_in", 3600) * 1000L);
                    saved.put("ext_agent_host_id", hostId);
                    saveCredentials(saved);
                    appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                            .remove(PENDING_CLIENT_ID).apply();
                    activity.runOnUiThread(() -> callback.onSuccess(statusJson()));
                }
            } catch (Exception e) {
                activity.runOnUiThread(() -> callback.onError(cleanMessage(e.getMessage())));
            } finally {
                AuthCallbackService.stop(activity);
            }
        });
    }

    public void ask(String messagesJson, Callback callback) {
        EXECUTOR.execute(() -> {
            try {
                JSONObject credentials = readCredentials();
                if (credentials == null) throw new Exception("ابتدا ChatGPT را از بخش اتصال‌ها متصل کن.");
                if (!hasScope(credentials.optString("scopes", ""), REQUIRED_SCOPE)) {
                    throw new Exception("مجوز استفاده از طرح ChatGPT برای این اتصال فعال نیست.");
                }
                String accessToken = getFreshAccessToken(credentials);
                JSONArray input = new JSONArray(messagesJson);
                if (input.length() == 0) throw new Exception("پیام خالی است.");
                JSONArray boundedInput = new JSONArray();
                int start = Math.max(0, input.length() - 12);
                for (int i = start; i < input.length(); i++) {
                    JSONObject item = input.getJSONObject(i);
                    String role = item.optString("role", "user");
                    if (!"user".equals(role) && !"assistant".equals(role)) continue;
                    String text = item.optString("content", "");
                    if (text.length() > 8000) text = text.substring(0, 8000);
                    JSONObject message = new JSONObject();
                    message.put("role", role);
                    message.put("content", text);
                    boundedInput.put(message);
                }
                String model = discoverAvailableModel(accessToken);
                JSONObject body = new JSONObject();
                body.put("model", model);
                body.put("instructions", "You are the ChatGPT model provider inside SYNORA. Answer in Persian unless the user asks for another language. Be accurate and clear. Do not claim to be the ChatGPT app itself. You are one provider in a multi-provider workspace.");
                body.put("input", boundedInput);
                body.put("store", false);
                body.put("stream", true);

                HttpsURLConnection connection = (HttpsURLConnection) new URL(RESPONSE_URL).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(120000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Authorization", "Bearer " + accessToken);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Accept", "text/event-stream");
                byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.getOutputStream().write(payload);
                int status = connection.getResponseCode();
                InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
                if (status < 200 || status >= 300) {
                    String errorBody = readAll(stream);
                    connection.disconnect();
                    String detail = "پاسخ ChatGPT با کد HTTP " + status + " دریافت شد.";
                    try {
                        JSONObject errorJson = new JSONObject(errorBody);
                        JSONObject apiError = errorJson.optJSONObject("error");
                        if (apiError != null) detail = apiError.optString("message", detail);
                    } catch (Exception ignored) { }
                    throw new Exception(detail);
                }
                StringBuilder answer = new StringBuilder();
                boolean completed = false;
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (!line.startsWith("data:")) continue;
                        String data = line.substring(5).trim();
                        if (data.isEmpty() || "[DONE]".equals(data)) continue;
                        JSONObject event = new JSONObject(data);
                        String type = event.optString("type", "");
                        if ("response.output_text.delta".equals(type)) {
                            answer.append(event.optString("delta", ""));
                        } else if ("response.completed".equals(type)) {
                            completed = true;
                        } else if ("response.failed".equals(type) || "response.incomplete".equals(type) || "error".equals(type)) {
                            JSONObject responseObject = event.optJSONObject("response");
                            JSONObject responseError = responseObject == null ? null : responseObject.optJSONObject("error");
                            String errorMessage = responseError == null ? event.optString("message", type) : responseError.optString("message", type);
                            throw new Exception("ChatGPT درخواست را کامل نکرد: " + errorMessage);
                        }
                    }
                } finally {
                    connection.disconnect();
                }
                if (!completed) throw new Exception("جریان پاسخ پیش از تکمیل متوقف شد؛ برای جلوگیری از درخواست تکراری، ارسال خودکار انجام نشد.");
                if (answer.length() == 0) throw new Exception("پاسخ متنی از ChatGPT دریافت نشد.");
                callback.onSuccess(answer.toString());
            } catch (Exception e) {
                callback.onError(cleanMessage(e.getMessage()));
            }
        });
    }

    public void disconnect() {
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(CREDENTIALS).apply();
    }

    private String discoverAvailableModel(String accessToken) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(RESOURCE + "/models").openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("Authorization", "Bearer " + accessToken);
        int status = connection.getResponseCode();
        InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        String response = readAll(stream);
        connection.disconnect();
        if (status < 200 || status >= 300) {
            String detail = "فهرست مدل‌های مجاز ChatGPT دریافت نشد (HTTP " + status + ").";
            try {
                JSONObject errorJson = new JSONObject(response);
                JSONObject apiError = errorJson.optJSONObject("error");
                if (apiError != null) detail = apiError.optString("message", detail);
                else detail = errorJson.optString("detail", detail);
            } catch (Exception ignored) { }
            throw new Exception(detail);
        }
        JSONObject catalog = new JSONObject(response);
        JSONArray models = catalog.optJSONArray("models");
        if (models == null) throw new Exception("ساختار فهرست مدل‌های ChatGPT قابل شناسایی نیست.");
        for (int i = 0; i < models.length(); i++) {
            JSONObject item = models.optJSONObject(i);
            if (item == null || !"list".equals(item.optString("visibility"))) continue;
            String slug = item.optString("slug", "").trim();
            String displayName = item.optString("display_name", "").trim();
            if (!slug.isEmpty() && !displayName.isEmpty() && slug.length() <= 200 && displayName.length() <= 200) {
                return slug;
            }
        }
        throw new Exception("برای این حساب ChatGPT هیچ مدل قابل استفاده‌ای در فهرست رسمی برنگشت.");
    }

    private String getFreshAccessToken(JSONObject credentials) throws Exception {
        long expiresAt = credentials.optLong("expires_at", 0);
        if (expiresAt > System.currentTimeMillis() + 60000) return credentials.getString("access_token");

        JSONObject form = new JSONObject();
        String refreshToken = credentials.optString("refresh_token", "");
        if (refreshToken.isEmpty()) throw new Exception("نشست ChatGPT منقضی شده است؛ دوباره متصل شو.");
        Map<String, String> fields = new HashMap<>();
        fields.put("grant_type", "refresh_token");
        fields.put("client_id", credentials.getString("client_id"));
        fields.put("refresh_token", refreshToken);
        fields.put("resource", RESOURCE);
        JSONObject refreshed = postForm(AUTH_BASE + "/api/accounts/oauth/token", fields);
        credentials.put("access_token", refreshed.getString("access_token"));
        credentials.put("refresh_token", refreshed.getString("refresh_token"));
        credentials.put("expires_at", System.currentTimeMillis() + refreshed.optLong("expires_in", 3600) * 1000L);
        credentials.put("scopes", refreshed.optString("scope", credentials.optString("scopes", "")));
        saveCredentials(credentials);
        return credentials.getString("access_token");
    }

    private JSONObject exchangeCode(String code, String clientId, String verifier, String redirectUri) throws Exception {
        Map<String, String> fields = new HashMap<>();
        fields.put("grant_type", "authorization_code");
        fields.put("client_id", clientId);
        fields.put("code", code);
        fields.put("code_verifier", verifier);
        fields.put("redirect_uri", redirectUri);
        fields.put("resource", RESOURCE);
        return postForm(AUTH_BASE + "/api/accounts/oauth/token", fields);
    }

    private JSONObject postForm(String endpoint, Map<String, String> fields) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(endpoint).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(30000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        connection.setRequestProperty("Accept", "application/json");
        StringBuilder form = new StringBuilder();
        for (Map.Entry<String, String> entry : fields.entrySet()) {
            if (form.length() > 0) form.append('&');
            form.append(URLEncoder.encode(entry.getKey(), "UTF-8"));
            form.append('=');
            form.append(URLEncoder.encode(entry.getValue(), "UTF-8"));
        }
        try (OutputStream out = connection.getOutputStream()) {
            out.write(form.toString().getBytes(StandardCharsets.UTF_8));
        }
        int status = connection.getResponseCode();
        String requestId = connection.getHeaderField("openai-request-id");
        if (requestId == null || requestId.isEmpty()) requestId = connection.getHeaderField("x-request-id");
        InputStream input = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        String response = readAll(input);
        connection.disconnect();
        if (status < 200 || status >= 300) {
            String errorCode = "unknown_error";
            String errorDescription = "";
            try {
                JSONObject errorJson = new JSONObject(response);
                errorCode = errorJson.optString("error", errorCode);
                errorDescription = errorJson.optString("error_description", "");
                if (errorDescription.isEmpty()) errorDescription = errorJson.optString("message", "");
            } catch (Exception ignored) {
                // Never expose an unstructured response body; it may contain sensitive data.
            }
            errorCode = errorCode.replaceAll("[^A-Za-z0-9_.-]", "");
            if (errorCode.isEmpty()) errorCode = "unknown_error";
            if (errorCode.length() > 80) errorCode = errorCode.substring(0, 80);
            errorDescription = errorDescription.replaceAll("[\\r\\n\\t]", " ")
                    .replaceAll("(?i)(access_token|refresh_token|id_token|code_verifier|authorization_code)\\s*[:=]\\s*[^ ,;]+", "$1=[redacted]")
                    .trim();
            if (errorDescription.length() > 240) errorDescription = errorDescription.substring(0, 240);
            String safeRequestId = requestId == null ? "" : requestId.replaceAll("[^A-Za-z0-9_.-]", "");
            if (safeRequestId.length() > 80) safeRequestId = safeRequestId.substring(0, 80);
            StringBuilder message = new StringBuilder("تبادل مجوز ChatGPT ناموفق بود (HTTP ")
                    .append(status).append("؛ ").append(errorCode).append(").");
            if (!errorDescription.isEmpty()) message.append(" توضیح: ").append(errorDescription);
            if (!safeRequestId.isEmpty()) message.append(" شناسه پیگیری OpenAI: ").append(safeRequestId);
            throw new Exception(message.toString());
        }
        return new JSONObject(response);
    }

    private JSONObject validateIdToken(String token, String expectedAudience, String expectedNonce) throws Exception {
        String[] parts = token.split("\\.");
        if (parts.length != 3) throw new Exception("شناسهٔ حساب ChatGPT معتبر نیست.");
        JSONObject header = new JSONObject(new String(Base64.decode(pad(parts[0]), Base64.URL_SAFE), StandardCharsets.UTF_8));
        JSONObject claims = new JSONObject(new String(Base64.decode(pad(parts[1]), Base64.URL_SAFE), StandardCharsets.UTF_8));
        if (!"RS256".equals(header.optString("alg"))) throw new Exception("الگوریتم امضای شناسه پشتیبانی نمی‌شود.");
        if (!"https://auth.openai.com".equals(claims.optString("iss"))) throw new Exception("صادرکنندهٔ شناسه معتبر نیست.");
        if (!audienceMatches(claims.opt("aud"), expectedAudience)) throw new Exception("مخاطب شناسه با کلاینت مطابقت ندارد.");
        if (claims.optLong("exp", 0) <= System.currentTimeMillis() / 1000L) throw new Exception("شناسهٔ حساب منقضی شده است.");
        if (!expectedNonce.equals(claims.optString("nonce"))) throw new Exception("nonce شناسه با درخواست ورود مطابقت ندارد.");

        JSONObject discovery = getJson(AUTH_BASE + "/.well-known/openid-configuration");
        JSONObject jwks = getJson(discovery.getString("jwks_uri"));
        JSONArray keys = jwks.getJSONArray("keys");
        String kid = header.optString("kid");
        JSONObject selected = null;
        for (int i = 0; i < keys.length(); i++) {
            JSONObject key = keys.getJSONObject(i);
            if (kid.equals(key.optString("kid")) && "RSA".equals(key.optString("kty"))) {
                selected = key;
                break;
            }
        }
        if (selected == null) throw new Exception("کلید امضای OpenAI پیدا نشد.");
        BigInteger modulus = new BigInteger(1, Base64.decode(pad(selected.getString("n")), Base64.URL_SAFE));
        BigInteger exponent = new BigInteger(1, Base64.decode(pad(selected.getString("e")), Base64.URL_SAFE));
        RSAPublicKey publicKey = (RSAPublicKey) KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(modulus, exponent));
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(publicKey);
        verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        if (!verifier.verify(Base64.decode(pad(parts[2]), Base64.URL_SAFE))) throw new Exception("امضای شناسهٔ حساب معتبر نیست.");
        return claims;
    }

    private JSONObject getJson(String endpoint) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(endpoint).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(20000);
        int status = connection.getResponseCode();
        InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        String body = readAll(stream);
        connection.disconnect();
        if (status < 200 || status >= 300) throw new Exception("دریافت اطلاعات احراز هویت OpenAI ناموفق بود.");
        return new JSONObject(body);
    }

    private String buildAuthorizationUrl(String clientId, String hostId, String redirectUri, String state,
                                         String nonce, String challenge, String idTokenHint) throws Exception {
        Map<String, String> params = new HashMap<>();
        params.put("client_id", clientId);
        if ("dynamic_agent_client".equals(clientId)) params.put("agent_name_hint", "SYNORA");
        params.put("ext_agent_host_id", hostId);
        params.put("response_type", "code");
        params.put("redirect_uri", redirectUri);
        params.put("scope", "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct");
        params.put("resource", RESOURCE);
        params.put("state", state);
        params.put("nonce", nonce);
        params.put("code_challenge_method", "S256");
        params.put("code_challenge", challenge);
        if (!idTokenHint.isEmpty()) params.put("id_token_hint", idTokenHint);
        StringBuilder url = new StringBuilder(AUTH_BASE + "/api/accounts/authorize?");
        for (Map.Entry<String, String> entry : params.entrySet()) {
            if (url.charAt(url.length() - 1) != '?') url.append('&');
            url.append(URLEncoder.encode(entry.getKey(), "UTF-8")).append('=')
                    .append(URLEncoder.encode(entry.getValue(), "UTF-8"));
        }
        return url.toString();
    }

    private Map<String, String> receiveCallback(ServerSocket listener) throws Exception {
        try (Socket socket = listener.accept()) {
            socket.setSoTimeout(15000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
            String requestLine = reader.readLine();
            if (requestLine == null || !requestLine.startsWith("GET ")) throw new Exception("درخواست برگشت OAuth معتبر نیست.");
            String target = requestLine.split(" ")[1];
            while (true) {
                String line = reader.readLine();
                if (line == null || line.isEmpty()) break;
            }
            String html = "<!doctype html><meta charset=utf-8><title>SYNORA</title><p>ورود به SYNORA دریافت شد. می‌توانی به برنامه برگردی.</p>";
            byte[] body = html.getBytes(StandardCharsets.UTF_8);
            OutputStream out = socket.getOutputStream();
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
            Uri uri = Uri.parse("http://127.0.0.1" + target);
            Map<String, String> values = new HashMap<>();
            String query = uri.getEncodedQuery();
            if (query != null) for (String pair : query.split("&")) {
                String[] kv = pair.split("=", 2);
                values.put(URLDecoder.decode(kv[0], "UTF-8"), kv.length > 1 ? URLDecoder.decode(kv[1], "UTF-8") : "");
            }
            return values;
        }
    }

    private JSONObject readCredentials() throws Exception {
        String encrypted = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(CREDENTIALS, "");
        if (encrypted.isEmpty()) return null;
        JSONObject record = new JSONObject(encrypted);
        byte[] iv = Base64.decode(record.getString("iv"), Base64.NO_WRAP);
        byte[] ciphertext = Base64.decode(record.getString("data"), Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new JSONObject(new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8));
    }

    private void saveCredentials(JSONObject credentials) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] encrypted = cipher.doFinal(credentials.toString().getBytes(StandardCharsets.UTF_8));
        JSONObject record = new JSONObject();
        record.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
        record.put("data", Base64.encodeToString(encrypted, Base64.NO_WRAP));
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(CREDENTIALS, record.toString()).apply();
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private String getOrCreateHostId() {
        android.content.SharedPreferences prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String existing = prefs.getString(HOST_ID, "");
        if (!existing.isEmpty()) return existing;
        String created = "urn:uuid:" + UUID.randomUUID();
        prefs.edit().putString(HOST_ID, created).apply();
        return created;
    }

    private static boolean audienceMatches(Object audience, String expected) {
        if (audience instanceof String) return expected.equals(audience);
        if (audience instanceof JSONArray) {
            JSONArray array = (JSONArray) audience;
            for (int i = 0; i < array.length(); i++) if (expected.equals(array.optString(i))) return true;
        }
        return false;
    }

    private static boolean hasScope(String scopes, String required) {
        for (String scope : scopes.split("\\s+")) if (required.equals(scope)) return true;
        return false;
    }

    private static String randomUrlSafe(int bytes) {
        byte[] value = new byte[bytes];
        new SecureRandom().nextBytes(value);
        return base64Url(value);
    }

    private static String base64Url(byte[] value) {
        return Base64.encodeToString(value, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String pad(String value) {
        int mod = value.length() % 4;
        return mod == 0 ? value : value + (mod == 2 ? "==" : mod == 3 ? "=" : "");
    }

    private static String readAll(InputStream input) throws Exception {
        if (input == null) return "";
        StringBuilder value = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) value.append(line);
        }
        return value.toString();
    }

    private static String safeError(String value) {
        if (value == null || value.isEmpty()) return "access_denied";
        String cleaned = value.replaceAll("[^A-Za-z0-9_.-]", "");
        return cleaned.substring(0, Math.min(60, cleaned.length()));
    }

    private static String cleanMessage(String value) {
        if (value == null || value.isEmpty()) return "اتصال به ChatGPT ناموفق بود.";
        String cleaned = value.replaceAll("[\\r\\n\\t]", " ");
        return cleaned.substring(0, Math.min(500, cleaned.length()));
    }
}
