# قرارداد گزارش وضعیت Manus در Preview

این سند فقط مسیر Preview مربوط به Issueهای SYNORA با نشانگرهای `SYNORA_MANUS_REQUEST` و `SYNORA_TELEGRAM_CHAT_ID` را پوشش می‌دهد. workflow اصلی `synora-manus-bridge.yml` و Worker `synora-web` بخشی از این مسیر نیستند و نباید برای Issue #105 تغییر کنند.

## اصل منبع حقیقت

هر پیام وضعیت باید از یک رویداد قابل مشاهده بیاید:

- `received`: workflow Preview واقعاً Issue را دریافت کرده است؛ این رویداد فقط ثبت درخواست در پل را نشان می‌دهد، نه شروع کار Manus.
- `accepted`: Worker ایزوله Preview درخواست را پذیرفته و `task_id` برگردانده است؛ این رویداد به‌تنهایی اثبات نمی‌کند Manus وارد مرحله برنامه‌ریزی یا اجرا شده است.
- `planning` و `running`: فقط با کامنت ساختاریافته معتبر از حساب Manus مجاز و بر اساس اعلام صریح خود Manus منتشر می‌شوند.
- `checkpoint`: فقط وقتی Manus یک کامنت ساختاریافته معتبر با checkpoint یا commit واقعی ثبت کرده باشد.
- `paused`: فقط وقتی توقف و نقطه ادامه در رویداد واقعی موجود باشد.
- `error`: فقط برای خطای HTTP، خطای workflow یا timeout مشاهده‌شده؛ جزئیات لاگ باید قابل پیگیری باشد.
- `completed`: فقط پس از دریافت پاسخ نهایی واقعی و ثبت آن در Issue.

گذشت زمان یا پذیرش task توسط Worker به‌تنهایی وضعیت `planning`، `running` یا `completed` نیست. `checkpoint` و `paused` نیز فقط با گزارش ساختاریافته معتبر و نقطه ذخیره/ادامه واقعی پذیرفته می‌شوند. اگر رویداد قابل مشاهده‌ای وجود ندارد، باید آخرین فعالیت ثبت‌شده گزارش شود.

## قالب کامنت ساختاریافته

کامنت ساختاریافته باید شامل marker زیر و JSON معتبر باشد:

```html
<!-- SYNORA_STATUS {"schema":"synora-status/v1","event_id":"...","project_id":"...","status":"checkpoint","phase":"...","summary":"...","checkpoint":"commit ...","files":["..."],"commits":["..."],"remaining":"...","next_step":"..."} -->
```

`schema`، `event_id`، `project_id`، `status` و `summary` الزامی هستند. برای `checkpoint` یا `paused`، یکی از `checkpoint` و `resume_point` نیز الزامی است. برای `error`، فیلد `error` الزامی است. گزارش ناقص رد می‌شود و فیلد گمشده حدس زده نمی‌شود.

`event_id` در کنار `project_id` کلید deduplication است؛ بنابراین دو پروژه همزمان یکدیگر را حذف نمی‌کنند. انتشار دوباره همان رویداد، بدون ایجاد کامنت دوم، نادیده گرفته می‌شود.

## کنترل نویسنده

مالک Issue همچنان باید `github.repository_owner` باشد. برای کامنت ساختاریافته و کامنت معمولی، مالک مخزن، `github-actions[bot]` یا حساب‌هایی که صریحاً در Secret قابل تنظیم `SYNORA_MANUS_ALLOWED_ACTORS` به‌صورت جداشده با فاصله یا comma آمده‌اند مجازند. کامنت نویسنده ناشناس یا خارج از allowlist به Telegram ارسال نمی‌شود. کنترل مالک Issue حذف نشده است.

کامنت‌های معمولیِ مالک Issue و حساب Manus حاضر در allowlist به Telegram منتقل می‌شوند. کامنت دارای marker وضعیت که JSON ناقص یا نامعتبر دارد رد می‌شود و به‌عنوان متن عادی ارسال نمی‌شود.

## توکن و فعال‌شدن مسیر تلگرام

ثبت کامنت‌های وضعیت و پاسخ نهایی با Secret موجود `SYNORA_GITHUB_ACTIONS_TOKEN` انجام می‌شود تا رویداد `issue_comment` بتواند workflow تحویل Telegram را فعال کند. توکن داخلی `GITHUB_TOKEN` برای این کامنت‌ها استفاده نمی‌شود، چون رویدادهای ایجادشده با آن، workflow زنجیره‌ای را اجرا نمی‌کنند.

## محدوده ممنوع

این تغییرات نباید Deploy شوند و نباید Production Worker، Cloudflare، Secretها، Bindingها، KV یا Durable Object را تغییر دهند. هیچ سرویس پولی یا API پولی جدیدی لازم نیست. تست‌ها محلی و با Node.js اجرا می‌شوند.
