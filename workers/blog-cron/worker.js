// Worker مجدول (Cron Trigger) بيصحّي توليد المقالات التلقائي كل نص ساعة. Cloudflare Pages مابيشغّلش حاجة بميعاد لوحده.
// بينده POST على /api/blog/cron بمفتاح BLOG_CRON_KEY (Secret). السيرفر هو اللي بيقرر هل فيه مقال ناقص النهارده، فتكرار الاستدعاء آمن.
export async function run(env, fetchImpl = fetch) {
  const url = env.TARGET_URL, key = env.BLOG_CRON_KEY;
  if (!url || !key) { console.error('blog-cron: TARGET_URL أو BLOG_CRON_KEY ناقصين'); return { ok: false, error: 'missing_config' }; }
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'x-cron-key': key }, signal: AbortSignal.timeout(280000) }); // التوليد ممكن ياخد دقيقتين
    const text = (await res.text()).slice(0, 300);
    (res.ok ? console.log : console.error)('blog-cron', res.status, text);
    return { ok: res.ok, status: res.status };
  } catch (e) { console.error('blog-cron: فشل الاتصال', String(e?.message || e).slice(0, 200)); return { ok: false, error: 'fetch_failed' }; }
}
export default {
  async scheduled(_event, env, ctx) { ctx.waitUntil(run(env)); },
  async fetch() { return new Response('blog-cron: scheduled only', { status: 404 }); },
};
