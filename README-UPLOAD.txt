كل الملفات هنا بمساراتها الكاملة داخل المشروع، وده التراكمي: بيشمل إصلاحات المراحل اللي فاتت (مرجع الدفع + النشر التلقائي + تحديث ws) + نظام توثيق السواقين (الجزء الأول).
ارفعهم كلهم مع بعض (الباك إند والواجهة لازم ينزلوا في نفس النشر، وإلا تسجيل السواقين هيقف).

لا ترفع: .wrangler و test-results. ولا يوجد أي ملف تحت .github/workflows في الـZIP.

- functions/_lib/blog.js
    استبدال (replace) | أول سطر: // نظام المقالات (SEO): تخزين في Firestore، توليد بالذكاء الاصطناعي (G
- functions/_lib/db.js
    استبدال (replace) | أول سطر: // طبقة البيانات فوق Firestore: مسارات المستندات، المحفظة، تحويل الصفو
- functions/_lib/docs.js
    ملف جديد (new file) | أول سطر: // مستندات توثيق السواق: الأدمن يحدد لكل مستند (مطلوب / اختياري / مقفو
- functions/_lib/files.js
    استبدال (replace) | أول سطر: // تخزين الصور في Firestore (مستند لكل صورة: بيانات الوصول + المحتوى b
- functions/_lib/logic.js
    استبدال (replace) | أول سطر: import { HttpError } from './core.js';
- functions/api/[[route]].js
    استبدال (replace) | أول سطر: // كل المنطق الحساس (الصلاحيات، السعر، Escrow، العمولة، المحفظة، النزا
- package-lock.json
    استبدال (replace) | أول سطر: {
- public/index.html
    استبدال (replace) | أول سطر: <!doctype html>
- public/js/docCheck.js
    استبدال (replace) | أول سطر: // فحص بسيط على الجهاز لصور المستندات (بطاقة/رخصة/سجل): بيرفض الصور ال
- public/js/docs-ui.js
    ملف جديد (new file) | أول سطر: // مستندات توثيق السواق في فورم التسجيل: منطق صافي (من غير DOM) عشان ي
- public/js/i18n.js
    استبدال (replace) | أول سطر: import { APP } from './config.js';
- public/js/pages/auth.js
    استبدال (replace) | أول سطر: import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
- public/js/storage.js
    استبدال (replace) | أول سطر: import { auth } from './firebase.js';
- test/e2e/api-flow.spec.mjs
    استبدال (replace) | أول سطر: // المسار الكامل عبر HTTP على سيرفر الاختبار: تسجيل ← دخول ← إنشاء طلب
- test/integration/api-security.spec.mjs
    استبدال (replace) | أول سطر: import { describe, it, expect, beforeAll, afterAll } from 'vitest';
- test/integration/driver-docs.spec.mjs
    ملف جديد (new file) | أول سطر: // توثيق السواقين: المستندات المطلوبة بتتحدد من إعدادات الأدمن، والسير
- test/integration/pay-reference.spec.mjs
    ملف جديد (new file) | أول سطر: // رقم مرجع تحويل الدفع (orders/pay): مرة واحدة بس على مستوى الطلبات. 
- test/server.test.mjs
    استبدال (replace) | أول سطر: // اختبار شامل للسيرفر على Firestore وهمي (test/fake-firestore.mjs: نف
- test/unit/blog-auto-retry.spec.mjs
    ملف جديد (new file) | أول سطر: // التوليد التلقائي: الفشل أو القطع ما يضيّعش الموعد 24 ساعة، آخر خطأ 
- test/unit/docs-ui.spec.mjs
    ملف جديد (new file) | أول سطر: // منطق مستندات التوثيق في فورم التسجيل (من غير DOM)
