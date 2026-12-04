package com.synora.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String HOME = "https://synora-web.saeidsalimissb76.workers.dev/";
    private static final String HOST = "synora-web.saeidsalimissb76.workers.dev";
    private static final int BG = Color.rgb(7, 14, 31);
    private static final int PANEL = Color.rgb(16, 29, 51);
    private static final int PANEL_ALT = Color.rgb(20, 38, 65);
    private static final int LINE = Color.rgb(39, 61, 91);
    private static final int TEXT = Color.rgb(239, 245, 255);
    private static final int MUTED = Color.rgb(151, 171, 201);
    private static final int CYAN = Color.rgb(91, 211, 245);

    private FrameLayout root;
    private ChatGPTPlanRuntime chatGPT;
    private WebView webView;
    private ProgressBar progress;
    private ValueCallback<Uri[]> fileCallback;
    private boolean showingWeb = false;
    private volatile boolean trustedPageLoaded = false;
    private String pendingWebAction = "";
    private static final int FILE_CHOOSER_REQUEST = 4107;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(0);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        chatGPT = new ChatGPTPlanRuntime(this);
        showDashboard();
    }

    private int dp(float v) { return (int)(v * getResources().getDisplayMetrics().density + .5f); }

    private GradientDrawable shape(int color, int stroke, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER_VERTICAL);
        t.setTypeface(Typeface.create("sans-serif", bold ? Typeface.BOLD : Typeface.NORMAL));
        return t;
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private LinearLayout row() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    private void showDashboard() {
        showingWeb = false;
        root.removeAllViews();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout page = column();
        page.setPadding(dp(20), dp(18), dp(20), dp(22));
        page.setBackgroundColor(BG);
        scroll.addView(page);

        LinearLayout header = row();
        TextView mark = label("S", 27, Color.WHITE, true);
        mark.setGravity(Gravity.CENTER);
        mark.setBackground(shape(Color.rgb(22, 79, 117), CYAN, 15));
        header.addView(mark, new LinearLayout.LayoutParams(dp(52), dp(52)));
        LinearLayout brand = column();
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, -2, 1);
        bp.setMargins(dp(12), 0, 0, 0);
        brand.addView(label("SYNORA", 20, TEXT, true));
        TextView tagline = label("AI WORKSPACE  ·  فضای هوشمند", 10, MUTED, false);
        brand.addView(tagline);
        header.addView(brand, bp);
        TextView status = label("●  آنلاین", 11, Color.rgb(117, 224, 181), true);
        status.setPadding(dp(10), dp(7), dp(10), dp(7));
        status.setBackground(shape(Color.rgb(15, 48, 48), Color.rgb(35, 91, 81), 30));
        header.addView(status);
        page.addView(header);

        LinearLayout hero = column();
        hero.setPadding(dp(20), dp(20), dp(20), dp(20));
        hero.setBackground(shape(Color.rgb(15, 34, 60), Color.rgb(40, 82, 119), 22));
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(-1, -2);
        hp.topMargin = dp(25);
        page.addView(hero, hp);
        TextView eyebrow = label("مرکز فرماندهی شخصی تو", 11, CYAN, true);
        hero.addView(eyebrow);
        TextView title = label("ایده‌هایت را\nبه نتیجه تبدیل کن.", 27, TEXT, true);
        title.setGravity(Gravity.RIGHT);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(-1, -2);
        tp.topMargin = dp(10);
        hero.addView(title, tp);
        TextView desc = label("گفتگو، ساخت ابزار و مدیریت پروژه‌ها؛\nهمه در یک فضای منظم و یکپارچه.", 13, MUTED, false);
        desc.setGravity(Gravity.RIGHT);
        LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(-1, -2);
        dp.topMargin = dp(8);
        hero.addView(desc, dp);
        Button start = actionButton("شروع گفتگوی هوشمند  ➊", true);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(-1, dp(49));
        sp.topMargin = dp(18);
        hero.addView(start, sp);
        start.setOnClickListener(v -> openWorkspace());

        LinearLayout section = row();
        LinearLayout.LayoutParams secp = new LinearLayout.LayoutParams(-1, -2);
        secp.topMargin = dp(25);
        secp.bottomMargin = dp(12);
        page.addView(section, secp);
        section.addView(label("فضای کاری", 17, TEXT, true), new LinearLayout.LayoutParams(0, -2, 1));
        section.addView(label("ابزارهای SYNORA", 11, MUTED, false));
        
        LinearLayout grid = column();
        page.addView(grid);
        LinearLayout first = row();
        grid.addView(first);
        first.addView(featureCard("✦", "گفتگوی هوشمند", "Manus، Gemini و مدل‌های دیگر", "ورود به گفتگو", true), weight());
        first.addView(featureCard("▣", "ساخت اپلیکیشن", "ساخت و دریافت نسخهٔ APK", "ساخت APK", false), weight());
        LinearLayout second = row();
        LinearLayout.LayoutParams secondP = new LinearLayout.LayoutParams(-1, -2);
        secondP.topMargin = dp(11);
        grid.addView(second, secondP);
        second.addView(featureCard("◷", "تاریخچه", "بازگشت به گفتگوهای قبلی", "مشاهده تاریخچه", false), weight());
        second.addView(featureCard("⌘", "اتصال‌ها و پل‌ها", "مدیریت سرویس‌های متصل", "مدیریت اتصال‌ها", false), weight());

        LinearLayout note = column();
        note.setPadding(dp(15), dp(14), dp(15), dp(14));
        note.setBackground(shape(PANEL, LINE, 16));
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(-1, -2);
        np.topMargin = dp(18);
        page.addView(note, np);
        note.addView(label("یک فضای کاری، بدون شلوغی", 13, TEXT, true));
        TextView noteText = label("بخش‌های اصلی از این صفحه در دسترس‌اند. امکانات فعلی SYNORA حفظ شده‌اند و از داخل فضای گفتگو قابل استفاده‌اند.", 11, MUTED, false);
        noteText.setGravity(Gravity.RIGHT);
        LinearLayout.LayoutParams ntp = new LinearLayout.LayoutParams(-1, -2);
        ntp.topMargin = dp(5);
        note.addView(noteText, ntp);

        LinearLayout chatgptCard = column();
        chatgptCard.setPadding(dp(16), dp(15), dp(16), dp(15));
        chatgptCard.setBackground(shape(Color.rgb(15, 34, 60), Color.rgb(40, 82, 119), 18));
        LinearLayout.LayoutParams chatgptCardParams = new LinearLayout.LayoutParams(-1, -2);
        chatgptCardParams.topMargin = dp(18);
        page.addView(chatgptCard, chatgptCardParams);
        chatgptCard.addView(label("اتصال رسمی ChatGPT", 15, TEXT, true));
        TextView chatgptStatus = label(chatGPT.statusJson().contains("\"connected\":true")
                ? "متصل روی همین دستگاه" : "هنوز متصل نشده است", 11, MUTED, false);
        LinearLayout.LayoutParams chatgptStatusParams = new LinearLayout.LayoutParams(-1, -2);
        chatgptStatusParams.topMargin = dp(5);
        chatgptCard.addView(chatgptStatus, chatgptStatusParams);
        TextView chatgptInfo = label("ورود در مرورگر رسمی انجام می‌شود و مجوزها فقط روی گوشی نگهداری می‌شوند.", 10, MUTED, false);
        chatgptInfo.setGravity(Gravity.RIGHT);
        LinearLayout.LayoutParams chatgptInfoParams = new LinearLayout.LayoutParams(-1, -2);
        chatgptInfoParams.topMargin = dp(4);
        chatgptCard.addView(chatgptInfo, chatgptInfoParams);
        Button connectChatGPT = actionButton("اتصال / تمدید مجوز ChatGPT", true);
        LinearLayout.LayoutParams connectParams = new LinearLayout.LayoutParams(-1, dp(46));
        connectParams.topMargin = dp(12);
        chatgptCard.addView(connectChatGPT, connectParams);
        connectChatGPT.setOnClickListener(v -> {
            connectChatGPT.setEnabled(false);
            chatgptStatus.setText("مرورگر را باز کن و مجوزهای SYNORA را بررسی کن...");
            chatGPT.connect(this, new ChatGPTPlanRuntime.Callback() {
                @Override public void onSuccess(String value) {
                    chatgptStatus.setText(value.contains("\"connected\":true")
                            ? "ChatGPT متصل شد؛ مجوز استفاده از طرح فعال است." : "ورود انجام شد؛ وضعیت مجوز را بررسی کن.");
                    connectChatGPT.setEnabled(true);
                    Toast.makeText(MainActivity.this, "اتصال ChatGPT ثبت شد.", Toast.LENGTH_LONG).show();
                }
                @Override public void onError(String message) {
                    chatgptStatus.setText(message);
                    connectChatGPT.setEnabled(true);
                    Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
                }
            });
        });
        Button testChatGPT = actionButton("آزمایش پاسخ ChatGPT", false);
        LinearLayout.LayoutParams testParams = new LinearLayout.LayoutParams(-1, dp(44));
        testParams.topMargin = dp(8);
        chatgptCard.addView(testChatGPT, testParams);
        testChatGPT.setOnClickListener(v -> showChatGPTTestDialog());

        LinearLayout bottom = row();
        bottom.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams navp = new LinearLayout.LayoutParams(-1, dp(64));
        navp.topMargin = dp(18);
        bottom.setBackground(shape(Color.rgb(13, 24, 42), LINE, 18));
        page.addView(bottom, navp);
        bottom.addView(navItem("⌂", "خانه", true), new LinearLayout.LayoutParams(0, -1, 1));
        View chatNav = navItem("◉", "گفتگو", false);
        bottom.addView(chatNav, new LinearLayout.LayoutParams(0, -1, 1));
        chatNav.setOnClickListener(v -> openWorkspace());
        View toolsNav = navItem("▦", "ابزارها", false);
        bottom.addView(toolsNav, new LinearLayout.LayoutParams(0, -1, 1));
        toolsNav.setOnClickListener(v -> openWorkspace("tools"));
        View settingsNav = navItem("⚙", "تنظیمات", false);
        bottom.addView(settingsNav, new LinearLayout.LayoutParams(0, -1, 1));
        settingsNav.setOnClickListener(v -> openWorkspace("settings"));

        root.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
    }

    private LinearLayout.LayoutParams weight() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
        p.setMargins(dp(4), 0, dp(4), 0);
        return p;
    }

    private View featureCard(String icon, String title, String detail, String action, boolean primary) {
        LinearLayout card = column();
        card.setPadding(dp(13), dp(14), dp(13), dp(14));
        card.setBackground(shape(primary ? Color.rgb(17, 43, 69) : PANEL, primary ? Color.rgb(50, 105, 139) : LINE, 17));
        TextView symbol = label(icon, 22, primary ? CYAN : Color.rgb(161, 185, 225), true);
        symbol.setGravity(Gravity.CENTER);
        symbol.setBackground(shape(primary ? Color.rgb(19, 62, 86) : PANEL_ALT, 0, 12));
        card.addView(symbol, new LinearLayout.LayoutParams(dp(40), dp(40)));
        TextView heading = label(title, 13, TEXT, true);
        LinearLayout.LayoutParams h = new LinearLayout.LayoutParams(-1, -2);
        h.topMargin = dp(13);
        card.addView(heading, h);
        TextView sub = label(detail, 10, MUTED, false);
        sub.setGravity(Gravity.RIGHT);
        sub.setMinHeight(dp(38));
        LinearLayout.LayoutParams s = new LinearLayout.LayoutParams(-1, -2);
        s.topMargin = dp(4);
        card.addView(sub, s);
        TextView link = label(action + "  ›", 10, CYAN, true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(9);
        card.addView(link, lp);
        card.setOnClickListener(v -> {
            if ("ساخت اپلیکیشن".equals(title)) openWorkspace("tools");
            else if ("اتصال‌ها و پل‌ها".equals(title)) openWorkspace("settings");
            else openWorkspace();
        });
        return card;
    }

    private View navItem(String icon, String name, boolean selected) {
        LinearLayout item = column();
        item.setGravity(Gravity.CENTER);
        TextView i = label(icon, 19, selected ? CYAN : MUTED, true);
        i.setGravity(Gravity.CENTER);
        item.addView(i);
        TextView t = label(name, 10, selected ? TEXT : MUTED, selected);
        t.setGravity(Gravity.CENTER);
        item.addView(t);
        return item;
    }

    private Button actionButton(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(13);
        b.setAllCaps(false);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setTextColor(primary ? Color.rgb(5, 24, 39) : TEXT);
        b.setBackground(shape(primary ? CYAN : PANEL_ALT, primary ? CYAN : LINE, 13));
        return b;
    }

    private void openWorkspace() { openWorkspace(""); }

    private void openWorkspace(String action) {
        if (action != null && !action.isEmpty()) pendingWebAction = action;
        if (webView == null) createWebView();
        showingWeb = true;
        root.removeAllViews();
        root.addView(webView, new FrameLayout.LayoutParams(-1, -1));
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));
        if (webView.getUrl() == null) webView.loadUrl(HOME);
        else runPendingWebAction();
    }

    private void runPendingWebAction() {
        if (webView == null || pendingWebAction.isEmpty()) return;
        String target = "tools".equals(pendingWebAction) ? "bottomTools"
                : "settings".equals(pendingWebAction) ? "bottomSettings" : "";
        pendingWebAction = "";
        if (!target.isEmpty()) {
            webView.evaluateJavascript("(function(){var el=document.getElementById('" + target + "');if(el)el.click();})();", null);
        }
    }

    private void createWebView() {
        webView = new WebView(this);
        webView.addJavascriptInterface(new ChatGPTBridge(), "SYNORA_NATIVE");
        webView.setBackgroundColor(BG);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setLoadsImagesAutomatically(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        webView.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                Uri pageUri = Uri.parse(url);
                trustedPageLoaded = "https".equalsIgnoreCase(pageUri.getScheme())
                        && HOST.equalsIgnoreCase(pageUri.getHost());
                runPendingWebAction();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme();
                if ("https".equalsIgnoreCase(scheme) && HOST.equalsIgnoreCase(uri.getHost())) return false;
                if ("https".equalsIgnoreCase(scheme) || "mailto".equalsIgnoreCase(scheme) || "tel".equalsIgnoreCase(scheme)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) Toast.makeText(MainActivity.this, "اتصال برقرار نشد؛ اینترنت را بررسی کن.", Toast.LENGTH_LONG).show();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                progress.setVisibility(value >= 95 || value == 0 ? View.GONE : View.VISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try { startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST); return true; }
                catch (ActivityNotFoundException e) { fileCallback = null; return false; }
            }
        });
        webView.setDownloadListener((url, agent, disposition, mime, size) -> {
            try {
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.setMimeType(mime);
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) request.addRequestHeader("Cookie", cookies);
                request.addRequestHeader("User-Agent", agent);
                request.setTitle("دریافت فایل از SYNORA");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "SYNORA-" + System.currentTimeMillis());
                ((DownloadManager)getSystemService(DOWNLOAD_SERVICE)).enqueue(request);
                Toast.makeText(this, "دانلود آغاز شد.", Toast.LENGTH_SHORT).show();
            } catch (Exception e) { Toast.makeText(this, "دانلود انجام نشد.", Toast.LENGTH_SHORT).show(); }
        });
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(CYAN));
        progress.setVisibility(View.GONE);
    }

    private final class ChatGPTBridge {
        @JavascriptInterface
        public String chatGPTStatus() {
            return trustedPageLoaded ? chatGPT.statusJson()
                    : "{\\"available\\":false,\\"connected\\":false,\\"provider_id\\":\\"chatgpt_local\\"}";
        }

        @JavascriptInterface
        public void connectChatGPT() {
            if (!trustedPageLoaded) return;
            chatGPT.connect(MainActivity.this, new ChatGPTPlanRuntime.Callback() {
                @Override public void onSuccess(String value) {
                    dispatchChatGPTAuth(true, value);
                }
                @Override public void onError(String message) {
                    dispatchChatGPTAuth(false, message);
                }
            });
        }

        @JavascriptInterface
        public void askChatGPT(String requestId, String messagesJson) {
            if (!trustedPageLoaded || requestId == null || requestId.length() > 80) return;
            chatGPT.ask(messagesJson, new ChatGPTPlanRuntime.Callback() {
                @Override public void onSuccess(String answer) {
                    dispatchChatGPTResult(requestId, true, answer);
                }
                @Override public void onError(String message) {
                    dispatchChatGPTResult(requestId, false, message);
                }
            });
        }

        @JavascriptInterface
        public void disconnectChatGPT() {
            if (trustedPageLoaded) chatGPT.disconnect();
        }
    }

    private void dispatchChatGPTAuth(boolean success, String value) {
        runOnUiThread(() -> {
            if (webView == null || !trustedPageLoaded) return;
            String script = "if(window.SYNORA_ON_CHATGPT_AUTH){window.SYNORA_ON_CHATGPT_AUTH("
                    + success + "," + org.json.JSONObject.quote(value == null ? "" : value) + ");}";
            webView.evaluateJavascript(script, null);
        });
    }

    private void dispatchChatGPTResult(String requestId, boolean success, String value) {
        runOnUiThread(() -> {
            if (webView == null || !trustedPageLoaded) return;
            String script = "if(window.SYNORA_ON_CHATGPT_RESULT){window.SYNORA_ON_CHATGPT_RESULT("
                    + org.json.JSONObject.quote(requestId) + "," + success + ","
                    + org.json.JSONObject.quote(value == null ? "" : value) + ");}";
            webView.evaluateJavascript(script, null);
        });
    }

    private void showChatGPTTestDialog() {
        if (!chatGPT.statusJson().contains("\"connected\":true")) {
            Toast.makeText(this, "ابتدا ChatGPT را متصل کن.", Toast.LENGTH_SHORT).show();
            return;
        }
        EditText prompt = new EditText(this);
        prompt.setHint("یک پیام کوتاه برای آزمایش بنویس...");
        prompt.setTextSize(15);
        prompt.setTextColor(TEXT);
        prompt.setHintTextColor(MUTED);
        prompt.setMinLines(2);
        prompt.setGravity(Gravity.TOP | Gravity.RIGHT);
        int padding = dp(12);
        prompt.setPadding(padding, padding, padding, padding);
        new AlertDialog.Builder(this)
                .setTitle("آزمایش اتصال ChatGPT")
                .setView(prompt)
                .setNegativeButton("انصراف", null)
                .setPositiveButton("ارسال", (dialog, which) -> {
                    String message = prompt.getText().toString().trim();
                    if (message.isEmpty()) return;
                    Toast.makeText(this, "در حال دریافت پاسخ از ChatGPT...", Toast.LENGTH_SHORT).show();
                    try {
                        org.json.JSONArray messages = new org.json.JSONArray();
                        org.json.JSONObject item = new org.json.JSONObject();
                        item.put("role", "user");
                        item.put("content", message);
                        messages.put(item);
                        chatGPT.ask(messages.toString(), new ChatGPTPlanRuntime.Callback() {
                            @Override public void onSuccess(String answer) {
                                runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                                        .setTitle("پاسخ ChatGPT")
                                        .setMessage(answer)
                                        .setPositiveButton("بستن", null)
                                        .show());
                            }
                            @Override public void onError(String error) {
                                runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                                        .setTitle("خطای اتصال")
                                        .setMessage(error)
                                        .setPositiveButton("بستن", null)
                                        .show());
                            }
                        });
                    } catch (Exception e) {
                        Toast.makeText(this, "ساخت درخواست ناموفق بود.", Toast.LENGTH_SHORT).show();
                    }
                })
                .show();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
        }
    }

    @Override public void onBackPressed() {
        if (showingWeb && webView != null && webView.canGoBack()) { webView.goBack(); return; }
        if (showingWeb) { showDashboard(); return; }
        super.onBackPressed();
    }

    @Override protected void onDestroy() {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        if (webView != null) { webView.stopLoading(); webView.destroy(); }
        super.onDestroy();
    }
}