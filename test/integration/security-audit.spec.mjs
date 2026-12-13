// مراجعة أمنية: تخطّي 2FA للأدمن في مسارات القراءة، وموقوف COD في قبول العرض، وتكرار تأكيد استرجاع النزاع
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
let h; const OID = 'ORDERAAAAAAAAAAAAAA1', FILE = 'FILEAAAAAAAAAAAAAAA1', PHONE = '01012345678';
const orderRow = (id, o = {}) => ({ id, customer_id: 'cust0001', driver_id: 'drv00001', status: 'paid', escrow_status: 'none', price: 100, created_at: Date.now(), updated_at: Date.now(), version: 1, scheduled_at: Date.now() + 3600e3, data: JSON.stringify({ customerName: 'Sara', customerPhone: PHONE, pickup: { lat: 30, lng: 31 }, dropoff: { lat: 30.1, lng: 31.1 }, log: [] }), ...o });
beforeAll(async () => {
  h = await boot();
  h.user('adminX1', { role: 'admin', totp_enabled: true, totp_secret: 'ABCDEFGHIJKLMNOP' });
  h.user('cust0001'); h.user('drv00001', { role: 'driver', vehicle_type: 'car' });
  h.FS.put('admin_2fa/' + 'S'.repeat(40), { uid: 'adminX1', exp: Date.now() + 3600e3 });
  h.FS.put('orders/' + OID, orderRow(OID));
  h.FS.put('files/' + FILE, { id: FILE, owner: 'cust0001', kind: 'id', mime: 'image/jpeg', data: '/9j/AAAA' });
});
afterAll(() => h.restore());
const as = async (uid, route, body = {}, tfa) => h.raw(route, { token: await h.idToken(uid), body, headers: tfa ? { 'x-2fa': 'S'.repeat(40) } : {} });
const getFile = async (uid, tfa) => h.raw('files/' + FILE, { method: 'GET', token: await h.idToken(uid), headers: tfa ? { 'x-2fa': 'S'.repeat(40) } : {} });
describe('أدمن مفعّل 2FA من غير جلسة', () => {
  for (const [route, body] of [['orders/list', {}], ['orders/get', { orderId: OID }], ['chat/list', { orderId: OID }]]) {
    it(`${route}: مرفوض من غير الجلسة ومسموح بيها`, async () => {
      const no = await as('adminX1', route, body);
      expect(no.status).toBe(403); expect(no.json.error).toBe('totp_required'); expect(no.text).not.toContain(PHONE);
      expect((await as('adminX1', route, body, true)).status).toBe(200);
    });
  }
  it('ملف مستخدم تاني: مرفوض من غير الجلسة ومسموح بيها، وصاحب الملف بيشوفه', async () => {
    expect((await getFile('adminX1')).status).toBe(403);
    expect((await getFile('adminX1', true)).status).toBe(200);
    expect((await getFile('cust0001')).status).toBe(200);
  });
  it('لسه يقدر يستخدم المنصة كعميل (طلباته هو بس)', async () => {
    const r = await as('adminX1', 'orders/list', { scope: 'mine' });
    expect(r.status).toBe(200); expect(r.json.orders).toEqual([]);
  });
});
describe('offers/accept و admin/dispute-refund', () => {
  it('سواق متأخر في سداد COD: قبول عرضه مرفوض', async () => {
    h.FS.put('settings/pricing', { v: JSON.stringify({ codEnabled: true, codBlockScope: 'all', dcEnabled: false }) });
    h.FS.put('cod/c1', { driver_id: 'drv00001', period: '7d-100', amount: 500, commission: 50, net: 450 });
    const O2 = 'ORDERBBBBBBBBBBBBBB2', OFFER = O2 + '_drv00001';
    h.FS.put('orders/' + O2, orderRow(O2, { status: 'open', driver_id: null }));
    h.FS.put('offers/' + OFFER, { order_id: O2, driver_id: 'drv00001', price: 90, status: 'pending' });
    const r = await h.call('cust0001', 'offers/accept', { offerId: OFFER });
    expect(r.status, JSON.stringify(r)).toBe(409); expect(r.error).toBe('driver_unavailable');
    expect(h.FS.get('orders/' + O2).status).toBe('open');
  });
  it('تأكيد الاسترجاع مرتين: التانية مرفوضة', async () => {
    const D = 'DISPUTEAAAAAAAAAAAA1';
    h.FS.put('disputes/' + D, { id: D, order_id: OID, status: 'resolved', customer_refund: 100 });
    const body = { id: D };
    expect((await as('adminX1', 'admin/dispute-refund', body, true)).status).toBe(200);
    expect((await as('adminX1', 'admin/dispute-refund', body, true)).status).toBe(409);
  });
});
