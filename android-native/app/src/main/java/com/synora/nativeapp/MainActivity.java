package com.synora.nativeapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.content.Intent;
import android.content.ClipboardManager;
import android.content.ClipData;
import android.net.Uri;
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
import android.text.TextWatcher;
import android.text.Editable;
import android.widget.PopupMenu;
import android.widget.LinearLayout;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.database.Cursor;
import android.provider.OpenableColumns;

/**
 * Native-first SYNORA shell.
 * This milestone contains navigation and screen scaffolding only.
 * Network/API integration is intentionally deferred to later approved stages.
 */
public class MainActivity extends Activity {
    private static final int BG = Ui.BG;
    private static final int PANEL = Ui.PANEL;
    private static final int PANEL_ALT = Ui.PANEL_HI;
    private static final int LINE = Ui.STROKE;
    private static final int TEXT = Ui.TEXT;
    private static final int MUTED = Ui.MUTED;
    private static final int CYAN = Ui.CYAN;
    private static final String API_BASE = "https://synora-web.saeidsalimissb76.workers.dev";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String selectedProviderId = "manus";
    private String selectedModelId;
    private String pendingMessage;
    private String pendingIdempotencyKey;
    private String pendingTaskId;
    private TextView pendingAssistantBubble;
    private String currentPage = "home";
    private LinearLayout root;
    private JSONArray historyChats = new JSONArray();
    private JSONArray historyTrash = new JSONArray();
    private String historySearchQuery = "";
    private int historySortMode = 0;
    private volatile long historyUpdatedAt = -1L;
    private boolean historyLoaded = false;
    private String activeChatId;
    private JSONObject activeChat;
    private LinearLayout activeMessageList;
    private LinearLayout chatComposer;
    private Typeface appTypeface;
    private EditText activeChatInput;
    private Button activeChatSend;
    private View activeWelcome;
    private View activeSuggestions;
    private static final int SAVE_IMAGE_REQUEST = 4101;
    private static final int PICK_CHAT_FILE_REQUEST = 4105;
    private JSONArray pendingChatAttachments = new JSONArray();
    private LinearLayout pendingAttachmentStrip;
    private boolean chatAttachmentUploading = false;
    private static final int PICK_VIDEO_IMAGE_REQUEST = 4106;
    private JSONObject selectedVideoImage;
    private TextView videoImageStatus;
    private boolean videoImageUploading = false;
    private static final String KEY_VIDEO_REQUEST = "video_job_request_key";
    private static final String KEY_VIDEO_FINGERPRINT = "video_job_fingerprint";
    private byte[] pendingSaveImage;
    private String pendingSaveFilename = "SYNORA-image.jpg";
    private static final String PREFS = "synora_native";
    private static final String KEY_ACTIVE_CHAT = "active_chat_id";
    private static final String KEY_CHAT_DRAFT = "chat_draft";
    private static final String KEY_PENDING_ATTACHMENTS = "pending_chat_attachments";
    private static final String KEY_IMAGE_PROMPT = "image_job_prompt";
    private static final String KEY_IMAGE_ID = "image_job_id";
    private static final String KEY_IMAGE_REQUEST = "image_job_request_key";
    private static final String KEY_IMAGE_STATE = "image_job_state";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        android.content.SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        selectedProviderId = prefs.getString("provider_id", "manus");
        selectedModelId = prefs.getString("model_id", null);
        activeChatId = prefs.getString(KEY_ACTIVE_CHAT, null);
        try { pendingChatAttachments = new JSONArray(prefs.getString(KEY_PENDING_ATTACHMENTS, "[]")); } catch (Exception ignored) { pendingChatAttachments = new JSONArray(); }
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(0);
        appTypeface = Ui.regular(this);
        showPage("home");
    }

    private void recordLocalStatusLog(String message) {
        try {
            android.content.SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            JSONArray entries = new JSONArray(prefs.getString("status_log_v1", "[]"));
            JSONArray next = new JSONArray();
            String safe = message == null ? "خطای نامشخص" : message.replaceAll("[\\r\\n]+", " ");
            if (safe.length() > 700) safe = safe.substring(0, 700);
            next.put(new JSONObject().put("at", System.currentTimeMillis()).put("label", safe));
            for (int i = 0; i < entries.length() && next.length() < 100; i++) { JSONObject item = entries.optJSONObject(i); if (item != null) next.put(item); }
            prefs.edit().putString("status_log_v1", next.toString()).apply();
        } catch (Exception ignored) { }
    }

    private void attachDraftPersistence(EditText input) {
        input.setText(getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_CHAT_DRAFT, ""));
        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence value, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence value, int start, int before, int count) { getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_CHAT_DRAFT, value == null ? "" : value.toString()).apply(); }
            @Override public void afterTextChanged(Editable value) { }
        });
    }
    private void persistPendingChatAttachments() { getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_PENDING_ATTACHMENTS, pendingChatAttachments.toString()).apply(); }
    private void saveImageJob(String prompt, String key, String imageId, String state) {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_IMAGE_PROMPT, prompt == null ? "" : prompt).putString(KEY_IMAGE_REQUEST, key == null ? "" : key).putString(KEY_IMAGE_ID, imageId == null ? "" : imageId).putString(KEY_IMAGE_STATE, state == null ? "" : state).apply();
    }
    private void renderPendingAttachments() {
        if (pendingAttachmentStrip == null) return;
        pendingAttachmentStrip.removeAllViews();
        if (pendingChatAttachments == null || pendingChatAttachments.length() == 0) { pendingAttachmentStrip.setVisibility(View.GONE); return; }
        pendingAttachmentStrip.setVisibility(View.VISIBLE);
        TextView heading = text("پیوست‌های آمادهٔ ارسال", 10, MUTED, true);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(-1, -2); hp.bottomMargin = dp(5); pendingAttachmentStrip.addView(heading, hp);
        for (int i = 0; i < pendingChatAttachments.length(); i++) {
            final int index = i;
            JSONObject item = pendingChatAttachments.optJSONObject(i);
            if (item == null) continue;
            LinearLayout chip = horizontal(); chip.setGravity(Gravity.CENTER_VERTICAL); chip.setPadding(dp(10), dp(6), dp(8), dp(6)); chip.setBackground(shape(0xFF18254B, 0xFF40558D, 12));
            TextView filename = text("📎  " + item.optString("filename", "فایل پیوست"), 11, TEXT, false);
            filename.setSingleLine(true); filename.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
            chip.addView(filename, new LinearLayout.LayoutParams(0, -2, 1));
            TextView remove = text("×", 19, 0xFFFF9A9A, true); remove.setGravity(Gravity.CENTER); remove.setPadding(dp(9), 0, dp(9), 0); remove.setContentDescription("حذف پیوست");
            chip.addView(remove, new LinearLayout.LayoutParams(dp(34), dp(30)));
            remove.setOnClickListener(v -> { JSONArray updated = new JSONArray(); for (int k = 0; k < pendingChatAttachments.length(); k++) if (k != index) updated.put(pendingChatAttachments.opt(k)); pendingChatAttachments = updated; persistPendingChatAttachments(); renderPendingAttachments(); });
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(-1, -2); cp.bottomMargin = dp(5); pendingAttachmentStrip.addView(chip, cp);
        }
    }
    private void addHomeProviderSelector(LinearLayout content) {
        LinearLayout row = horizontal(); row.setGravity(Gravity.CENTER_VERTICAL); row.setPadding(dp(12), dp(8), dp(12), dp(8)); row.setBackground(shape(PANEL, LINE, 15));
        LinearLayout labelBox = vertical(); labelBox.addView(text("مدل هوش مصنوعی", 12, TEXT, true)); labelBox.addView(text("ارائه‌دهندهٔ فعال", 9, MUTED, false));
        row.addView(labelBox, new LinearLayout.LayoutParams(0, -2, 1));
        String label = "openrouter".equals(selectedProviderId) ? (selectedModelId == null ? "OpenRouter · خودکار" : "OpenRouter · انتخابی") : ("gemini".equals(selectedProviderId) ? "Google Gemini" : "Manus");
        Button selector = button(label + "  ⌄", false); selector.setTextSize(11); row.addView(selector);
        selector.setOnClickListener(v -> loadProviders(selector));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.bottomMargin = dp(13); content.addView(row, params);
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
        view.setTypeface(bold ? Ui.bold(this) : Ui.regular(this));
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
        if ("tools".equals(page)) { startActivity(new Intent(this, NativeManagementActivity.class)); return; }
        currentPage = page;
        chatComposer = null;
        getWindow().setSoftInputMode(("chat".equals(page) || "home".equals(page)) ? (android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN) : android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
        root = vertical();
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(BG);
        // Keep the native chat composer above the IME on Android 15+ edge-to-edge devices.
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int bottomInset = 0;
            int topInset = 0;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets ime = insets.getInsets(android.view.WindowInsets.Type.ime());
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.navigationBars());
                android.graphics.Insets status = insets.getInsets(android.view.WindowInsets.Type.statusBars());
                bottomInset = Math.max(0, ime.bottom - bars.bottom);
                topInset = status.top;
            } else {
                bottomInset = insets.getSystemWindowInsetBottom();
                topInset = insets.getSystemWindowInsetTop();
            }
            view.setPadding(view.getPaddingLeft(), topInset, view.getPaddingRight(), bottomInset);
            return insets;
        });

        LinearLayout header = horizontal();
        header.setPadding(dp(20), dp(14), dp(20), dp(10));
        View management = Ui.glassIconButton(this, R.drawable.ic_apps, 0xFF8FA8FF, 44, 22, 15);
        management.setContentDescription("ابزارها");
        management.setOnClickListener(v -> startActivity(new Intent(this, NativeManagementActivity.class)));
        header.addView(management, new LinearLayout.LayoutParams(dp(44), dp(44)));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.synora_logo_png);
        logo.setContentDescription("SYNORA");
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(44), dp(44));
        logoParams.setMargins(dp(10), 0, 0, 0);
        header.addView(logo, logoParams);
        LinearLayout brand = vertical();
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(0, -2, 1);
        brandParams.setMargins(dp(11), 0, 0, 0);
        TextView wordmark = text("SYNORA", 20, TEXT, true);
        wordmark.setLetterSpacing(0.05f);
        brand.addView(wordmark);
        brand.addView(text("فضای کاری هوشمند", 10, MUTED, false));
        header.addView(brand, brandParams);
        TextView pageName = text(pageTitle(page), 11, CYAN, true);
        header.addView(pageName);
        root.addView(header);

        View divider = new View(this);
        divider.setBackgroundColor(0x00000000);
        root.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setClipToPadding(false);
        LinearLayout content = vertical();
        content.setPadding(dp(24), dp(20), dp(24), dp(28));
        scroll.addView(content);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        buildPageContent(content, page);

        if (("chat".equals(page) || "home".equals(page)) && chatComposer != null) {
            LinearLayout.LayoutParams composerParams = new LinearLayout.LayoutParams(-1, -2);
            composerParams.setMargins(dp(12), dp(6), dp(12), dp(8));
            root.addView(chatComposer, composerParams);
        }
        if (!"chat".equals(page)) root.addView(buildNavigation(page));
        setContentView(root);
    }

    private String pageTitle(String page) {
        switch (page) {
            case "chat": return "گفتگو";
            case "media": return "استودیوی تصویر";
            case "gallery": return "گالری رسانه";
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
        if ("history".equals(page)) {
            addHistoryScreen(content);
            return;
        }
        if ("media".equals(page)) {
            addImageStudioScreen(content);
            return;
        }
        if ("gallery".equals(page)) {
            addGalleryScreen(content);
            return;
        }
        if ("video".equals(page)) {
            addVideoStudioScreen(content);
            return;
        }
        if ("home".equals(page)) {
            addHomeProviderSelector(content);
            addHero(content);
            return;
        }
        if ("settings".equals(page)) {
            addSettingsScreen(content);
            return;
        }
        addSectionTitle(content, pageTitle(page), "مدیریت ابزارهای SYNORA");
        addInfoPanel(content, "برای دسترسی به ابزارهای مدیریتی، پشتیبان‌گیری، صندوق درخواست‌ها، گزارش‌ها و ساخت APK از مرکز مدیریت استفاده کن.");
        Button openManagement = button("بازکردن مرکز مدیریت SYNORA", true);
        content.addView(openManagement, new LinearLayout.LayoutParams(-1, dp(50)));
        openManagement.setOnClickListener(v -> startActivity(new Intent(this, NativeManagementActivity.class)));
        Button home = button("بازگشت به خانه", false);
        LinearLayout.LayoutParams homeParams = new LinearLayout.LayoutParams(-1, dp(46));
        homeParams.topMargin = dp(9);
        content.addView(home, homeParams);
        home.setOnClickListener(v -> showPage("home"));
    }

    private void addSettingsScreen(LinearLayout content) {
        addSectionTitle(content, "تنظیمات SYNORA", "اتصال امن و مدیریت فضای کاری");
        addInfoPanel(content, "توکن اتصال فقط روی همین دستگاه و با Android Keystore به‌صورت رمزگذاری‌شده نگهداری می‌شود؛ داخل APK یا کد برنامه قرار نمی‌گیرد.");
        Button token = button("تنظیم یا تغییر توکن SYNORA", true);
        LinearLayout.LayoutParams tokenParams = new LinearLayout.LayoutParams(-1, dp(50));
        tokenParams.bottomMargin = dp(9);
        content.addView(token, tokenParams);
        token.setOnClickListener(v -> showTokenDialog(null));

        Button providers = button("انتخاب ارائه‌دهنده و مدل هوش مصنوعی", false);
        LinearLayout.LayoutParams providerParams = new LinearLayout.LayoutParams(-1, dp(48));
        providerParams.bottomMargin = dp(9);
        content.addView(providers, providerParams);
        providers.setOnClickListener(v -> loadProviders(providers));

        Button management = button("مرکز مدیریت کامل SYNORA", false);
        LinearLayout.LayoutParams managementParams = new LinearLayout.LayoutParams(-1, dp(48));
        managementParams.bottomMargin = dp(9);
        content.addView(management, managementParams);
        management.setOnClickListener(v -> startActivity(new Intent(this, NativeManagementActivity.class)));

        Button health = button("سلامت سرویس و آمار مصرف", false);
        content.addView(health, new LinearLayout.LayoutParams(-1, dp(48)));
        health.setOnClickListener(v -> {
            Intent intent = new Intent(this, NativeManagementActivity.class);
            intent.putExtra("open_monitoring", true);
            startActivity(intent);
        });
    }


    private void addChatScreen(LinearLayout content) {
        addSectionTitle(content, "گفتگوی هوشمند", "فضای اختصاصی گفتگو");
        Button newChatButton = button("گفتگوی جدید", false);
        LinearLayout.LayoutParams newChatParams = new LinearLayout.LayoutParams(-1, dp(44));
        newChatParams.bottomMargin = dp(12);
        content.addView(newChatButton, newChatParams);
        newChatButton.setOnClickListener(v -> startNewChat());
        LinearLayout modelRow = horizontal();
        modelRow.setPadding(dp(13), dp(10), dp(13), dp(10));
        modelRow.setBackground(shape(PANEL, LINE, 14));
        modelRow.addView(text("مدل فعال", 11, MUTED, false), new LinearLayout.LayoutParams(0, -2, 1));
        String activeProviderLabel = "openrouter".equals(selectedProviderId)
            ? (selectedModelId == null ? "OpenRouter · مدل خودکار" : "OpenRouter · مدل انتخابی")
            : ("gemini".equals(selectedProviderId) ? "Google Gemini" : "Manus");
        Button modelButton = button(activeProviderLabel + "", false);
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
        mark.setImageResource(R.drawable.synora_logo_png);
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
        activeMessageList = messageList;
        activeWelcome = welcome;
        activeSuggestions = suggestions;

        LinearLayout composer = vertical();
        composer.setPadding(dp(8), dp(7), dp(8), dp(7));
        composer.setBackground(Ui.gradient(this, 0xFF141B52, 0xFF0D1340, 0xFF5B4BD6, 26));
        pendingAttachmentStrip = vertical(); pendingAttachmentStrip.setPadding(dp(5), dp(2), dp(5), dp(4)); composer.addView(pendingAttachmentStrip); renderPendingAttachments();
        LinearLayout composerRow = horizontal(); composerRow.setGravity(Gravity.CENTER_VERTICAL); composerRow.setLayoutDirection(View.LAYOUT_DIRECTION_LTR); composer.addView(composerRow, new LinearLayout.LayoutParams(-1, -2));

        ImageView attach = Ui.icon(this, R.drawable.ic_attach, 0xFFA9B8FF, 24);
        attach.setPadding(dp(8), dp(8), dp(8), dp(8));
        attach.setBackground(Ui.ripple(Ui.fill(this, 0x00000000, 0, 22)));
        composerRow.addView(attach, new LinearLayout.LayoutParams(dp(42), dp(42)));

        EditText input = new EditText(this);
        attachDraftPersistence(input);
        input.setTextColor(TEXT);
        input.setHintTextColor(MUTED);
        input.setHint("پیامت را بنویس...");
        input.setTextSize(14);
        input.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        input.setMinLines(1);
        input.setMaxLines(4);
        input.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        input.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setBackgroundColor(Color.TRANSPARENT);
        input.setPadding(dp(10), dp(6), dp(10), dp(6));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(0, -2, 1);
        composerRow.addView(input, inputParams);

        Button send = new Ui.IconSendButton(this, R.drawable.ic_send, 44, 20);
        send.setText("↑");
        composerRow.addView(send, new LinearLayout.LayoutParams(-2, dp(44)));
        activeChatInput = input;
        activeChatSend = send;
        chatComposer = composer;

        attach.setOnClickListener(v -> {
            if (chatAttachmentUploading) { Toast.makeText(this, "بارگذاری پیوست قبلی هنوز تمام نشده است.", Toast.LENGTH_SHORT).show(); return; }
            if (pendingChatAttachments.length() >= 4) { Toast.makeText(this, "حداکثر ۴ فایل می‌توان پیوست کرد.", Toast.LENGTH_LONG).show(); return; }
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            pick.setType("*/*");
            pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"application/pdf", "text/plain", "image/png", "image/jpeg", "image/webp", "application/zip", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(pick, PICK_CHAT_FILE_REQUEST);
        });
        input.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_SEND) { send.performClick(); return true; }
            return false;
        });
        send.setOnClickListener(v -> {
            if (pendingIdempotencyKey != null && pendingMessage != null && !isPendingSubmitted()) {
                submitPendingTask(send);
            } else if (pendingTaskId != null) {
                pollExistingTask(send);
            } else if (pendingIdempotencyKey != null && pendingMessage != null) {
                submitPendingTask(send);
            } else {
                String message = input.getText().toString().trim();
                if (message.isEmpty()) {
                    Toast.makeText(this, "اول پیامت را بنویس.", Toast.LENGTH_SHORT).show();
                } else {
                    input.setText("");
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_CHAT_DRAFT).apply();
                    beginChatMessage(message, send);
                }
            }
        });
        renderActiveChat();
        send.setEnabled(historyLoaded);
        loadHistory(false, () -> {
            renderActiveChat();
            send.setEnabled(true);
        });
    }




    private void addImageStudioScreen(LinearLayout content) {
        addSectionTitle(content, "استودیوی تصویر", "ساخت تصویر با FLUX رایگان");
        addInfoPanel(content, "توضیحت را به فارسی بنویس. SYNORA از مسیر فعلی Worker استفاده می‌کند؛ سهمیه فقط با زدن دکمهٔ ساخت تصویر مصرف می‌شود.");
        TextView quota = text("در حال دریافت سهمیه…", 11, MUTED, false);
        quota.setPadding(dp(12), dp(10), dp(12), dp(10));
        quota.setBackground(shape(PANEL, LINE, 12));
        LinearLayout.LayoutParams quotaParams = new LinearLayout.LayoutParams(-1, -2);
        quotaParams.bottomMargin = dp(12);
        content.addView(quota, quotaParams);

        EditText prompt = new EditText(this);
        prompt.setTextColor(TEXT);
        prompt.setHintTextColor(MUTED);
        prompt.setHint("مثلاً: یک منظرهٔ کوهستانی در غروب، سبک واقع‌گرایانه…");
        prompt.setTextSize(14);
        prompt.setMinLines(4);
        prompt.setMaxLines(7);
        prompt.setGravity(Gravity.TOP | Gravity.RIGHT);
        prompt.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        prompt.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        prompt.setPadding(dp(14), dp(13), dp(14), dp(13));
        prompt.setBackground(shape(PANEL, LINE, 15));
        String savedImagePrompt = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_IMAGE_PROMPT, "");
        if (!savedImagePrompt.isEmpty()) prompt.setText(savedImagePrompt);
        prompt.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence value, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence value, int start, int before, int count) {
                android.content.SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                prefs.edit().putString(KEY_IMAGE_PROMPT, value == null ? "" : value.toString()).apply();
                if (!"working".equals(prefs.getString(KEY_IMAGE_STATE, ""))) prefs.edit().remove(KEY_IMAGE_ID).remove(KEY_IMAGE_REQUEST).putString(KEY_IMAGE_STATE, "draft").apply();
            }
            @Override public void afterTextChanged(Editable value) { }
        });
        content.addView(prompt, new LinearLayout.LayoutParams(-1, -2));

        Button generate = button("ساخت تصویر", true);
        LinearLayout.LayoutParams generateParams = new LinearLayout.LayoutParams(-1, dp(50));
        generateParams.topMargin = dp(12);
        content.addView(generate, generateParams);

        TextView status = text("پس از ساخت، تصویر در همین صفحه و گالری SYNORA نمایش داده می‌شود.", 11, MUTED, false);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(-1, -2);
        statusParams.topMargin = dp(10);
        content.addView(status, statusParams);

        ImageView preview = new ImageView(this);
        preview.setAdjustViewBounds(true);
        preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
        preview.setBackground(shape(PANEL, LINE, 16));
        preview.setVisibility(View.GONE);
        LinearLayout.LayoutParams previewParams = new LinearLayout.LayoutParams(-1, -2);
        previewParams.topMargin = dp(16);
        content.addView(preview, previewParams);

        Button save = button("ذخیره تصویر در گوشی", false);
        save.setVisibility(View.GONE);
        LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(-1, dp(46));
        saveParams.topMargin = dp(10);
        content.addView(save, saveParams);
        final byte[][] latestImage = new byte[1][];
        save.setOnClickListener(v -> {
            if (latestImage[0] == null) return;
            pendingSaveImage = latestImage[0];
            pendingSaveFilename = "SYNORA-" + System.currentTimeMillis() + ".jpg";
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/jpeg");
            intent.putExtra(Intent.EXTRA_TITLE, pendingSaveFilename);
            startActivityForResult(intent, SAVE_IMAGE_REQUEST);
        });

        generate.setEnabled(false);
        loadHistory(false, () -> {
            generate.setEnabled(true);
            loadImageQuota(quota);
        });
        generate.setOnClickListener(v -> generateImage(prompt, generate, status, preview, save, latestImage, quota));
        android.content.SharedPreferences imagePrefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String savedImageId = imagePrefs.getString(KEY_IMAGE_ID, "");
        String savedImageState = imagePrefs.getString(KEY_IMAGE_STATE, "");
        if (savedImageId.matches("[a-f0-9]{32}")) loadSavedImage(savedImageId, savedImagePrompt, status, preview, save, latestImage);
        else if ("working".equals(savedImageState) && !savedImagePrompt.isEmpty()) { status.setText("درخواست قبلی پیدا شد؛ در حال بازیابی نتیجه…"); generate.post(() -> generateImage(prompt, generate, status, preview, save, latestImage, quota)); }
    }

    private void loadSavedImage(String imageId, String prompt, TextView status, ImageView preview, Button save, byte[][] latestImage) {
        status.setText("در حال بازیابی تصویر قبلی…");
        final String token;
        try { token = SecureTokenStore.read(this); } catch (Exception e) { status.setText("خواندن توکن برای بازیابی تصویر ناموفق بود."); return; }
        if (token == null || token.isEmpty()) { status.setText("برای بازیابی تصویر به SYNORA متصل شو."); return; }
        network.execute(() -> { try { byte[] bytes = requestBytes("/api/images/" + imageId, token); Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length); mainHandler.post(() -> { latestImage[0] = bytes; if (bitmap != null) { preview.setImageBitmap(bitmap); preview.setVisibility(View.VISIBLE); save.setVisibility(View.VISIBLE); status.setText("تصویر قبلی بازیابی شد."); } else status.setText("فایل تصویر دریافت شد اما نمایش آن ممکن نیست."); }); } catch (Exception e) { mainHandler.post(() -> status.setText("بازیابی تصویر ناموفق بود؛ می‌توانی درخواست را دوباره پیگیری کنی.")); } });
    }

    private void loadImageQuota(TextView target) {
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { target.setText("خواندن توکن ناموفق بود."); return; }
        if (token == null || token.isEmpty()) { target.setText("برای مشاهده سهمیه، ابتدا به SYNORA متصل شو."); return; }
        network.execute(() -> {
            try {
                JSONObject data = requestJson("/api/images/quota", "GET", token, null);
                String label = data.optBoolean("ok", true)
                    ? "سهمیهٔ امروز: " + data.optInt("remaining", -1) + " باقی‌مانده از " + data.optInt("limit", 0)
                    : data.optString("error", "سهمیه در دسترس نیست.");
                mainHandler.post(() -> target.setText(label));
            } catch (Exception e) {
                mainHandler.post(() -> target.setText("وضعیت سهمیه فعلاً قابل دریافت نیست."));
            }
        });
    }

    private void generateImage(EditText prompt, Button generate, TextView status, ImageView preview,
                               Button save, byte[][] latestImage, TextView quota) {
        String description = prompt.getText().toString().trim();
        if (description.isEmpty()) {
            prompt.setError("توضیح تصویر را وارد کن.");
            return;
        }
        if (description.length() > 2048) {
            prompt.setError("توضیح تصویر حداکثر ۲۰۴۸ نویسه باشد.");
            return;
        }
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show(); return; }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> generateImage(prompt, generate, status, preview, save, latestImage, quota));
            return;
        }
        android.content.SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String oldPrompt = prefs.getString(KEY_IMAGE_PROMPT, "");
        String oldKey = prefs.getString(KEY_IMAGE_REQUEST, "");
        String oldState = prefs.getString(KEY_IMAGE_STATE, "");
        String idempotencyKey = description.equals(oldPrompt) && "working".equals(oldState) && !oldKey.isEmpty() ? oldKey : UUID.randomUUID().toString();
        saveImageJob(description, idempotencyKey, "", "working");
        prompt.setEnabled(false);
        generate.setEnabled(false);
        generate.setText("در حال ساخت تصویر…");
        status.setText("درخواست به SYNORA ارسال شد؛ ممکن است کمی زمان ببرد.");
        preview.setVisibility(View.GONE);
        save.setVisibility(View.GONE);
        network.execute(() -> {
            try {
                JSONObject response = null;
                if ("working".equals(oldState) && idempotencyKey.equals(oldKey)) {
                    JSONObject check = requestJson("/api/idempotency/status", "POST", token, new JSONObject().put("key", idempotencyKey));
                    if (check.optBoolean("found")) {
                        if ("completed".equals(check.optString("state"))) response = check.optJSONObject("response");
                        else {
                            JSONObject lastError = check.optJSONObject("last_error");
                            String code = lastError == null ? "" : lastError.optString("code", "");
                            boolean safeRetry = "IMAGE_PROMPT_TRANSLATION_FAILED".equals(code) || "IMAGE_EDIT_TRANSLATION_FAILED".equals(code);
                            if (!safeRetry) throw new Exception("درخواست قبلی هنوز در حال پردازش است یا نتیجه‌اش نامشخص مانده؛ برای جلوگیری از ساخت تکراری، دوباره ارسال نشد. کمی بعد دوباره وضعیت را بررسی کن.");
                        }
                    }
                }
                if (response == null) {
                    JSONObject body = new JSONObject();
                    body.put("prompt", description);
                    body.put("idempotency_key", idempotencyKey);
                    response = requestJson("/api/images/generate", "POST", token, body);
                }
                JSONObject image = response.optJSONObject("image");
                String imageId = image == null ? "" : image.optString("id", "");
                if (!response.optBoolean("ok") || !imageId.matches("[a-f0-9]{32}")) {
                    throw new Exception(response.optString("error", "شناسه تصویر از سرور دریافت نشد."));
                }
                saveImageJob(description, idempotencyKey, imageId, "ready");
                byte[] bytes = requestBytes("/api/images/" + imageId, token);
                if (bytes.length < 100) throw new Exception("فایل تصویر دریافتی معتبر نیست.");
                final JSONObject quotaData = response.optJSONObject("quota");
                mainHandler.post(() -> {
                    latestImage[0] = bytes;
                    Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                    if (bitmap == null) {
                        status.setText("تصویر دریافت شد اما باز کردن آن ناموفق بود.");
                    } else {
                        preview.setImageBitmap(bitmap);
                        preview.setVisibility(View.VISIBLE);
                        save.setVisibility(View.VISIBLE);
                        status.setText("تصویر ساخته و به گالری اضافه شد.");
                    }
                    if (quotaData != null) quota.setText("سهمیهٔ امروز: " + quotaData.optInt("remaining", 0) + " باقی‌مانده از " + quotaData.optInt("limit", 0));
                    saveGeneratedImageToHistory(description, imageId);
                    prompt.setEnabled(true);
                    Toast.makeText(this, "تصویر ساخته شد و در گالری قرار گرفت.", Toast.LENGTH_LONG).show();
                    generate.setEnabled(true);
                    generate.setText("ساخت تصویر");
                });
            } catch (Exception e) {
                recordLocalStatusLog("ساخت تصویر: " + e.getMessage());
                mainHandler.post(() -> {
                    status.setText("ساخت تصویر انجام نشد: " + e.getMessage());
                    prompt.setEnabled(true);
                    generate.setEnabled(true);
                    generate.setText("تلاش دوباره");
                    Toast.makeText(this, "ساخت تصویر ناموفق بود؛ سهمیه در صورت خطای قبل از تولید مصرف نمی‌شود.", Toast.LENGTH_LONG).show();
                });
            }
        });
    }

    private byte[] requestBytes(String path, String token) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(API_BASE + path).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(90000);
        connection.setRequestProperty("Accept", "image/*");
        connection.setRequestProperty("Authorization", "Bearer " + token);
        int status = connection.getResponseCode();
        java.io.InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        if (stream != null) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = stream.read(buffer)) != -1) bytes.write(buffer, 0, count);
            stream.close();
        }
        connection.disconnect();
        if (status < 200 || status >= 300) {
            String message = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
            try { throw new Exception(new JSONObject(message).optString("error", "دریافت تصویر ناموفق بود (HTTP " + status + ").")); }
            catch (org.json.JSONException ignored) { throw new Exception("دریافت تصویر ناموفق بود (HTTP " + status + ")."); }
        }
        return bytes.toByteArray();
    }

    private void saveGeneratedImageToHistory(String prompt, String imageId) {
        try {
            String chatId = UUID.randomUUID().toString();
            long now = System.currentTimeMillis();
            JSONObject media = new JSONObject();
            media.put("type", "image");
            media.put("id", imageId);
            media.put("prompt", prompt);
            JSONArray messages = new JSONArray();
            messages.put(new JSONObject().put("role", "user").put("content", prompt).put("at", now));
            messages.put(new JSONObject().put("role", "assistant").put("content", "تصویر آماده شد.").put("media", media).put("at", now));
            JSONObject chat = new JSONObject();
            chat.put("id", chatId);
            chat.put("title", "تصویر: " + prompt.substring(0, Math.min(34, prompt.length())));
            chat.put("provider_id", "manus");
            chat.put("task_id", JSONObject.NULL);
            chat.put("lastAnswer", "تصویر آماده شد.");
            chat.put("createdAt", now);
            chat.put("updatedAt", now);
            chat.put("messages", messages);
            JSONArray updated = new JSONArray();
            updated.put(chat);
            for (int i = 0; i < historyChats.length(); i++) {
                JSONObject existing = historyChats.optJSONObject(i);
                if (existing != null) updated.put(existing);
            }
            historyChats = updated;
            persistHistory();
        } catch (Exception e) {
            Toast.makeText(this, "تصویر ساخته شد، اما ثبت آن در تاریخچه انجام نشد.", Toast.LENGTH_LONG).show();
        }
    }

    private void addVideoStudioScreen(LinearLayout content) {
        addSectionTitle(content, "استودیوی ویدیو", "تولید ویدیو با Manus");
        addInfoPanel(content, "توضیحت را بنویس تا درخواست از مسیر فعلی SYNORA به Manus فرستاده شود. پس از آماده‌شدن فایل ویدیویی، خروجی خودکار در گالری ثبت می‌شود. زمان ساخت به پیچیدگی درخواست بستگی دارد.");
        TextView provider = text("سرویس فعال: Manus", 11, CYAN, true);
        provider.setPadding(dp(12), dp(10), dp(12), dp(10));
        provider.setBackground(shape(PANEL, LINE, 12));
        LinearLayout.LayoutParams providerParams = new LinearLayout.LayoutParams(-1, -2);
        providerParams.bottomMargin = dp(12);
        content.addView(provider, providerParams);

        EditText prompt = new EditText(this);
        prompt.setTextColor(TEXT);
        prompt.setHintTextColor(MUTED);
        prompt.setHint("مثلاً: یک ویدیوی کوتاه سینمایی از حرکت آرام ابرها بر فراز کوهستان…");
        prompt.setTextSize(14);
        prompt.setMinLines(4);
        prompt.setMaxLines(8);
        prompt.setGravity(Gravity.TOP | Gravity.RIGHT);
        prompt.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        prompt.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        prompt.setPadding(dp(14), dp(13), dp(14), dp(13));
        prompt.setBackground(shape(PANEL, LINE, 15));
        content.addView(prompt, new LinearLayout.LayoutParams(-1, -2));

        final String[] duration = new String[]{"5"};
        final String[] aspect = new String[]{"16:9"};
        LinearLayout options = horizontal();
        Button durationButton = button("مدت: ۵ ثانیه", false);
        Button aspectButton = button("نسبت: 16:9", false);
        options.addView(durationButton, new LinearLayout.LayoutParams(0, dp(44), 1));
        options.addView(aspectButton, new LinearLayout.LayoutParams(0, dp(44), 1));
        LinearLayout.LayoutParams optionsParams = new LinearLayout.LayoutParams(-1, -2);
        optionsParams.topMargin = dp(9);
        content.addView(options, optionsParams);
        durationButton.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("مدت هدف ویدیو").setItems(new String[]{"۵ ثانیه","۱۰ ثانیه","۱۵ ثانیه"},(d,w)->{
            duration[0] = w==0?"5":w==1?"10":"15";
            durationButton.setText("مدت: "+duration[0]+" ثانیه");
        }).show());
        aspectButton.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("نسبت تصویر").setItems(new String[]{"16:9 افقی","9:16 عمودی","1:1 مربع"},(d,w)->{
            aspect[0] = w==0?"16:9":w==1?"9:16":"1:1";
            aspectButton.setText("نسبت: "+aspect[0]);
        }).show());
        Button chooseImage = button("انتخاب تصویر مرجع برای تبدیل به ویدیو", false);
        LinearLayout.LayoutParams chooseParams = new LinearLayout.LayoutParams(-1, dp(45));
        chooseParams.topMargin = dp(8);
        content.addView(chooseImage, chooseParams);
        videoImageStatus = text("تصویر مرجع اختیاری است.", 10, MUTED, false);
        content.addView(videoImageStatus);
        chooseImage.setOnClickListener(v -> {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            pick.setType("image/*");
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(pick, PICK_VIDEO_IMAGE_REQUEST);
        });

        Button generate = button("ارسال درخواست ساخت ویدیو", true);
        LinearLayout.LayoutParams generateParams = new LinearLayout.LayoutParams(-1, dp(50));
        generateParams.topMargin = dp(12);
        content.addView(generate, generateParams);
        TextView status = text("درخواست فقط با زدن دکمه ارسال می‌شود. پردازش تابع دسترسی Manus است.", 11, MUTED, false);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(-1, -2);
        statusParams.topMargin = dp(10);
        content.addView(status, statusParams);
        Button play = button("پخش ویدیوی ساخته‌شده", false);
        play.setVisibility(View.GONE);
        LinearLayout.LayoutParams playParams = new LinearLayout.LayoutParams(-1, dp(48));
        playParams.topMargin = dp(12);
        content.addView(play, playParams);
        Button resume = button("پیگیری آخرین درخواست ویدیو", false);
        resume.setVisibility(View.GONE);
        LinearLayout.LayoutParams resumeParams = new LinearLayout.LayoutParams(-1, dp(46));
        resumeParams.topMargin = dp(8);
        content.addView(resume, resumeParams);
        final String[] latestVideoUrl = new String[1];
        play.setOnClickListener(v -> openVideoUrl(latestVideoUrl[0]));
        resume.setOnClickListener(v -> resumeLatestVideoTask(generate, status, play, resume, latestVideoUrl));
        generate.setEnabled(false);
        loadHistory(false, () -> {
            generate.setEnabled(true);
            JSONObject pendingVideo = findPendingVideoChat();
            if (pendingVideo != null) {
                resume.setVisibility(View.VISIBLE);
                status.setText("یک درخواست ویدیوی قبلی در تاریخچه وجود دارد؛ می‌توانی پیگیری آن را ادامه بدهی.");
            }
        });
        generate.setOnClickListener(v -> startVideoGeneration(prompt, generate, status, play, resume, latestVideoUrl, duration[0], aspect[0]));
    }

    private void startVideoGeneration(EditText prompt, Button generate, TextView status, Button play, Button resume, String[] latestVideoUrl, String duration, String aspect) {
        String description = prompt.getText().toString().trim();
        if (videoImageUploading) { status.setText("ابتدا صبر کن تا بارگذاری تصویر مرجع تمام شود."); return; }
        if (description.isEmpty()) {
            prompt.setError("توضیح ویدیو را وارد کن.");
            return;
        }
        if (description.length() > 4000) {
            prompt.setError("توضیح ویدیو حداکثر ۴۰۰۰ نویسه باشد.");
            return;
        }
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> startVideoGeneration(prompt, generate, status, play, resume, latestVideoUrl, duration, aspect));
            return;
        }
        if (!historyLoaded) {
            status.setText("ابتدا تاریخچهٔ SYNORA را همگام می‌کنم؛ پس از پایان دوباره تلاش کن.");
            loadHistory(true, () -> status.setText("تاریخچه همگام شد؛ حالا درخواست را ارسال کن."));
            return;
        }
        generate.setEnabled(false);
        generate.setText("در حال ارسال درخواست…");
        status.setText("درخواست به Manus ارسال می‌شود. ممکن است ساخت ویدیو چند دقیقه طول بکشد.");
        play.setVisibility(View.GONE);
        resume.setVisibility(View.GONE);
        latestVideoUrl[0] = null;
        final boolean hasReferenceImage = selectedVideoImage != null;
        final String requestFingerprint = description + "|" + duration + "|" + aspect + "|" + (hasReferenceImage ? selectedVideoImage.optString("file_id") : "no-reference");
        android.content.SharedPreferences videoPrefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String savedFingerprint = videoPrefs.getString(KEY_VIDEO_FINGERPRINT, "");
        String savedRequestKey = videoPrefs.getString(KEY_VIDEO_REQUEST, "");
        final String requestKey = requestFingerprint.equals(savedFingerprint) && !savedRequestKey.isEmpty() ? savedRequestKey : UUID.randomUUID().toString();
        videoPrefs.edit().putString(KEY_VIDEO_FINGERPRINT, requestFingerprint).putString(KEY_VIDEO_REQUEST, requestKey).apply();
        final String taskPrompt = (hasReferenceImage ? "این درخواست تبدیل تصویر به ویدیو است. از تصویر پیوست‌شده به‌عنوان فریم اول و مرجع اصلی استفاده کن؛ ظاهر سوژه، ترکیب‌بندی و سبک تصویر را حفظ کن و فقط حرکت طبیعی مطابق توضیح اضافه کن. " : "با ابزار تولید ویدئوی در دسترست یک ویدیوی واقعی بساز، نه تصویر ثابت. ") + "خروجی باید فایل ویدیویی واقعی و قابل‌پخش، ترجیحاً MP4 باشد. اگر ابزار ویدیو در دسترس نیست یا نیاز به تأیید هزینه دارد، متوقف شو و اطلاع بده؛ لینک ساختگی نساز.\n\nتوضیح ویدیو: " + description + ". مدت هدف: " + duration + " ثانیه؛ نسبت تصویر: " + aspect + ".";
        network.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("message", taskPrompt);
                body.put("provider_id", "manus");
                body.put("title", "ویدیو: " + description.substring(0, Math.min(42, description.length())));
                body.put("idempotency_key", requestKey);
                JSONArray videoAttachments = new JSONArray();
                if (selectedVideoImage != null) videoAttachments.put(new JSONObject().put("file_id", selectedVideoImage.optString("file_id")).put("filename", selectedVideoImage.optString("filename")));
                body.put("attachments", videoAttachments);
                JSONObject response = requestJson("/api/tasks", "POST", token, body);
                String taskId = response.optString("task_id", "");
                if (!response.optBoolean("ok") || taskId.isEmpty()) throw new Exception(response.optString("error", "شناسهٔ درخواست از Manus دریافت نشد."));
                mainHandler.post(() -> {
                    try {
                        JSONObject chat = new JSONObject();
                        String chatId = UUID.randomUUID().toString();
                        chat.put("id", chatId);
                        chat.put("title", "ویدیو: " + description.substring(0, Math.min(42, description.length())));
                        chat.put("provider_id", "manus");
                        chat.put("task_id", taskId);
                        chat.put("lastAnswer", JSONObject.NULL);
                        chat.put("pendingRequestKey", requestKey);
                        chat.put("createdAt", System.currentTimeMillis());
                        chat.put("updatedAt", System.currentTimeMillis());
                        JSONArray messages = new JSONArray();
                        messages.put(new JSONObject().put("role", "user").put("content", "توضیح ویدیو: " + description + (hasReferenceImage ? "\\nتصویر مرجع: " + selectedVideoImage.optString("filename") : "")).put("attachments", videoAttachments).put("at", System.currentTimeMillis()));
                        selectedVideoImage = null;
                        chat.put("messages", messages);
                        historyChats.put(chat);
                        persistHistory();
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_VIDEO_FINGERPRINT).remove(KEY_VIDEO_REQUEST).apply();
                        status.setText("درخواست ثبت شد؛ Manus در حال ساخت ویدیو است…");
                        generate.setText("در حال ساخت ویدیو…");
                        pollVideoTask(taskId, chatId, description, token, generate, status, play, resume, latestVideoUrl);
                    } catch (Exception e) {
                        generate.setEnabled(true);
                        generate.setText("تلاش دوباره");
                        status.setText("درخواست ثبت شد، اما ذخیره تاریخچه ناموفق بود: " + e.getMessage());
                    }
                });
            } catch (Exception e) {
                recordLocalStatusLog("ساخت ویدیو: " + e.getMessage());
                mainHandler.post(() -> {
                    generate.setEnabled(true);
                    generate.setText("ارسال دوباره");
                    status.setText("ارسال درخواست ناموفق بود: " + e.getMessage());
                });
            }
        });
    }

    // Resume only unfinished video-studio tasks; ordinary Manus chats are intentionally excluded.
    private JSONObject findPendingVideoChat() {
        for (int i = historyChats.length() - 1; i >= 0; i--) {
            JSONObject chat = historyChats.optJSONObject(i);
            if (chat == null || !"manus".equals(chat.optString("provider_id"))) continue;
            String taskId = chat.optString("task_id", "");
            if (taskId.isEmpty() || "null".equals(taskId)) continue;
            JSONArray messages = chat.optJSONArray("messages");
            if (messages == null) continue;
            boolean hasVideo = false;
            String userPrompt = "";
            for (int j = 0; j < messages.length(); j++) {
                JSONObject message = messages.optJSONObject(j);
                if (message == null) continue;
                if ("user".equals(message.optString("role"))) userPrompt = message.optString("content", userPrompt);
                JSONObject media = message.optJSONObject("media");
                if (media != null && "video".equals(media.optString("type"))) hasVideo = true;
            }
            if (!hasVideo && !userPrompt.isEmpty()) {
                String prefix = "توضیح ویدیو: ";
                int at = userPrompt.lastIndexOf(prefix);
                if (at < 0) continue;
                userPrompt = userPrompt.substring(at + prefix.length()).trim();
                try {
                    JSONObject resumable = new JSONObject(chat.toString());
                    resumable.put("_resume_prompt", userPrompt);
                    return resumable;
                } catch (Exception ignored) { }
            }
        }
        return null;
    }

    private void resumeLatestVideoTask(Button generate, TextView status, Button play, Button resume, String[] latestVideoUrl) {
        JSONObject chat = findPendingVideoChat();
        if (chat == null) {
            resume.setVisibility(View.GONE);
            status.setText("درخواست ویدیوی قابل پیگیری در تاریخچه پیدا نشد.");
            return;
        }
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            status.setText("خواندن توکن امن ناموفق بود.");
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> resumeLatestVideoTask(generate, status, play, resume, latestVideoUrl));
            return;
        }
        String taskId = chat.optString("task_id", "");
        String chatId = chat.optString("id", "");
        String prompt = chat.optString("_resume_prompt", "درخواست ویدیویی قبلی");
        if (taskId.isEmpty() || chatId.isEmpty()) {
            status.setText("اطلاعات درخواست قبلی کامل نیست.");
            return;
        }
        resume.setEnabled(false);
        generate.setEnabled(false);
        generate.setText("در حال پیگیری…");
        status.setText("در حال بررسی همان درخواست قبلی در Manus؛ درخواست تازه‌ای ساخته نمی‌شود.");
        pollVideoTask(taskId, chatId, prompt, token, generate, status, play, resume, latestVideoUrl);
    }

    private void pollVideoTask(String taskId, String chatId, String prompt, String token, Button generate, TextView status, Button play, Button resume, String[] latestVideoUrl) {
        network.execute(() -> {
            Exception lastError = null;
            String lastAnswer = "";
            for (int attempt = 0; attempt < 72; attempt++) {
                if (attempt > 0) {
                    try { Thread.sleep(5000); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
                }
                try {
                    JSONObject result = requestJson("/api/tasks/" + taskId + "/result", "GET", token, null);
                    String answer = result.optString("answer", "").trim();
                    if (!answer.isEmpty()) lastAnswer = answer;
                    JSONObject media = result.optJSONObject("media");
                    String videoUrl = media == null ? "" : media.optString("url", "");
                    if (media != null && "video".equals(media.optString("type", "")) && videoUrl.startsWith("https://")) {
                        JSONObject savedMedia = new JSONObject(media.toString());
                        savedMedia.put("prompt", prompt);
                        final String finalAnswer = lastAnswer.isEmpty() ? "ویدیوی ساخته‌شده با Manus" : lastAnswer;
                        mainHandler.post(() -> {
                            JSONObject target = findChat(historyChats, chatId);
                            if (target != null) {
                                try {
                                    JSONArray messages = target.optJSONArray("messages");
                                    if (messages == null) messages = new JSONArray();
                                    messages.put(new JSONObject().put("role", "assistant").put("content", finalAnswer).put("media", savedMedia).put("at", System.currentTimeMillis()));
                                    target.put("messages", messages);
                                    target.put("lastAnswer", finalAnswer);
                                    target.put("updatedAt", System.currentTimeMillis());
                                } catch (Exception ignored) { }
                            }
                            persistHistory();
                            latestVideoUrl[0] = videoUrl;
                            play.setVisibility(View.VISIBLE);
                            resume.setVisibility(View.GONE);
                            status.setText("ویدیو آماده شد و در گالری SYNORA ثبت شد.");
                            generate.setEnabled(true);
                            generate.setText("ساخت ویدیوی جدید");
                            Toast.makeText(this, "ویدیو آماده و به گالری اضافه شد.", Toast.LENGTH_LONG).show();
                        });
                        return;
                    }
                    lastError = null;
                    if (attempt % 3 == 0) {
                        final int elapsed = (attempt + 1) * 5;
                        mainHandler.post(() -> status.setText("Manus هنوز در حال پردازش است… حدود " + elapsed + " ثانیه"));
                    }
                } catch (Exception e) { lastError = e; }
            }
            final String message = lastError == null
                ? "Manus هنوز فایل ویدیویی تحویل نداده است. درخواست در تاریخچه باقی مانده؛ بعداً دوباره بررسی کن."
                : "پیگیری کامل نشد: " + lastError.getMessage() + "؛ درخواست در تاریخچه باقی مانده است.";
            mainHandler.post(() -> {
                status.setText(message);
                generate.setEnabled(true);
                generate.setText("ارسال درخواست تازه");
                resume.setVisibility(View.VISIBLE);
                resume.setEnabled(true);
            });
        });
    }

    private void openVideoUrl(String url) {
        openVideoThroughWorker(url, "SYNORA-video.mp4");
    }

    private void openVideoThroughWorker(String sourceUrl, String filename) {
        if (sourceUrl == null || !sourceUrl.startsWith("https://")) return;
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { Toast.makeText(this, "توکن SYNORA در دسترس نیست.", Toast.LENGTH_LONG).show(); return; }
        if (token == null || token.isEmpty()) { showTokenDialog(null); return; }
        network.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("url", sourceUrl);
                body.put("filename", filename == null || filename.isEmpty() ? "SYNORA-video.mp4" : filename);
                JSONObject response = requestJson("/api/manus/videos/play", "POST", token, body);
                String path = response.optString("play_url", "");
                if (!response.optBoolean("ok") || !path.startsWith("/media/manus-video/")) throw new Exception(response.optString("error", "نشانی پخش ویدیو دریافت نشد."));
                mainHandler.post(() -> {
                    try {
                        Uri uri = Uri.parse(API_BASE + path);
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setDataAndType(uri, "video/*");
                        startActivity(Intent.createChooser(intent, "پخش ویدیو"));
                    } catch (Exception e) { Toast.makeText(this, "برنامه‌ای برای پخش ویدیو پیدا نشد.", Toast.LENGTH_LONG).show(); }
                });
            } catch (Exception e) { mainHandler.post(() -> Toast.makeText(this, "آماده‌سازی پخش ویدیو ناموفق بود: " + e.getMessage(), Toast.LENGTH_LONG).show()); }
        });
    }

    private void addGalleryScreen(LinearLayout content) {
        addSectionTitle(content, "گالری رسانه", "خروجی‌های تصویری و ویدیویی SYNORA");
        addInfoPanel(content, "رسانه‌ها از تاریخچهٔ همگام‌شده خوانده می‌شوند. برای تصاویر ذخیره‌شده، اتصال SYNORA لازم است.");
        LinearLayout filters = horizontal();
        Button all = button("همه", true);
        Button images = button("تصاویر", false);
        Button videos = button("ویدیوها", false);
        filters.addView(all, new LinearLayout.LayoutParams(0, dp(42), 1));
        filters.addView(images, new LinearLayout.LayoutParams(0, dp(42), 1));
        filters.addView(videos, new LinearLayout.LayoutParams(0, dp(42), 1));
        LinearLayout.LayoutParams filterParams = new LinearLayout.LayoutParams(-1, -2);
        filterParams.bottomMargin = dp(12);
        content.addView(filters, filterParams);
        LinearLayout grid = vertical();
        content.addView(grid, new LinearLayout.LayoutParams(-1, -2));
        all.setOnClickListener(v -> {
            setGalleryFilterStyle(all, images, videos);
            renderGalleryItems(grid, "all");
        });
        images.setOnClickListener(v -> {
            setGalleryFilterStyle(images, all, videos);
            renderGalleryItems(grid, "image");
        });
        videos.setOnClickListener(v -> {
            setGalleryFilterStyle(videos, all, images);
            renderGalleryItems(grid, "video");
        });
        renderGalleryItems(grid, "all");
        loadHistory(true, () -> renderGalleryItems(grid, "all"));
    }

    private void setGalleryFilterStyle(Button selected, Button first, Button second) {
        selected.setBackground(shape(CYAN, 0, 13));
        selected.setTextColor(BG);
        first.setBackground(shape(PANEL_ALT, LINE, 13));
        first.setTextColor(TEXT);
        second.setBackground(shape(PANEL_ALT, LINE, 13));
        second.setTextColor(TEXT);
    }

    private void renderGalleryItems(LinearLayout grid, String filter) {
        grid.removeAllViews();
        int count = 0;
        for (int c = historyChats.length() - 1; c >= 0; c--) {
            JSONObject chat = historyChats.optJSONObject(c);
            if (chat == null) continue;
            JSONArray messages = chat.optJSONArray("messages");
            if (messages == null) continue;
            for (int m = messages.length() - 1; m >= 0; m--) {
                JSONObject message = messages.optJSONObject(m);
                JSONObject media = message == null ? null : message.optJSONObject("media");
                if (media == null) continue;
                String type = media.optString("type", "");
                if (!"all".equals(filter) && !filter.equals(type)) continue;
                if ("image".equals(type)) {
                    String id = media.optString("id", "");
                    if (!id.matches("[a-f0-9]{32}")) continue;
                    addGalleryImageCard(grid, media, id, chat.optString("title", "تصویر SYNORA"));
                    count++;
                } else if ("video".equals(type)) {
                    String url = media.optString("url", "");
                    if (!url.startsWith("https://")) continue;
                    addGalleryVideoCard(grid, media, url, chat.optString("title", "ویدیو SYNORA"));
                    count++;
                }
            }
        }
        if (count == 0) addInfoPanel(grid, "هنوز خروجی‌ای در این دسته وجود ندارد. پس از ساخت تصویر یا دریافت ویدیوی Manus، نتیجه اینجا نمایش داده می‌شود.");
        else {
            TextView countLabel = text(count + " خروجی در گالری", 11, MUTED, false);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
            params.bottomMargin = dp(10);
            grid.addView(countLabel, 0, params);
        }
    }

    private void addGalleryImageCard(LinearLayout grid, JSONObject media, String id, String chatTitle) {
        LinearLayout card = vertical();
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        card.setBackground(shape(PANEL, LINE, 16));
        ImageView image = new ImageView(this);
        image.setAdjustViewBounds(true);
        image.setMinimumHeight(dp(150));
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setBackground(shape(PANEL_ALT, LINE, 12));
        card.addView(image, new LinearLayout.LayoutParams(-1, dp(190)));
        String caption = media.optString("prompt", chatTitle);
        TextView label = text(caption, 12, TEXT, false);
        label.setMaxLines(2);
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(-1, -2);
        labelParams.topMargin = dp(8);
        card.addView(label, labelParams);
        Button save = button("ذخیره تصویر", false);
        LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(-1, dp(42));
        saveParams.topMargin = dp(8);
        card.addView(save, saveParams);
        final byte[][] imageBytes = new byte[1][];
        Button edit = button("ویرایش با هوش مصنوعی", true);
        LinearLayout.LayoutParams editParams = new LinearLayout.LayoutParams(-1, dp(42));
        editParams.topMargin = dp(7);
        card.addView(edit, editParams);
        edit.setOnClickListener(v -> {
            EditText instruction = new EditText(this);
            instruction.setHint("تغییری که می‌خواهی روی همین تصویر انجام شود…");
            instruction.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
            instruction.setMinLines(2);
            new AlertDialog.Builder(this).setTitle("ویرایش تصویر").setView(instruction)
                .setNegativeButton("انصراف", null)
                .setPositiveButton("شروع ویرایش", (dialog, which) -> {
                    String prompt = instruction.getText().toString().trim();
                    if (prompt.isEmpty()) { Toast.makeText(this, "توضیح ویرایش را وارد کن.", Toast.LENGTH_SHORT).show(); return; }
                    if (imageBytes[0] == null) { Toast.makeText(this, "تصویر هنوز دریافت نشده است.", Toast.LENGTH_SHORT).show(); return; }
                    edit.setEnabled(false);
                    editGalleryImage(id, caption, prompt, imageBytes[0], edit);
                }).show();
        });
        save.setEnabled(false);
        save.setText("در حال دریافت تصویر…");
        save.setOnClickListener(v -> {
            if (imageBytes[0] == null) return;
            pendingSaveImage = imageBytes[0];
            pendingSaveFilename = "SYNORA-" + id + ".jpg";
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/jpeg");
            intent.putExtra(Intent.EXTRA_TITLE, pendingSaveFilename);
            startActivityForResult(intent, SAVE_IMAGE_REQUEST);
        });
        image.setOnClickListener(v -> {
            if (image.getDrawable() != null) {
                ImageView large = new ImageView(this);
                large.setImageDrawable(image.getDrawable());
                large.setAdjustViewBounds(true);
                large.setScaleType(ImageView.ScaleType.FIT_CENTER);
                new AlertDialog.Builder(this).setView(large).setPositiveButton("بستن", null).show();
            }
        });
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(-1, -2);
        cardParams.bottomMargin = dp(12);
        grid.addView(card, cardParams);
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { save.setText("توکن در دسترس نیست"); return; }
        if (token == null || token.isEmpty()) { save.setText("برای دریافت تصویر متصل شو"); return; }
        network.execute(() -> {
            try {
                byte[] bytes = requestBytes("/api/images/" + id, token);
                Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                mainHandler.post(() -> {
                    imageBytes[0] = bytes;
                    if (bitmap != null) image.setImageBitmap(bitmap);
                    save.setEnabled(true);
                    save.setText("ذخیره تصویر");
                });
            } catch (Exception e) {
                mainHandler.post(() -> save.setText("تصویر در دسترس نیست"));
            }
        });
    }


    private void editGalleryImage(String imageId, String originalPrompt, String editPrompt, byte[] originalBytes, Button editButton) {
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { editButton.setEnabled(true); Toast.makeText(this, "توکن در دسترس نیست.", Toast.LENGTH_LONG).show(); return; }
        if (token == null || token.isEmpty()) { editButton.setEnabled(true); showTokenDialog(null); return; }
        network.execute(() -> {
            try {
                Bitmap original = BitmapFactory.decodeByteArray(originalBytes, 0, originalBytes.length);
                if (original == null) throw new Exception("خواندن تصویر اصلی ناموفق بود.");
                int sourceWidth = original.getWidth(), sourceHeight = original.getHeight();
                float scale = Math.min(1f, 511f / Math.max(sourceWidth, sourceHeight));
                int width = Math.max(1, Math.round(sourceWidth * scale));
                int height = Math.max(1, Math.round(sourceHeight * scale));
                Bitmap small = Bitmap.createScaledBitmap(original, width, height, true);
                ByteArrayOutputStream compressed = new ByteArrayOutputStream();
                int quality = 82;
                do {
                    compressed.reset();
                    small.compress(Bitmap.CompressFormat.JPEG, quality, compressed);
                    quality -= 8;
                } while (compressed.size() > 650 * 1024 && quality >= 42);
                if (compressed.size() > 650 * 1024) throw new Exception("آماده‌سازی تصویر برای ویرایش ناموفق بود.");
                String encoded = android.util.Base64.encodeToString(compressed.toByteArray(), android.util.Base64.NO_WRAP);
                JSONObject body = new JSONObject();
                body.put("image_id", imageId);
                body.put("prompt", editPrompt);
                body.put("image_base64", encoded);
                body.put("source_width", sourceWidth);
                body.put("source_height", sourceHeight);
                body.put("idempotency_key", UUID.randomUUID().toString());
                JSONObject response = requestJson("/api/images/edit", "POST", token, body);
                JSONObject image = response.optJSONObject("image");
                if (image == null || image.optString("id").isEmpty()) throw new Exception("شناسه تصویر ویرایش‌شده دریافت نشد.");
                String newId = image.optString("id");
                mainHandler.post(() -> {
                    editButton.setEnabled(true);
                    saveGeneratedImageToHistory(editPrompt, newId);
                    Toast.makeText(this, "تصویر ویرایش‌شده آماده شد و به گالری اضافه شد.", Toast.LENGTH_LONG).show();
                    showPage("gallery");
                });
            } catch (Exception e) {
                mainHandler.post(() -> { editButton.setEnabled(true); Toast.makeText(this, "ویرایش تصویر ناموفق بود: " + e.getMessage(), Toast.LENGTH_LONG).show(); });
            }
        });
    }

    private void addGalleryVideoCard(LinearLayout grid, JSONObject media, String url, String chatTitle) {
        LinearLayout card = vertical();
        card.setPadding(dp(12), dp(12), dp(12), dp(12));
        card.setBackground(shape(PANEL, LINE, 16));
        TextView icon = text("▶", 36, CYAN, true);
        icon.setGravity(Gravity.CENTER);
        icon.setBackground(shape(PANEL_ALT, LINE, 12));
        card.addView(icon, new LinearLayout.LayoutParams(-1, dp(130)));
        TextView caption = text(media.optString("prompt", chatTitle), 12, TEXT, false);
        caption.setMaxLines(3);
        LinearLayout.LayoutParams captionParams = new LinearLayout.LayoutParams(-1, -2);
        captionParams.topMargin = dp(8);
        card.addView(caption, captionParams);
        Button open = button("پخش ویدیو", true);
        LinearLayout.LayoutParams openParams = new LinearLayout.LayoutParams(-1, dp(44));
        openParams.topMargin = dp(8);
        card.addView(open, openParams);
        open.setOnClickListener(v -> openVideoThroughWorker(url, media.optString("filename", "SYNORA-video.mp4")));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.bottomMargin = dp(12);
        grid.addView(card, params);
    }


    private JSONObject uploadNativeFile(Uri uri, String providerId) throws Exception {
        String filename = "attachment";
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) filename = cursor.getString(index);
            }
        } catch (Exception ignored) { }
        if (filename == null || filename.trim().isEmpty() || "attachment".equals(filename)) {
            String mime = getContentResolver().getType(uri);
            String extension = "application/pdf".equals(mime) ? "pdf" : "text/plain".equals(mime) ? "txt" : "image/png".equals(mime) ? "png" : "image/jpeg".equals(mime) ? "jpg" : "image/webp".equals(mime) ? "webp" : "application/zip".equals(mime) ? "zip" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document".equals(mime) ? "docx" : "";
            if (extension.isEmpty()) throw new Exception("نوع فایل پشتیبانی نمی‌شود؛ PDF، DOCX، TXT، ZIP، PNG، JPG یا WEBP انتخاب کن.");
            filename = "attachment." + extension;
        }
        byte[] bytes;
        try (java.io.InputStream in = getContentResolver().openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (in == null) throw new Exception("فایل قابل‌خواندن نیست.");
            byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) != -1) { out.write(b,0,n); if (out.size() > 20*1024*1024) throw new Exception("حجم فایل بیش از ۲۰ مگابایت است."); }
            bytes = out.toByteArray();
        }
        String token = SecureTokenStore.read(this);
        if (token == null || token.isEmpty()) throw new Exception("ابتدا توکن SYNORA را ذخیره کن.");
        HttpURLConnection c = (HttpURLConnection) new URL(API_BASE + "/api/files/upload").openConnection();
        c.setRequestMethod("POST"); c.setDoOutput(true); c.setConnectTimeout(20000); c.setReadTimeout(90000);
        c.setRequestProperty("Authorization","Bearer "+token); c.setRequestProperty("Content-Type","application/octet-stream");
        c.setRequestProperty("x-synora-provider",providerId); c.setRequestProperty("x-synora-filename",Uri.encode(filename));
        try(OutputStream out=c.getOutputStream()){out.write(bytes);}
        int status=c.getResponseCode();java.io.InputStream in=status>=200&&status<300?c.getInputStream():c.getErrorStream();ByteArrayOutputStream out=new ByteArrayOutputStream();
        if(in!=null){byte[] b=new byte[2048];int n;while((n=in.read(b))!=-1)out.write(b,0,n);in.close();}c.disconnect();
        JSONObject response=new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
        if(status<200||status>=300)throw new Exception(response.optString("error","بارگذاری فایل ناموفق بود."));
        JSONObject file=response.optJSONObject("file");if(file==null||file.optString("file_id").isEmpty())throw new Exception("شناسه فایل دریافت نشد.");
        return file;
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == SAVE_IMAGE_REQUEST && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            try (java.io.OutputStream output = getContentResolver().openOutputStream(uri)) {
                if (output == null || pendingSaveImage == null) throw new Exception("مسیر ذخیره‌سازی در دسترس نیست.");
                output.write(pendingSaveImage);
                output.flush();
                Toast.makeText(this, "تصویر ذخیره شد.", Toast.LENGTH_LONG).show();
            } catch (Exception e) {
                Toast.makeText(this, "ذخیره تصویر ناموفق بود: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        }
        pendingSaveImage = null;
        if (requestCode == PICK_VIDEO_IMAGE_REQUEST && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri imageUri = data.getData();
            videoImageUploading = true;
            if (videoImageStatus != null) videoImageStatus.setText("در حال بارگذاری تصویر مرجع…");
            network.execute(() -> {
                try {
                    JSONObject uploaded = uploadNativeFile(imageUri, "manus");
                    mainHandler.post(() -> {
                        selectedVideoImage = uploaded;
                        videoImageUploading = false;
                        if (videoImageStatus != null) videoImageStatus.setText("پیوست آماده: " + uploaded.optString("filename"));
                        Toast.makeText(this, "تصویر مرجع بارگذاری و آمادهٔ ارسال شد.", Toast.LENGTH_LONG).show();
                    });
                } catch (Exception e) { mainHandler.post(() -> {
                    videoImageUploading = false;
                    if (videoImageStatus != null) videoImageStatus.setText("بارگذاری ناموفق بود؛ تصویر را دوباره انتخاب کن.");
                    Toast.makeText(this, "بارگذاری تصویر مرجع ناموفق بود: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }); }
            });
        }
        if (requestCode == PICK_CHAT_FILE_REQUEST && resultCode == RESULT_OK && data != null && data.getData() != null) {
            if (pendingChatAttachments.length() >= 4) { Toast.makeText(this, "حداکثر ۴ فایل می‌توان پیوست کرد.", Toast.LENGTH_LONG).show(); return; }
            final String uploadProvider = selectedProviderId;
            chatAttachmentUploading = true;
            Uri fileUri = data.getData();
            try { getContentResolver().takePersistableUriPermission(fileUri, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
            network.execute(() -> { try {
                JSONObject uploaded = uploadNativeFile(fileUri, uploadProvider);
                JSONObject attachment = new JSONObject().put("file_id", uploaded.optString("file_id")).put("filename", uploaded.optString("filename")).put("provider_id", uploadProvider);
                String providerUri = uploaded.optString("provider_uri", "");
                if (!providerUri.isEmpty()) attachment.put("provider_uri", providerUri);
                String mimeType = uploaded.optString("mime_type", "");
                if (!mimeType.isEmpty()) attachment.put("mime_type", mimeType);
                if (uploaded.optLong("size", 0) > 0) attachment.put("size", uploaded.optLong("size"));
                mainHandler.post(() -> { chatAttachmentUploading = false; pendingChatAttachments.put(attachment); persistPendingChatAttachments(); renderPendingAttachments(); Toast.makeText(this, "فایل بارگذاری شد؛ نام آن پیش از ارسال پیام نمایش داده می‌شود.", Toast.LENGTH_LONG).show(); });
            } catch (Exception e) { recordLocalStatusLog("بارگذاری پیوست: " + e.getMessage()); mainHandler.post(() -> { chatAttachmentUploading = false; Toast.makeText(this, "بارگذاری فایل ناموفق بود: " + e.getMessage(), Toast.LENGTH_LONG).show(); }); } });
        }
    }

    private void addHistoryScreen(LinearLayout content) {
        addSectionTitle(content, "تاریخچه گفتگوها", "گفتگوهای ذخیره‌شده در SYNORA");
        LinearLayout list = vertical();
        Button newChat = button("گفتگوی جدید", true);
        content.addView(newChat, new LinearLayout.LayoutParams(-1, dp(48)));
        newChat.setOnClickListener(v -> startNewChat());
        EditText search = new EditText(this);
        search.setSingleLine(true); search.setTextSize(13); search.setTextColor(TEXT); search.setHintTextColor(MUTED);
        search.setHint("جست‌وجو در عنوان و متن گفتگوها"); search.setPadding(dp(13),dp(10),dp(13),dp(10)); search.setBackground(shape(PANEL,LINE,12));
        LinearLayout.LayoutParams searchParams = new LinearLayout.LayoutParams(-1,dp(46)); searchParams.topMargin=dp(12); content.addView(search,searchParams);
        Button sort = button("مرتب‌سازی: جدیدترین", false);
        LinearLayout.LayoutParams sortParams = new LinearLayout.LayoutParams(-1,dp(42)); sortParams.topMargin=dp(7); content.addView(sort,sortParams);
        sort.setOnClickListener(v -> { historySortMode=(historySortMode+1)%3; sort.setText(historySortMode==0?"مرتب‌سازی: جدیدترین":historySortMode==1?"مرتب‌سازی: قدیمی‌ترین":"مرتب‌سازی: الفبایی"); renderHistoryItems(list); });
        search.addTextChangedListener(new TextWatcher(){ @Override public void beforeTextChanged(CharSequence s,int st,int c,int after){} @Override public void onTextChanged(CharSequence s,int st,int before,int count){historySearchQuery=s==null?"":s.toString().trim().toLowerCase(java.util.Locale.ROOT);renderHistoryItems(list);} @Override public void afterTextChanged(Editable e){} });
        LinearLayout.LayoutParams listParams = new LinearLayout.LayoutParams(-1, -2);
        listParams.topMargin = dp(14);
        content.addView(list, listParams);
        renderHistoryItems(list);
        loadHistory(true, () -> renderHistoryItems(list));
    }

    private void renderHistoryItems(LinearLayout list) {
        if (list == null) return;
        list.removeAllViews();
        if (historyChats.length() == 0) {
            addInfoPanel(list, "هنوز گفتگویی در تاریخچه ذخیره نشده است. اولین گفتگو را از بخش چت شروع کن.");
            return;
        }
        java.util.ArrayList<JSONObject> visibleChats = new java.util.ArrayList<>();
        for (int i=0;i<historyChats.length();i++) {
            JSONObject item=historyChats.optJSONObject(i); if(item==null) continue;
            String title=item.optString("title","").toLowerCase(java.util.Locale.ROOT);
            JSONArray msgs=item.optJSONArray("messages"); boolean matches=historySearchQuery.isEmpty() || title.contains(historySearchQuery);
            if (!matches && msgs!=null) for(int j=0;j<msgs.length();j++){JSONObject msg=msgs.optJSONObject(j);if(msg!=null&&msg.optString("content","").toLowerCase(java.util.Locale.ROOT).contains(historySearchQuery)){matches=true;break;}}
            if(matches) visibleChats.add(item);
        }
        java.util.Collections.sort(visibleChats,(left,right)->{
            if(historySortMode==2) return left.optString("title","").compareToIgnoreCase(right.optString("title",""));
            long l=left.optLong("updatedAt",left.optLong("createdAt",0)), r=right.optLong("updatedAt",right.optLong("createdAt",0));
            return historySortMode==1?Long.compare(l,r):Long.compare(r,l);
        });
        if(visibleChats.isEmpty()){addInfoPanel(list,historySearchQuery.isEmpty()?"گفتگویی برای نمایش وجود ندارد.":"نتیجه‌ای برای این جست‌وجو پیدا نشد.");return;}
        for (int i = 0; i < visibleChats.size(); i++) {
            JSONObject chat = visibleChats.get(i);
            String id = chat.optString("id", "");
            String title = chat.optString("title", "گفتگوی تازه");
            JSONArray messages = chat.optJSONArray("messages");
            int count = messages == null ? 0 : messages.length();
            LinearLayout row = horizontal();
            row.setPadding(dp(14), dp(13), dp(14), dp(13));
            row.setBackground(shape(PANEL, LINE, 15));
            LinearLayout labels = vertical();
            labels.addView(text(title, 13, TEXT, true));
            TextView detail = text(count + " پیام · " + chat.optString("provider_id", "manus"), 10, MUTED, false);
            LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(-1, -2);
            detailParams.topMargin = dp(5);
            labels.addView(detail, detailParams);
            row.addView(labels, new LinearLayout.LayoutParams(0, -2, 1));
            Button trashButton = button("سطل", false);
            trashButton.setTextSize(11);
            trashButton.setContentDescription("انتقال گفتگو به سطل زباله");
            row.addView(trashButton, new LinearLayout.LayoutParams(dp(58), dp(42)));
            row.addView(text("‹", 24, CYAN, true));
            row.setClickable(true);
            row.setOnClickListener(v -> openChat(id));
            row.setOnLongClickListener(v -> {
                new AlertDialog.Builder(this).setTitle(title).setItems(new String[]{"تغییر نام گفتگو", "انتقال به سطل زباله"}, (dialog, choice) -> {
                    if (choice == 0) {
                        EditText name = new EditText(this);
                        name.setText(title);
                        name.setSingleLine(true);
                        new AlertDialog.Builder(this).setTitle("تغییر نام").setView(name).setNegativeButton("انصراف", null)
                            .setPositiveButton("ذخیره", (d,w) -> {
                                String value = name.getText().toString().trim();
                                if (value.isEmpty()) return;
                                try { chat.put("title", value); chat.put("updatedAt", System.currentTimeMillis()); persistHistory(); renderHistoryItems(list); }
                                catch (Exception ignored) { }
                            }).show();
                    } else {
                        new AlertDialog.Builder(this).setTitle("انتقال به سطل زباله").setMessage("گفتگو از فهرست اصلی خارج می‌شود و قابل بازیابی خواهد بود.")
                            .setNegativeButton("انصراف", null).setPositiveButton("انتقال", (d,w) -> {
                                JSONArray remaining = new JSONArray();
                                for (int j=0;j<historyChats.length();j++) {
                                    JSONObject item = historyChats.optJSONObject(j);
                                    if (item != null && !id.equals(item.optString("id"))) remaining.put(item);
                                }
                                historyChats = remaining;
                                historyTrash.put(chat);
                                persistHistory();
                                renderHistoryItems(list);
                            }).show();
                    }
                }).show();
                return true;
            });
            trashButton.setOnClickListener(v -> row.performLongClick());
            LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(-1, -2);
            rowParams.bottomMargin = dp(9);
            list.addView(row, rowParams);
        }
    }

    private void startNewChat() {
        activeChat = null;
        activeChatId = null;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_ACTIVE_CHAT).apply();
        pendingMessage = null;
        pendingIdempotencyKey = null;
        pendingTaskId = null;
        pendingAssistantBubble = null;
        showPage("chat");
    }

    private void openChat(String id) {
        JSONObject found = findChat(historyChats, id);
        if (found == null) return;
        activeChatId = id;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_ACTIVE_CHAT, id).apply();
        activeChat = found;
        selectedProviderId = activeChat.optString("provider_id", "manus");
        selectedModelId = activeChat.isNull("model_id") ? null : activeChat.optString("model_id", null);
        restorePendingState();
        showPage("chat");
    }

    private boolean isPendingSubmitted() {
        JSONObject pending = activeChat == null ? null : activeChat.optJSONObject("pendingRequest");
        return pending != null && pending.optBoolean("submitted", false);
    }

    private void restorePendingState() {
        pendingMessage = null;
        pendingIdempotencyKey = null;
        pendingTaskId = null;
        JSONObject pending = activeChat == null ? null : activeChat.optJSONObject("pendingRequest");
        if (pending == null) return;
        pendingMessage = pending.optString("message", null);
        pendingIdempotencyKey = pending.optString("key", null);
        String task = pending.isNull("task_id") ? null : pending.optString("task_id", null);
        if (task == null && activeChat != null && !activeChat.isNull("task_id")) task = activeChat.optString("task_id", null);
        pendingTaskId = task;
    }

    private JSONObject findChat(JSONArray source, String id) {
        if (source == null || id == null) return null;
        for (int i = 0; i < source.length(); i++) {
            JSONObject item = source.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return item;
        }
        return null;
    }

    private void upsertActiveChat() {
        if (activeChat == null) return;
        JSONArray next = new JSONArray();
        next.put(activeChat);
        for (int i = 0; i < historyChats.length(); i++) {
            JSONObject item = historyChats.optJSONObject(i);
            if (item != null && !activeChatId.equals(item.optString("id"))) next.put(item);
        }
        historyChats = next;
        activeChatId = activeChat.optString("id");
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_ACTIVE_CHAT, activeChatId).apply();
    }

    private void renderActiveChat() {
        if (activeMessageList == null) return;
        activeMessageList.removeAllViews();
        JSONArray messages = activeChat == null ? null : activeChat.optJSONArray("messages");
        int count = messages == null ? 0 : messages.length();
        if (activeWelcome != null) activeWelcome.setVisibility(count == 0 ? View.VISIBLE : View.GONE);
        if (activeSuggestions != null) activeSuggestions.setVisibility(count == 0 ? View.VISIBLE : View.GONE);
        pendingAssistantBubble = null;
        for (int i = 0; i < count; i++) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            addChatBubble(activeMessageList, message.optString("content", ""), "user".equals(message.optString("role")));
        }
        if (activeChat != null && activeChat.optJSONObject("pendingRequest") != null) {
            pendingAssistantBubble = addChatBubble(activeMessageList, "درخواست در حال پیگیری است…", false);
            restorePendingState();
            if (activeChatSend != null) activeChatSend.setText(pendingTaskId == null ? "تلاش دوباره" : "پیگیری پاسخ");
        } else {
            if (activeChatSend != null) activeChatSend.setText("↑");
        }
    }

    private void loadHistory(boolean force, Runnable onLoaded) {
        if (historyLoaded && !force) {
            if (onLoaded != null) onLoaded.run();
            return;
        }
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> loadHistory(force, onLoaded));
            return;
        }
        network.execute(() -> {
            try {
                JSONObject response = requestJson("/api/history", "GET", token, null);
                JSONObject history = response.optJSONObject("history");
                JSONArray chats = history == null ? new JSONArray() : history.optJSONArray("chats");
                JSONArray trash = history == null ? new JSONArray() : history.optJSONArray("trash");
                long updatedAt = history == null || history.isNull("updatedAt") ? -1L : history.optLong("updatedAt", -1L);
                final JSONArray loadedChats = chats == null ? new JSONArray() : chats;
                final JSONArray loadedTrash = trash == null ? new JSONArray() : trash;
                final long loadedVersion = updatedAt;
                mainHandler.post(() -> {
                    historyChats = loadedChats;
                    historyTrash = loadedTrash;
                    historyUpdatedAt = loadedVersion;
                    historyLoaded = true;
                    if (activeChatId != null) {
                        JSONObject latest = findChat(historyChats, activeChatId);
                        if (latest != null) activeChat = latest;
                        restorePendingState();
                    }
                    if (onLoaded != null) onLoaded.run();
                });
            } catch (Exception e) {
                mainHandler.post(() -> Toast.makeText(this, "همگام‌سازی تاریخچه انجام نشد: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        });
    }

    private void persistHistory() {
        if (!historyLoaded) return;
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) { return; }
        if (token == null || token.isEmpty()) return;
        final JSONArray chatsSnapshot;
        final JSONArray trashSnapshot;
        try {
            chatsSnapshot = new JSONArray(historyChats.toString());
            trashSnapshot = new JSONArray(historyTrash.toString());
        } catch (Exception e) { return; }
        network.execute(() -> {
            try {
                JSONObject history = new JSONObject();
                history.put("chats", chatsSnapshot);
                history.put("trash", trashSnapshot);
                JSONObject body = new JSONObject();
                body.put("history", history);
                body.put("expectedUpdatedAt", historyUpdatedAt < 0 ? JSONObject.NULL : historyUpdatedAt);
                try {
                    requestJson("/api/history", "POST", token, body);
                } catch (Exception firstFailure) {
                    JSONObject latestResponse = requestJson("/api/history", "GET", token, null);
                    JSONObject latest = latestResponse.optJSONObject("history");
                    JSONArray latestChats = latest == null ? new JSONArray() : latest.optJSONArray("chats");
                    JSONArray latestTrash = latest == null ? new JSONArray() : latest.optJSONArray("trash");
                    long latestVersion = latest == null || latest.isNull("updatedAt") ? -1L : latest.optLong("updatedAt", -1L);
                    JSONObject retryHistory = new JSONObject();
                    retryHistory.put("chats", mergeHistoryArrays(latestChats, chatsSnapshot));
                    retryHistory.put("trash", mergeHistoryArrays(latestTrash, trashSnapshot));
                    JSONObject retryBody = new JSONObject();
                    retryBody.put("history", retryHistory);
                    retryBody.put("expectedUpdatedAt", latestVersion < 0 ? JSONObject.NULL : latestVersion);
                    requestJson("/api/history", "POST", token, retryBody);
                }
                JSONObject saved = requestJson("/api/history", "GET", token, null).optJSONObject("history");
                historyUpdatedAt = saved == null || saved.isNull("updatedAt") ? -1L : saved.optLong("updatedAt", -1L);
            } catch (Exception e) {
                mainHandler.post(() -> {
                    Toast.makeText(this, "همگام‌سازی تاریخچه انجام نشد؛ در حال بازخوانی نسخهٔ سرور: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    loadHistory(true, null);
                });
            }
        });
    }

    private JSONArray mergeHistoryArrays(JSONArray remote, JSONArray local) {
        JSONArray merged = new JSONArray();
        if (local != null) {
            for (int i = 0; i < local.length(); i++) {
                JSONObject item = local.optJSONObject(i);
                if (item != null) merged.put(item);
            }
        }
        if (remote != null) {
            for (int i = 0; i < remote.length(); i++) {
                JSONObject item = remote.optJSONObject(i);
                if (item != null && findChat(merged, item.optString("id")) == null) merged.put(item);
            }
        }
        return merged;
    }

    private TextView addChatBubble(LinearLayout list, String message, boolean user) {
        TextView bubble = text(message, 14, TEXT, false);
        bubble.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        bubble.setPadding(dp(14), dp(11), dp(14), dp(11));
        bubble.setBackground(shape(user ? Color.rgb(35, 54, 91) : PANEL, user ? Color.rgb(59, 78, 119) : LINE, 16));
        bubble.setTextIsSelectable(true);
        bubble.setOnLongClickListener(v -> {
            new AlertDialog.Builder(this).setTitle("عملیات روی پیام").setItems(new String[]{"کپی متن", "اشتراک‌گذاری"}, (dialog, choice) -> {
                if (choice == 0) {
                    ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                    clipboard.setPrimaryClip(ClipData.newPlainText("SYNORA", message));
                    Toast.makeText(this, "متن پیام کپی شد.", Toast.LENGTH_SHORT).show();
                } else {
                    Intent share = new Intent(Intent.ACTION_SEND);
                    share.setType("text/plain");
                    share.putExtra(Intent.EXTRA_TEXT, message);
                    try { startActivity(Intent.createChooser(share, "اشتراک‌گذاری پیام")); }
                    catch (Exception e) { Toast.makeText(this, "اشتراک‌گذاری در دسترس نیست.", Toast.LENGTH_LONG).show(); }
                }
            }).show();
            return true;
        });
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            user ? (int)(getResources().getDisplayMetrics().widthPixels * .82f) : -1, -2);
        params.gravity = user ? Gravity.START : Gravity.END;
        params.bottomMargin = dp(9);
        list.addView(bubble, params);
        return bubble;
    }

    private void beginChatMessage(String message, Button sendButton) {
        for (int i = 0; i < pendingChatAttachments.length(); i++) {
            JSONObject file = pendingChatAttachments.optJSONObject(i);
            if (file != null && !selectedProviderId.equals(file.optString("provider_id", selectedProviderId))) {
                Toast.makeText(this, "ارائه‌دهندهٔ فایل با مدل فعلی یکی نیست؛ فایل را حذف و دوباره پیوست کن.", Toast.LENGTH_LONG).show(); return;
            }
        }
        if (activeChat == null) {
            activeChatId = UUID.randomUUID().toString();
            activeChat = new JSONObject();
            try {
                activeChat.put("id", activeChatId);
                activeChat.put("title", message.length() > 42 ? message.substring(0, 42) : message);
                activeChat.put("task_id", JSONObject.NULL);
                activeChat.put("lastAnswer", JSONObject.NULL);
                activeChat.put("provider_id", selectedProviderId);
                activeChat.put("model_id", selectedModelId == null ? JSONObject.NULL : selectedModelId);
                activeChat.put("pendingRequestKey", JSONObject.NULL);
                activeChat.put("pendingRequest", JSONObject.NULL);
                activeChat.put("createdAt", System.currentTimeMillis());
                activeChat.put("updatedAt", System.currentTimeMillis());
                activeChat.put("messages", new JSONArray());
            } catch (Exception ignored) { }
        }
        pendingMessage = message;
        pendingIdempotencyKey = UUID.randomUUID().toString();
        pendingTaskId = activeChat.isNull("task_id") ? null : activeChat.optString("task_id", null);
        try {
            JSONArray messages = activeChat.optJSONArray("messages");
            if (messages == null) messages = new JSONArray();
            JSONObject userMessage = new JSONObject().put("role", "user").put("content", message).put("at", System.currentTimeMillis());
            userMessage.put("attachments", new JSONArray(pendingChatAttachments.toString()));
            messages.put(userMessage);
            activeChat.put("messages", messages);
            activeChat.put("provider_id", selectedProviderId);
            activeChat.put("model_id", selectedModelId == null ? JSONObject.NULL : selectedModelId);
            activeChat.put("updatedAt", System.currentTimeMillis());
            JSONObject pending = new JSONObject();
            pending.put("key", pendingIdempotencyKey);
            pending.put("message", message);
            pending.put("provider_id", selectedProviderId);
            pending.put("operation", pendingTaskId == null ? "create" : "message");
            pending.put("task_id", pendingTaskId == null ? JSONObject.NULL : pendingTaskId);
            pending.put("previousAnswer", JSONObject.NULL);
            pending.put("createdAt", System.currentTimeMillis());
            pending.put("submitted", false);
            pending.put("attachments", new JSONArray(pendingChatAttachments.toString()));
            pendingChatAttachments = new JSONArray();
            persistPendingChatAttachments();
            activeChat.put("pendingRequest", pending);
            activeChat.put("pendingRequestKey", pendingIdempotencyKey);
        } catch (Exception ignored) { }
        upsertActiveChat();
        renderActiveChat();
        persistHistory();
        submitPendingTask(sendButton);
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
        final String targetChatId = activeChatId;
        final String provider = activeChat == null ? selectedProviderId : activeChat.optString("provider_id", selectedProviderId);
        final String existingTaskId = activeChat == null || activeChat.isNull("task_id") ? null : activeChat.optString("task_id", null);
        network.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("message", message);
                body.put("provider_id", provider);
                body.put("idempotency_key", key);
                if (activeChat != null && !activeChat.isNull("model_id") && activeChat.optString("model_id", "").length() > 0 && "openrouter".equals(provider)) body.put("model_id", activeChat.optString("model_id"));
                JSONObject pendingData = activeChat == null ? null : activeChat.optJSONObject("pendingRequest");
                if (pendingData != null) body.put("attachments", pendingData.optJSONArray("attachments") == null ? new JSONArray() : pendingData.optJSONArray("attachments"));
                String route;
                if (existingTaskId == null || existingTaskId.isEmpty()) {
                    body.put("title", message.length() > 42 ? message.substring(0, 42) : message);
                    route = "/api/tasks";
                } else {
                    body.put("task_id", existingTaskId);
                    route = "/api/tasks/continue";
                }
                JSONObject created = requestJson(route, "POST", token, body);
                if (!created.optBoolean("ok") || created.optString("task_id").isEmpty()) {
                    throw new Exception(created.optString("error", "شناسهٔ درخواست از SYNORA دریافت نشد."));
                }
                String returnedTaskId = created.getString("task_id");
                mainHandler.post(() -> {
                    JSONObject targetChat = findChat(historyChats, targetChatId);
                    if (targetChat == null && targetChatId != null && targetChatId.equals(activeChatId)) targetChat = activeChat;
                    try {
                        if (targetChat != null) {
                            targetChat.put("task_id", returnedTaskId);
                            JSONObject pending = targetChat.optJSONObject("pendingRequest");
                            if (pending != null) {
                                pending.put("task_id", returnedTaskId);
                                pending.put("submitted", true);
                            }
                            targetChat.put("updatedAt", System.currentTimeMillis());
                        }
                    } catch (Exception ignored) { }
                    persistHistory();
                    if (targetChatId != null && targetChatId.equals(activeChatId)) {
                        pendingTaskId = returnedTaskId;
                        sendButton.setEnabled(true);
                        sendButton.setText("پیگیری پاسخ");
                        if (pendingAssistantBubble != null) pendingAssistantBubble.setText("درخواست ثبت شد؛ در انتظار پاسخ…");
                    }
                    pollExistingTask(targetChatId, returnedTaskId, sendButton);
                });
            } catch (Exception e) {
                recordLocalStatusLog("ارسال درخواست گفتگو: " + e.getMessage());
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
        pollExistingTask(activeChatId, pendingTaskId, sendButton);
    }

    private void pollExistingTask(String targetChatId, String taskId, Button sendButton) {
        if (taskId == null || taskId.isEmpty()) return;
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (targetChatId != null && targetChatId.equals(activeChatId)) {
            sendButton.setEnabled(false);
            sendButton.setText("در حال پیگیری…");
        }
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
                            final JSONObject finalMedia = result.optJSONObject("media");
                            mainHandler.post(() -> {
                                JSONObject targetChat = findChat(historyChats, targetChatId);
                                if (targetChat == null && targetChatId != null && targetChatId.equals(activeChatId)) targetChat = activeChat;
                                if (targetChat != null) {
                                    try {
                                        JSONArray messages = targetChat.optJSONArray("messages");
                                        if (messages == null) messages = new JSONArray();
                                        JSONObject assistantMessage = new JSONObject().put("role", "assistant").put("content", finalAnswer).put("at", System.currentTimeMillis());
                                        if (finalMedia != null) assistantMessage.put("media", finalMedia);
                                        messages.put(assistantMessage);
                                        targetChat.put("messages", messages);
                                        targetChat.put("lastAnswer", finalAnswer);
                                        targetChat.put("updatedAt", System.currentTimeMillis());
                                        targetChat.put("pendingRequest", JSONObject.NULL);
                                        targetChat.put("pendingRequestKey", JSONObject.NULL);
                                    } catch (Exception ignored) { }
                                }
                                persistHistory();
                                if (targetChatId != null && targetChatId.equals(activeChatId)) {
                                    pendingTaskId = null;
                                    pendingIdempotencyKey = null;
                                    pendingMessage = null;
                                    renderActiveChat();
                                    sendButton.setEnabled(true);
                                    sendButton.setText("↑");
                                    Toast.makeText(this, "پاسخ SYNORA دریافت و در تاریخچه ذخیره شد.", Toast.LENGTH_SHORT).show();
                                }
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
                if (targetChatId != null && targetChatId.equals(activeChatId)) {
                    sendButton.setEnabled(true);
                    sendButton.setText("پیگیری پاسخ");
                    if (pendingAssistantBubble != null) {
                        pendingAssistantBubble.setText(answer != null
                            ? answer + "\n\nپاسخ هنوز در حال تکمیل است؛ برای بررسی دوباره «پیگیری پاسخ» را بزن."
                            : "درخواست ثبت شده، اما پاسخ هنوز آماده نیست."
                              + (error == null ? "" : "\nجزئیات ارتباط: " + error)
                              + "\nبرای دریافت نتیجه، «پیگیری پاسخ» را بزن.");
                    }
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
        tokenInput.setTextColor(TEXT);
        tokenInput.setHintTextColor(MUTED);
        tokenInput.setTypeface(appTypeface);
        tokenInput.setMinHeight(dp(52));
        tokenInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        tokenInput.setBackground(shape(PANEL_ALT, LINE, 13));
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
        if (dialog.getWindow() != null) dialog.getWindow().setBackgroundDrawable(shape(PANEL, LINE, 20));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(CYAN);
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(MUTED);
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setTextColor(MUTED);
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
                    modelButton.setText("اتصال ناموفق");
                    Toast.makeText(this, "ارتباط با SYNORA برقرار نشد؛ اتصال اینترنت را بررسی کن.", Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    JSONObject data = new JSONObject(payload);
                    if (httpStatus == 401) {
                        modelButton.setText("توکن نامعتبر");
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
                            if (chatAttachmentUploading || (pendingChatAttachments.length() > 0 && !id.equals(selectedProviderId))) {
                                Toast.makeText(this, "برای تغییر ارائه‌دهنده، ابتدا فایل پیوست را حذف کن یا بارگذاری آن تمام شود.", Toast.LENGTH_LONG).show();
                                ((AlertDialog) v.getTag()).dismiss(); return;
                            }
                            if (activeChat != null && !activeChat.isNull("task_id")
                                && !activeChat.optString("task_id", "").isEmpty()
                                && !id.equals(activeChat.optString("provider_id", "manus"))) {
                                Toast.makeText(this, "ارائه‌دهندهٔ گفتگوی شروع‌شده قابل تغییر نیست؛ برای ارائه‌دهندهٔ دیگر گفتگوی تازه بساز.", Toast.LENGTH_LONG).show();
                                ((AlertDialog) v.getTag()).dismiss();
                                return;
                            }
                            selectedProviderId = id;
                            selectedModelId = null;
                            getSharedPreferences("synora_native", MODE_PRIVATE).edit()
                                .putString("provider_id", id).remove("model_id").apply();
                            if (activeChat != null) {
                                try {
                                    activeChat.put("provider_id", id);
                                    activeChat.put("model_id", JSONObject.NULL);
                                    upsertActiveChat();
                                    persistHistory();
                                } catch (Exception ignored) { }
                            }
                            modelButton.setText(label + "");
                            ((AlertDialog) v.getTag()).dismiss();
                            if ("openrouter".equals(id)) loadOpenRouterModels(modelButton);
                        });
                        added++;
                    }
                    if (added == 0) {
                        modelButton.setText("ارائه‌دهنده‌ای فعال نیست");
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
                        modelButton.setText("انتخاب ارائه‌دهنده");
                        providerDialog.show();
                    }
                } catch (Exception e) {
                    modelButton.setText("خطا در فهرست");
                    Toast.makeText(this, "پاسخ دریافتی از SYNORA قابل‌خواندن نبود (HTTP " + httpStatus + ").", Toast.LENGTH_LONG).show();
                }
            });
        });
    }

    private void loadOpenRouterModels(Button modelButton) {
        if (!"openrouter".equals(selectedProviderId)) {
            Toast.makeText(this, "ابتدا OpenRouter را انتخاب کن.", Toast.LENGTH_SHORT).show();
            return;
        }
        if (activeChat != null && !activeChat.isNull("task_id")
            && !activeChat.optString("task_id", "").isEmpty()) {
            Toast.makeText(this, "مدل گفتگوی شروع‌شده ثابت می‌ماند؛ برای انتخاب مدل دیگر گفتگوی تازه بساز.", Toast.LENGTH_LONG).show();
            return;
        }
        final String token;
        try { token = SecureTokenStore.read(this); }
        catch (Exception e) {
            Toast.makeText(this, "خواندن توکن امن ناموفق بود.", Toast.LENGTH_LONG).show();
            return;
        }
        if (token == null || token.isEmpty()) {
            showTokenDialog(() -> loadOpenRouterModels(modelButton));
            return;
        }
        modelButton.setEnabled(false);
        modelButton.setText("در حال دریافت مدل‌های رایگان…");
        network.execute(() -> {
            String payload = null;
            int status = -1;
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(API_BASE + "/api/openrouter/models").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                status = connection.getResponseCode();
                java.io.InputStream stream = status >= 200 && status < 300
                    ? connection.getInputStream() : connection.getErrorStream();
                if (stream != null) {
                    BufferedReader reader = new BufferedReader(new InputStreamReader(stream, "UTF-8"));
                    StringBuilder body = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) body.append(line);
                    reader.close();
                    payload = body.toString();
                }
                connection.disconnect();
            } catch (Exception ignored) { }
            final String responseText = payload;
            final int httpStatus = status;
            mainHandler.post(() -> {
                modelButton.setEnabled(true);
                if (responseText == null) {
                    modelButton.setText("دریافت مدل‌ها ناموفق بود");
                    Toast.makeText(this, "ارتباط با فهرست مدل‌های رایگان برقرار نشد.", Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    JSONObject response = new JSONObject(responseText);
                    if (httpStatus < 200 || httpStatus >= 300 || !response.optBoolean("ok")) {
                        modelButton.setText("فهرست مدل‌ها در دسترس نیست");
                        Toast.makeText(this, response.optString("error", "دریافت مدل‌های رایگان OpenRouter ناموفق بود."), Toast.LENGTH_LONG).show();
                        return;
                    }
                    JSONArray models = response.optJSONArray("models");
                    if (models == null || models.length() == 0) {
                        modelButton.setText("مدل رایگان موجود نیست");
                        Toast.makeText(this, "در حال حاضر مدلی با سهمیهٔ رایگان در فهرست نیست.", Toast.LENGTH_LONG).show();
                        return;
                    }
                    ScrollView scroll = new ScrollView(this);
                    LinearLayout panel = vertical();
                    panel.setPadding(dp(12), dp(10), dp(12), dp(10));
                    panel.setBackground(shape(PANEL, LINE, 16));
                    scroll.addView(panel);
                    TextView automatic = text("انتخاب خودکار · مدل پیش‌فرض SYNORA", 13, CYAN, true);
                    automatic.setPadding(dp(12), dp(14), dp(12), dp(14));
                    automatic.setBackground(shape(PANEL_ALT, LINE, 12));
                    panel.addView(automatic);
                    automatic.setOnClickListener(v -> saveOpenRouterModel(null, "انتخاب خودکار", modelButton));
                    for (int i = 0; i < models.length(); i++) {
                        JSONObject item = models.optJSONObject(i);
                        if (item == null) continue;
                        String id = item.optString("id", "");
                        if (!id.endsWith(":free")) continue;
                        String name = item.optString("name", id);
                        LinearLayout row = horizontal();
                        row.setPadding(dp(12), dp(11), dp(12), dp(11));
                        row.setBackground(shape(PANEL_ALT, LINE, 12));
                        LinearLayout labels = vertical();
                        labels.addView(text(name, 13, TEXT, true));
                        TextView identifier = text(id, 10, MUTED, false);
                        identifier.setTextDirection(View.TEXT_DIRECTION_LTR);
                        labels.addView(identifier);
                        row.addView(labels, new LinearLayout.LayoutParams(0, -2, 1));
                        row.addView(text(id.equals(selectedModelId) ? "✓" : "›", 18, CYAN, true));
                        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(-1, -2);
                        rowParams.topMargin = dp(6);
                        panel.addView(row, rowParams);
                        row.setOnClickListener(v -> saveOpenRouterModel(id, name, modelButton));
                    }
                    new AlertDialog.Builder(this)
                        .setTitle("مدل‌های رایگان OpenRouter")
                        .setView(scroll)
                        .setNegativeButton("بستن", null)
                        .show();
                    modelButton.setText(selectedModelId == null ? "مدل رایگان · خودکار" : "مدل رایگان انتخاب‌شده");
                } catch (Exception e) {
                    modelButton.setText("خطا در فهرست مدل‌ها");
                    Toast.makeText(this, "پاسخ فهرست مدل‌ها قابل‌خواندن نبود (HTTP " + httpStatus + ").", Toast.LENGTH_LONG).show();
                }
            });
        });
    }

    private void saveOpenRouterModel(String modelId, String modelName, Button modelButton) {
        if (activeChat != null && !activeChat.isNull("task_id")
            && !activeChat.optString("task_id", "").isEmpty()) {
            Toast.makeText(this, "مدل گفتگوی شروع‌شده قابل تغییر نیست.", Toast.LENGTH_LONG).show();
            return;
        }
        selectedProviderId = "openrouter";
        selectedModelId = modelId;
        android.content.SharedPreferences.Editor preferenceEdit =
            getSharedPreferences("synora_native", MODE_PRIVATE).edit().putString("provider_id", "openrouter");
        if (modelId == null) preferenceEdit.remove("model_id");
        else preferenceEdit.putString("model_id", modelId);
        preferenceEdit.apply();
        if (activeChat != null) {
            try {
                activeChat.put("provider_id", "openrouter");
                activeChat.put("model_id", modelId == null ? JSONObject.NULL : modelId);
                upsertActiveChat();
                persistHistory();
            } catch (Exception ignored) { }
        }
        modelButton.setText((modelId == null ? "مدل رایگان · خودکار" : modelName) + "");
        Toast.makeText(this, modelId == null ? "انتخاب خودکار مدل‌های رایگان فعال شد." : "مدل رایگان انتخاب شد.", Toast.LENGTH_SHORT).show();
    }

    @Override protected void onResume() {
        super.onResume();
        if (activeChat == null) {
            selectedProviderId = getSharedPreferences("synora_native", MODE_PRIVATE).getString("provider_id", selectedProviderId);
            selectedModelId = getSharedPreferences("synora_native", MODE_PRIVATE).getString("model_id", selectedModelId);
        }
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
        content.setPadding(dp(20), dp(8), dp(20), dp(16));
        LinearLayout hero = vertical();
        hero.setGravity(Gravity.CENTER);
        hero.setPadding(dp(8), dp(6), dp(8), dp(6));
        android.widget.FrameLayout logoBox = new android.widget.FrameLayout(this);
        View ring = new View(this);
        GradientDrawable ringShape = new GradientDrawable();
        ringShape.setShape(GradientDrawable.OVAL);
        ringShape.setColor(0x1A5B34E0);
        ringShape.setStroke(dp(1), 0x805B7CFF);
        ring.setBackground(ringShape);
        logoBox.addView(ring, new android.widget.FrameLayout.LayoutParams(dp(196), dp(196), Gravity.CENTER));
        ImageView heroLogo = new ImageView(this);
        heroLogo.setImageResource(R.drawable.synora_logo_png);
        heroLogo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        logoBox.addView(heroLogo, new android.widget.FrameLayout.LayoutParams(dp(150), dp(150), Gravity.CENTER));
        hero.addView(logoBox, new LinearLayout.LayoutParams(dp(210), dp(210)));

        TextView title = text("فضای کاری هوشمند SYNORA", 22, TEXT, true);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(-1, -2);
        titleParams.topMargin = dp(10);
        hero.addView(title, titleParams);
        String sub = "من سینورا هستم، دستیار هوش مصنوعی شما\nچه کمکی از دستم برمی‌آید؟";
        android.text.SpannableString spannable = new android.text.SpannableString(sub);
        int at = sub.indexOf("سینورا");
        spannable.setSpan(new android.text.style.ForegroundColorSpan(0xFFA78BFA), at, at + 6, 0);
        TextView subtitle = text("", 15, MUTED, false);
        subtitle.setText(spannable);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setLineSpacing(dp(6), 1f);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(-1, -2);
        subParams.topMargin = dp(6);
        hero.addView(subtitle, subParams);
        LinearLayout.LayoutParams heroParams = new LinearLayout.LayoutParams(-1, -2);
        heroParams.bottomMargin = dp(18);
        content.addView(hero, heroParams);

        LinearLayout tools = horizontal();
        tools.setGravity(Gravity.CENTER);
        tools.setPadding(dp(8), dp(10), dp(8), dp(10));
        tools.setBackground(Ui.gradient(this, 0xFF121A4D, 0xFF0C1238, 0xFF4B3FBF, 24));
        Object[][] actions = {
            {R.drawable.ic_play, "ساخت ویدیو", "video", 0xFFB06BFF},
            {R.drawable.ic_image, "ساخت تصویر", "media", 0xFF4CC9FF},
            {R.drawable.ic_edit, "ویرایش تصویر", "gallery", 0xFFA78BFA},
            {R.drawable.ic_android, "ساخت APK", "apk", 0xFF5BA8FF}
        };
        for (Object[] action : actions) {
            LinearLayout tile = vertical();
            tile.setGravity(Gravity.CENTER);
            tile.setPadding(dp(2), dp(12), dp(2), dp(10));
            tile.setBackground(Ui.ripple(Ui.gradient(this, 0xFF1A2260, 0xFF121A47, 0xFF34408F, 18)));
            ImageView icon = Ui.icon(this, (Integer) action[0], (Integer) action[3], 30);
            tile.addView(icon);
            tile.setContentDescription((String) action[1]);
            final String destination = (String) action[2];
            tile.setClickable(true);
            tile.setOnClickListener(v -> {
                if ("apk".equals(destination)) {
                    Intent intent = new Intent(this, NativeManagementActivity.class);
                    intent.putExtra("open_builds", true);
                    startActivity(intent);
                } else {
                    showPage(destination);
                }
            });
            LinearLayout.LayoutParams tileParams = new LinearLayout.LayoutParams(0, dp(88), 1);
            tileParams.setMargins(dp(4), 0, dp(4), 0);
            tools.addView(tile, tileParams);
        }
        LinearLayout.LayoutParams toolsParams = new LinearLayout.LayoutParams(-1, -2);
        toolsParams.bottomMargin = dp(14);
        content.addView(tools, toolsParams);

        LinearLayout messages = vertical();
        messages.setPadding(0, dp(6), 0, dp(8));
        content.addView(messages, new LinearLayout.LayoutParams(-1, -2));
        activeMessageList = messages;
        activeWelcome = hero;
        activeSuggestions = tools;

        // Composer (pinned above the model row): attach, input, send
        LinearLayout composer = vertical();
        composer.setPadding(dp(10), dp(7), dp(10), dp(8));
        composer.setBackground(Ui.gradient(this, 0xFF141B52, 0xFF0D1340, 0xFF5B4BD6, 28));
        pendingAttachmentStrip = vertical(); pendingAttachmentStrip.setPadding(dp(5), dp(2), dp(5), dp(4)); composer.addView(pendingAttachmentStrip); renderPendingAttachments();
        LinearLayout composerRow = horizontal(); composerRow.setGravity(Gravity.CENTER_VERTICAL); composerRow.setLayoutDirection(View.LAYOUT_DIRECTION_LTR); composer.addView(composerRow, new LinearLayout.LayoutParams(-1, -2));
        ImageView attach = Ui.icon(this, R.drawable.ic_attach, 0xFFA9B8FF, 24);
        attach.setPadding(dp(8), dp(8), dp(8), dp(8));
        attach.setBackground(Ui.ripple(Ui.fill(this, 0x00000000, 0, 22)));
        attach.setContentDescription("پیوست فایل");
        composerRow.addView(attach, new LinearLayout.LayoutParams(dp(42), dp(46)));
        EditText quickInput = new EditText(this);
        attachDraftPersistence(quickInput);
        quickInput.setSingleLine(true);
        quickInput.setTextColor(TEXT);
        quickInput.setHintTextColor(0xFF7E89BD);
        quickInput.setHint("پیام خود را اینجا بنویسید...");
        quickInput.setTextSize(14);
        quickInput.setTypeface(Ui.regular(this));
        quickInput.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        quickInput.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        quickInput.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
        quickInput.setBackgroundColor(Color.TRANSPARENT);
        quickInput.setPadding(dp(9), 0, dp(9), 0);
        composerRow.addView(quickInput, new LinearLayout.LayoutParams(0, dp(46), 1));
        Button send = new Ui.IconSendButton(this, R.drawable.ic_send, 48, 22);
        send.setText("↑");
        composerRow.addView(send, new LinearLayout.LayoutParams(-2, dp(48)));
        activeChatInput = quickInput;
        activeChatSend = send;

        // Model row (original content): settings, model, history
        LinearLayout modelRow = horizontal();
        modelRow.setGravity(Gravity.CENTER);
        modelRow.setPadding(dp(10), dp(8), dp(10), dp(8));
        modelRow.setBackground(Ui.gradient(this, 0xFF141B52, 0xFF0D1340, 0xFF3A47A8, 28));
        View settings = Ui.glassIconButton(this, R.drawable.ic_settings, 0xFFA9B8FF, 44, 22, 22);
        settings.setContentDescription("تنظیمات");
        modelRow.addView(settings, new LinearLayout.LayoutParams(dp(46), dp(44)));
        settings.setOnClickListener(v -> showPage("settings"));
        View history = Ui.glassIconButton(this, R.drawable.ic_history, 0xFFA9B8FF, 44, 22, 22);
        history.setContentDescription("تاریخچه");
        modelRow.addView(history, new LinearLayout.LayoutParams(dp(46), dp(44)));
        history.setOnClickListener(v -> showPage("history"));
        content.addView(modelRow);
        chatComposer = composer;

        attach.setOnClickListener(v -> {
            if (chatAttachmentUploading) { Toast.makeText(this, "بارگذاری پیوست قبلی هنوز تمام نشده است.", Toast.LENGTH_SHORT).show(); return; }
            if (pendingChatAttachments.length() >= 4) { Toast.makeText(this, "حداکثر ۴ فایل می‌توان پیوست کرد.", Toast.LENGTH_LONG).show(); return; }
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            pick.setType("*/*");
            pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"application/pdf", "text/plain", "image/png", "image/jpeg", "image/webp", "application/zip", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(pick, PICK_CHAT_FILE_REQUEST);
        });
        quickInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_SEND) {
                send.performClick();
                return true;
            }
            return false;
        });
        send.setOnClickListener(v -> {
            String message = quickInput.getText().toString().trim();
            if (message.isEmpty()) {
                Toast.makeText(this, "اول پیامت را بنویس.", Toast.LENGTH_SHORT).show();
                return;
            }
            quickInput.setText("");
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_CHAT_DRAFT).apply();
            beginChatMessage(message, send);
        });
        send.setEnabled(historyLoaded);
        loadHistory(false, () -> {
            send.setEnabled(true);
            renderActiveChat();
        });
        renderActiveChat();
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
        button.setTextColor(primary ? Color.WHITE : TEXT);
        button.setTypeface(Ui.bold(this));
        button.setStateListAnimator(null);
        button.setBackground(Ui.ripple(primary
            ? Ui.gradient(this, 0xFF8B5CF6, 0xFF4F46E5, 0, 16)
            : Ui.gradient(this, 0xFF1B2360, 0xFF10173F, 0xFF3A47A8, 16)));
        return button;
    }

    private View buildNavigation(String active) {
        LinearLayout nav = horizontal();
        nav.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        nav.setPadding(dp(8), dp(8), dp(8), dp(8));
        nav.setBackground(Ui.gradient(this, 0xFF0B1135, 0xFF080D28, 0xFF1F2A6B, 26));
        Object[][] items = {
            {"home", R.drawable.ic_home, "خانه"},
            {"gallery", R.drawable.ic_image, "گالری"},
            {"history", R.drawable.ic_history, "تاریخچه"},
            {"media", R.drawable.ic_image, "تصویر"},
            {"video", R.drawable.ic_play, "ویدیو"},
            {"settings", R.drawable.ic_settings, "تنظیمات"}
        };
        for (Object[] item : items) {
            final String key = (String) item[0];
            boolean on = active.equals(key);
            LinearLayout cell = vertical();
            cell.setGravity(Gravity.CENTER);
            cell.setPadding(dp(2), dp(7), dp(2), dp(7));
            if (on) cell.setBackground(Ui.gradient(this, 0xFF2A2478, 0xFF171B5C, 0xFF6D4DE8, 18));
            else cell.setBackground(Ui.ripple(Ui.fill(this, 0x00000000, 0, 18)));
            int tint = on ? 0xFFC4A6FF : 0xFF8E9AD0;
            cell.addView(Ui.icon(this, (Integer) item[1], tint, 24));
            TextView label = text((String) item[2], 10, on ? 0xFFD4C2FF : MUTED, on);
            label.setGravity(Gravity.CENTER);
            label.setSingleLine(true);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
            lp.topMargin = dp(3);
            cell.addView(label, lp);
            cell.setClickable(true);
            cell.setOnClickListener(v -> showPage(key));
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(0, -2, 1);
            cp.setMargins(dp(2), 0, dp(2), 0);
            nav.addView(cell, cp);
        }
        LinearLayout wrap = vertical();
        wrap.setPadding(dp(10), dp(4), dp(10), dp(8));
        wrap.addView(nav, new LinearLayout.LayoutParams(-1, -2));
        return wrap;
    }

    @Override public void onBackPressed() {
        if (!"home".equals(currentPage)) {
            showPage("home");
        } else {
            super.onBackPressed();
        }
    }
}
