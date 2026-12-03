package com.synora.nativeapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Toast;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.text.InputType;
import android.widget.PopupMenu;
import android.widget.LinearLayout;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Native-first SYNORA shell.
 * This milestone contains navigation and screen scaffolding only.
 * Network/API integration is intentionally deferred to later approved stages.
 */
public class MainActivity extends Activity {
    private static final int BG = Color.rgb(7, 16, 31);
    private static final int PANEL = Color.rgb(15, 29, 50);
    private static final int PANEL_ALT = Color.rgb(19, 40, 65);
    private static final int LINE = Color.rgb(39, 62, 91);
    private static final int TEXT = Color.rgb(238, 245, 255);
    private static final int MUTED = Color.rgb(151, 171, 201);
    private static final int CYAN = Color.rgb(85, 207, 242);
    private static final String API_BASE = "https://synora-web.saeidsalimissb76.workers.dev";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String selectedProviderId = "manus";
    private String pendingMessage;
    private String pendingIdempotencyKey;
    private String pendingTaskId;
    private TextView pendingAssistantBubble;
    private String currentPage = "home";
    private LinearLayout root;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(0);
        showPage("home");
    }

    private int dp(float value) {
        return (int) (value * getResources().getDisplayMetrics().density + .5f);
    }

    private GradientDrawable shape(int color, int stroke, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        if (stroke != 0) drawable.setStroke(dp(1), stroke);
        return drawable;
    }

    private TextView text(String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setTypeface(Typeface.create("sans-serif", bold ? Typeface.BOLD : Typeface.NORMAL));
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        return view;
    }

    private LinearLayout vertical() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout horizontal() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private void showPage(String page) {
        currentPage = page;
        root = vertical();
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(BG);

        LinearLayout header = horizontal();
        header.setPadding(dp(18), dp(12), dp(18), dp(12));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.synora_logo);
        logo.setContentDescription("SYNORA");
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        header.addView(logo, new LinearLayout.LayoutParams(dp(46), dp(46)));

        LinearLayout brand = vertical();
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(0, -2, 1);
        brandParams.setMargins(dp(11), 0, 0, 0);
        brand.addView(text("SYNORA", 18, TEXT, true));
        brand.addView(text("فضای کاری هوشمند", 10, MUTED, false));
        header.addView(brand, brandParams);
        TextView pageName = text(pageTitle(page), 12, CYAN, true);
        header.addView(pageName);
        root.addView(header);

        View divider = new View(this);
        divider.setBackgroundColor(LINE);
        root.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setClipToPadding(false);
        LinearLayout content = vertical();
        content.setPadding(dp(18), dp(18), dp(18), dp(24));
        scroll.addView(content);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        buildPageContent(content, page);

        root.addView(buildNavigation(page));
        setContentView(root);
    }

    private String pageTitle(String page) {
        switch (page) {
            case "chat": return "گفتگو";
            case "media": return "استودیوی تصویر";
            case "video": return "استودیوی ویدیو";
            case "history": return "تاریخچه";
            case "tools": return "ابزارها";
            case "settings": return "تنظیمات";
            default: return "خانه";
        }
    }

    private void buildPageContent(LinearLayout content, String page) {
        if ("chat".equals(page)) {
            addChatScreen(content);
            return;
        }
        if ("home".equals(page)) {
            addHero(content);
            addSectionTitle(content, "فضای کاری", "قابلیت‌های اصلی");
            addCard(content, "◉", "گفتگوی هوشمند", "Manus، Gemini و مدل‌های رایگان", "chat");
            addCard(content, "▧", "ساخت و ویرایش تصویر", "استودیوی تصویر و گالری خروجی‌ها", "media");
            addCard(content, "▶", "ساخت ویدیو", "تولید و مدیریت ویدیوها با Manus", "video");
            addCard(content, "◷", "تاریخچه گفتگوها", "مشاهده و ادامه گفتگوهای ذخیره‌شده", "history");
            addCard(content, "▦", "ابزارها", "فایل‌ها، ساخت APK و امکانات جانبی", "tools");
            addCard(content, "⚙", "تنظیمات", "اتصال‌ها و تنظیمات برنامه", "settings");
        } else {
            addSectionTitle(content, pageTitle(page), "صفحه بومی اندروید");
            String description;
            switch (page) {
                case "chat":
                    description = "محیط گفتگوی اختصاصی SYNORA در حال آماده‌سازی است. اتصال به Manus، Gemini و OpenRouter در مرحله بعد به APIهای فعلی متصل می‌شود.";
                    break;
                case "media":
                    description = "این بخش برای ساخت تصویر، ویرایش تصویر، انتخاب فایل مرجع و مشاهده گالری تصاویر طراحی می‌شود.";
                    break;
                case "video":
                    description = "این بخش برای ساخت ویدیو با Manus، پیگیری وضعیت درخواست و مشاهده خروجی‌ها طراحی می‌شود.";
                    break;
                case "history":
                    description = "فهرست گفتگوها و بازیابی تاریخچه از سرویس فعلی SYNORA در مرحله اتصال API پیاده‌سازی خواهد شد.";
                    break;
                case "tools":
                    description = "ابزارهای جانبی، مدیریت فایل‌ها، پشتیبان‌گیری و گردش‌کار ساخت APK در این صفحه قرار می‌گیرند.";
                    break;
                default:
                    description = "تنظیمات برنامه، وضعیت اتصال‌ها، انتخاب مدل و تنظیمات تجربه کاربری در این صفحه قرار می‌گیرند.";
                    break;
            }
            addInfoPanel(content, description);
            if ("settings".equals(page)) {
                Button tokenButton = button("تنظیم توکن اتصال SYNORA", true);
                LinearLayout.LayoutParams tokenParams = new LinearLayout.LayoutParams(-1, dp(50));
                tokenParams.topMargin = dp(12);
                content.addView(tokenButton, tokenParams);
                tokenButton.setOnClickListener(v -> showTokenDialog(null));
                addInfoPanel(content, "توکن فقط روی همین دستگاه و با Android Keystore به‌صورت رمزگذاری‌شده نگهداری می‌شود؛ داخل APK یا کد برنامه قرار نمی‌گیرد.");
            }
            addInfoPanel(content, "این نسخه فعلاً اسکلت بومی و ناوبری مستقل دارد. هیچ درخواست واقعی به ارائه‌دهندگان ارسال نمی‌کند و سایت یا Worker فعلی را تغییر نمی‌دهد.");
            Button home = button("بازگشت به خانه", true);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(50));
            params.topMargin = dp(14);
            content.addView(home, params);
            home.setOnClickListener(v -> showPage("home"));
        }
    }


    private void addChatScreen(LinearLayout content) {
        addSectionTitle(content, "گفتگوی هوشمند", "فضای اختصاصی گفتگو");
        LinearLayout modelRow = horizontal();
        modelRow.setPadding(dp(13), dp(10), dp(13), dp(10));
        modelRow.setBackground(shape(PANEL, LINE, 14));
        modelRow.addView(text("مدل فعال", 11, MUTED, false), new LinearLayout.LayoutParams(0, -2, 1));
        Button modelButton = button("OpenRouter · مدل رایگان  ▾", false);
        modelButton.setTextSize(11);
        modelRow.addView(modelButton);
        LinearLayout.LayoutParams modelParams = new LinearLayout.LayoutParams(-1, -2);
        modelParams.bottomMargin = dp(18);
        content.addView(modelRow, modelParams);
        modelButton.setOnClickListener(v -> loadProviders(modelButton));

        LinearLayout welcome = vertical();
        welcome.setGravity(Gravity.CENTER);
        welcome.setPadding(dp(18), dp(24), dp(18), dp(22));
        welcome.setBackground(shape(Color.rgb(12, 31, 53), Color.rgb(35, 75, 111), 20));
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.synora_logo);
        mark.setScaleType(ImageView.ScaleType.FIT_CENTER);
        welcome.addView(mark, new LinearLayout.LayoutParams(dp(68), dp(68)));
        TextView title = text("از کجا شروع کنیم؟", 19, TEXT, true);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(-1, -2);
        titleParams.topMargin = dp(12);
        welcome.addView(title, titleParams);
        TextView hint = text("سؤالت را بنویس یا یکی از پیشنهادها را انتخاب کن.", 11, MUTED, false);
        hint.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams hintParams = new LinearLayout.LayoutParams(-1, -2);
        hintParams.topMargin = dp(7);
        welcome.addView(hint, hintParams);
        LinearLayout.LayoutParams welcomeParams = new LinearLayout.LayoutParams(-1, -2);
        welcomeParams.bottomMargin = dp(16);
        content.addView(welcome, welcomeParams);

        LinearLayout suggestions = vertical();
        addPromptChip(suggestions, "✦  یک موضوع را برایم توضیح بده");
        addPromptChip(suggestions, "✎  در نوشتن و ویرایش متن کمکم کن");
        addPromptChip(suggestions, "▧  ایده‌ای برای ساخت تصویر دارم");
        content.addView(suggestions);

        LinearLayout messageList = vertical();
        messageList.setPadding(0, dp(8), 0, dp(8));
        content.addView(messageList, new LinearLayout.LayoutParams(-1, -2));

        LinearLayout composer = horizontal();
        composer.setGravity(Gravity.CENTER_VERTICAL);
        composer.setPadding(dp(8), dp(7), dp(8), dp(7));
        composer.setBackground(shape(PANEL, LINE, 26));
        composer.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);

        Button attach = button("+", false);
        attach.setTextSize(22);
        attach.setPadding(0, 0, 0, dp(3));
        attach.setMinWidth(0);
        attach.setMinimumWidth(0);
        attach.setBackground(shape(PANEL_ALT, LINE, 22));
        composer.addView(attach, new LinearLayout.LayoutParams(dp(42), dp(42)));

        EditText input = new EditText(this);
        input.setTextColor(TEXT);
        input.setHintTextColor(MUTED);
        input.setHint("پیامت را بنویس...");
        input.setTextSize(14);
        input.setMinLines(1);
        input.setMaxLines(4);
        input.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        input.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setBackgroundColor(Color.TRANSPARENT);
        input.setPadding(dp(10), dp(6), dp(10), dp(6));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(0, -2, 1);
        composer.addView(input, inputParams);

        Button send = button("↑", true);
        send.setTextSize(23);
        send.setPadding(0, 0, 0, dp(3));
        send.setMinWidth(0);
        send.setMinimumWidth(0);
        send.setBackground(shape(CYAN, 0, 22));
        composer.addView(send, new LinearLayout.LayoutParams(dp(42), dp(42)));
        LinearLayout.LayoutParams composerParams = new LinearLayout.LayoutParams(-1, -2);
        composerParams.topMargin = dp(18);
        content.addView(composer, composerParams);

        attach.setOnClickListener(v -> Toast.makeText(this, "پیوست فایل در گام جداگانه اضافه می‌شود.", Toast.LENGTH_SHORT).show());
        send.setOnClickListener(v -> {
            if (pendingTaskId != null) {
                pollExistingTask(send);
            } else if (pendingIdempotencyKey != null && pendingMessage != null) {
                submitPendingTask(send);
            } else {
                String message = input.getText().toString().trim();
                if (message.isEmpty()) {
                    Toast.makeText(this, "اول پیامت را بنویس.", Toast.LENGTH_SHORT).show();
                } else {
                    pendingMessage = message;
                    pendingIdempotencyKey = UUID.randomUUID().toString();
                    welcome.setVisibility(View.GONE);
                    suggestions.setVisibility(View.GONE);
                    addChatBubble(messageList, message, true);
                    input.setText("");
                    pendingAssistantBubble = addChatBubble(messageList, "در حال ارسال درخواست به SYNORA…", false);
                    submitPendingTask(send);
                }
            }
        });
        addInfoPanel(content, "پیام‌ها از مسیر امن SYNORA ارسال می‌شوند. کلیدهای ارائه‌دهنده داخل اپ قرار ندارند.");
    }



    private TextView addChatBubble(LinearLayout list, String message, boolean user) {
        TextView bubble = text(message, 14, TEXT, false);
        bubble.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        bubble.setPadding(dp(14), dp(11), dp(14), dp(11));
        bubble.setBackground(shape(user ? Color.rgb(35, 54, 91) : PANEL, user ? Color.rgb(59, 78, 119) : LINE, 16));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            user ? (int)(getResources().getDisplayMetrics().widthPixels * .82f) : -1, -2);
        params.gravity = user ? Gravity.START : Gravity.END;
        params.bottomMargin = dp(9);
        list.addView(bubble, params);
        return bubble;
    }

    private void submitPendingTask(Button sendButton) {
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> submitPendingTask(sendButton));
            return;
        }
        sendButton.setEnabled(false);
        sendButton.setText("در حال ارسال…");
        final String message = pendingMessage;
        final String key = pendingIdempotencyKey;
        final String provider = selectedProviderId;
        network.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("message", message);
                body.put("provider_id", provider);
                body.put("title", message.length() > 42 ? message.substring(0, 42) : message);
                body.put("idempotency_key", key);
                JSONObject created = requestJson("/api/tasks", "POST", token, body);
                if (!created.optBoolean("ok") || created.optString("task_id").isEmpty()) {
                    throw new Exception(created.optString("error", "شناسهٔ درخواست از SYNORA دریافت نشد."));
                }
                pendingTaskId = created.getString("task_id");
                mainHandler.post(() -> {
                    sendButton.setEnabled(true);
                    sendButton.setText("پیگیری پاسخ");
                    if (pendingAssistantBubble != null) pendingAssistantBubble.setText("درخواست ثبت شد؛ در انتظار پاسخ…");
                    pollExistingTask(sendButton);
                });
            } catch (Exception e) {
                mainHandler.post(() -> {
                    sendButton.setEnabled(true);
                    sendButton.setText("تلاش دوباره");
                    if (pendingAssistantBubble != null) pendingAssistantBubble.setText(
                        "ثبت درخواست تأیید نشد: " + e.getMessage()
                        + "\nبرای جلوگیری از درخواست تکراری، تلاش بعدی با همان شناسهٔ امن انجام می‌شود.");
                    Toast.makeText(this, "ارسال کامل نشد؛ می‌توانی با همان شناسه دوباره تلاش کنی.", Toast.LENGTH_LONG).show();
                });
            }
        });
    }

    private void pollExistingTask(Button sendButton) {
        if (pendingTaskId == null || pendingTaskId.isEmpty()) return;
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        sendButton.setEnabled(false);
        sendButton.setText("در حال پیگیری…");
        final String taskId = pendingTaskId;
        network.execute(() -> {
            String lastAnswer = null;
            int sameAnswerCount = 0;
            Exception lastError = null;
            int[] delays = new int[] {0, 1500, 3000, 5000, 8000, 12000, 18000, 25000};
            for (int delay : delays) {
                if (delay > 0) {
                    try { Thread.sleep(delay); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
                }
                try {
                    JSONObject result = requestJson("/api/tasks/" + taskId + "/result", "GET", token, null);
                    Object answerValue = result.opt("answer");
                    String answer = answerValue instanceof String ? ((String) answerValue).trim() : "";
                    if (!answer.isEmpty()) {
                        if (answer.equals(lastAnswer)) sameAnswerCount++;
                        else { lastAnswer = answer; sameAnswerCount = 1; }
                        if (sameAnswerCount >= 2) {
                            final String finalAnswer = answer;
                            mainHandler.post(() -> {
                                if (pendingAssistantBubble != null) pendingAssistantBubble.setText(finalAnswer);
                                pendingTaskId = null;
                                pendingIdempotencyKey = null;
                                pendingMessage = null;
                                sendButton.setEnabled(true);
                                sendButton.setText("ارسال  ➤");
                                Toast.makeText(this, "پاسخ SYNORA دریافت شد.", Toast.LENGTH_SHORT).show();
                            });
                            return;
                        }
                    }
                    lastError = null;
                } catch (Exception e) { lastError = e; }
            }
            final String answer = lastAnswer;
            final String error = lastError == null ? null : lastError.getMessage();
            mainHandler.post(() -> {
                sendButton.setEnabled(true);
                sendButton.setText("پیگیری پاسخ");
                if (pendingAssistantBubble != null) {
                    pendingAssistantBubble.setText(answer != null
                        ? answer + "\n\nپاسخ هنوز در حال تکمیل است؛ برای بررسی دوباره «پیگیری پاسخ» را بزن."
                        : "درخواست ثبت شده، اما پاسخ هنوز آماده نیست."
                          + (error == null ? "" : "\nجزئیات ارتباط: " + error)
                          + "\nبرای دریافت نتیجه، «پیگیری پاسخ» را بزن.");
                }
            });
        });
    }

    private JSONObject requestJson(String path, String method, String token, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(API_BASE + path).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(90000);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
        }
        int status = connection.getResponseCode();
        java.io.InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        if (stream != null) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = stream.read(buffer)) != -1) bytes.write(buffer, 0, count);
            stream.close();
        }
        connection.disconnect();
        String response = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        JSONObject data;
        try { data = new JSONObject(response); }
        catch (Exception e) { throw new Exception("پاسخ سرور قابل‌خواندن نبود (HTTP " + status + ")."); }
        if (status < 200 || status >= 300) {
            if (status == 401) throw new Exception("توکن SYNORA معتبر نیست؛ از تنظیمات دوباره واردش کن.");
            throw new Exception(data.optString("error", "خطای سرور (HTTP " + status + ")."));
        }
        return data;
    }

    private void showTokenDialog(Runnable onSaved) {
        EditText tokenInput = new EditText(this);
        tokenInput.setSingleLine(true);
        tokenInput.setTextDirection(View.TEXT_DIRECTION_LTR);
        tokenInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        tokenInput.setHint("توکن SYNORA را وارد کن");
        tokenInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("اتصال امن به SYNORA")
            .setMessage("توکن را فقط داخل همین اپ وارد کن. آن را در پیام یا چت ارسال نکن.")
            .setView(tokenInput)
            .setNegativeButton("انصراف", null)
            .setNeutralButton("پاک‌کردن توکن", (d, w) -> {
                try { SecureTokenStore.clear(this); Toast.makeText(this, "توکن از این دستگاه پاک شد.", Toast.LENGTH_SHORT).show(); }
                catch (Exception e) { Toast.makeText(this, "پاک‌کردن توکن انجام نشد.", Toast.LENGTH_SHORT).show(); }
            })
            .setPositiveButton("ذخیره امن", null)
            .create();
        dialog.setOnShowListener(v -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String token = tokenInput.getText().toString().trim();
            if (token.length() < 12) {
                tokenInput.setError("توکن معتبر وارد کن.");
                return;
            }
            try {
                SecureTokenStore.save(this, token);
                dialog.dismiss();
                Toast.makeText(this, "توکن به‌صورت رمزگذاری‌شده ذخیره شد.", Toast.LENGTH_SHORT).show();
                if (onSaved != null) onSaved.run();
            } catch (Exception e) {
                tokenInput.setError("ذخیره امن ناموفق بود؛ دوباره تلاش کن.");
            }
        }));
        dialog.show();
    }

    private void loadProviders(Button modelButton) {
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> loadProviders(modelButton));
            return;
        }
        modelButton.setEnabled(false);
        modelButton.setText("در حال دریافت فهرست…");
        network.execute(() -> {
            String responseText = null;
            int status = -1;
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(API_BASE + "/api/providers").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(12000);
                connection.setReadTimeout(12000);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                status = connection.getResponseCode();
                BufferedReader reader = new BufferedReader(new InputStreamReader(
                    status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream(), "UTF-8"));
                StringBuilder body = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
                reader.close();
                responseText = body.toString();
                connection.disconnect();
            } catch (Exception ignored) { }
            final String payload = responseText;
            final int httpStatus = status;
            mainHandler.post(() -> {
                modelButton.setEnabled(true);
                if (payload == null) {
                    modelButton.setText("اتصال ناموفق  ▾");
                    Toast.makeText(this, "ارتباط با SYNORA برقرار نشد؛ اتصال اینترنت را بررسی کن.", Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    JSONObject data = new JSONObject(payload);
                    if (httpStatus == 401) {
                        modelButton.setText("توکن نامعتبر  ▾");
                        Toast.makeText(this, "توکن SYNORA پذیرفته نشد؛ از تنظیمات دوباره واردش کن.", Toast.LENGTH_LONG).show();
                        return;
                    }
                    if (!data.optBoolean("ok")) throw new Exception("API error");
                    JSONArray list = data.optJSONArray("providers");
                    if (list == null) throw new Exception("Provider list missing");
                    LinearLayout providerPanel = vertical();
                    providerPanel.setPadding(dp(14), dp(8), dp(14), dp(8));
                    providerPanel.setBackground(shape(PANEL, LINE, 18));
                    int added = 0;
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject provider = list.optJSONObject(i);
                        if (provider == null || !provider.optBoolean("available")) continue;
                        String id = provider.optString("id");
                        String label = provider.optString("label", id);
                        LinearLayout providerRow = horizontal();
                        providerRow.setPadding(dp(12), dp(13), dp(12), dp(13));
                        providerRow.setBackground(shape(PANEL_ALT, LINE, 12));
                        TextView providerName = text(label, 14, TEXT, true);
                        providerRow.addView(providerName, new LinearLayout.LayoutParams(0, -2, 1));
                        TextView providerMark = text(id.equals(selectedProviderId) ? "✓" : "›", 18, CYAN, true);
                        providerMark.setGravity(Gravity.CENTER);
                        providerRow.addView(providerMark, new LinearLayout.LayoutParams(dp(28), -2));
                        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(-1, -2);
                        rowParams.bottomMargin = dp(7);
                        providerPanel.addView(providerRow, rowParams);
                        providerRow.setOnClickListener(v -> {
                            selectedProviderId = id;
                            modelButton.setText(label + "  ▾");
                            ((AlertDialog) v.getTag()).dismiss();
                        });
                        added++;
                    }
                    if (added == 0) {
                        modelButton.setText("ارائه‌دهنده‌ای فعال نیست  ▾");
                        Toast.makeText(this, "در حال حاضر هیچ ارائه‌دهندهٔ پیکربندی‌شده‌ای در SYNORA فعال نیست.", Toast.LENGTH_LONG).show();
                    } else {
                        AlertDialog providerDialog = new AlertDialog.Builder(this)
                            .setTitle("انتخاب ارائه‌دهنده")
                            .setView(providerPanel)
                            .setNegativeButton("بستن", null)
                            .create();
                        for (int i = 0; i < providerPanel.getChildCount(); i++) {
                            View row = providerPanel.getChildAt(i);
                            row.setTag(providerDialog);
                        }
                        providerDialog.setOnShowListener(dialog -> {
                            if (providerDialog.getWindow() != null) {
                                providerDialog.getWindow().setBackgroundDrawable(shape(BG, LINE, 20));
                            }
                            providerDialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(CYAN);
                        });
                        modelButton.setText("انتخاب ارائه‌دهنده  ▾");
                        providerDialog.show();
                    }
                } catch (Exception e) {
                    modelButton.setText("خطا در فهرست  ▾");
                    Toast.makeText(this, "پاسخ دریافتی از SYNORA قابل‌خواندن نبود (HTTP " + httpStatus + ").", Toast.LENGTH_LONG).show();
                }
            });
        });
    }

    @Override protected void onDestroy() {
        super.onDestroy();
        network.shutdownNow();
    }

    private void addPromptChip(LinearLayout content, String label) {
        TextView chip = text(label, 11, TEXT, false);
        chip.setPadding(dp(13), dp(11), dp(13), dp(11));
        chip.setBackground(shape(PANEL, LINE, 13));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(8);
        content.addView(chip, params);
    }

    private void addHero(LinearLayout content) {
        LinearLayout hero = vertical();
        hero.setPadding(dp(18), dp(20), dp(18), dp(20));
        hero.setBackground(shape(Color.rgb(13, 36, 61), Color.rgb(39, 92, 130), 22));
        LinearLayout brandLine = horizontal();
        ImageView heroLogo = new ImageView(this);
        heroLogo.setImageResource(R.drawable.synora_logo);
        heroLogo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        brandLine.addView(heroLogo, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView brandText = text("SYNORA  /  فضای کاری هوشمند", 11, CYAN, true);
        LinearLayout.LayoutParams brandTextParams = new LinearLayout.LayoutParams(-2, -2);
        brandTextParams.setMargins(dp(10), 0, 0, 0);
        brandLine.addView(brandText, brandTextParams);
        hero.addView(brandLine);
        TextView title = text("همه ابزارها،\nدر یک اپلیکیشن مستقل.", 25, TEXT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(-1, -2);
        titleParams.topMargin = dp(12);
        hero.addView(title, titleParams);
        TextView subtitle = text("گفتگو، ساخت تصویر و ویدیو، تاریخچه و مدیریت ابزارها؛ با صفحه‌های اختصاصی اندروید.", 12, MUTED, false);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(-1, -2);
        subParams.topMargin = dp(9);
        hero.addView(subtitle, subParams);
        Button startChat = button("شروع گفتگوی جدید  ➤", true);
        LinearLayout.LayoutParams chatParams = new LinearLayout.LayoutParams(-1, dp(48));
        chatParams.topMargin = dp(16);
        hero.addView(startChat, chatParams);
        startChat.setOnClickListener(v -> showPage("chat"));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(22);
        content.addView(hero, params);
    }

    private void addSectionTitle(LinearLayout content, String title, String subtitle) {
        LinearLayout row = horizontal();
        TextView heading = text(title, 18, TEXT, true);
        row.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        row.addView(text(subtitle, 10, MUTED, false));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(12);
        content.addView(row, params);
    }

    private void addCard(LinearLayout content, String icon, String title, String detail, String destination) {
        LinearLayout card = horizontal();
        card.setPadding(dp(14), dp(13), dp(14), dp(13));
        card.setBackground(shape(PANEL, LINE, 16));
        TextView symbol = text(icon, 21, CYAN, true);
        symbol.setGravity(Gravity.CENTER);
        symbol.setBackground(shape(PANEL_ALT, 0, 12));
        card.addView(symbol, new LinearLayout.LayoutParams(dp(44), dp(44)));
        LinearLayout labels = vertical();
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(0, -2, 1);
        labelParams.setMargins(dp(12), 0, dp(8), 0);
        labels.addView(text(title, 13, TEXT, true));
        TextView detailView = text(detail, 10, MUTED, false);
        LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(-1, -2);
        detailParams.topMargin = dp(4);
        labels.addView(detailView, detailParams);
        card.addView(labels, labelParams);
        card.addView(text("‹", 25, MUTED, false));
        card.setClickable(true);
        card.setFocusable(true);
        card.setOnClickListener(v -> showPage(destination));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(10);
        content.addView(card, params);
    }

    private void addInfoPanel(LinearLayout content, String message) {
        TextView panel = text(message, 13, MUTED, false);
        panel.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        panel.setPadding(dp(16), dp(16), dp(16), dp(16));
        panel.setBackground(shape(PANEL, LINE, 16));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(10);
        content.addView(panel, params);
    }

    private Button button(String title, boolean primary) {
        Button button = new Button(this);
        button.setText(title);
        button.setTextSize(13);
        button.setAllCaps(false);
        button.setTextColor(primary ? Color.rgb(5, 23, 38) : TEXT);
        button.setBackground(shape(primary ? CYAN : PANEL_ALT, primary ? 0 : LINE, 14));
        return button;
    }

    private View buildNavigation(String active) {
        LinearLayout nav = horizontal();
        nav.setPadding(dp(5), dp(7), dp(5), dp(7));
        nav.setBackgroundColor(Color.rgb(10, 21, 38));
        String[][] items = {
            {"home", "⌂", "خانه"},
            {"chat", "◉", "گفتگو"},
            {"media", "▧", "تصویر"},
            {"video", "▶", "ویدیو"},
            {"history", "◷", "تاریخچه"},
            {"settings", "⚙", "تنظیمات"}
        };
        for (String[] item : items) {
            LinearLayout cell = vertical();
            cell.setGravity(Gravity.CENTER);
            TextView icon = text(item[1], 17, active.equals(item[0]) ? CYAN : MUTED, true);
            icon.setGravity(Gravity.CENTER);
            TextView label = text(item[2], 9, active.equals(item[0]) ? CYAN : MUTED, active.equals(item[0]));
            label.setGravity(Gravity.CENTER);
            cell.addView(icon);
            cell.addView(label);
            cell.setPadding(0, dp(3), 0, dp(3));
            cell.setClickable(true);
            cell.setOnClickListener(v -> showPage(item[0]));
            nav.addView(cell, new LinearLayout.LayoutParams(0, -2, 1));
        }
        return nav;
    }

    @Override public void onBackPressed() {
        if (!"home".equals(currentPage)) {
            showPage("home");
        } else {
            super.onBackPressed();
        }
    }
}
