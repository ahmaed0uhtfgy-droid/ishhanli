الملفات في الـZIP كلها بمساراتها الكاملة داخل المشروع. كل ملف = استبدال (replace) لملف موجود، ما عدا الاتنين اللي تحت «ملف جديد».

استبدال (replace):
- functions/api/[[route]].js
- functions/_lib/blog.js
- public/js/i18n.js
- package-lock.json

ملف جديد (new file):
- test/integration/pay-reference.spec.mjs
- test/unit/blog-auto-retry.spec.mjs

لا ترفع: .wrangler و test-results. ولا يوجد أي ملف تحت .github/workflows في الـZIP.
