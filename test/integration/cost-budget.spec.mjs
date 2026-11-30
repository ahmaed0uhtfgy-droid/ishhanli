// ميزانية القراءات للاستدعاءات المتكررة (Polling): بنقيس عدد قراءات مستندات Firestore الفعلية على Firestore وهمي (العدد دقيق، مفيش تأخير شبكة).
// لو حد زوّد تكلفة استدعاء متكرر الاختبار ده بيفشل. أرقام «قبل» اتقاست قبل التحسين (inbox/list = 61 قراءة، orders/list سواق 50 طلب مفتوح = 54).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

let h, inner, ops;
const reset = () => { ops = { gets: 0, docs: 0, aggs: 0 }; };
const reads = () => ops.gets + ops.docs + ops.aggs;
const now = Date.now();
const order = (id, o) => h.FS.put(`orders/${id}`, { id, status: 'open', escrow_status: 'none', price: 100, scheduled_at: now + 36e5, created_at: now, updated_at: now, version: 1, data: JSON.stringify({ pickup: { lat: 30.04, lng: 31.23, address: 'a' }, dropoff: { lat: 30.01, lng: 31.2, address: 'b' } }), ...o });
const bump = (id, patch = {}) => { const cur = h.FS.get(`orders/${id}`); h.FS.put(`orders/${id}`, { ...cur, ...patch, version: (cur.version || 0) + 1, updated_at: Date.now() }); };
const NEAR = { lat: 30.04, lng: 31.23 };
const measure = async (who, route, body = {}) => { reset(); const r = await h.call(who, route, body); return { r, n: reads() }; };

beforeAll(async () => {
  h = await boot({ STAMP_TTL_MS: '4000', SETTINGS_TTL_MS: '15000' });
  h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: false, jobsRadiusKm: 20 }) }); // نطاق 20 كم (السواق لازم يبعت موقعه)
  h.user('cust1', { role: 'customer' }); h.user('cust2', { role: 'customer' }); h.user('drv1', { role: 'driver' });
  for (let i = 0; i < 60; i++) h.FS.put(`inbox/n${i}`, { uid: 'cust1', type: 'order_accepted', vars: '{}', url: '/', at: Date.now() - i * 1000, read: i > 3 });
  for (let i = 0; i < 20; i++) order(`mine${String(i).padStart(4, '0')}`, { customer_id: 'cust1', status: 'completed' });
  for (let i = 0; i < 50; i++) order(`open${String(i).padStart(4, '0')}`, { customer_id: 'someone' });
  inner = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url), res = await inner(url, init);
    if (u.startsWith('https://firestore.googleapis.com/') && !u.includes(':commit')) {
      if (u.includes(':runAggregationQuery')) ops.aggs++;
      else if (u.includes(':runQuery')) { const j = await res.clone().json().catch(() => []); ops.docs += (Array.isArray(j) ? j : []).filter((x) => x.document).length; }
      else if (u.includes(':batchGet')) { const j = await res.clone().json().catch(() => []); ops.gets += (Array.isArray(j) ? j : []).length; }
      else ops.gets++;
    }
    return res;
  };
  reset();
});
afterAll(() => { globalThis.fetch = inner; h.restore(); });

describe('inbox/count: استطلاع الجرس الرخيص', () => {
  it('بيرجّع العدّادين الصح بقراءتين بس (مش 61)', async () => {
    await h.call('cust1', 'inbox/count');
    const { r, n } = await measure('cust1', 'inbox/count');
    expect(r).toMatchObject({ status: 200, unread: 4, total: 60 });
    expect(n).toBeLessThanOrEqual(2);
  });
  it('إشعار جديد = unread/total بيتغيّروا، وقراءة إشعارات = unread بيقل', async () => {
    h.FS.put('inbox/new1', { uid: 'cust1', type: 'order_accepted', vars: '{}', url: '/', at: Date.now(), read: false });
    expect(await h.call('cust1', 'inbox/count')).toMatchObject({ unread: 5, total: 61 });
    await h.call('cust1', 'inbox/read', {});
    expect(await h.call('cust1', 'inbox/count')).toMatchObject({ unread: 0, total: 61 });
  });
  it('معزول: مستخدم تاني ما بيشوفش إشعارات غيره', async () => {
    expect(await h.call('cust2', 'inbox/count')).toMatchObject({ status: 200, unread: 0, total: 0 });
  });
  it('inbox/list بيرجّع total (≤ 60) وبينضّف الزيادة', async () => {
    const r = await h.call('cust1', 'inbox/list');
    expect(r.total).toBe(60); expect(r.items.length).toBeLessThanOrEqual(40);
    expect(await h.call('cust1', 'inbox/count')).toMatchObject({ total: 60 }); // الزيادة اتمسحت
  });
});

describe('orders/list: ETag (عميل)', () => {
  it('أول طلب بيرجّع القايمة كاملة + etag', async () => {
    await h.call('cust2', 'orders/list'); // تسخين كاش الإعدادات (أول قراءة للإعدادات مش من تكلفة الاستدعاء)
    const { r, n } = await measure('cust1', 'orders/list');
    expect(r.status).toBe(200); expect(r.orders).toHaveLength(20); expect(typeof r.etag).toBe('string');
    expect(ops.aggs).toBe(0); expect(n).toBeLessThanOrEqual(22); // أول فتح (من غير etag) ما بيكلّفش حاجة زيادة: العدّاد بيتحسب من الصفوف اللي اتقرت
  });
  it('نفس الـetag = notModified بقراءات قليلة (≤ 4 بدل 21)', async () => {
    const first = await h.call('cust1', 'orders/list');
    const { r, n } = await measure('cust1', 'orders/list', { etag: first.etag });
    expect(r).toMatchObject({ status: 200, notModified: true }); expect(r.orders).toBeUndefined();
    expect(n).toBeLessThanOrEqual(4);
  });
  it('أي تعديل على طلب (version) = القايمة كاملة بـetag جديد', async () => {
    const first = await h.call('cust1', 'orders/list');
    bump('mine0003', { status: 'cancelled' });
    const r = await h.call('cust1', 'orders/list', { etag: first.etag });
    expect(r.notModified).toBeUndefined(); expect(r.orders.find((o) => o.id === 'mine0003').status).toBe('cancelled'); expect(r.etag).not.toBe(first.etag);
  });
  it('طلب جديد / حذف = القايمة كاملة', async () => {
    const first = await h.call('cust1', 'orders/list');
    order('mine9999', { customer_id: 'cust1', status: 'completed' });
    const r = await h.call('cust1', 'orders/list', { etag: first.etag });
    expect(r.notModified).toBeUndefined(); expect(r.orders).toHaveLength(21);
  });
  it('عميل عنده طلب مفتوح بياخد القايمة كاملة دايماً (عدد العروض في collection تانية)', async () => {
    order('mineopen', { customer_id: 'cust1', status: 'open' });
    const a = await h.call('cust1', 'orders/list'), b = await h.call('cust1', 'orders/list', { etag: a.etag });
    expect(b.notModified).toBeUndefined(); expect(b.orders.some((o) => o.id === 'mineopen')).toBe(true);
    h.FS.del('orders/mineopen');
  });
  it('etag مزوّر/قديم ما بيعدّيش حاجة: بيرجّع القايمة كاملة', async () => {
    const r = await h.call('cust1', 'orders/list', { etag: '1.1.' });
    expect(r.notModified).toBeUndefined(); expect(r.orders.length).toBeGreaterThan(0);
  });
  it('etag عميل تاني ما بيفتحش بياناته: كل واحد قايمته', async () => {
    const a = await h.call('cust1', 'orders/list');
    const r = await h.call('cust2', 'orders/list', { etag: a.etag });
    expect(r.orders).toEqual([]);
  });
  it('الدور بيتفحص قبل الـetag (غير مسجّل = 401)', async () => {
    const r = await h.call(null, 'orders/list', { etag: 'x' }).catch((e) => ({ status: e.status || 401 }));
    expect([401, 403]).toContain(r.status);
  });
});

describe('orders/list: ETag (سواق)', () => {
  it('الطلبات المتاحة: etag مطابق = notModified بدل 54 قراءة', async () => {
    const first = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR });
    expect(first.orders.length).toBe(50);
    const { r, n } = await measure('drv1', 'orders/list', { scope: 'available', loc: NEAR, etag: first.etag });
    expect(r.notModified).toBe(true); expect(n).toBeLessThanOrEqual(4);
  });
  it('طلب جديد مفتوح أو واحد اتقبل = القايمة اتحدّثت', async () => {
    const first = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR });
    order('open9999', { customer_id: 'someone' });
    const a = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR, etag: first.etag });
    expect(a.notModified).toBeUndefined(); expect(a.orders).toHaveLength(51);
    bump('open0001', { status: 'paid', driver_id: 'drvX' });
    const b = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR, etag: a.etag });
    expect(b.notModified).toBeUndefined(); expect(b.orders).toHaveLength(50);
  });
  it('طلباتي (scope=mine): etag بيشتغل ومنفصل', async () => {
    const a = await h.call('drv1', 'orders/list', { scope: 'mine' });
    expect(typeof a.etag).toBe('string');
    expect((await h.call('drv1', 'orders/list', { scope: 'mine', etag: a.etag })).notModified).toBe(true);
    bump('open0002', { status: 'paid', driver_id: 'drv1' });
    const b = await h.call('drv1', 'orders/list', { scope: 'mine', etag: a.etag });
    expect(b.notModified).toBeUndefined(); expect(b.orders.map((o) => o.id)).toContain('open0002');
  });
  it('نطاق الطلبات: تحرّك السواق (موقع جديد) = القايمة تتجاب تاني حتى لو الطلبات ماتغيّرتش', async () => {
    const far = { lat: 31.2, lng: 29.9 };
    const a = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR });
    expect(a.orders.length).toBeGreaterThan(0);
    expect((await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR, etag: a.etag })).notModified).toBe(true);
    const b = await h.call('drv1', 'orders/list', { scope: 'available', loc: far, etag: a.etag });
    expect(b.notModified).toBeUndefined(); expect(b.orders).toEqual([]);
  });
  it('من غير موقع (النطاق شغّال): مفيش طلبات + needLocation (ماتعتبرش notModified على قايمة قديمة)', async () => {
    const a = await h.call('drv1', 'orders/list', { scope: 'available', loc: NEAR });
    const b = await h.call('drv1', 'orders/list', { scope: 'available', etag: a.etag });
    expect(b.notModified).toBeUndefined(); expect(b.needLocation).toBe(true);
  });
});
