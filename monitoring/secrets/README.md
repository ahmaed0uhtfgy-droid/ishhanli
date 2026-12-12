# secrets/ — ملفات الأسرار (مش بتترفع على GitHub)

اعمل 3 ملفات هنا، وكل واحد فيه القيمة بس (من غير مسافات/سطر زيادة):

| الملف | المحتوى |
|---|---|
| `smtp_password` | كلمة سر تطبيق الإيميل (Gmail App Password مثلاً) |
| `grafana_admin_password` | كلمة سر قوية لأدمن Grafana (16+ حرف) |
| `firebase-viewer.json` | مفتاح حساب خدمة Firebase **بدور Cloud Datastore Viewer فقط** (قراءة فقط) |

```bash
cd monitoring
chmod 700 secrets
printf '%s' 'كلمة-سر-الإيميل'  > secrets/smtp_password
printf '%s' "$(openssl rand -base64 24)" > secrets/grafana_admin_password   # وبعدين اقراها: cat secrets/grafana_admin_password
chmod 644 secrets/*                  # الحاويات غير root لازم تقدر تقراهم؛ المجلد 700 هو اللي بيحميهم من باقي المستخدمين
```

## حساب خدمة القراءة فقط (Firebase)
Google Cloud Console → IAM → Service Accounts → Create → اسمه `monitoring-viewer` → الدور **Cloud Datastore Viewer** (`roles/datastore.viewer`) → Keys → Add key → JSON → سمّيه `firebase-viewer.json` هنا.
**ماتستخدمش** مفتاح الإدارة اللي على Cloudflare (`FIREBASE_SERVICE_ACCOUNT`) — ده بصلاحية كتابة.
