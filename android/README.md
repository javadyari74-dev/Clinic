# نسخهٔ اندروید — مطب زیبایی دکتر یاری

برنامهٔ کامل مطب، **مستقل روی خود گوشی**: سرور، پایگاه داده و همهٔ صفحه‌ها داخل
گوشی اجرا می‌شوند و به کامپیوتر یا اینترنت نیازی ندارد (اینترنت فقط برای پیامک).

## چطور کار می‌کند

| بخش | فناوری |
| --- | --- |
| ظاهر برنامه (UI) | همان React + Tailwind + shadcn/ui نسخهٔ ویندوز، داخل WebView اندروید |
| سرور | همان سرور Express نسخهٔ ویندوز، روی Node.js 18 داخل گوشی ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)) |
| پایگاه داده | SQLite (نسخهٔ WebAssembly، [sql.js](https://github.com/sql-js/sql.js)) در فایل `clinic.db` داخل حافظهٔ برنامه |
| پوستهٔ اندروید | Java ساده (بدون کتابخانهٔ جانبی) + یک فایل C++ برای راه‌اندازی Node |

سرور فقط روی `127.0.0.1` گوش می‌دهد، پس از شبکهٔ وای‌فای قابل دسترسی نیست.

## نصب

1. فایل `DoctorYariClinic-<نسخه>.apk` را روی گوشی بفرستید و باز کنید (اجازهٔ «نصب از منابع ناشناس» را بدهید).
2. اولین اجرا چند ثانیه طول می‌کشد (آماده‌سازی پایگاه داده).
3. ورود: `admin` / `admin123` — **همان روز اول رمز را عوض کنید.**

## نکته‌های مهم

- **اطلاعات فقط داخل گوشی است.** با حذف برنامه یا «پاک کردن داده‌ها»ی آن، همه‌چیز پاک می‌شود.
  مرتب از «پشتیبان‌گیری ← دانلود پشتیبان JSON» نسخه بگیرید؛ فایل در `Download/DoctorYariClinic` ذخیره می‌شود
  (روی اندروید ۹ و قدیمی‌تر پنجرهٔ «ارسال» باز می‌شود تا آن را در تلگرام/درایو/… ذخیره کنید).
  بازگردانی از همان صفحه با انتخاب فایل انجام می‌شود.
- برنامه هر چند ساعت یک پشتیبان خودکار داخلی هم می‌گیرد (داخل حافظهٔ برنامه).
- انتقال به گوشی جدید با ابزار «انتقال اطلاعات» خود اندروید (اندروید ۱۲ به بعد) اطلاعات را هم می‌برد؛
  پشتیبان ابری گوگل عمداً خاموش است تا اطلاعات بیماران از گوشی خارج نشود.
- پیامک‌های زمان‌دار (یادآوری‌ها، گزارش روزانه) وقتی فرستاده می‌شوند که برنامه باز باشد یا در پس‌زمینه
  هنوز بسته نشده باشد؛ پیامک بعد از پرداخت همان لحظه فرستاده می‌شود. دکمهٔ «بازگشت» برنامه را نمی‌بندد،
  فقط به پس‌زمینه می‌برد.
- چاپ رسید از منوی چاپ اندروید انجام می‌شود (پرینتر شبکه یا ذخیره به PDF).
- **کلید امضا** (`keystore/` و `keystore.properties`) را جای امن نگه دارید و هرگز در گیت نگذارید.
  نسخه‌های بعدی باید با همین کلید امضا شوند وگرنه روی نسخهٔ قبلی نصب نمی‌شوند
  (و حذف نسخهٔ قبلی یعنی پاک شدن اطلاعات).

## ساختن APK

پیش‌نیازها: Node.js 20 به بالا، pnpm، JDK 17 به بالا، Android SDK (ساده‌ترین راه: Android Studio)
با NDK `27.2.12479018` و CMake `3.22.1`.

```bash
# در ریشهٔ مخزن
pnpm install
node android/scripts/fetch-nodejs-mobile.mjs   # یک بار: Node.js اندروید (حدود ۵۵ مگابایت)
node android/scripts/assemble.mjs              # ساخت UI و سرور و کپی در assets

cd android
./gradlew assembleStandaloneRelease            # ویندوز: gradlew.bat assembleStandaloneRelease
# خروجی: android/app/build/outputs/apk/standalone/release/app-standalone-release.apk
```

### دو نسخهٔ اندروید

| نسخه | دستور ساخت | چه می‌کند |
|---|---|---|
| `standalone` (مستقل) | `assembleStandaloneRelease` | سرور و پایگاه داده داخل خود گوشی؛ بدون اینترنت کار می‌کند (حدود ۳۳ مگابایت) |
| `online` (برای بازار و مایکت) | `assembleOnlineRelease -PonlineServerUrl=https://دامنهٔ-شما` | فقط سرور آنلاین شما را باز می‌کند؛ بدون Node.js (کمتر از ۱ مگابایت) |

برای **کافه‌بازار** نسخهٔ آنلاین را با `-PonlineStore=bazaar` بسازید: صفحهٔ «اشتراک» در آن فقط با پرداخت
درون‌برنامه‌ای بازار می‌فروشد (قانون بازار) و فقط پلن‌ها و بسته‌های پیامکی را نشان می‌دهد که در پنل مدیریت
«شناسهٔ محصول بازار» دارند؛ هر شناسه باید با «محصول» همان نام در پیشخان بازار (نوع مصرفی) یکی باشد. سرور
خرید را با کلید عمومی RSA پیشخان بررسی می‌کند (`BAZAAR_RSA_PUBLIC_KEY`؛ کلید فعلی در `api-server/src/platform/bazaar.ts`
هست). بدون این گزینه (`site`، فایل دانلودی سایت) همان خرید کارت‌به‌کارت صفحهٔ وب می‌ماند. هر نسخهٔ تازه برای
فروشگاه‌ها `versionCode` بزرگ‌تری در `online { }` می‌خواهد.

نسخهٔ آنلاین فقط با `https` کار می‌کند. نام بستهٔ آن پیش‌فرض `ir.cosmeticdoctors.app` و نشانی پیش‌فرض `https://cosmeticdoctors.ir` است و با
`-PonlineApplicationId=...` عوض می‌شود (بعد از انتشار در فروشگاه دیگر عوضش نکنید). نام برنامه در
`app/src/online/res/values/strings.xml` است. برای نسخهٔ آنلاین دو دستور `node android/scripts/...`
لازم نیست.

یا پوشهٔ `android/` را در Android Studio باز کنید و Build ← Build APK را بزنید
(قبلش دو دستور `node android/scripts/...` بالا را اجرا کنید).

برای امضا با کلید خودتان، `keystore.properties` را کنار `settings.gradle` بگذارید:

```properties
storeFile=keystore/doctor-yari-clinic.jks
storePassword=...
keyAlias=clinic
keyPassword=...
```

بدون آن، نسخهٔ release با کلید debug امضا می‌شود.

برای اجرا در شبیه‌ساز Android Studio، در `app/build.gradle` به `abiFilters` مقدار `"x86_64"` را اضافه کنید.

## نسخهٔ جدید

در `app/build.gradle` مقدار `versionCode` را یکی زیاد و `versionName` را عوض کنید، دوباره
`assemble.mjs` و `assembleStandaloneRelease` را اجرا کنید. هنگام اجرا، برنامه فایل‌های سرور را خودش به‌روز
می‌کند و `clinic.db` دست نمی‌خورد (مایگریشن‌ها مثل نسخهٔ ویندوز خودکار اجرا می‌شوند و قبلش یک
نسخهٔ پشتیبان از پایگاه داده کنارش ذخیره می‌شود).

## آزمون

همهٔ آزمون‌های سرور را با پایگاه دادهٔ نسخهٔ اندروید (sql.js) اجرا می‌کند:

```bash
artifacts/api-server/node_modules/.bin/vitest run --config android/vitest.sqljs.config.mjs
```

## فایل‌ها

```
android/
  server/sqljs-libsql-client.mjs   جایگزین @libsql/client روی sql.js (برای سرور داخل گوشی)
  server/main.mjs                  نقطهٔ شروع Node در گوشی (مسیرها، رمز JWT، پشتیبان خودکار)
  server/bridge-asset/android-bridge.js دانلود فایل و چاپ از داخل WebView
  scripts/assemble.mjs             ساخت UI و سرور برای assets
  scripts/fetch-nodejs-mobile.mjs  دریافت Node.js اندروید
  app/src/main/java/...            MainActivity (WebView)، NodeRunner، SharedFileProvider
  app/src/main/cpp/native-lib.cpp  اجرای Node با JNI
```
