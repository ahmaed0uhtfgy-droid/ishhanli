// حدود الاستخدام لكل مستخدم: إنشاء الطلبات، إلغاء العميل، رفعات الصور لكل نوع، وتسجيل توكن الإشعارات.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString('base64');
let h, n = 0;
const DAYS3 = () => Date.now() - 3 * 86400e3;
const cust = (extra = {}) => { const uid = `q${++n}`; h.user(uid, { role: 'customer', created_at: DAYS3(), ...extra }); return uid; };
const up = async (uid, kind = 'cargo') => (await h.call(uid, 'files/upload', { kind, data: JPEG }));
const body = (ref, i = 0, over = {}) => ({ pickup: { lat: 30.0 + i * 0.05, lng: 31.2357, address: 'وسط البلد' }, dropoff: { lat: 30.0131, lng: 31.2089, address: 'الجيزة' }, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [ref], scheduledAt: new Date(Date.now() + 3600e3).toISOString(), ...over });
const create = (uid, ref, i, over) => h.call(uid, 'orders/create', body(ref, i, over));
const seedRl = (kind, uid, times) => h.FS.put(`rl/${kind}_${uid}`, { kind, uid, t: JSON.stringify(times) });

beforeAll(async () => { h = await boot({ API_RATE_DISABLED: '0' }); });
afterAll(() => h.restore());

describe('إنشاء الطلبات', () => {
  it('حساب عادي: 4 في الساعة ثم 429، والمحاولات الغلط ما بتتحسبش', async () => {
    const uid = cust(); const { ref } = await up(uid);
    for (let i = 0; i < 6; i++) expect((await create(uid, ref, 0, { description: '' })).status).toBe(400); // غلط في المدخلات: مش بيستهلك الحد
    for (let i = 0; i < 4; i++) { const r = await create(uid, ref, i); expect(r.status, JSON.stringify(r)).toBe(200); }
    const r5 = await create(uid, ref, 4);
    expect(r5.status).toBe(429); expect(r5.error).toBe('too_many_orders');
  });
  it('حساب جديد (أقل من 24 ساعة): 2 في الساعة', async () => {
    const uid = cust({ created_at: Date.now() - 3600e3 }); const { ref } = await up(uid);
    expect((await create(uid, ref, 0)).status).toBe(200); expect((await create(uid, ref, 1)).status).toBe(200);
    expect((await create(uid, ref, 2)).error).toBe('too_many_orders');
  });
  it('السقف اليومي 12 حتى لو مفيش حد في الساعة الأخيرة', async () => {
    const uid = cust(); const { ref } = await up(uid);
    seedRl('ord_create', uid, Array.from({ length: 12 }, (_, i) => Date.now() - (2 + i) * 3600e3)); // 12 طلب موزّعين على آخر 13 ساعة
    expect((await create(uid, ref, 0)).error).toBe('too_many_orders');
    seedRl('ord_create', uid, Array.from({ length: 11 }, (_, i) => Date.now() - (2 + i) * 3600e3));
    expect((await create(uid, ref, 1)).status).toBe(200);
  });
});

describe('إلغاء العميل', () => {
  it('5 في اليوم ثم 429، وإلغاء طلب مش قابل للإلغاء ما بيتحسبش', async () => {
    const uid = cust(); const { ref } = await up(uid);
    const ids = [];
    for (let i = 0; i < 3; i++) { seedRl('ord_create', uid, []); ids.push((await create(uid, ref, i)).id); }
    seedRl('cust_cancel', uid, Array.from({ length: 4 }, (_, i) => Date.now() - (i + 1) * 60e3));
    expect((await h.call(uid, 'orders/cancel', { orderId: ids[0] })).status).toBe(200); // الإلغاء الخامس
    const r = await h.call(uid, 'orders/cancel', { orderId: ids[1] });
    expect(r.status).toBe(429); expect(r.error).toBe('too_many_cancels');
    expect(h.FS.get(`orders/${ids[1]}`).status).toBe('open');
  });
});

describe('رفعات الصور', () => {
  it('3 رفعات لكل نوع مستند في اليوم، وكل نوع له عدّاده', async () => {
    const uid = `qup${++n}`;
    for (let i = 0; i < 3; i++) expect((await up(uid, 'license')).status).toBe(200);
    const r4 = await up(uid, 'license');
    expect(r4.status).toBe(429); expect(r4.error).toBe('too_many_uploads_day');
    expect((await up(uid, 'id')).status).toBe(200); // نوع تاني: عدّاده لسه فاضي
    const cu = cust(); expect((await up(cu, 'cargo')).status).toBe(200); // صور الشحنات (لعميل مفعّل) ليها سقف أعلى
  });
});

describe('توكن الإشعارات', () => {
  it('3 أجهزة جديدة في اليوم، وتحديث جهاز متسجّل مش بيتحسب', async () => {
    const uid = cust(); const tok = (i) => `token-${uid}-${'x'.repeat(30)}${i}`;
    for (let i = 0; i < 3; i++) expect((await h.call(uid, 'push/register', { token: tok(i) })).status).toBe(200);
    const writes = h.FS.stats.writes;
    expect((await h.call(uid, 'push/register', { token: tok(0) })).status).toBe(200); // نفس الجهاز، من أقل من ساعة: من غير كتابة
    expect(h.FS.stats.writes - writes).toBeLessThanOrEqual(1); // كتابة حد الطلبات العام بس، مفيش كتابة للتوكن
    const r = await h.call(uid, 'push/register', { token: tok(9) });
    expect(r.status).toBe(429);
  });
});
