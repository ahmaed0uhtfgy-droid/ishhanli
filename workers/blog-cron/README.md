# تركيب Worker المقالات التلقائي (مرة واحدة، من لوحة Cloudflare)

1. **مفتاح سري:** اعمله بنفسك (كلمة طويلة عشوائية 32 حرف أو أكتر). في Console المتصفح: `crypto.randomUUID() + crypto.randomUUID()`. متحطوش في GitHub ولا في الشات.
2. **في موقع Pages (ishhanli):** Settings ← Variables and Secrets ← Add ← النوع **Secret** ← الاسم `BLOG_CRON_KEY` ← القيمة المفتاح ← احفظ، وبعدها **Redeploy** لآخر نشر.
3. **اعمل Worker جديد:** Workers & Pages ← Create ← Create Worker ← الاسم `ishhanli-blog-cron` ← Deploy ← Edit code ← الصق محتوى `worker.js` كله ← Deploy.
4. **متغيرات الـWorker:** Settings ← Variables and Secrets:
   - `TARGET_URL` (Text) = `https://ishhanli.pages.dev/api/blog/cron`
   - `BLOG_CRON_KEY` (**Secret**) = نفس المفتاح بالظبط.
5. **الجدولة:** Settings ← Trigger Events ← Add ← Cron Triggers ← `*/30 * * * *` (كل 30 دقيقة) ← Add.
6. **اتأكد:** في Logs بتاع الـWorker (Real-time Logs) بعد أول تشغيل لازم تشوف سطر `blog-cron 200 {...}`. رد `403` = المفتاحين مش متطابقين أو الـRedeploy ماتعملش. وفي لوحة المدونة (تبويب المقالات) لازم يظهر سجل المحاولة.
7. **من لوحة المدونة:** فعّل «النشر التلقائي»، واكتب العناوين (عنوان في كل سطر، 3 حروف على الأقل لكل عنوان)، واختار الفاصل بين المقالات بالساعات. مفتاح الـAI بيتحط **في موقع Pages** (مش في الـWorker) كـSecret: `GEMINI_API_KEY` (أو `ANTHROPIC_API_KEY`، و`AI_PROVIDER` = `gemini` أو `anthropic` لو عايز تحدد). **Workers AI (Binding باسم `AI`) غير مدعوم** في الكود، وصيغة `عنوان | 3` كمان غير مدعومة (كل سطر = عنوان واحد).
