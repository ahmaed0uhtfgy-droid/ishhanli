// رقم مرجع تحويل الدفع (orders/pay): مرة واحدة بس على مستوى الطلبات. الرفض بيحرّره. المرجع القصير (< 4 حروف) مش بيتفحص.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'a' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'b' };
let h;
const up = async (u, kind) => (await h.call(u, 'files/upload', { kind, data: JPEG })).ref;

beforeAll(async () => {
  h = await boot({});
  h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: false, jobsRadiusKm: 0, samePickupMax: 0, vehiclePricing: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, { base: 0, perKm: 0, minPrice: 0, kmFee: 0 }])) }) });
  h.user('admin1', { role: 'admin' });
});
afterAll(() => h.restore());

let n = 0; // مستخدمين جداد لكل اختبار (السواق بيتشغل بطلب واحد مقبول، فمش بنعيد استخدامه)
const fresh = () => { n += 1; const c1 = `c1_${n}`, c2 = `c2_${n}`, d1 = `d1_${n}`, d2 = `d2_${n}`; h.user(c1, { role: 'customer' }); h.user(c2, { role: 'customer' }); h.user(d1, { role: 'driver', vehicle_type: 'pickup' }); h.user(d2, { role: 'driver', vehicle_type: 'pickup' }); return { c1, c2, d1, d2 }; };
async function acceptedOrder(cust, drv) {
  const cargo = await up(cust, 'cargo');
  const o = await h.call(cust, 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [cargo], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
  expect(o.status).toBe(200);
  expect((await h.call(drv, 'orders/accept', { orderId: o.id, agree: true })).status).toBe(200);
  return o;
}
const pay = async (cust, id, reference) => h.call(cust, 'orders/pay', { orderId: id, proofRef: await up(cust, 'payment'), reference });

describe('مرجع الدفع', () => {
  it('نفس المرجع على طلب تاني = 409 reference_used (بغض النظر عن المسافات/الحالة)، ومرجع مختلف يعدّي', async () => {
    const U = fresh(), a = await acceptedOrder(U.c1, U.d1), b = await acceptedOrder(U.c2, U.d2);
    expect((await pay(U.c1, a.id, 'TRX-998877')).status).toBe(200);
    const dup = await pay(U.c2, b.id, ' trx-998877 ');
    expect(dup.status).toBe(409); expect(dup.error).toBe('reference_used');
    expect((await pay(U.c2, b.id, 'TRX-111222')).status).toBe(200);
  });
  it('رفض الأدمن يحرّر المرجع: العميل يقدر يبعته تاني (على نفس الطلب أو طلب تاني)', async () => {
    const U = fresh(), a = await acceptedOrder(U.c1, U.d1), b = await acceptedOrder(U.c2, U.d2);
    expect((await pay(U.c1, a.id, 'RELEASE-ME-1')).status).toBe(200);
    expect((await pay(U.c2, b.id, 'RELEASE-ME-1')).error).toBe('reference_used');
    expect((await h.call('admin1', 'admin/payment', { orderId: a.id, action: 'reject', note: 'تحويل غلط' })).status).toBe(200);
    expect((await pay(U.c2, b.id, 'RELEASE-ME-1')).status).toBe(200);
  });
  it('مرجع قصير أو فاضي (< 4 حروف) مش بيتفحص تكراره (السلوك القديم)', async () => {
    const U = fresh(), a = await acceptedOrder(U.c1, U.d1), b = await acceptedOrder(U.c2, U.d2);
    expect((await pay(U.c1, a.id, '1')).status).toBe(200);
    expect((await pay(U.c2, b.id, '1')).status).toBe(200);
  });
  it('طلبين متزامنين بنفس المرجع: واحد بس ينجح', async () => {
    const U = fresh(), a = await acceptedOrder(U.c1, U.d1), b = await acceptedOrder(U.c2, U.d2);
    const pa = await up(U.c1, 'payment'), pb = await up(U.c2, 'payment');
    const res = await Promise.all([h.call(U.c1, 'orders/pay', { orderId: a.id, proofRef: pa, reference: 'RACE-5555' }), h.call(U.c2, 'orders/pay', { orderId: b.id, proofRef: pb, reference: 'RACE-5555' })]);
    expect(res.filter((r) => r.status === 200).length).toBe(1);
    expect(res.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
  });
});
