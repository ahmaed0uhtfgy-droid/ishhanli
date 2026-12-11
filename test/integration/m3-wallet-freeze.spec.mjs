// M3: حسم بلاغ فقدان مايفكّش تجميد المحفظة لو فيه بلاغ فقدان تاني مفتوح على نفس السواق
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

describe('تجميد المحفظة مع بلاغات فقدان متعددة', () => {
  it('بلاغين فقدان مفتوحين: حسم الأول يسيب السواق مجمّد، حسم التاني يفكّه', async () => {
    const d = newDrv(), c1 = newCust(), c2 = newCust(), o1 = await mk(c1), o2 = await mk(c2);
    await delivered(o1, c1, d); await delivered(o2, c2, d);
    const m1 = await h.call(c1, 'disputes/create', { orderId: o1.id, reason: 'missing', details: 'الشحنة ما وصلتش' }); expect(m1.status, JSON.stringify(m1)).toBe(200);
    const m2 = await h.call(c2, 'disputes/create', { orderId: o2.id, reason: 'missing', details: 'الشحنة ما وصلتش برضه' }); expect(m2.status).toBe(200);
    expect(h.FS.get(`users/${d}`).wallet_frozen).toBe(true);
    expect((await h.call('admin1', 'admin/dispute', { id: m1.id, decision: 'refund', note: 'اتأكد الفقدان' })).status).toBe(200);
    expect(h.FS.get(`users/${d}`).wallet_frozen, 'لسه فيه بلاغ مفتوح').toBe(true); expect(h.FS.get(`users/${d}`).wallet_frozen_order).toBe(o2.id);
    expect((await h.call('admin1', 'admin/dispute', { id: m2.id, decision: 'refund', note: 'اتأكد الفقدان' })).status).toBe(200);
    expect(h.FS.get(`users/${d}`).wallet_frozen).toBe(false); expect(h.FS.get(`users/${d}`).wallet_frozen_order ?? null).toBeNull();
  });
  it('بلاغ فقدان واحد: الحسم يفكّ التجميد زي الأول', async () => {
    const d = newDrv(), c = newCust(), o = await mk(c); await delivered(o, c, d);
    const m = await h.call(c, 'disputes/create', { orderId: o.id, reason: 'missing', details: 'ما وصلتش' }); expect(h.FS.get(`users/${d}`).wallet_frozen).toBe(true);
    expect((await h.call('admin1', 'admin/dispute', { id: m.id, decision: 'release', note: 'وصلت' })).status).toBe(200); expect(h.FS.get(`users/${d}`).wallet_frozen).toBe(false);
  });
});
