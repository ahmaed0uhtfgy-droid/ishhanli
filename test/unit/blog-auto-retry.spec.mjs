// التوليد التلقائي: الفشل أو القطع ما يضيّعش الموعد 24 ساعة، آخر خطأ فيه تفاصيل، والنجاح بيحدّث الموعد.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import * as Blog from '../../functions/_lib/blog.js';

const good = () => ({ title: 'نقل أثاث من المنصورة للقاهرة: دليلك الكامل', slugWords: 'نقل اثاث المنصورة القاهرة', description: 'وصف '.repeat(30), excerpt: 'ملخص جذاب.', body: '## البداية\n' + 'فقرة مفيدة عن النقل. '.repeat(60) + '\n\n## خطوات\n- جهّز\n- غلّف', faq: [['سؤال؟', 'إجابة.']], keywords: ['نقل أثاث', 'شحن'], imageIdeas: ['صورة تحميل'] });
const okRes = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(good()) }] } }] }), { status: 200 });

describe('autoTick: إعادة المحاولة والأخطاء', () => {
  let h, origFetch, mode = 'ok', release = null, calls = 0;
  const setCfg = async (patch) => { const c = await Blog.getConfig(h.env); h.FS.put('blog_config/main', { k: 'main', v: JSON.stringify({ ...c, ...patch }) }); };
  beforeAll(async () => {
    h = await boot({ GEMINI_API_KEY: 'test-key', AI_RETRY_MS: '0' });
    h.user('adm1', { role: 'admin', name: 'Adm', phone: '01000000001' });
    origFetch = globalThis.fetch;
    globalThis.fetch = async (u, i) => {
      if (!String(u).includes('generativelanguage.googleapis.com')) return origFetch(u, i);
      calls++;
      if (mode === 'fail') return new Response(JSON.stringify({ error: { message: 'model is not found key=SECRETKEY123' } }), { status: 404 });
      if (mode === 'hang') { await new Promise((r) => { release = r; }); return okRes(); }
      return okRes();
    };
  });
  afterAll(() => { globalThis.fetch = origFetch; });
  beforeEach(async () => {
    Blog.resetAiCache(); mode = 'ok'; calls = 0; release = null;
    h.FS.put('blog_config/main', { k: 'main', v: JSON.stringify({ topics: ['موضوع أول للمقالات', 'موضوع تاني للمقالات'], autoEnabled: true, autoPublish: true, everyHours: 24, cursor: 0, lastAutoAt: 0, lastTryAt: 0, lastError: '' }) });
  });

  it('فشل الذكاء الاصطناعي: التفاصيل في آخر خطأ (من غير المفتاح)، والموعد الأساسي ما اتحرقش، وإعادة المحاولة بعد فاصل', async () => {
    mode = 'fail';
    const r = await Blog.autoTick(h.env, { throttle: false });
    expect(r).toEqual({ error: 'ai_failed' });
    const c = await Blog.getConfig(h.env);
    expect(c.lastError).toContain('ai_failed'); expect(c.lastError).toContain('404'); expect(c.lastError).not.toContain('SECRETKEY123');
    expect(c.lastAutoAt).toBe(0); expect(c.cursor).toBe(0); expect(c.lastTryAt).toBeGreaterThan(0);
    const before = calls;
    expect(await Blog.autoTick(h.env, { throttle: false })).toEqual({ skipped: 'retry_wait' }); expect(calls).toBe(before); // مفيش نداء جديد للذكاء الاصطناعي
    await setCfg({ lastTryAt: Date.now() - 3 * 3600e3 }); // عدّى أكتر من ساعتين
    mode = 'ok';
    const r2 = await Blog.autoTick(h.env, { throttle: false });
    expect(r2.ok).toBe(true); expect(r2.status).toBe('published');
    const c2 = await Blog.getConfig(h.env);
    expect(c2.lastError).toBe(''); expect(c2.cursor).toBe(1); expect(c2.lastTryAt).toBe(0); expect(c2.lastAutoAt).toBeGreaterThan(0);
    expect(await Blog.autoTick(h.env, { throttle: false })).toEqual({ skipped: 'not_due' }); // دلوقتي الفاصل الكامل
  });

  it('لو الطلب اتقطع في النص: علامة interrupted بتفضل ظاهرة والموعد الأساسي سليم', async () => {
    mode = 'hang';
    const p = Blog.autoTick(h.env, { throttle: false });
    await new Promise((r) => setTimeout(r, 60));
    const mid = await Blog.getConfig(h.env);
    expect(mid.lastError).toBe('interrupted'); expect(mid.lastAutoAt).toBe(0); expect(mid.lastTryAt).toBeGreaterThan(0);
    release(); const done = await p; expect(done.ok).toBe(true); // كمّل عادي لو ما اتقطعش
    expect((await Blog.getConfig(h.env)).lastError).toBe('');
  });

  it('«ولّد دلوقتي» (force) بيتخطّى الفواصل وبيحدّث الموعد عند النجاح', async () => {
    await setCfg({ lastAutoAt: Date.now(), lastTryAt: Date.now() }); // الموعد ما جاش ومحاولة لسه حاصلة
    expect(await Blog.autoTick(h.env, { throttle: false })).toEqual({ skipped: 'not_due' });
    const r = await Blog.autoTick(h.env, { force: true });
    expect(r.ok).toBe(true);
  });
});
