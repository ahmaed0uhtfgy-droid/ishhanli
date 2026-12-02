// إشعارات إضافية: قرار النزاع، رد المبلغ، تعديل الأدمن للسعر، سحب عرض، التقييم، وإعادة عرض الطلب على السواقين القريبين لما السواق يعتذر.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'a' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'b' };
let h, dn = 0, cn = 0;
const up = async (u, kind) => (await h.call(u, 'files/upload', { kind, data: JPEG })).ref;
const newDrv = () => { const d = 'xd' + (++dn); h.user(d, { role: 'driver', vehicle_type: 'pickup' }); return d; };
const newCust = () => { const c = 'xc' + (++cn); h.user(c, { role: 'customer', phone: '0100000' + String(3000 + cn) }); return c; };
const mk = async (cust, extra = {}) => { const o = await h.call(cust, 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [await up(cust, 'cargo')], scheduledAt: new Date(Date.now() + 3600e3).toISOString(), ...extra }); expect(o.status).toBe(200); return o; };
const types = async (u) => ((await h.call(u, 'inbox/list', {})).items || []).map((x) => x.type);
const count = async (u, ty) => (await types(u)).filter((x) => x === ty).length;
const paid = async (o, c, d) => { expect((await h.call(d, 'orders/accept', { orderId: o.id, agree: true })).status).toBe(200); expect((await h.call(c, 'orders/pay', { orderId: o.id, proofRef: await up(c, 'payment'), reference: '1' })).status).toBe(200); expect((await h.call('admin1', 'admin/payment', { orderId: o.id, action: 'confirm' })).status).toBe(200); };
const delivered = async (o, c, d) => {
  await paid(o, c, d);
  expect((await h.call(d, 'orders/status', { orderId: o.id, next: 'heading_pickup' })).status).toBe(200);
  expect((await h.call(d, 'orders/status', { orderId: o.id, next: 'picked_up', photoRef: await up(d, 'handover'), loc: CAIRO })).status).toBe(200);
  expect((await h.call(d, 'orders/status', { orderId: o.id, next: 'in_transit' })).status).toBe(200);
  expect((await h.call(d, 'orders/status', { orderId: o.id, next: 'delivered', photoRef: await up(d, 'handover'), loc: GIZA })).status).toBe(200);
};

beforeAll(async () => {
  h = await boot({ ALLOW_TEST_PAYMENTS: '1' });
  h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: false, offersEnabled: true, minPrice: 0, offerMinPct: 50, offerMaxPct: 200, jobsRadiusKm: 0, samePickupMax: 0, dispatchRadiusKm: 15, vehiclePricing: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, { base: 0, perKm: 0, minPrice: 0, kmFee: 0 }])) }) });
  h.user('admin1', { role: 'admin' });
});
afterAll(() => h.restore());

describe('التقييم', () => {
  it('كل طرف بيتبلّغ لما التاني يقيّمه', async () => {
    const c = newCust(), d = newDrv(), o = await mk(c); await delivered(o, c, d);
    expect((await h.call(c, 'orders/confirm', { orderId: o.id })).status).toBe(200);
    expect((await h.call(c, 'orders/rate', { orderId: o.id, stars: 5 })).status).toBe(200);
    expect(await count(d, 'rated')).toBe(1); expect(await count(c, 'rated')).toBe(0);
    expect((await h.call(d, 'orders/rate', { orderId: o.id, stars: 4 })).status).toBe(200);
    expect(await count(c, 'rated')).toBe(1);
    expect((await h.call(c, 'orders/rate', { orderId: o.id, stars: 1 })).status).toBe(409); // تقييم مكرر: ما يبلّغش تاني
    expect(await count(d, 'rated')).toBe(1);
  });
});

describe('النزاع', () => {
  it('قرار الأدمن بيوصل للعميل والسواق، ورد المبلغ بيوصل للعميل', async () => {
    const c = newCust(), d = newDrv(), o = await mk(c); await paid(o, c, d);
    const dp = await h.call(c, 'disputes/create', { orderId: o.id, reason: 'damaged', details: 'الشحنة اتكسرت', evidence: [await up(c, 'evidence')] }); expect(dp.status).toBe(200);
    expect((await h.call('admin1', 'admin/dispute', { id: dp.id, decision: 'split', customerPct: 60, note: 'تلف جزئي' })).status).toBe(200);
    expect(await count(c, 'dispute_resolved_customer')).toBe(1); expect(await count(d, 'dispute_resolved_driver')).toBe(1);
    expect((await h.call('admin1', 'admin/dispute-refund', { id: dp.id })).status).toBe(200);
    expect(await count(c, 'dispute_refund_paid')).toBe(1); expect(await count(d, 'dispute_refund_paid')).toBe(0);
  });
});

describe('تعديل السعر من الأدمن', () => {
  it('طلب مفتوح: العميل بس. بعد القبول: العميل والسواق', async () => {
    const c = newCust(), d = newDrv(), o = await mk(c);
    expect((await h.call('admin1', 'admin/order-price', { orderId: o.id, price: 700, note: 'تعديل' })).status).toBe(200);
    expect(await count(c, 'price_changed')).toBe(1); expect(await count(d, 'price_changed')).toBe(0);
    expect((await h.call(d, 'orders/accept', { orderId: o.id, agree: true })).status).toBe(200);
    expect((await h.call('admin1', 'admin/order-price', { orderId: o.id, price: 800 })).status).toBe(200);
    expect(await count(c, 'price_changed')).toBe(2); expect(await count(d, 'price_changed')).toBe(1);
  });
});

describe('سحب عرض', () => {
  it('العميل بيتبلّغ مرة، وسحب عرض مش موجود ما يبلّغش', async () => {
    const c = newCust(), d = newDrv(), o = await mk(c, { instant: false });
    expect((await h.call(d, 'offers/create', { orderId: o.id, agree: true, loc: CAIRO, price: Math.max(1, Math.ceil(o.price || 1)) })).status).toBe(200);
    expect((await h.call(d, 'offers/withdraw', { orderId: o.id })).status).toBe(200);
    expect(await count(c, 'offer_withdrawn')).toBe(1);
    expect((await h.call(d, 'offers/withdraw', { orderId: o.id })).status).toBe(409); expect(await count(c, 'offer_withdrawn')).toBe(1);
  });
});

describe('السواق يعتذر: الطلب يتعرض تاني على القريبين', () => {
  const online = (d) => h.call(d, 'driver/presence', { online: true, ts: Date.now(), ...CAIRO });
  it('طلب غير مدفوع (نظام قديم): سواق قريب تاني بيوصله new_order، والسواق المعتذر لأ، والعميل بيتبلّغ', async () => {
    h.env.PUSH_DISABLED = ''; // الـharness بيقفل الإرسال؛ التوزيع محتاجه مفتوح (مفيش tokens فمفيش شبكة)
    const c = newCust(), d1 = newDrv(), d2 = newDrv(); await online(d1); await online(d2);
    const o = await mk(c);
    const before1 = await count(d1, 'new_order'), before2 = await count(d2, 'new_order');
    expect((await h.call(d1, 'orders/accept', { orderId: o.id, agree: true })).status).toBe(200);
    expect((await h.call(d1, 'orders/cancel', { orderId: o.id, reason: 'عطل' })).status).toBe(200);
    expect(await count(c, 'driver_withdrew')).toBe(1);
    expect(before1).toBe(1); expect(before2).toBe(1); // اتبلّغوا وقت إنشاء الطلب
    expect(await count(d2, 'new_order')).toBe(2); // وبعد اعتذار d1 اتعرض عليه تاني
    expect(await count(d1, 'new_order')).toBe(1); // السواق المعتذر ما اتبلّغش تاني بنفس الطلب
    h.env.PUSH_DISABLED = '1';
  });
});
