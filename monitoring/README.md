# مراقبة اشحنلي (مجانية، self-hosted)

Prometheus + Grafana + Loki + Alloy + Alertmanager بـDocker Compose، متفصّلة على معمارية اشحنلي الفعلية: **Cloudflare Pages Functions + Firestore** (مفيش JVM ولا MySQL ولا سيرفر تطبيق). بتشتغل على أي جهاز/VPS مجاني (مثلاً Oracle Always Free) — **مش** على Cloudflare.

## اللي بتراقبه
| المصدر | بيجيب إيه |
|---|---|
| فحص من بره (blackbox) كل 60 ثانية | الموقع شغّال؟ `/api/health` (بيتأكد إن Firestore شغّال)، زمن الاستجابة لكل مرحلة، أيام شهادة TLS |
| exporter اشحنلي | عدّادات التطبيق الموجودة أصلاً في Firestore: قراءات/كتابات اليوم **مقابل الحصة المجانية**، أخطاء التطبيق، الطلبات المرفوضة 401/403/429 |
| node-exporter + cAdvisor | CPU/RAM/قرص/شبكة سيرفر المراقبة وحاوياته |
| Loki + Alloy | أخطاء التطبيق (سيرفر + واجهة) كلوجات قابلة للبحث، **الأسرار بتتمسح قبل التخزين**، احتفاظ 7 أيام |
| Alertmanager | إيميل عند المشكلة وإيميل عند الحل، وكتم تنبيهات الأعراض |

**مش موجود (وده مقصود):** لوحات JVM وDB connections ومراقبة MySQL — مفيش مصدر ليهم في المشروع ومش هعمل لوحات فاضية. **عدد طلبات HTTP بالثانية** مش متاح مجاناً لدومين `*.pages.dev` من غير endpoint عام؛ المتاح هو التوفر/السرعة من بره + عدّاد المرفوض والأخطاء. لو عملت دومين خاص على Cloudflare ممكن نضيف Analytics بعدين.

## التشغيل
```bash
cd monitoring
cp .env.example .env            # املا الإيميل (SMTP) والـFIREBASE_PROJECT_ID
# اعمل ملفات secrets/ حسب secrets/README.md (كلمة سر الإيميل، كلمة سر Grafana، مفتاح Firebase للقراءة فقط)
docker compose up -d --build
docker compose ps
```
افتح Grafana على `http://localhost:3000` (مستخدم `admin` + الباسورد اللي في `secrets/grafana_admin_password`). اللوحات في فولدر «اشحنلي» جاهزة تلقائياً.

**الوصول من بعيد (من غير ما نفتح بورت):** نفق SSH — `ssh -L 3000:127.0.0.1:3000 -L 9093:127.0.0.1:9093 user@server` وافتح `localhost:3000`. أو Tailscale (مجاني). ماتعملش port-forward للبورتات دي أبداً.

عدّل الدومين في `prometheus/targets/site-*.yml` لو عندك دومين غير `ishhanli.pages.dev`. Prometheus بيقرا الملفات دي تلقائياً من غير restart.

## الأمان
- كل البورتات المنشورة على `127.0.0.1` بس (Prometheus 9090 / Alertmanager 9093 / Grafana 3000)؛ Loki وAlloy والـexporters **مفيش بورت منشور**. شبكة `internal` مقفولة عن الإنترنت، و`edge` بس للي محتاج يطلع (Firestore/SMTP/فحص الموقع).
- مفيش `--web.enable-lifecycle` ولا admin API في Prometheus. Grafana: sign-up/anonymous/gravatar/analytics كلها مقفولة، وتنبيهات Grafana مقفولة (التنبيه من Alertmanager بس).
- الأسرار ملفات (`secrets/`) مش متغيرات بيئة ومش في git. الحاويات: `read_only`، `cap_drop: ALL`، `no-new-privileges`، حدود رام، لوجات Docker محدودة الحجم، صور بإصدارات ثابتة.
- الـexporter بيستخدم حساب خدمة **Cloud Datastore Viewer (قراءة فقط)** — مش مفتاح الإدارة اللي على Cloudflare.
- ⚠️ cAdvisor بيحتاج `/var/run` (فيه `docker.sock`) بقراءة فقط عشان أسماء الحاويات — ده بيدّي cAdvisor وصول للـDocker API. لو مش عايز ده احذف خدمة `cadvisor` (هتخسر لوحة الحاويات). ولو cAdvisor رفض يشتغل على هوستك جرّب `privileged: true` (أقل أماناً).
- node-exporter في شبكة bridge (مش host) عشان مانفتحش 9100 على الشبكة، فإحصائيات الشبكة بتخص الحاوية مش الجهاز.

## اللوجات والخصوصية
- المصدر: collection `errors` اللي التطبيق بيكتبها أصلاً (سيرفر + واجهة). الـexporter بيحوّلها سطور JSON → Alloy → Loki.
- المسح (في `alloy/config.alloy`، قبل ما أي سطر يوصل Loki): password/token/secret/api_key/authorization، Bearer/Basic، JWT، توكن في الـURL، كوكيز، مفتاح PEM خاص، الرقم القومي (14 رقم).
- الاحتفاظ: **168 ساعة = 7 أيام** (`loki/loki-config.yml`: `retention_period` + compactor).
- لو ضفت مصدر لوجات جديد في Alloy ضيفه على `loki.process "mask"` عشان يعدّي على نفس المسح.

## التنبيهات (21 قاعدة)
| تنبيه | متى | شدة |
|---|---|---|
| `SiteDown` | فحص الموقع فشل 3 دقايق | critical |
| `SiteSlow` | زمن استجابة > 3 ثواني 10 دقايق | warning |
| `SiteCertExpiringSoon` / `Critical` | شهادة TLS < 14 / < 3 أيام | warning / critical |
| `FirestoreReadsHigh` / `Critical` | قراءات اليوم > 80% / 95% من الحصة | warning / critical |
| `FirestoreWritesHigh` / `Critical` | كتابات اليوم > 80% / 95% | warning / critical |
| `AppErrorsSpike` / `Critical` | +10 / +50 خطأ في 15 دقيقة | warning / critical |
| `RateLimitedSpike` | +100 طلب 429 في 15 دقيقة | warning |
| `AuthDeniedSpike` | +100 رفض 401/403 في 15 دقيقة | warning |
| `AppExporterScrapeFailing` | الـexporter مش قادر يقرا Firestore 10 دقايق | warning |
| `TargetDown` | أي target واقف دقيقتين | critical |
| `HostHighCPU` / `HostHighMemory` / `HostDiskLow` / `HostDiskCritical` | CPU>85% / رام>90% / قرص<15% / <5% | warning / critical |
| `ContainerDown` / `ContainerHighMemory` | حاوية اختفت دقيقة / قربت على حد الرام | critical / warning |
| `LokiIngestionErrors` | Loki بيرفض لوجات | warning |

**الكتم (inhibition):** critical بيكتم warning لنفس الهدف · `SiteDown` بيكتم الأعراض (بطء/شهادة/أخطاء/رفض) **لكن مش** تنبيهات حصة Firestore لأنها غالباً السبب · `TargetDown` للـexporter بيكتم تنبيهات الأرقام القديمة · `TargetDown` للـnode بيكتم تنبيهات السيرفر والحاويات. وكل تنبيه ليه إيميل «اتحل» (`send_resolved`).

## التكلفة على حصة Firestore (حساب تقديري، مش قياس)
- الـexporter: قراءتين كل 5 دقايق ≈ 576 قراءة/يوم (~1.2% من 50,000).
- فحص `/api/health` كل دقيقة ≈ 1,440 قراءة/يوم (~2.9%) لأن الـendpoint بيقرا Firestore (كاش 30 ثانية).
- الإجمالي ≈ 4% من الحصة. العدّاد `ishhanli_exporter_firestore_reads_total` بيقيس قراءات الـexporter الفعلية. لو عايز أقل: زوّد `REFRESH_SECONDS` أو `scrape_interval` في `site_probe`.
- عدّاد القراءات والكتابات **تقدير من عدّاد التطبيق** (مش فاتورة Google). الحصص الافتراضية 50,000 قراءة / 20,000 كتابة في اليوم (خطة Spark) — عدّلها في `.env` لو خطتك مختلفة. اليوم بيتحسب بـUTC.

## اللي اتجرّب واللي ما اتجرّبش
اتجرّب فعلاً (بالأدوات الرسمية، على Linux x64، تشغيلة واحدة لكل بند):
- `promtool check config` + `check rules` (21 قاعدة) + **11 اختبار قواعد** (`promtool test rules`: تنبيه بيطلع في وقته، ومايطلعش على وميض لحظي أو عند تصفير العدّاد منتصف الليل).
- `amtool check-config`؛ وAlertmanager حقيقي + SMTP وهمي: إيميل نشط + إيميل «اتحل» بالقالب العربي، والكتم شغّال (7 تنبيهات، 4 اتكتموا صح، والسبب الجذري `FirestoreReadsCritical` ظهر).
- `loki -verify-config` (احتفاظ 1w/168h وretention مفعّل)، `alloy validate`.
- **Loki + Alloy فعليين:** 10 سطور فيها أسرار → 10 اتخزنوا، **صفر أسرار** ظاهرة، والنص العادي اتحفظ، والـlabels (`level`,`source`) اتطلعت. (الاختبار لقى تسريب Bearer في أول نسخة واتصلّح.) إعادة التشغيل: `TOOLS=<مجلد الباينريز> bash tests/mask-e2e.sh`.
- Prometheus حقيقي بيسحب من الـexporter الحقيقي: اللوحات والقواعد بترجع بيانات، و44 استعلام PromQL كلهم سليمين. `blackbox_exporter --config.check` تمام.
- الـexporter: 9 اختبارات vitest (`test/unit/monitoring-exporter.spec.mjs`): توقيع JWT، كاش التوكن، 404=أصفار، فشل Firestore، عدم تكرار الأخطاء.

**ما اتجرّبش (مفيش Docker في بيئتي):**
- `docker compose up` نفسه: بناء الصور، سحبها، صلاحيات الـvolumes والـsecrets، `read_only`/`cap_drop` مع كل صورة، وcAdvisor على هوستك. شغّل `bash validate.sh` أولاً، وبعدين `docker compose up -d --build` وراجع `docker compose logs`.
- Grafana نفسه: ملفات اللوحات JSON اتفحصت (هيكل + كل الاستعلامات) لكن ما اتفتحتش في Grafana 13.4. لو لوحة ظهرت غلط قولّي.
- الفحص من بره على الدومين الحقيقي (blackbox على HTTPS) وSMTP حقيقي (Gmail/Brevo) وحساب خدمة Firebase حقيقي: الاختبارات كانت على نسخ وهمية.
- أي حاجة على Cloudflare Analytics أو `wrangler tail` (مش مضافين).

## لو حاجة مش شغّالة
| العَرَض | شوف |
|---|---|
| لوحة التطبيق فاضية | `docker compose logs ishhanli-exporter` — غالباً `secrets/firebase-viewer.json` أو الدور مش Datastore Viewer |
| `SiteDown` والموقع شغّال | افتح `/api/health` — لو `ok:false` المشكلة في Firestore/مفتاح الخدمة على Cloudflare |
| مفيش إيميلات | `docker compose logs alertmanager` + `SMTP_*` في `.env` + `secrets/smtp_password` (Gmail محتاج App Password) |
| لوحة اللوجات فاضية | طبيعي لو مفيش أخطاء؛ الـexporter بيبدأ من آخر 10 دقايق بس |
| حاويات مش بتظهر في لوحة الحاويات | cAdvisor (راجع قسم الأمان) |
