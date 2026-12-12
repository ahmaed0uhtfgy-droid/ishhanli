تعديلات اشحنلي — 12 ديسمبر 2026 (الدفعة التانية)
كل الملفات REPLACE فوق نفس المسارات، ماعدا .claude/skills/desloppify/SKILL.md (NEW FILE، أول سطر: ---).
ملفات من الدفعة الأولى لسه مطلوبة معاها (push.js، [[route]].js، order.js، driver.js، app.js، test/server.test.mjs): الملفات هنا بتحلّ محلهم.

الملفات:
  functions/_lib/push.js            (أول سطر: // إشعارات Push عبر Firebase Cloud Messaging...)
  functions/api/[[route]].js        (أول سطر: // كل المنطق الحساس...)  — 270KB، راجع الـ diff
  public/js/push.js                 (أول سطر: // إشعارات Push عبر Firebase Cloud Messaging...)
  public/js/geo.js                  (أول سطر: /** موقع المستخدم الحالي ...)
  public/js/app.js
  public/js/pages/driver.js         (أول سطر: import { vehicleSelect, wireVehicleSelect }...)
  public/js/pages/order.js
  public/js/pages/admin.js, admin-analytics.js, admin-partners.js, auth.js, customer.js   (تنضيف imports/متغيرات ميتة بس)
  test/server.test.mjs
  test/e2e/live.spec.mjs            (NEW FILE — اختبارات متصفح للميزات الجديدة)
  playwright.config.mjs            (سطر واحد: إضافة live.spec.mjs لمشروع ui)
  .claude/skills/desloppify/SKILL.md

يدوي: ضيف السطر ده في .gitignore:   .desloppify/

اللي اتعمل:
1) موافقة السواق على الطلب: الأدمن يقدر يوافق بالنيابة عن سواق (admin/order-assign) بنفس فحوصات القبول، وبسبب مكتوب وسجل تدقيق.
2) السواق «متاح» وماشي: متابعة موقعه (watchPosition) وتحديثه للسيرفر كل 400 متر، وأي طلب يدخل نطاقه يتعرض عليه (حتى من غير ما يكون على تاب المتاح).
3) الإشعار للسواق: أسرع (كتابة الجرس بالتوازي مع الإرسال)، والسواق اللي موقعه أقدم من 30 دقيقة مابيتستبعدش من الإشعار، + إشعار تجريبي لتشخيص السبب.
4) مراجعة الثغرات: انظر الرد.

الدفعة 3 — مراقبة مجانية (مجلد monitoring/ كله NEW، ما بيتنشرش على Cloudflare لأن النشر من public/ بس):
  monitoring/README.md           (اقراه الأول)
  monitoring/compose.yaml، .env.example، .gitignore، validate.sh
  monitoring/prometheus/ (prometheus.yml، rules/، targets/، tests/rules.test.yml)
  monitoring/alertmanager/ (alertmanager.yml.tmpl، templates/email.tmpl)
  monitoring/loki/loki-config.yml (احتفاظ 7 أيام)
  monitoring/alloy/config.alloy (مسح الأسرار)
  monitoring/blackbox/blackbox.yml
  monitoring/grafana/ (provisioning/ + dashboards/ 3 لوحات)
  monitoring/exporter/ (exporter.mjs + Dockerfile)
  monitoring/tests/ (mask-e2e.sh + mask-gen.py)
  monitoring/secrets/README.md   (الأسرار الفعلية بتتعمل محلياً ومابتترفعش)
  test/unit/monitoring-exporter.spec.mjs   (NEW — 9 اختبارات للـexporter)
