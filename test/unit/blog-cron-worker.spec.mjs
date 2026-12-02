// Worker الجدولة: بينده الرابط الصح بالمفتاح، وما بيطبعش المفتاح، وبيبلّغ بالفشل بوضوح
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker, { run } from '../../workers/blog-cron/worker.js';
const KEY = 'k'.repeat(40), env = { TARGET_URL: 'https://example.test/api/blog/cron', BLOG_CRON_KEY: KEY };
afterEach(() => vi.restoreAllMocks());
describe('blog-cron worker', () => {
  it('بينده POST على TARGET_URL وبيبعت المفتاح في هيدر x-cron-key بس', async () => {
    const f = vi.fn(async () => new Response('{"ok":true}', { status: 200 })); const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await run(env, f)).toEqual({ ok: true, status: 200 });
    const [url, init] = f.mock.calls[0]; expect(url).toBe(env.TARGET_URL); expect(init.method).toBe('POST'); expect(init.headers['x-cron-key']).toBe(KEY); expect(url).not.toContain(KEY);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
  });
  it('403 أو فشل اتصال: ok=false والمفتاح مش بيتطبع', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await run(env, async () => new Response('forbidden', { status: 403 }))).ok).toBe(false);
    expect(await run(env, async () => { throw new Error('boom'); })).toEqual({ ok: false, error: 'fetch_failed' });
    expect(JSON.stringify(err.mock.calls)).not.toContain(KEY);
  });
  it('إعداد ناقص: من غير نداء شبكة', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); const f = vi.fn();
    expect(await run({ TARGET_URL: env.TARGET_URL }, f)).toEqual({ ok: false, error: 'missing_config' }); expect(await run({ BLOG_CRON_KEY: KEY }, f)).toEqual({ ok: false, error: 'missing_config' }); expect(f).not.toHaveBeenCalled();
  });
  it('scheduled بيحط التشغيل في waitUntil، وfetch العادي 404', async () => {
    const p = []; vi.spyOn(console, 'error').mockImplementation(() => {}); await worker.scheduled({}, {}, { waitUntil: (x) => p.push(x) });
    expect(p.length).toBe(1); expect(await p[0]).toEqual({ ok: false, error: 'missing_config' }); expect((await worker.fetch()).status).toBe(404);
  });
});
