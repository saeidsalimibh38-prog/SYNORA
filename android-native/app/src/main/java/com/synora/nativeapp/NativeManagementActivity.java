package com.synora.nativeapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Typeface;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native management center for the existing SYNORA Worker APIs. */
public final class NativeManagementActivity extends Activity {
    private static final String API="https://synora-web.saeidsalimissb76.workers.dev";
    private static final int BG=0xff07101f, PANEL=0xff0f1d32, LINE=0xff273e5b, TEXT=0xffeef5ff, MUTED=0xff97abc9, CYAN=0xff55cff2;
    private static final int PICK_ZIP=5201, SAVE_BACKUP=5202, PICK_BACKUP=5203, SAVE_APK=5204;
    private byte[] pendingApk;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private LinearLayout body;
    private String backupText;
    private JSONArray trash=new JSONArray(), chats=new JSONArray();
    private long historyVersion=-1L;
    private Typeface appTypeface;

    @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(BG);appTypeface = Typeface.create("sans-serif", Typeface.NORMAL);showHome();if(getIntent().getBooleanExtra("open_builds",false))showBuilds();}
    private int dp(float v){return (int)(v*getResources().getDisplayMetrics().density+.5f);}
    private TextView label(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);t.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);t.setPadding(dp(5),dp(5),dp(5),dp(5));t.setTypeface(appTypeface!=null?appTypeface:Typeface.create("serif",Typeface.NORMAL),bold?Typeface.BOLD:Typeface.NORMAL);return t;}
    private Button btn(String s,boolean primary){Button b=new Button(this);b.setText(s);b.setAllCaps(false);b.setTextSize(14);b.setTextColor(primary?BG:TEXT);if(appTypeface!=null)b.setTypeface(appTypeface);GradientDrawable d=new GradientDrawable();d.setColor(primary?CYAN:0xff132943);d.setCornerRadius(dp(15));if(!primary)d.setStroke(dp(1),LINE);b.setBackground(d);return b;}
    private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(1);return l;}
    private void showHome(){
        LinearLayout root=column();root.setBackgroundColor(BG);
        LinearLayout toolbar=new LinearLayout(this);toolbar.setOrientation(LinearLayout.HORIZONTAL);toolbar.setGravity(Gravity.CENTER_VERTICAL);toolbar.setPadding(dp(18),dp(16),dp(18),dp(12));
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.synora_logo);logo.setScaleType(ImageView.ScaleType.FIT_CENTER);logo.setContentDescription("لوگوی SYNORA");
        toolbar.addView(logo,new LinearLayout.LayoutParams(dp(48),dp(48)));
        LinearLayout brand=column();brand.setGravity(Gravity.CENTER_VERTICAL);brand.setPadding(dp(11),0,0,0);
        TextView name=label("SYNORA",18,TEXT,true);brand.addView(name);
        TextView subtitle=label("مرکز ابزارهای کاربردی",11,MUTED,false);brand.addView(subtitle);
        toolbar.addView(brand,new LinearLayout.LayoutParams(0,-2,1));
        TextView close=label("×",27,TEXT,false);close.setGravity(Gravity.CENTER);close.setBackground(roundRect(PANEL,LINE,14));close.setOnClickListener(v->finish());
        toolbar.addView(close,new LinearLayout.LayoutParams(dp(42),dp(42)));root.addView(toolbar);

        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(false);scroll.setClipToPadding(false);body=column();body.setPadding(dp(18),dp(4),dp(18),dp(24));scroll.addView(body);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout hero=column();hero.setPadding(dp(18),dp(18),dp(18),dp(18));hero.setBackground(roundRect(0xff102a45,0xff245779,20));
        TextView eyebrow=label("WORKSPACE TOOLS",10,CYAN,true);hero.addView(eyebrow);
        TextView heading=label("همه ابزارها،\nیک‌جا و مرتب",21,TEXT,true);heading.setPadding(0,dp(5),0,dp(5));hero.addView(heading);
        TextView intro=label("مدیریت سرویس، نگهداری گفتگوها و ساخت نسخه اندروید.",12,MUTED,false);hero.addView(intro);addCard(hero,body,0);
        addGroupTitle("مدیریت سرویس","پایش و پیکربندی فضای SYNORA");
        addAction("مدیریت ارائه‌دهنده‌ها و مدل‌های رایگان","/api/providers",true);
        addAction("صندوق درخواست‌های ChatGPT و Manus","/api/bridge-inbox",true);
        addAction("پایش سرویس و آمار مصرف","/api/monitoring",true);
        addAction("عیب‌یابی اتصال","/api/monitoring/diagnostics",true);
        addAction("تاریخچه انتشارها","/api/releases",true);
        addGroupTitle("ابزارهای برنامه","فایل‌ها و اطلاعات SYNORA را مدیریت کن");
        addButton("مدیریت ساخت APK",()->showBuilds());
        addButton("سطل زباله و بازیابی گفتگوها",()->showTrash());
        addButton("پشتیبان‌گیری و بازیابی تاریخچه",()->showBackup());
        addButton("بررسی وضعیت درخواست با کلید ضدتکرار",()->showIdempotencyDialog());
        addButton("تأیید اتصال و توکن SYNORA",()->load("/api/verify"));
        addGroupTitle("وضعیت سیستم","بررسی دسترسی سرویس اصلی");
        addButton("بررسی سلامت Worker",()->loadPublic("/health"));
        addButton("بازگشت به SYNORA",()->finish());
        setContentView(root);
    }
    private GradientDrawable roundRect(int color,int stroke,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
    private void addGroupTitle(String title,String caption){
        LinearLayout block=column();block.setPadding(dp(2),dp(14),dp(2),dp(8));
        TextView heading=label(title,16,TEXT,true);block.addView(heading);
        TextView sub=label(caption,11,MUTED,false);block.addView(sub);body.addView(block);
    }
    private void addCard(LinearLayout card,LinearLayout parent,int bottom){LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(bottom==0?12:bottom);parent.addView(card,p);}
    private void addInfo(String s){TextView t=label(s,13,MUTED,false);t.setPadding(dp(15),dp(13),dp(15),dp(13));t.setBackground(roundRect(PANEL,LINE,15));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(11);body.addView(t,p);}
    private void addButton(String s,Runnable action){
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.HORIZONTAL);card.setGravity(Gravity.CENTER_VERTICAL);card.setPadding(dp(14),dp(11),dp(14),dp(11));
        card.setBackground(roundRect(PANEL,LINE,17));card.setClickable(true);card.setFocusable(true);
        TextView icon=label(toolIcon(s),19,CYAN,true);icon.setGravity(Gravity.CENTER);icon.setBackground(roundRect(0xff102b46,0,13));card.addView(icon,new LinearLayout.LayoutParams(dp(42),dp(42)));
        LinearLayout copy=column();copy.setGravity(Gravity.CENTER_VERTICAL);TextView title=label(s,14,TEXT,true);title.setPadding(dp(12),0,dp(8),dp(3));copy.addView(title);
        TextView sub=label(managementHint(s),11,MUTED,false);sub.setPadding(dp(12),0,dp(8),0);copy.addView(sub);card.addView(copy,new LinearLayout.LayoutParams(0,-2,1));
        TextView arrow=label("‹",24,CYAN,true);arrow.setGravity(Gravity.CENTER);card.addView(arrow,new LinearLayout.LayoutParams(dp(24),dp(42)));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);body.addView(card,p);card.setOnClickListener(v->action.run());
    }
    private String toolIcon(String s){
        if(s.contains("ارائه‌دهنده"))return "◈";if(s.contains("درخواست"))return "✉";if(s.contains("پایش"))return "◷";
        if(s.contains("عیب‌یابی"))return "⌕";if(s.contains("انتشار"))return "↗";if(s.contains("APK"))return "↓";
        if(s.contains("سطل"))return "▤";if(s.contains("پشتیبان"))return "◫";if(s.contains("ضدتکرار"))return "✓";
        if(s.contains("توکن"))return "⌑";if(s.contains("Worker"))return "◎";return "‹";
    }
    private String managementHint(String s){
        if(s.contains("ارائه‌دهنده"))return "انتخاب سرویس و مدل برای گفتگوهای جدید";
        if(s.contains("ChatGPT"))return "مشاهده و مدیریت درخواست‌های ورودی";
        if(s.contains("پایش"))return "آمار سرویس، مصرف و وضعیت اجرا";
        if(s.contains("عیب‌یابی"))return "بررسی اتصال و گزارش خطاها";
        if(s.contains("انتشار"))return "نسخه‌ها و سوابق انتشار SYNORA";
        if(s.contains("APK"))return "ساخت، پیگیری و دریافت نسخه اندروید";
        if(s.contains("سطل"))return "بازیابی یا حذف گفتگوهای منتقل‌شده";
        if(s.contains("پشتیبان"))return "ذخیره یا بازیابی نسخه پشتیبان گفتگوها";
        if(s.contains("ضدتکرار"))return "بررسی نتیجهٔ درخواست قبلی";
        if(s.contains("توکن"))return "اعتبارسنجی اتصال امن اپلیکیشن";
        if(s.contains("Worker"))return "بررسی پاسخ‌گویی سرویس اصلی";
        return "باز کردن ابزار مدیریتی";
    }
    private void addAction(String title,String route,boolean auth){addButton(title,()->load(route));}
    private String token()throws Exception{String t=SecureTokenStore.read(this);if(t==null||t.isEmpty())throw new Exception("ابتدا توکن SYNORA را در تنظیمات اپ ذخیره کن.");return t;}
    private JSONObject request(String route,String method,JSONObject payload)throws Exception{return requestRaw(route,method,payload==null?null:payload.toString().getBytes(StandardCharsets.UTF_8),"application/json; charset=utf-8",null);}
    private JSONObject requestRaw(String route,String method,byte[] bytes,String mime,java.util.Map<String,String> headers)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(API+route).openConnection();c.setRequestMethod(method);c.setConnectTimeout(20000);c.setReadTimeout(90000);c.setRequestProperty("Accept","application/json");
        if(!"/health".equals(route))c.setRequestProperty("Authorization","Bearer "+token());
        if(headers!=null)for(String k:headers.keySet())c.setRequestProperty(k,headers.get(k));
        if(bytes!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type",mime);try(OutputStream o=c.getOutputStream()){o.write(bytes);}}
        int status=c.getResponseCode();InputStream in=status>=200&&status<400?c.getInputStream():c.getErrorStream();ByteArrayOutputStream out=new ByteArrayOutputStream();
        if(in!=null){byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1)out.write(b,0,n);in.close();}c.disconnect();
        String raw=new String(out.toByteArray(),StandardCharsets.UTF_8);
        JSONObject data;
        try { data=new JSONObject(raw.isEmpty()?"{}":raw); }
        catch(Exception parse){ throw new Exception(status==401?"توکن SYNORA معتبر نیست.":"پاسخ نامعتبر از سرویس دریافت شد (HTTP "+status+")."); }
        if(status<200||status>=300)throw new Exception(data.optString("error",status==401?"توکن SYNORA معتبر نیست.":"خطای سرور HTTP "+status));return data;
    }
    private void loadPublic(String route){io.execute(()->{try{JSONObject d=requestRaw(route,"GET",null,null,null);runOnUiThread(()->showJson("سلامت Worker",d));}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});}
    private void load(String route){
        if("/api/providers".equals(route)){showProviders();return;}
        if("/api/bridge-inbox".equals(route)){showBridge();return;}
        io.execute(()->{try{JSONObject d=request(route,"GET",null);runOnUiThread(()->showReport(route,d));}catch(Exception e){runOnUiThread(()->toast(networkError(e)));}});
    }
    private String networkError(Exception e){String m=e==null?null:e.getMessage();if(m==null||m.trim().isEmpty())return "اتصال به سرویس برقرار نشد. اینترنت و توکن SYNORA را بررسی کن.";if(m.contains("Unable to resolve")||m.contains("timeout")||m.contains("timed out")||m.contains("failed to connect"))return "اتصال به SYNORA برقرار نشد؛ اینترنت را بررسی کن و دوباره تلاش کن.";return m;}
    private void showReport(String route,JSONObject data){
        String title="/api/releases".equals(route)?"تاریخچه انتشارها":"/api/monitoring".equals(route)?"پایش سرویس و آمار مصرف":"عیب‌یابی اتصال";
        showJson(title,data,"/api/releases".equals(route)?"تاریخچه انتشار و گزارش پایش منبع مرجع هستند و حذف آن‌ها مجاز نیست.":"این گزارش فقط خواندنی است؛ برای دادهٔ تازه دوباره بارگذاری کن.");
    }
    private String prettyTitle(String key){
        switch(key){
            case "ok":return "وضعیت";case "source":return "منبع اطلاعات";case "releases":return "سوابق انتشار";case "date":return "تاریخ";case "time":return "ساعت";case "title":return "عنوان";case "summary":return "توضیحات";case "commit":return "شناسه Commit";case "version_id":return "شناسه نسخه";case "version_tag":return "برچسب نسخه";case "timestamp":return "زمان ثبت";case "status":return "وضعیت";case "message":return "پیام";case "error":return "خطا";case "count":return "تعداد";case "total":return "مجموع";case "active":return "فعال";case "available":return "در دسترس";case "provider":return "ارائه‌دهنده";case "model":return "مدل";case "updatedAt":return "آخرین به‌روزرسانی";case "createdAt":return "زمان ایجاد";default:return key.replace('_',' ');
        }
    }
    private void dataRow(LinearLayout parent,String key,String value){
        LinearLayout row=column();row.setPadding(dp(12),dp(9),dp(12),dp(9));GradientDrawable shape=new GradientDrawable();shape.setColor(0xff0b192b);shape.setCornerRadius(dp(12));row.setBackground(shape);
        TextView k=label(prettyTitle(key),11,MUTED,true);TextView v=label(value,13,TEXT,false);v.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);row.addView(k);row.addView(v);
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);parent.addView(row,p);
    }
    private void renderObject(LinearLayout parent,JSONObject obj,int depth){
        if(obj==null||depth>3)return;
        java.util.Iterator<String> it=obj.keys();
        while(it.hasNext()){
            String key=it.next();Object value=obj.opt(key);
            if(value==null||value==JSONObject.NULL)continue;
            if(value instanceof JSONObject){
                TextView section=label(prettyTitle(key),14,CYAN,true);section.setPadding(dp(4),dp(12),dp(4),dp(7));parent.addView(section);
                LinearLayout nested=column();nested.setPadding(dp(10),dp(8),dp(10),dp(8));GradientDrawable ng=new GradientDrawable();ng.setColor(PANEL);ng.setCornerRadius(dp(15));ng.setStroke(dp(1),LINE);nested.setBackground(ng);parent.addView(nested);renderObject(nested,(JSONObject)value,depth+1);
            }else if(value instanceof JSONArray){
                JSONArray arr=(JSONArray)value;TextView section=label(prettyTitle(key)+" · "+arr.length(),14,CYAN,true);section.setPadding(dp(4),dp(12),dp(4),dp(7));parent.addView(section);
                for(int i=0;i<arr.length();i++){
                    Object item=arr.opt(i);LinearLayout itemCard=column();itemCard.setPadding(dp(12),dp(10),dp(12),dp(10));GradientDrawable cg=new GradientDrawable();cg.setColor(PANEL);cg.setCornerRadius(dp(15));cg.setStroke(dp(1),LINE);itemCard.setBackground(cg);LinearLayout.LayoutParams ip=new LinearLayout.LayoutParams(-1,-2);ip.bottomMargin=dp(9);parent.addView(itemCard,ip);
                    if(item instanceof JSONObject)renderObject(itemCard,(JSONObject)item,depth+1);else dataRow(itemCard,"مورد",String.valueOf(item));
                }
            }else{
                String text=String.valueOf(value);
                if("ok".equals(key))text="true".equalsIgnoreCase(text)?"موفق":"ناموفق";
                if("commit".equals(key)&&"null".equals(text))text="ثبت نشده";
                dataRow(parent,key,text);
            }
        }
    }
    private void showJson(String title,JSONObject data){showJson(title,data,null);}
    private void showJson(String title,JSONObject data,String note){
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(false);LinearLayout content=column();content.setPadding(dp(16),dp(12),dp(16),dp(18));scroll.addView(content);
        TextView intro=label(note==null?"گزارش مدیریتی SYNORA":"گزارش مدیریتی SYNORA\n"+note,12,MUTED,false);intro.setPadding(dp(4),dp(4),dp(4),dp(10));content.addView(intro);
        LinearLayout top=column();top.setPadding(dp(14),dp(12),dp(14),dp(12));GradientDrawable tg=new GradientDrawable();tg.setColor(0xff102b46);tg.setCornerRadius(dp(16));tg.setStroke(dp(1),0xff245779);top.setBackground(tg);
        TextView heading=label(title,17,TEXT,true);top.addView(heading);TextView status=label(data.optBoolean("ok",true)?"● اطلاعات دریافت شد":"● نیازمند بررسی",12,data.optBoolean("ok",true)?CYAN:0xffffb36b,false);top.addView(status);content.addView(top);
        renderObject(content,data,0);
        new AlertDialog.Builder(this).setView(scroll).setPositiveButton("بستن",null).show();
    }
    private void showIdempotencyDialog(){
        EditText key=new EditText(this);key.setSingleLine(true);key.setHint("کلید درخواست ذخیره‌شده");
        new AlertDialog.Builder(this).setTitle("بررسی درخواست قبلی").setMessage("کلید ضدتکرار همان درخواست قبلی را وارد کن؛ این عملیات درخواست تازه‌ای به ارائه‌دهنده نمی‌فرستد.").setView(key)
            .setNegativeButton("انصراف",null).setPositiveButton("بررسی",(d,w)->{
                String value=key.getText().toString().trim();if(value.isEmpty()){toast("کلید درخواست را وارد کن.");return;}
                io.execute(()->{try{JSONObject body=new JSONObject().put("key",value);JSONObject result=request("/api/idempotency/status","POST",body);runOnUiThread(()->showJson("وضعیت درخواست قبلی",result));}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
            }).show();
    }
    private void showSeparatedChoices(String title, String[] names, android.widget.AdapterView.OnItemClickListener listener) {
        LinearLayout rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        rows.setPadding(dp(12), dp(6), dp(12), dp(8));
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(false);
        scroll.addView(rows);
        final AlertDialog[] dialogRef = new AlertDialog[1];
        for (int i = 0; i < names.length; i++) {
            final int index = i;
            TextView row = new TextView(this);
            row.setText(names[i]);
            row.setTextColor(Color.rgb(235, 239, 255));
            row.setTextSize(15);
            row.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            row.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
            row.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG_RTL);
            row.setPadding(dp(16), dp(13), dp(16), dp(13));
            GradientDrawable card = new GradientDrawable();
            card.setColor(i % 2 == 0 ? Color.rgb(24, 31, 69) : Color.rgb(17, 27, 58));
            card.setCornerRadius(dp(14));
            card.setStroke(dp(1), Color.rgb(65, 81, 157));
            row.setBackground(card);
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-1, -2);
            rp.bottomMargin = dp(8);
            rows.addView(row, rp);
            row.setOnClickListener(v -> {
                if (listener != null) listener.onItemClick(null, row, index, index);
                if (dialogRef[0] != null) dialogRef[0].dismiss();
            });
        }
        dialogRef[0] = new AlertDialog.Builder(this).setTitle(title).setView(scroll).setNegativeButton("بستن", null).create();
        dialogRef[0].show();
    }
    private void showProviders(){
        io.execute(()->{try{JSONObject d=request("/api/providers","GET",null);JSONArray a=d.optJSONArray("providers");runOnUiThread(()->{
            if(a==null){toast("فهرست ارائه‌دهنده‌ها خالی است.");return;}
            String[] names=new String[a.length()];for(int i=0;i<a.length();i++){JSONObject p=a.optJSONObject(i);names[i]=(p==null?"":p.optString("label"))+(p!=null&&p.optBoolean("available")?" · فعال":" · غیرفعال");}
            showSeparatedChoices("ارائه‌دهندهٔ گفت‌وگو", names, (parent, view, which, id) -> {
                JSONObject p=a.optJSONObject(which);if(p==null||!p.optBoolean("available")){toast("این ارائه‌دهنده روی Worker پیکربندی نشده است.");return;}
                getSharedPreferences("synora_native",MODE_PRIVATE).edit().putString("provider_id",p.optString("id")).remove("model_id").apply();toast("ارائه‌دهنده برای گفت‌وگوهای جدید انتخاب شد.");
            });
        });}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void showModels(){
        io.execute(()->{try{JSONObject d=request("/api/openrouter/models","GET",null);JSONArray a=d.optJSONArray("models");runOnUiThread(()->{
            if(a==null||a.length()==0){toast("مدل رایگانی دریافت نشد.");return;}
            String[] names=new String[a.length()];for(int i=0;i<a.length();i++){JSONObject m=a.optJSONObject(i);names[i]=m==null?"":m.optString("name",m.optString("id"));}
            showSeparatedChoices("مدل‌های رایگان OpenRouter", names, (parent, view, n, id) -> {JSONObject m=a.optJSONObject(n);if(m!=null){getSharedPreferences("synora_native",MODE_PRIVATE).edit().putString("provider_id","openrouter").putString("model_id",m.optString("id")).apply();toast("مدل رایگان برای گفت‌وگوهای جدید انتخاب شد.");}});
        });}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void showBridge(){
        io.execute(()->{try{JSONObject d=request("/api/bridge-inbox","GET",null);JSONArray a=d.optJSONArray("items");runOnUiThread(()->{
            if(a==null||a.length()==0){toast("صندوق درخواست‌های ChatGPT و Manus خالی است.");return;}
            String[] names=new String[a.length()];for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);names[i]="#"+(x==null?"?":x.optString("issue_number"))+" · "+(x==null?"":x.optString("title"));}
            showSeparatedChoices("درخواست‌های ChatGPT و Manus", names, (parent, view, n, id) -> {JSONObject x=a.optJSONObject(n);if(x==null)return;String detail="درخواست:\n"+x.optString("request")+"\n\nپاسخ Manus:\n"+x.optString("answer","هنوز آماده نیست.");new AlertDialog.Builder(this).setTitle(names[n]).setMessage(detail).setPositiveButton("بستن",null).setNegativeButton("حذف از صندوق",(dd,w)->confirmDeleteBridge(x.optInt("issue_number"))).show();});
        });}catch(Exception e){runOnUiThread(()->toast(networkError(e)));}});
    }
    private void confirmDeleteBridge(int issue){
        if(issue<=0){toast("شناسهٔ درخواست برای حذف معتبر نیست.");return;}
        new AlertDialog.Builder(this).setTitle("حذف از صندوق").setMessage("این درخواست فقط از صندوق SYNORA حذف می‌شود و گفت‌وگوی شما را حذف نمی‌کند. ادامه می‌دهی؟").setNegativeButton("انصراف",null).setPositiveButton("حذف",(d,w)->deleteBridge(issue)).show();
    }
    private void deleteBridge(int issue){io.execute(()->{try{request("/api/bridge-inbox/"+issue,"DELETE",null);runOnUiThread(()->{toast("درخواست با موفقیت از صندوق حذف شد.");showBridge();});}catch(Exception e){runOnUiThread(()->toast("حذف از صندوق انجام نشد: "+networkError(e)));}});}
    private void showBuilds(){
        io.execute(()->{try{JSONObject d=request("/api/builds","GET",null);JSONArray a=d.optJSONArray("builds");runOnUiThread(()->{
            String[] names=new String[a==null?0:a.length()];for(int i=0;i<names.length;i++){JSONObject x=a.optJSONObject(i);names[i]=x.optString("status")+" · "+x.optString("filename");}
            new AlertDialog.Builder(this).setTitle("تاریخچه ساخت APK").setItems(names,(di,n)->{JSONObject x=a.optJSONObject(n);if(x!=null&&"completed".equals(x.optString("status")))new AlertDialog.Builder(this).setMessage("فایل APK آماده است. آن را با اتصال امن دریافت و در گوشی ذخیره کنیم؟").setNegativeButton("انصراف",null).setPositiveButton("دریافت",(dd,w)->downloadApk(x.optString("id"))).show();}).setNeutralButton("شروع ساخت از ZIP",(di,w)->pickZip()).setPositiveButton("بستن",null).show();
        });}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void pickZip(){Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.setType("application/zip");i.addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(i,PICK_ZIP);}

    private void downloadApk(String id){
        io.execute(()->{try{
            String t=token();HttpURLConnection c=(HttpURLConnection)new URL(API+"/api/builds/"+id+"/download").openConnection();
            c.setRequestMethod("GET");c.setConnectTimeout(20000);c.setReadTimeout(120000);c.setRequestProperty("Authorization","Bearer "+t);
            int status=c.getResponseCode();InputStream in=status>=200&&status<300?c.getInputStream():c.getErrorStream();ByteArrayOutputStream out=new ByteArrayOutputStream();
            if(in!=null){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){out.write(b,0,n);if(out.size()>150*1024*1024)throw new Exception("حجم APK بیش از ۱۵۰ مگابایت است.");}in.close();}
            c.disconnect();if(status<200||status>=300)throw new Exception("دریافت APK ناموفق بود (HTTP "+status+").");
            byte[] apk=out.toByteArray();if(apk.length<4||apk[0]!='P'||apk[1]!='K')throw new Exception("فایل دریافتی APK معتبر نیست.");
            runOnUiThread(()->{pendingApk=apk;Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT);i.setType("application/vnd.android.package-archive");i.addCategory(Intent.CATEGORY_OPENABLE);i.putExtra(Intent.EXTRA_TITLE,"SYNORA-"+id.substring(0,8)+".apk");startActivityForResult(i,SAVE_APK);});
        }catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void showTrash(){
        io.execute(()->{try{JSONObject d=request("/api/history","GET",null);JSONObject h=d.optJSONObject("history");JSONArray c=h==null?new JSONArray():h.optJSONArray("chats");JSONArray t=h==null?new JSONArray():h.optJSONArray("trash");long ver=h==null?-1:h.optLong("updatedAt",-1);chats=c==null?new JSONArray():c;trash=t==null?new JSONArray():t;historyVersion=ver;
            runOnUiThread(()->{if(trash.length()==0){toast("سطل زباله خالی است؛ گفتگویی برای بازیابی یا حذف دائمی وجود ندارد.");return;}String[] names=new String[trash.length()];for(int i=0;i<trash.length();i++){JSONObject x=trash.optJSONObject(i);names[i]=x==null?"گفتگو":x.optString("title","گفتگو");}
                new AlertDialog.Builder(this).setTitle("سطل زباله · یک گفتگو را انتخاب کن").setItems(names,(di,n)->{JSONObject selected=trash.optJSONObject(n);if(selected==null)return;new AlertDialog.Builder(this).setTitle("عملیات روی گفتگو").setMessage("«"+selected.optString("title","گفتگو")+"»\n\nبازیابی آن را به تاریخچه برمی‌گرداند. حذف دائمی غیرقابل‌بازگشت است.").setNegativeButton("بستن",null).setPositiveButton("بازیابی",(dd,w)->restoreChat(selected)).setNeutralButton("حذف دائمی",(dd,w)->confirmPermanentDelete(selected)).show();}).show();});
        }catch(Exception e){runOnUiThread(()->toast("خواندن سطل زباله انجام نشد: "+networkError(e)));}});
    }
    private void saveHistory(String successMessage,JSONArray oldChats,JSONArray oldTrash){io.execute(()->{try{JSONObject h=new JSONObject();h.put("chats",chats);h.put("trash",trash);JSONObject b=new JSONObject();b.put("history",h);b.put("expectedUpdatedAt",historyVersion<0?JSONObject.NULL:historyVersion);request("/api/history","POST",b);JSONObject saved=request("/api/history","GET",null).optJSONObject("history");if(saved!=null)historyVersion=saved.optLong("updatedAt",historyVersion);runOnUiThread(()->toast(successMessage));}catch(Exception e){chats=oldChats;trash=oldTrash;runOnUiThread(()->toast("همگام‌سازی تاریخچه انجام نشد؛ تغییری اعمال نشد: "+networkError(e)));}});}
    private void restoreChat(JSONObject item){try{JSONArray oldChats=new JSONArray(chats.toString()),oldTrash=new JSONArray(trash.toString()),next=new JSONArray();for(int i=0;i<trash.length();i++){JSONObject x=trash.optJSONObject(i);if(x!=null&&!x.optString("id").equals(item.optString("id")))next.put(x);}trash=next;if(findById(chats,item.optString("id"))==null)chats.put(item);saveHistory("گفتگو با موفقیت بازیابی شد.",oldChats,oldTrash);}catch(Exception e){toast("بازیابی گفتگو انجام نشد: "+e.getMessage());}}
    private void confirmPermanentDelete(JSONObject item){new AlertDialog.Builder(this).setTitle("تأیید حذف دائمی").setMessage("این گفتگو برای همیشه از تاریخچه و سطل زباله حذف می‌شود و قابل بازیابی نیست. برای ادامه، حذف دائمی را تأیید کن.").setNegativeButton("انصراف",null).setPositiveButton("تأیید حذف دائمی",(d,w)->deleteTrash(item)).show();}
    private void deleteTrash(JSONObject item){try{JSONArray oldChats=new JSONArray(chats.toString()),oldTrash=new JSONArray(trash.toString()),next=new JSONArray();for(int i=0;i<trash.length();i++){JSONObject x=trash.optJSONObject(i);if(x!=null&&!x.optString("id").equals(item.optString("id")))next.put(x);}trash=next;saveHistory("گفتگو برای همیشه حذف شد.",oldChats,oldTrash);}catch(Exception e){toast("حذف دائمی انجام نشد: "+e.getMessage());}}
    private JSONObject findById(JSONArray source,String id){if(source==null||id==null)return null;for(int i=0;i<source.length();i++){JSONObject x=source.optJSONObject(i);if(x!=null&&id.equals(x.optString("id")))return x;}return null;}
    private void showBackup(){
        new AlertDialog.Builder(this).setTitle("پشتیبان‌گیری SYNORA").setMessage("خروجی شامل متن گفتگوها، سطل زباله و ارجاع رسانه‌هاست؛ خود فایل رسانه‌ای جداگانه ذخیره نمی‌شود.").setNeutralButton("ذخیره پشتیبان",(d,w)->exportBackup()).setPositiveButton("بازیابی فایل",(d,w)->{Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.setType("application/json");i.addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(i,PICK_BACKUP);}).setNegativeButton("بستن",null).show();
    }
    private void exportBackup(){io.execute(()->{try{JSONObject d=request("/api/history","GET",null);JSONObject h=d.optJSONObject("history");JSONObject b=new JSONObject();b.put("format","synora-native-backup-v1");b.put("history",h==null?new JSONObject():h);backupText=b.toString(2);runOnUiThread(()->{Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT);i.setType("application/json");i.addCategory(Intent.CATEGORY_OPENABLE);i.putExtra(Intent.EXTRA_TITLE,"SYNORA-backup.json");startActivityForResult(i,SAVE_BACKUP);});}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});}
    private void toast(String s){Toast.makeText(this,s==null?"خطای نامشخص":s,Toast.LENGTH_LONG).show();}
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){super.onActivityResult(requestCode,resultCode,data);if(resultCode!=RESULT_OK||data==null||data.getData()==null)return;Uri uri=data.getData();
        if(requestCode==PICK_ZIP){io.execute(()->{try{byte[] bytes=readUri(uri,20*1024*1024);java.util.HashMap<String,String> h=new java.util.HashMap<>();h.put("x-synora-confirm-build","true");h.put("x-synora-filename","SYNORA-source.zip");JSONObject d=requestRaw("/api/builds","POST",bytes,"application/zip",h);runOnUiThread(()->toast("درخواست ساخت APK ثبت شد."));}catch(Exception e){runOnUiThread(()->toast("شروع ساخت ناموفق بود: "+e.getMessage()));}});}
        if(requestCode==SAVE_BACKUP){try(OutputStream out=getContentResolver().openOutputStream(uri)){if(out==null||backupText==null)throw new Exception("مسیر ذخیره در دسترس نیست.");out.write(backupText.getBytes(StandardCharsets.UTF_8));toast("نسخه پشتیبان ذخیره شد.");}catch(Exception e){toast(e.getMessage());}}
        if(requestCode==SAVE_APK){try(OutputStream out=getContentResolver().openOutputStream(uri)){if(out==null||pendingApk==null)throw new Exception("مسیر ذخیره در دسترس نیست.");out.write(pendingApk);out.flush();toast("APK در گوشی ذخیره شد.");}catch(Exception e){toast(e.getMessage());}pendingApk=null;}
        if(requestCode==PICK_BACKUP){io.execute(()->{try{JSONObject b=new JSONObject(new String(readUri(uri,900*1024),StandardCharsets.UTF_8));if(!"synora-native-backup-v1".equals(b.optString("format")))throw new Exception("قالب پشتیبان SYNORA نیست.");JSONObject h=b.optJSONObject("history");if(h==null)throw new Exception("تاریخچه در فایل وجود ندارد.");JSONObject current=request("/api/history","GET",null).optJSONObject("history");JSONObject merged=new JSONObject();merged.put("chats",mergeById(current==null?null:current.optJSONArray("chats"),h.optJSONArray("chats")));merged.put("trash",mergeById(current==null?null:current.optJSONArray("trash"),h.optJSONArray("trash")));JSONObject body=new JSONObject();body.put("history",merged);body.put("expectedUpdatedAt",current==null?JSONObject.NULL:current.optLong("updatedAt"));request("/api/history","POST",body);runOnUiThread(()->toast("بازیابی تاریخچه انجام شد."));}catch(Exception e){runOnUiThread(()->toast("بازیابی ناموفق بود: "+e.getMessage()));}});}
    }
    private JSONArray mergeById(JSONArray existing,JSONArray imported){JSONArray out=new JSONArray();java.util.HashSet<String> ids=new java.util.HashSet<>();if(existing!=null)for(int i=0;i<existing.length();i++){JSONObject x=existing.optJSONObject(i);if(x!=null){out.put(x);ids.add(x.optString("id"));}}if(imported!=null)for(int i=0;i<imported.length();i++){JSONObject x=imported.optJSONObject(i);if(x!=null&&!ids.contains(x.optString("id"))){out.put(x);ids.add(x.optString("id"));}}return out;}
    private byte[] readUri(Uri uri,int limit)throws Exception{try(InputStream in=getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){if(in==null)throw new Exception("فایل قابل‌خواندن نیست.");byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){out.write(b,0,n);if(out.size()>limit)throw new Exception("حجم فایل از حد مجاز بیشتر است.");}return out.toByteArray();}}
    @Override protected void onDestroy(){super.onDestroy();io.shutdownNow();}
}
