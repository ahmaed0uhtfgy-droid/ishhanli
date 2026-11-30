// etagFetch: بيبعت آخر etag، وبيرجّع الردّ المحفوظ لو السيرفر قال notModified، وبيعمل تحديث كامل كل REFRESH_EVERY استدعاء.
import { describe, it, expect, vi } from 'vitest';
import { etagFetch, REFRESH_EVERY } from '../../public/js/etag.js';

const full = (n) => ({ orders: [{ id: 'a', n }], etag: `e${n}` });
describe('etagFetch', () => {
  it('أول استدعاء من غير etag، والتاني بيبعت etag ويرجّع المحفوظ لو notModified (نفس الكائن)', async () => {
    const api = vi.fn(async (_r, b) => (b.etag === 'e1' ? { notModified: true } : full(1)));
    const f = etagFetch(api, 'orders/list', { scope: 'mine' });
    const a = await f(), b = await f();
    expect(api.mock.calls[0][1]).toEqual({ scope: 'mine' });
    expect(api.mock.calls[1][1]).toEqual({ scope: 'mine', etag: 'e1' });
    expect(b).toBe(a);
  });
  it('لو السيرفر رجّع قايمة جديدة بنحدّث الـetag والمحفوظ', async () => {
    let v = 1; const api = vi.fn(async (_r, b) => (b.etag === `e${v}` ? { notModified: true } : full(v)));
    const f = etagFetch(api, 'orders/list'); await f();
    v = 2; const r = await f(); expect(r.etag).toBe('e2');
    expect((await f())).toBe(r); expect(api.mock.calls[2][1].etag).toBe('e2');
  });
  it('كل REFRESH_EVERY استدعاء بيروح من غير etag (تحديث كامل)', async () => {
    const api = vi.fn(async () => full(1)); const f = etagFetch(api, 'x');
    for (let i = 0; i < REFRESH_EVERY * 2 + 1; i++) await f();
    const without = api.mock.calls.filter((c) => !c[1].etag).length;
    expect(without).toBeGreaterThanOrEqual(3); // الأول + مرتين تحديث كامل
  });
  it('body كدالة بتتقيّم كل مرة (موقع السواق مثلاً)', async () => {
    let loc = 1; const api = vi.fn(async () => full(1)); const f = etagFetch(api, 'x', () => ({ loc }));
    await f(); loc = 2; await f(); expect(api.mock.calls[1][1]).toMatchObject({ loc: 2, etag: 'e1' });
  });
  it('خطأ في استدعاء مابيبوّظش المحفوظ: الاستدعاء اللي بعده بيكمل بنفس الـetag', async () => {
    let fail = false; const api = vi.fn(async (_r, b) => { if (fail) throw new Error('network'); return b.etag ? { notModified: true } : full(1); });
    const f = etagFetch(api, 'x'); const a = await f(); fail = true; await expect(f()).rejects.toThrow('network'); fail = false;
    expect(await f()).toBe(a);
  });
  it('ردّ من غير etag (مثلاً أدمن) مابيتخزّنش ومابيتبعتش etag بعدين', async () => {
    const api = vi.fn(async () => ({ orders: [] })); const f = etagFetch(api, 'x'); await f(); await f();
    expect(api.mock.calls.every((c) => !('etag' in c[1]))).toBe(true);
  });
  it('notModified من غير ردّ محفوظ = بنجيب كامل بدل ما نرجّع undefined', async () => {
    const api = vi.fn(async (_r, b) => (b.etag === undefined && api.mock.calls.length === 1 ? { notModified: true } : full(1)));
    const f = etagFetch(api, 'x'); const r = await f(); expect(r.orders).toBeTruthy();
  });
});
