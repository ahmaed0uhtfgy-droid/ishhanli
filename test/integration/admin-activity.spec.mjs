// لوحة الأدمن: نشاط يوم معيّن، الرسم البياني بالأيام، البحث عن طلب، وفلتر التاريخ من السيرفر.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { cairoDayOf } from '../../functions/_lib/day.js';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'القاهرة' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'الجيزة' };
let h; const orders = [];
const today = () => cairoDayOf(Date.now()), shift = (d) => cairoDayOf(Date.now() + d * 864e5);
beforeAll(async () => {
  h = await boot({});
  h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: false, jobsRadiusKm: 0, samePickupMax: 0, vehiclePricing: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, { base: 0, perKm: 0, minPrice: 0, kmFee: 0 }])) }) });
  h.user('admin1', { role: 'admin' }); h.user('ac1', { role: 'customer', name: 'عميل أول', phone: '01000005001' }); h.user('ac2', { role: 'customer', name: 'عميل تاني', phone: '01000005002' }); h.user('ad1', { role: 'driver', name: 'سواق', phone: '01000005003', vehicle_type: 'pickup' });
  for (const [cu, n] of [['ac1', 2], ['ac2', 1]]) for (let i = 0; i < n; i++) {
    const ref = (await h.call(cu, 'files/upload', { kind: 'cargo', data: JPEG })).ref;
    const o = await h.call(cu, 'orders/create', { pickup: { ...CAIRO, lat: CAIRO.lat + i * 0.2 }, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', photos: [ref], scheduledAt: new Date(Date.now() + 3600e3).toISOString() });
    expect(o.status).toBe(200); orders.push({ id: o.id, cu });
  }
});
afterAll(() => h.restore());

describe('الصلاحيات والمدخلات', () => {
  it('غير الأدمن مرفوض في الثلاثة', async () => { for (const r of ['admin/day', 'admin/chart', 'admin/find']) expect((await h.call('ac1', r, { date: today(), q: '01000005001' })).status).toBe(403); });
  it('تاريخ غلط 400، وبحث قصير 400', async () => { expect((await h.call('admin1', 'admin/day', { date: '2026-02-30' })).status).toBe(400); expect((await h.call('admin1', 'admin/find', { q: 'ab' })).status).toBe(400); });
});

describe('admin/day', () => {
  it('النهارده: الطلبات والعملاء الجداد والخط الزمني', async () => {
    const r = await h.call('admin1', 'admin/day', { date: today() }); expect(r.status).toBe(200);
    expect(r.totals.orders).toBe(3); expect(r.totals.byStatus.open).toBe(3); expect(r.orders.map((o) => o.customerName).sort()).toEqual(['عميل أول', 'عميل أول', 'عميل تاني']);
    expect(r.orders[0].customerPhone).toBeTruthy(); expect(r.orders[0].pickup).toBe('القاهرة'); expect(r.totals.newCustomers).toBe(2); expect(r.totals.newDrivers).toBe(1);
    expect(r.events.some((e) => e.type === 'order')).toBe(true); expect(r.events.filter((e) => e.type === 'user').length).toBe(4); // الأدمن + 2 عملاء + سواق
    expect(r.events.every((e, i, a) => i === 0 || a[i - 1].at <= e.at)).toBe(true);
  });
  it('امبارح وبكرة: فاضيين', async () => { for (const d of [shift(-1), shift(1)]) { const r = await h.call('admin1', 'admin/day', { date: d }); expect(r.totals.orders).toBe(0); expect(r.orders).toEqual([]); } });
});

describe('admin/chart', () => {
  it('30 يوم، النهارده فيه الطلبات، والتخزين المؤقت والتحديث', async () => {
    const r = await h.call('admin1', 'admin/chart', {}); expect(r.status).toBe(200); expect(r.days.length).toBe(30); expect(r.cached).toBe(false);
    const last = r.days[29]; expect(last.day).toBe(today()); expect(last.orders).toBe(3); expect(last.customers).toBe(2); expect(last.drivers).toBe(1); expect(r.days[28].orders).toBe(0);
    expect((await h.call('admin1', 'admin/chart', {})).cached).toBe(true);
    expect((await h.call('admin1', 'admin/chart', { refresh: true })).cached).toBe(false);
    expect((await h.call('admin1', 'admin/chart', { days: 7 })).days.length).toBe(7);
  });
});

describe('admin/find و orders/list بتاريخ', () => {
  it('رقم الطلب كامل، وأول 6 حروف، وموبايل العميل', async () => {
    const o = orders[0];
    expect((await h.call('admin1', 'admin/find', { q: o.id })).orders.map((x) => x.id)).toEqual([o.id]);
    expect((await h.call('admin1', 'admin/find', { q: '#' + o.id.slice(0, 6) })).orders.some((x) => x.id === o.id)).toBe(true);
    const ph = await h.call('admin1', 'admin/find', { q: '01000005001' }); expect(ph.users.length).toBe(1); expect(ph.orders.length).toBe(2); expect(ph.orders.every((x) => x.customerName === 'عميل أول')).toBe(true);
    expect((await h.call('admin1', 'admin/find', { q: 'zzzzzzzzzzzzzzzzzzzz' })).orders).toEqual([]);
  });
  it('orders/list من/إلى: النهارده بيطلع التلاتة، وبكرة ولا واحد', async () => {
    expect((await h.call('admin1', 'orders/list', { from: today(), to: today() })).orders.length).toBe(3);
    expect((await h.call('admin1', 'orders/list', { from: shift(1), to: shift(1) })).orders.length).toBe(0);
    expect((await h.call('admin1', 'orders/list', { from: today(), to: today(), status: 'completed' })).orders.length).toBe(0);
  });
});
