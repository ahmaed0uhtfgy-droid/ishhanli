اشحنلي — المرحلة B (واجهة الأدمن: إعدادات المستندات + لوحة المراجعة + تعطيل التفعيل)
المرحلة A لازم تكون مرفوعة قبلها. انسخ كل ملف على نفس مساره. ما فيش ملفات .github/workflows ولا ملفات JS جديدة في public/js (فمفيش modulepreload جديد).

استبدال (replace) | CHANGES.md
    أول سطر: # التغييرات 2026-12-09 (توثيق السواقين — الجزء الثاني: واجهة الأدمن)
استبدال (replace) | public/js/docs-ui.js
    أول سطر: // مستندات توثيق السواق في فورم التسجيل: منطق صافي (من غير DOM) عشان يتختبر. الإعدادات جاية من /api/about (الأ
استبدال (replace) | public/js/i18n-admin.js
    أول سطر: // نصوص لوحة الأدمن
استبدال (replace) | public/js/pages/admin.js
    أول سطر: import { api, poll } from '../api.js';
استبدال (replace) | test/integration/driver-doc-review.spec.mjs
    أول سطر: // توثيق السواقين — الجزء الثاني: مراجعة الأدمن (قبول/رفض/طلب)، إعادة رفع السواق، وبوابة التفعيل.
ملف جديد (new file) | test/unit/docs-review-ui.spec.mjs
    أول سطر: // لوحة مراجعة المستندات (منطق صافي) + تطابق قاعدة الواجهة مع قاعدة السيرفر (missingForActivation)
استبدال (replace) | functions/api/[[route]].js
    أول سطر: // كل المنطق الحساس (الصلاحيات، السعر، Escrow، العمولة، المحفظة، النزاعات) بيتنفذ هنا على السيرفر (Cloudflare 
