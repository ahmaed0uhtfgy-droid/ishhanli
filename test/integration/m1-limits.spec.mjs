// M1: القيود اللي بتعدّ ماتعتمدش على limit:100 بالمعرّف (عينة عشوائية) — ترقيم الصفحات + فلترة بالحالة جوه الاستعلام
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import * as F from '../../functions/_lib/firestore.js';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'القاهرة' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'الجيزة' };
let h;
beforeAll(async () => {
  h = await boot({}); h.user('admin1', { role: 'admin' }); h.user('mcust1', { role: 'customer', name: 'عميل' });
  h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: false, jobsRadiusKm: 0, samePickupMax: 0, vehiclePricing: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, { base: 0, perKm: 0, minPrice: 0, kmFee: 0 }])) }) });
});
afterAll(() => h.restore());
const pad = (n) => String(n).padStart(4, '0');

describe('F.queryAll (ترقيم بالمعرّف)', () => {
  it('250 مستند = 250 على 3 صفحات من غير تكرار ولا نقص، truncated=false', async () => {
    for (let i = 0; i < 250; i++) h.FS.put(`qa_test/d${pad(i)}`, { id: `d${pad(i)}`, grp: 'x' });
    for (let i = 0; i < 20; i++) h.FS.put(`qa_test/e${pad(i)}`, { id: `e${pad(i)}`, grp: 'y' });
    const r = await F.queryAll(h.env, 'qa_test', { eq: { grp: 'x' } });
    expect(r.rows.length).toBe(250); expect(r.truncated).toBe(false); expect(new Set(r.rows.map((x) => x._id)).size).toBe(250);
    expect(r.rows.every((x) => x.grp === 'x')).toBe(true);
  });
  it('الحد الأقصى: max=150 بيوقف ويبلّغ truncated=true', async () => {
    const r = await F.queryAll(h.env, 'qa_test', { eq: { grp: 'x' } }, { max: 150 }); expect(r.truncated).toBe(true); expect(r.rows.length).toBeGreaterThanOrEqual(150); expect(r.rows.length).toBeLessThan(250);
  });
  it('صفحة واحدة بس لو أقل من 100 (التكلفة العادية = استعلام واحد)', async () => {
    const q0 = h.FS.stats?.queries ?? 0; const r = await F.queryAll(h.env, 'qa_test', { eq: { grp: 'y' } });
    expect(r.rows.length).toBe(20); if (h.FS.stats) expect(h.FS.stats.queries - q0).toBe(1);
  });
  it('after مع order = رفض (المؤشر بالمعرّف بس)', async () => { await expect(F.query(h.env, 'qa_test', { order: ['id', 'asc'], after: 'd0001' })).rejects.toThrow(); });
});

describe('حد الطلبات المفتوحة (10) مع تاريخ طلبات كبير', () => {
  it('عميل عنده 150 طلب قديم مكتمل (معرّفاتهم الأولى) + 10 مفتوحة (معرّفاتهم الأخيرة): الطلب رقم 11 مرفوض 429', async () => {
    for (let i = 0; i < 150; i++) h.FS.put(`orders/a${pad(i)}`, { id: `a${pad(i)}`, customer_id: 'mcust1', status: 'completed', price: 100, created_at: Date.now() - 864e5 * 20, updated_at: Date.now() - 864e5 * 20 });
    for (let i = 0; i < 10; i++) h.FS.put(`orders/z${pad(i)}`, { id: `z${pad(i)}`, customer_id: 'mcust1', status: 'open', price: 100, created_at: Date.now() - 1000 * i, updated_at: Date.now() });
    const ref = (await h.call('mcust1', 'files/upload', { kind: 'cargo', data: JPEG })).ref;
    const r = await h.call('mcust1', 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [ref], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
    expect(r.status, JSON.stringify(r)).toBe(429); expect(r.error).toBe('too_many_open');
  });
  it('نفس العميل بـ9 مفتوحة بس = الطلب بيعدّي (مش بيترفض غلط)', async () => {
    h.FS.put('orders/z0000', { id: 'z0000', customer_id: 'mcust1', status: 'completed', price: 100, created_at: Date.now() - 864e5, updated_at: Date.now() });
    const ref = (await h.call('mcust1', 'files/upload', { kind: 'cargo', data: JPEG })).ref;
    const r = await h.call('mcust1', 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [ref], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
    expect(r.status, JSON.stringify(r)).toBe(200);
  });
});

describe('M2: طلبين متزامنين مايعدّوش حد الـ10', () => {
  it('عميل عنده 9 مفتوحة وبعت طلبين مع بعض: واحد بس بينجح والتاني مرفوض (429 أو order_busy)، ومجموع المفتوح = 10 (المحاكي بينفّذ بالتتابع فمش بيثبت التزامن الحقيقي؛ الشرط الفعلي على Firestore)', async () => {
    h.user('mcust2', { role: 'customer', name: 'عميل 2' });
    for (let i = 0; i < 9; i++) h.FS.put(`orders/y${pad(i)}`, { id: `y${pad(i)}`, customer_id: 'mcust2', status: 'open', price: 100, created_at: Date.now() - 1000 * i, updated_at: Date.now() });
    const mk = async () => ({ pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [(await h.call('mcust2', 'files/upload', { kind: 'cargo', data: JPEG })).ref], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
    const [b1, b2] = [await mk(), await mk()];
    const rs = await Promise.all([h.call('mcust2', 'orders/create', b1), h.call('mcust2', 'orders/create', b2)]);
    expect(rs.filter((r) => r.status === 200).length, JSON.stringify(rs)).toBe(1);
    expect(['too_many_open', 'order_busy']).toContain(rs.find((r) => r.status !== 200).error);
    expect(h.FS.list('orders').filter((o) => o.customer_id === 'mcust2' && o.status === 'open').length).toBe(10);
  });
});
