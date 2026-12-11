اشحنلي — كل الملفات اللي اتعدّلت في الشات (النسخة النهائية، بتحل محل أي ZIP قبلها)
انسخ كل ملف على نفس مساره في الريبو. ما فيش ملفات .github/workflows.

== قبل/بعد الرفع ==
1) (اختياري لكن مهم) حط Secret باسم TOTP_ENC_KEY في Cloudflare Pages (قيمة عشوائية طويلة، واحتفظ بنسخة).
2) امسح من GitHub: public/loaderio-a24a973810f0442a00bc6ec55c314cb0.txt
3) ملفات جديدة في functions/ (terms.js, privacy.js, _lib/analytics.js ...) + public/_routes.json لازم يترفعوا كلهم مع بعض.

== ملفات جديدة (new file): 22 ==
جديد | GEO-AUDIT.md
    أول سطر: # فحص GEO — ishhanli.pages.dev (2026-12-10)
جديد | functions/_lib/analytics.js
    أول سطر: // لوحة البيانات: تجميع طلبات ومستخدمين لفترتين (الحالية والسابقة) — دالة صافية (من غير Firestore) ع
جديد | functions/privacy.js
    أول سطر: // صفحة قانونية مرسومة من السيرفر: /privacy
جديد | functions/terms.js
    أول سطر: // صفحة قانونية مرسومة من السيرفر: /terms
جديد | public/js/analytics-chart.js
    أول سطر: // رسم لوحة البيانات (SVG) — منطق صافي من غير DOM عشان يتختبر. label(key) و aria نصوص جاهزة من الواج
جديد | public/js/legal-text.js
    أول سطر: // نصوص صفحتي «شروط الاستخدام» و«سياسة الخصوصية» (بيانات صافية: [المفتاح, عربي, English]). مصدر واحد
جديد | public/js/pages/admin-analytics.js
    أول سطر: // لوحة البيانات: رسم بياني متعدد المفاتيح (شغّل/طفّي أي مجموعة، خط أو أعمدة) + 4 تحليلات: اتجاه، مق
جديد | public/js/reauth.js
    أول سطر: // إعادة تحقق الدخول قبل عمليات الفلوس (السحب): السيرفر بيرفض بـ recent_login_required لو آخر دخول أ
جديد | test/integration/admin-analytics.spec.mjs
    أول سطر: // لوحة البيانات: admin/analytics (مفاتيح متعددة + مقارنة بالفترة السابقة + توزيع + مسار تحويل) + ال
جديد | test/integration/admin-export.spec.mjs
    أول سطر: // H4: تصدير البيانات بقى مسجّل في الـaudit، وله حد طلبات، وقراءة حركات المحافظ محدودة وبتتبلّغ لو ا
جديد | test/integration/driver-doc-review.spec.mjs
    أول سطر: // توثيق السواقين — الجزء الثاني: مراجعة الأدمن (قبول/رفض/طلب)، إعادة رفع السواق، وبوابة التفعيل.
جديد | test/integration/m1-limits.spec.mjs
    أول سطر: // M1: القيود اللي بتعدّ ماتعتمدش على limit:100 بالمعرّف (عينة عشوائية) — ترقيم الصفحات + فلترة بالح
جديد | test/integration/m3-wallet-freeze.spec.mjs
    أول سطر: // M3: حسم بلاغ فقدان مايفكّش تجميد المحفظة لو فيه بلاغ فقدان تاني مفتوح على نفس السواق
جديد | test/integration/m5-uniq.spec.mjs
    أول سطر: // M5: ربط الموبايل المتوثّق بالتسجيل + تحرير حجز uniq/* بقرار الأدمن
جديد | test/integration/m6-recent-login.spec.mjs
    أول سطر: // M6: السحب يحتاج دخول حديث (auth_time خلال 10 دقايق)؛ باقي المسارات مش متأثرة
جديد | test/integration/m7-totp.spec.mjs
    أول سطر: // M7: سر TOTP مشفّر في الراحة (لو TOTP_ENC_KEY) + جلسات 2FA بتتنضّف وبتتلغي
جديد | test/integration/m8-orphan-files.spec.mjs
    أول سطر: // M8: ملفات اترفعت من حسابات ما اتسجّلتش (أقدم من 3 أيام) بتتمسح؛ ملفات المستخدمين الموجودين وأي حا
جديد | test/integration/m9-denied.spec.mjs
    أول سطر: // M9: الطلبات المرفوضة (401/403/429) بتتعدّ في metrics/{day} من غير كتابة لكل طلب
جديد | test/unit/admin-analytics-ui.spec.mjs
    أول سطر: // رسم لوحة البيانات (SVG): مفاتيح متعددة + محورين
جديد | test/unit/docs-review-ui.spec.mjs
    أول سطر: // لوحة مراجعة المستندات (منطق صافي) + تطابق قاعدة الواجهة مع قاعدة السيرفر (missingForActivation)
جديد | test/unit/geo-facts.spec.mjs
    أول سطر: // GEO: حقائق المنصة اللي بيقتبسها الـAI لازم تكون متسقة (مقال المدونة المولّد ما يناقضش صفحة الأسعا
جديد | test/unit/legal-pages.spec.mjs
    أول سطر: // صفحات الشروط والخصوصية مرسومة من السيرفر (M: الزواحف مش بتقرا روابط #/)

== ملفات بتستبدل الموجود (replace): 48 ==
استبدال | CHANGES.md
    أول سطر: # التغييرات 2026-12-10 (بنود المراجعة الأمنية: H1 M1 M2 M3 M5 M6 M7 M8 M9 M10 + صفحات قانونية)
استبدال | SECURITY.md
    أول سطر: # الأمان — نتائج المراجعة (2026-10-14)
استبدال | functions-needed-files.txt
    أول سطر: functions/_lib/analytics.js
استبدال | functions/_lib/blog.js
    أول سطر: // نظام المقالات (SEO): تخزين في Firestore، توليد بالذكاء الاصطناعي (Gemini أو Claude) كمسودات، تعدي
استبدال | functions/_lib/core.js
    أول سطر: // أساسيات مشتركة: أخطاء HTTP + التحقق من Firebase ID Token (Auth). البيانات في Firestore — شوف fire
استبدال | functions/_lib/docs.js
    أول سطر: // مستندات توثيق السواق: الأدمن يحدد لكل مستند (مطلوب / اختياري / مقفول). الفحص هنا في السيرفر، والو
استبدال | functions/_lib/files.js
    أول سطر: // تخزين الصور في Firestore (مستند لكل صورة: بيانات الوصول + المحتوى base64). الصور بتتضغط في المتصف
استبدال | functions/_lib/firestore.js
    أول سطر: // عميل Firestore عبر REST (بدون SDK) يشتغل على Cloudflare Workers. الدخول بحساب خدمة (FIREBASE_SERV
استبدال | functions/_lib/landing.js
    أول سطر: // الصفحة الرئيسية من السيرفر: HTML كامل للتصميمين (SEO + محركات الذكاء الاصطناعي بتقرا من غير JavaS
استبدال | functions/_lib/metrics.js
    أول سطر: // مراقبة التشغيل: عدّاد استخدام Firestore (تقدير الكوتا اليومية) + تسجيل الأخطاء + تحويل اختياري لـ
استبدال | functions/_lib/pages.js
    أول سطر: // صفحات المحتوى الثابتة للسيو (كل صفحة بنية بحث مستقلة): /how-it-works و /for-drivers و /for-compan
استبدال | functions/_lib/push.js
    أول سطر: // إشعارات Push عبر Firebase Cloud Messaging (مجاني، بدون كارت). اختيارية: لو `FIREBASE_SERVICE_ACCO
استبدال | functions/_lib/totp.js
    أول سطر: // TOTP (RFC 6238) + Base32 (RFC 4648) للتحقق بخطوتين للأدمن — من غير أي مكتبة خارجية.
استبدال | functions/api/[[route]].js
    أول سطر: // كل المنطق الحساس (الصلاحيات، السعر، Escrow، العمولة، المحفظة، النزاعات) بيتنفذ هنا على السيرفر (C
استبدال | functions/sitemap.xml.js
    أول سطر: // خريطة الموقع الديناميكية: GET /sitemap.xml — الصفحات الأساسية + كل طرق النقل + (لو الصفحات العامة
استبدال | opencode.json
    أول سطر: {
استبدال | public/_routes.json
    أول سطر: {
استبدال | public/index.html
    أول سطر: <!doctype html>
استبدال | public/js/app.js
    أول سطر: import { auth, onAuthStateChanged, signOut } from './firebase.js';
استبدال | public/js/docs-ui.js
    أول سطر: // مستندات توثيق السواق في فورم التسجيل: منطق صافي (من غير DOM) عشان يتختبر. الإعدادات جاية من /api/
استبدال | public/js/i18n-admin.js
    أول سطر: // نصوص لوحة الأدمن
استبدال | public/js/i18n-info.js
    أول سطر: // نصوص صفحتي «قواعد التعامل» و«الشروط والخصوصية»
استبدال | public/js/i18n.js
    أول سطر: import { APP } from './config.js';
استبدال | public/js/pages/account.js
    أول سطر: // صفحة الحساب: تعديل الاسم/المنطقة/اللغة + إدارة العناوين المحفوظة + حالة الإشعارات.
استبدال | public/js/pages/admin.js
    أول سطر: import { api, poll } from '../api.js';
استبدال | public/js/pages/auth.js
    أول سطر: import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
استبدال | public/js/pages/driver.js
    أول سطر: import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
استبدال | public/js/ui.js
    أول سطر: import { t, getLang } from './i18n.js';
استبدال | public/sw.js
    أول سطر: // Service Worker: استقبال إشعارات Push (FCM) وعرضها. مفيش تخزين مؤقت للملفات (عشان التحديثات تظهر ف
استبدال | test/cod.test.mjs
    أول سطر: // اختبار الدفع عند الاستلام (COD): مخفي افتراضياً، التحصيل قبل التسليم، العمولة المثبّتة، كشف الحسا
استبدال | test/dc.test.mjs
    أول سطر: // اختبار نظام الدفع المباشر + عمولة المنصة (dc): العميل بيدفع للسواق، مكسب السواق بيتسجّل في دفتر، 
استبدال | test/e2e/api-flow.spec.mjs
    أول سطر: // المسار الكامل عبر HTTP على سيرفر الاختبار: تسجيل ← دخول ← إنشاء طلب ← قبول ← دفع ← تتبع ← تسليم ←
استبدال | test/e2e/ui.spec.mjs
    أول سطر: // اختبارات المتصفح الحقيقي (Chromium) كمستخدم فعلي: الصفحة الرئيسية، التسجيل، الدخول، الخروج.
استبدال | test/fake-firestore.mjs
    أول سطر: // Firestore REST وهمي (في الذاكرة) للاختبار من غير إنترنت. بيحاكي بالظبط اللي السيرفر بيستخدمه:
استبدال | test/features.test.mjs
    أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نفس واجهة REST + نفس قيود الفهار
استبدال | test/guard.test.mjs
    أول سطر: // اختبار حراسة القيمة (مفعّلة من الأدمن): فوق حد القيمة المعلنة = كود تسليم إجباري + مفيش تحرير تلق
استبدال | test/helpers/harness.mjs
    أول سطر: // أداة مشتركة لاختبارات التكامل (Vitest): تشغّل الـAPI الحقيقي (functions/api/[[route]].js) فوق Fir
استبدال | test/lateness.test.mjs
    أول سطر: // اختبار تتبّع مواعيد الاستلام/التسليم + اقتراح التعديل + نقاط التأخير (العميل بيقرر، الأدمن بيراجع
استبدال | test/release.test.mjs
    أول سطر: // اختبار تحرير الفلوس المحجوزة بقرار أدمن (admin/release): الحالات المسموحة، السبب الإجباري، الصلاح
استبدال | test/resilience.test.mjs
    أول سطر: // اختبار الصمود: منع تكرار الطلب (ضغطة مرتين/إعادة محاولة/طلبين متزامنين)، تجاهل حضور السواق الأقدم
استبدال | test/rules2.test.mjs
    أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نفس واجهة REST + نفس قيود الفهار
استبدال | test/security.regress.mjs
    أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نفس واجهة REST + نفس قيود الفهار
استبدال | test/server.test.mjs
    أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نفس واجهة REST + نفس قيود الفهار
استبدال | test/trust.test.mjs
    أول سطر: // اختبار مستوى الثقة بالنجوم (الحدود من إعدادات الأدمن) وتأثيره على العمولة — Firestore وهمي. تشغيل
استبدال | test/unit/seo-checklist.spec.mjs
    أول سطر: // قايمة الـ20 نقطة SEO: كل نقطة بتتفحص بكود على الصفحات الفعلية (رئيسية + محتوى + طرق + مدونة)، مش 
استبدال | test/unit/seo.spec.mjs
    أول سطر: // اختبار SEO شامل: بيستدعي كل function صفحة فعلياً (من غير شبكة) ويتأكد من العناصر اللي محركات البح
استبدال | test/vehicle.test.mjs
    أول سطر: // اختبار المرافقة وترشيح العربيات (تحكم الأدمن): حقل companion، العربية المختارة vehiclePick، حجم ا
استبدال | workers/blog-cron/README.md
    أول سطر: # تركيب Worker المقالات التلقائي (مرة واحدة، من لوحة Cloudflare)

