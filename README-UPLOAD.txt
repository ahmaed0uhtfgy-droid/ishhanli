اشحنلي — كل الملفات اللي اتعدّلت في الشات (توثيق السواقين A-D + لوحة البيانات + H4 + البنود الصغيرة + فحص GEO)
انسخ كل ملف على نفس مساره في الريبو. النسخة دي نهائية وبتحل محل أي ZIP قبلها. ما فيش ملفات .github/workflows.

== ملفات جديدة (new file): 10 ==
جديد | GEO-AUDIT.md
    أول سطر: # فحص GEO — ishhanli.pages.dev (2026-12-10)
جديد | functions/_lib/analytics.js
    أول سطر: // لوحة البيانات: تجميع طلبات ومستخدمين لفترتين (الحالية والسابقة) — دالة صافية (من غير Firestore) ع
جديد | public/js/analytics-chart.js
    أول سطر: // رسم لوحة البيانات (SVG) — منطق صافي من غير DOM عشان يتختبر. label(key) و aria نصوص جاهزة من الواج
جديد | public/js/pages/admin-analytics.js
    أول سطر: // لوحة البيانات: رسم بياني متعدد المفاتيح (شغّل/طفّي أي مجموعة، خط أو أعمدة) + 4 تحليلات: اتجاه، مق
جديد | test/integration/admin-analytics.spec.mjs
    أول سطر: // لوحة البيانات: admin/analytics (مفاتيح متعددة + مقارنة بالفترة السابقة + توزيع + مسار تحويل) + ال
جديد | test/integration/admin-export.spec.mjs
    أول سطر: // H4: تصدير البيانات بقى مسجّل في الـaudit، وله حد طلبات، وقراءة حركات المحافظ محدودة وبتتبلّغ لو ا
جديد | test/integration/driver-doc-review.spec.mjs
    أول سطر: // توثيق السواقين — الجزء الثاني: مراجعة الأدمن (قبول/رفض/طلب)، إعادة رفع السواق، وبوابة التفعيل.
جديد | test/unit/admin-analytics-ui.spec.mjs
    أول سطر: // رسم لوحة البيانات (SVG): مفاتيح متعددة + محورين
جديد | test/unit/docs-review-ui.spec.mjs
    أول سطر: // لوحة مراجعة المستندات (منطق صافي) + تطابق قاعدة الواجهة مع قاعدة السيرفر (missingForActivation)
جديد | test/unit/geo-facts.spec.mjs
    أول سطر: // GEO: حقائق المنصة اللي بيقتبسها الـAI لازم تكون متسقة (مقال المدونة المولّد ما يناقضش صفحة الأسعا

== ملفات بتستبدل الموجود (replace): 19 ==
استبدال | CHANGES.md
    أول سطر: # التغييرات 2026-12-10 (فحص GEO — ظهور الموقع في الـAI)
استبدال | SECURITY.md
    أول سطر: # الأمان — نتائج المراجعة (2026-10-14)
استبدال | functions-needed-files.txt
    أول سطر: functions/_lib/analytics.js
استبدال | functions/_lib/blog.js
    أول سطر: // نظام المقالات (SEO): تخزين في Firestore، توليد بالذكاء الاصطناعي (Gemini أو Claude) كمسودات، تعدي
استبدال | functions/_lib/docs.js
    أول سطر: // مستندات توثيق السواق: الأدمن يحدد لكل مستند (مطلوب / اختياري / مقفول). الفحص هنا في السيرفر، والو
استبدال | functions/_lib/landing.js
    أول سطر: // الصفحة الرئيسية من السيرفر: HTML كامل للتصميمين (SEO + محركات الذكاء الاصطناعي بتقرا من غير JavaS
استبدال | functions/_lib/push.js
    أول سطر: // إشعارات Push عبر Firebase Cloud Messaging (مجاني، بدون كارت). اختيارية: لو `FIREBASE_SERVICE_ACCO
استبدال | functions/api/[[route]].js
    أول سطر: // كل المنطق الحساس (الصلاحيات، السعر، Escrow، العمولة، المحفظة، النزاعات) بيتنفذ هنا على السيرفر (C
استبدال | opencode.json
    أول سطر: {
استبدال | public/js/app.js
    أول سطر: import { auth, onAuthStateChanged, signOut } from './firebase.js';
استبدال | public/js/docs-ui.js
    أول سطر: // مستندات توثيق السواق في فورم التسجيل: منطق صافي (من غير DOM) عشان يتختبر. الإعدادات جاية من /api/
استبدال | public/js/i18n-admin.js
    أول سطر: // نصوص لوحة الأدمن
استبدال | public/js/pages/admin.js
    أول سطر: import { api, poll } from '../api.js';
استبدال | public/js/pages/auth.js
    أول سطر: import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
استبدال | public/sw.js
    أول سطر: // Service Worker: استقبال إشعارات Push (FCM) وعرضها. مفيش تخزين مؤقت للملفات (عشان التحديثات تظهر ف
استبدال | test/e2e/api-flow.spec.mjs
    أول سطر: // المسار الكامل عبر HTTP على سيرفر الاختبار: تسجيل ← دخول ← إنشاء طلب ← قبول ← دفع ← تتبع ← تسليم ←
استبدال | test/e2e/ui.spec.mjs
    أول سطر: // اختبارات المتصفح الحقيقي (Chromium) كمستخدم فعلي: الصفحة الرئيسية، التسجيل، الدخول، الخروج.
استبدال | test/server.test.mjs
    أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نفس واجهة REST + نفس قيود الفهار
استبدال | workers/blog-cron/README.md
    أول سطر: # تركيب Worker المقالات التلقائي (مرة واحدة، من لوحة Cloudflare)

== امسح بإيدك من GitHub (اختياري) ==
public/loaderio-a24a973810f0442a00bc6ec55c314cb0.txt  (مش مستخدم في الكود)
