// newestFirst: بيجرّب الترتيب في Firestore، ولو الفهرس ناقص بيرجع للاستعلام القديم ومابيعيدش المحاولة قبل 5 دقايق.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../functions/_lib/db.js', async (orig) => {
  const m = await orig();
  return { ...m, F: { ...m.F, query: vi.fn() } };
});
const { F } = await import('../../functions/_lib/db.js');
const { newestFirst } = await import('../../functions/_lib/api/orders.js');

describe('newestFirst', () => {
  it('لو الفهرس ناقص بيرجع للاستعلام من غير ترتيب وما بيكرّرش المحاولة', async () => {
    const idx = Object.assign(new Error('The query requires an index'), { status: 400 });
    F.query.mockImplementation(async (_e, _c, o) => { if (o.order) throw idx; return [{ id: 'a' }]; });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await newestFirst({}, { customer_id: 'u' }, 100, 'created_at')).toEqual([{ id: 'a' }]);
    expect(F.query).toHaveBeenCalledTimes(2); // محاولة بترتيب فشلت + الاحتياطي
    F.query.mockClear();
    await newestFirst({}, { customer_id: 'u' }, 100, 'created_at');
    expect(F.query).toHaveBeenCalledTimes(1); // مفيش محاولة ترتيب تانية خلال 5 دقايق
    expect(F.query.mock.calls[0][2].order).toBeUndefined();
  });
});
