// التفعيل الفوري للسواق: تفعيل بعد رفع المطلوب، قيود قبل المراجعة، الإيقاف، وإلغاء الطلب باسترداد كامل.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString('base64');
const KIND = { idFront: ['idRef', 'id'], idBack: ['idBackRef', 'idBack'], license: ['licenseRef', 'license'], vehiclePhoto: ['vehiclePhotoRef', 'vehiclePhoto'], selfie: ['selfieRef', 'selfie'] };
const BASE = ['idFront', 'idBack', 'license', 'vehiclePhoto'];
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'وسط البلد' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'الجيزة' };
let h, n = 0;
const up = async (uid, kind) => (await h.call(uid, 'files/upload', { kind, data: JPEG })).ref;
const settings = (o) => h.FS.put('settings/pricing', { v: JSON.stringify(o) });
const row = (uid) => h.FS.get(`users/${uid}`);
async function reg(kinds = BASE) {
  n += 1; const uid = `inst${n}`;
  const b = { role: 'driver', name: 'سواق فوري', phone: `0103${String(3000000 + n).slice(-7)}`, nationalId: `2900101${String(3000000 + n).slice(-7)}`, vehicleType: 'pickup' };
  for (const k of kinds) b[KIND[k][0]] = await up(uid, KIND[k][1]);
  return { uid, res: await h.call(uid, 'register', b) };
}
let cn = 0;
async function order() { // عميل جديد لكل طلب (فيه حد لنفس نقطة الاستلام لكل عميل)
  const cust = `icust${++cn}`; h.user(cust, { role: 'customer' });
  const cargo = await up(cust, 'cargo');
  const o = await h.call(cust, 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [cargo], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
  expect(o.status, JSON.stringify(o)).toBe(200);
  return o.id;
}
const accept = (uid, orderId) => h.call(uid, 'orders/accept', { orderId, agree: true });
const dec = (uid, doc, action, extra = {}) => h.call('admin1', 'admin/driver-doc', { uid, doc, action, ...extra });
const setStatus = (uid, status, extra = {}) => h.call('admin1', 'admin/user', { uid, status, ...extra });

beforeAll(async () => { h = await boot({}); h.user('admin1', { role: 'admin' }); h.user('cust1', { role: 'customer' }); });
afterAll(() => h.restore());
beforeEach(() => settings({ instantDriverActivation: true }));

describe('التسجيل', () => {
  it('الوضع العادي (الافتراضي): السواق pending من غير unreviewed', async () => {
    settings({}); const { uid, res } = await reg();
    expect(res.status).toBe(200); expect(row(uid).status).toBe('pending'); expect(row(uid).unreviewed).toBeFalsy();
  });
  it('الفوري: active + unreviewed ومن غير شارة verified', async () => {
    const { uid } = await reg();
    expect(row(uid).status).toBe('active'); expect(row(uid).unreviewed).toBe(true);
    const list = await h.call('admin1', 'admin/users', { kind: 'driver' });
    expect(list.users.find((u) => u.uid === uid).trust.badges).not.toContain('verified');
  });
  it('مستند مطلوب ناقص = رفض التسجيل', async () => {
    const { res } = await reg(['idFront', 'idBack']);
    expect(res.status).toBe(400); expect(res.error).toBe('missing_docs');
  });
});

describe('قيود ما قبل المراجعة', () => {
  it('طلب واحد بس حتى لو الإعداد 5، وبعد المراجعة يقدر يقبل تاني', async () => {
    settings({ instantDriverActivation: true, maxActiveJobs: 5 });
    const { uid } = await reg();
    expect((await accept(uid, await order())).status).toBe(200);
    const second = await order();
    expect((await accept(uid, second)).error).toBe('driver_busy');
    for (const d of BASE) expect((await dec(uid, d, 'approve')).status).toBe(200);
    expect(row(uid).unreviewed).toBe(false);
    expect((await accept(uid, second)).status).toBe(200);
  });
  it('السحب مرفوض', async () => {
    const { uid } = await reg();
    h.FS.put(`wallets/${uid}`, { uid, balance: 500, total_earned: 500 });
    const r = await h.call(uid, 'withdrawals/create', { amount: 200, method: 'instapay', account: '01000000000' });
    expect(r.error).toBe('review_pending'); expect(h.FS.get(`wallets/${uid}`).balance).toBe(500);
  });
});

describe('الإيقاف وإعادة الرفع', () => {
  it('رفض مطلوب يوقفه، وإعادة الرفع ما تفعّلوش، والأدمن هو اللي يفعّل', async () => {
    const { uid } = await reg();
    const r = await dec(uid, 'license', 'reject', { reason: 'الصورة مش واضحة' });
    expect(r.paused).toBe(true); expect(row(uid).status).toBe('pending');
    expect((await accept(uid, await order())).status).toBe(403);
    expect((await h.call(uid, 'driver/doc-upload', { doc: 'license', ref: await up(uid, 'license') })).status).toBe(200);
    expect(row(uid).status).toBe('pending');
    expect((await setStatus(uid, 'active')).error).toBe('docs_not_approved');
    for (const d of BASE) await dec(uid, d, 'approve');
    expect((await setStatus(uid, 'active')).status).toBe(200);
    expect(row(uid).unreviewed).toBe(false);
  });
  it('رفض مستند اختياري ما يوقفوش', async () => {
    const { uid } = await reg([...BASE, 'selfie']);
    const r = await dec(uid, 'selfie', 'reject', { reason: 'مش واضحة' });
    expect(r.paused).toBeFalsy(); expect(row(uid).status).toBe('active');
  });
  it('سواق متراجع قبل كده: رفض مستند ما بيوقفوش (السلوك القديم)', async () => {
    const { uid } = await reg();
    for (const d of BASE) await dec(uid, d, 'approve');
    expect((await dec(uid, 'license', 'reject', { reason: 'انتهت' })).paused).toBeFalsy();
    expect(row(uid).status).toBe('active');
  });
});

describe('admin/order-cancel', () => {
  const stopWithOrder = async (patch = {}) => {
    const { uid } = await reg(); const id = await order();
    expect((await accept(uid, id)).status).toBe(200);
    if (Object.keys(patch).length) h.FS.put(`orders/${id}`, { ...h.FS.get(`orders/${id}`), ...patch });
    return { uid, id };
  };
  const cancel = (id, who = 'admin1') => h.call(who, 'admin/order-cancel', { orderId: id, note: 'السواق اتوقف' });

  it('ممنوع على غير الأدمن، وممنوع والسواق لسه متفعّل', async () => {
    const { uid, id } = await stopWithOrder();
    expect((await cancel(id, 'cust1')).status).toBe(403);
    expect((await cancel(id, uid)).status).toBe(403);
    expect((await cancel(id)).error).toBe('driver_still_active');
  });
  it('مدفوع: استرداد كامل مرة واحدة ومن غير إلغاء محسوب', async () => {
    const { uid, id } = await stopWithOrder({ status: 'paid', escrow_status: 'held' });
    await setStatus(uid, 'pending');
    const list = await h.call('admin1', 'admin/driver-orders', { uid });
    expect(list.orders).toHaveLength(1); expect(list.orders[0].canCancel).toBe(true);
    const price = list.orders[0].amount;
    const r = await cancel(id);
    expect(r.status, JSON.stringify(r)).toBe(200); expect(r.refund).toBe(true);
    expect(h.FS.get(`orders/${id}`).status).toBe('cancelled');
    expect(h.FS.get(`refunds/${id}`).amount).toBe(price);
    expect(row(h.FS.get(`refunds/${id}`).customer_id).cancel_count || 0).toBe(0); expect(row(uid).cancel_count || 0).toBe(0);
    expect((await cancel(id)).status).toBe(409);
  });
  it('بعد استلام الشحنة: مفيش إلغاء', async () => {
    const { uid, id } = await stopWithOrder({ status: 'picked_up' });
    await setStatus(uid, 'pending');
    expect((await cancel(id)).status).toBe(409);
  });
});

describe('شركة شحن لسه ما اتراجعتش', () => {
  it('طلب واحد بس، ورسوم الشركات بتتسجّل صح مع قيد الطلب الواحد', async () => {
    settings({ instantDriverActivation: true, cfEnabled: true, cfType: 'fixed', cfValue: 10, cfLimit: 1000 });
    const uid = 'instco1';
    const r = await h.call(uid, 'register', { role: 'driver', accountType: 'company', companyName: 'شركة تجربة', fleetSize: 3, name: 'مسؤول', phone: '01044445555', nationalId: '29001014444555', vehicleType: 'pickup', idRef: await up(uid, 'id') });
    expect(r.status, JSON.stringify(r)).toBe(200); expect(row(uid).unreviewed).toBe(true);
    const id = await order();
    expect((await accept(uid, id)).status).toBe(200);
    expect(row(uid).cf_total).toBe(h.FS.get(`orders/${id}`) ? JSON.parse(h.FS.get(`orders/${id}`).data).cfAmount : -1);
    expect(row(uid).cf_total).toBeGreaterThan(0);
    expect((await accept(uid, await order())).error).toBe('driver_busy');
  });
});
