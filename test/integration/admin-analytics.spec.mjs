// لوحة البيانات: admin/analytics (مفاتيح متعددة + مقارنة بالفترة السابقة + توزيع + مسار تحويل) + التجميع الصافي
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { buildAnalytics, SERIES_KEYS } from '../../functions/_lib/analytics.js';
import { cairoDayOf } from '../../functions/_lib/day.js';

const DAY = 864e5, ago = (d) => Date.now() - d * DAY;
describe('buildAnalytics (صافية)', () => {
  const days = ['2026-12-08', '2026-12-09'], prevDays = ['2026-12-06', '2026-12-07'], dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const at = (d) => Date.parse(`${d}T12:00:00Z`);
  const run = (o, u) => buildAnalytics({ orders: o, users: u, days, prevDays, dayOf });
  it('بيعدّ الطلبات والمكتمل والملغي والإيراد والعمولة بيوم الإنشاء، والعمولة الفاضية = 0', () => {
    const r = run([{ created_at: at('2026-12-09'), status: 'completed', price: 100, commission: 12, driver_id: 'd' }, { created_at: at('2026-12-09'), status: 'completed', price: 50, commission: null, driver_id: 'd' }, { created_at: at('2026-12-08'), status: 'cancelled', price: 70 }, { created_at: at('2026-12-08'), status: 'open', price: 30 }], []);
    expect(r.days[1]).toMatchObject({ day: '2026-12-09', orders: 2, completed: 2, revenue: 150, commission: 12, cancelled: 0 });
    expect(r.days[0]).toMatchObject({ orders: 2, completed: 0, cancelled: 1, revenue: 0 });
    expect(r.cur).toMatchObject({ orders: 4, completed: 2, cancelled: 1, revenue: 150, commission: 12 });
    expect(r.n.orders).toBe(4); expect(r.funnel).toEqual({ created: 4, accepted: 2, completed: 2, cancelled: 1 });
    expect(r.breakdown.status).toEqual({ completed: 2, cancelled: 1, open: 1 });
  });
  it('الفترة السابقة بتتجمّع للمقارنة بس (مش داخلة في التوزيع ولا المسار)، وخارج الفترتين بيتتجاهل', () => {
    const r = run([{ created_at: at('2026-12-06'), status: 'completed', price: 10, commission: 1 }, { created_at: at('2026-12-07'), status: 'open' }, { created_at: at('2026-12-01'), status: 'open' }, { created_at: at('2026-12-09'), status: 'open' }], []);
    expect(r.prev).toMatchObject({ orders: 2, completed: 1, revenue: 10 }); expect(r.cur.orders).toBe(1); expect(r.n).toMatchObject({ orders: 1, ordersPrev: 2 }); expect(r.funnel.created).toBe(1);
  });
  it('المستخدمين: عميل/سواق فرد/شركة، والأدمن مش بيتعدّ', () => {
    const r = run([], [{ created_at: at('2026-12-09'), role: 'customer' }, { created_at: at('2026-12-09'), role: 'driver' }, { created_at: at('2026-12-09'), role: 'driver', account_type: 'company' }, { created_at: at('2026-12-09'), role: 'admin' }, { created_at: at('2026-12-07'), role: 'customer' }]);
    expect(r.cur).toMatchObject({ customers: 1, drivers: 1, companies: 1 }); expect(r.prev.customers).toBe(1); expect(r.n).toMatchObject({ users: 4, usersPrev: 1 });
  });
  it('مفاتيح التحليل 8 ومدخلات فاسدة ما بتكسرش', () => {
    expect(SERIES_KEYS.length).toBe(8);
    const r = run([{ created_at: at('2026-12-09'), status: 'completed', price: 'abc', commission: NaN, data: '{bad' }, { created_at: at('2026-12-09'), data: JSON.stringify({ service: 'x'.repeat(50) }) }], []);
    expect(r.cur.revenue).toBe(0); expect(r.breakdown.service).toEqual({ other: 2 });
  });
});

describe('admin/analytics', () => {
  let h; const today = () => cairoDayOf(Date.now());
  beforeAll(async () => {
    h = await boot({}); h.user('admin1', { role: 'admin' }); h.user('cu1', { role: 'customer' });
    const o = (id, d, st, price, extra = {}) => h.FS.put(`orders/${id}`, { id, customer_id: 'cu1', driver_id: st === 'open' ? null : 'dr1', status: st, price, commission: st === 'completed' ? Math.round(price * 0.1) : null, created_at: ago(d), updated_at: ago(d), data: JSON.stringify({ service: 'cargo' }), ...extra });
    o('a1', 0, 'completed', 200); o('a2', 0, 'open', 80); o('a3', 1, 'cancelled', 60); o('b1', 35, 'completed', 100); o('b2', 40, 'completed', 100); o('old', 400, 'completed', 999);
  });
  afterAll(() => h.restore());
  it('غير الأدمن 403', async () => { expect((await h.call('cu1', 'admin/analytics', {})).status).toBe(403); });
  it('30 يوم: أيام صح، إجماليات، فترة سابقة، مسار، n مقاس', async () => {
    const r = await h.call('admin1', 'admin/analytics', { days: 30 }); expect(r.status).toBe(200);
    expect(r.days.length).toBe(30); expect(r.days[29].day).toBe(today()); expect(r.cached).toBe(false);
    expect(r.cur).toMatchObject({ orders: 3, completed: 1, cancelled: 1, revenue: 200, commission: 20 });
    expect(r.prev).toMatchObject({ orders: 2, completed: 2, revenue: 200 }); // 35 و40 يوم = الفترة السابقة؛ الـ400 يوم خارج الفترتين
    expect(r.funnel).toEqual({ created: 3, accepted: 2, completed: 1, cancelled: 1 }); expect(r.breakdown.service).toEqual({ cargo: 3 }); expect(r.n.orders).toBe(3); expect(r.truncated).toBe(false);
  });
  it('كاش 30 دقيقة، والتحديث الإجباري مرفوض الأول (أقل من دقيقتين) بيرجّع الكاش', async () => {
    expect((await h.call('admin1', 'admin/analytics', { days: 30 })).cached).toBe(true);
    expect((await h.call('admin1', 'admin/analytics', { days: 30, refresh: true })).cached).toBe(true);
  });
  it('7 و90 يوم، وقيمة فاسدة = 30', async () => {
    expect((await h.call('admin1', 'admin/analytics', { days: 7 })).days.length).toBe(7); expect((await h.call('admin1', 'admin/analytics', { days: 90 })).days.length).toBe(90);
    for (const d of [5, 'x', null, -1, 1e9, {}]) expect((await h.call('admin1', 'admin/analytics', { days: d })).days.length, String(d)).toBe(30);
  });
});
