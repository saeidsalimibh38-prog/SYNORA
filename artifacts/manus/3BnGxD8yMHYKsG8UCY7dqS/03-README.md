# SYNORA

اپلیکیشن ساده مدیریت کارهای روزانه برای Android با Kotlin و Jetpack Compose، با رابط فارسی و راست‌چین.

## امکانات

- افزودن، ویرایش و حذف کارها
- علامت‌گذاری انجام‌شده
- نمایش پیشرفت روزانه
- ذخیره محلی روی گوشی با `SharedPreferences` و JSON (بدون اینترنت و بدون حساب کاربری)
- پشتیبانی از چیدمان RTL و حداقل Android 7.0 (API 24)

## ساختار

- `app/src/main/java/com/synora/todo/MainActivity.kt`: رابط کاربری Compose
- `app/src/main/java/com/synora/todo/data`: مدل و ذخیره‌سازی محلی
- `app/src/main/java/com/synora/todo/ui/TodoViewModel.kt`: وضعیت و منطق برنامه
- `app/src/test`: تست‌های واحد مدل

## پیش‌نیاز و اجرا

Android Studio Ladybug یا جدیدتر، JDK 17، Android SDK 35 و Gradle Wrapper مورد نیاز است. پروژه را در Android Studio باز کنید، اجازه دهید Gradle Sync انجام شود و سپس Run را بزنید.

از خط فرمان:

```bash
./gradlew testDebugUnitTest
./gradlew assembleDebug
```

APK خروجی در `app/build/outputs/apk/debug/app-debug.apk` قرار می‌گیرد.

## تصمیم‌های فنی

برای این نسخه، ذخیره‌سازی محلی با SharedPreferences انتخاب شده تا پروژه کوچک، آفلاین و بدون نیاز به پیکربندی دیتابیس باشد. زمان ایجاد هر کار به‌عنوان شناسه یکتا استفاده می‌شود و کارها پس از هر تغییر فوراً ذخیره می‌شوند.
