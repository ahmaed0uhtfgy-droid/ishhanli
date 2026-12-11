// M9: الطلبات المرفوضة (401/403/429) بتتعدّ في metrics/{day} من غير كتابة لكل طلب
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { flushMetrics } from '../../functions/_lib/metrics.js';
let h;
beforeAll(async () => { h = await boot({ METRICS_DISABLED: '0', METRICS_FLUSH_OPS: '1' }); h.user('admin1', { role: 'admin' }); h.user('cust1', { role: 'customer' }); });
afterAll(() => h.restore());
const day = () => new Date().toISOString().slice(0, 10);
describe('عدّاد المرفوض', () => {
  it('403 (عميل على مسار أدمن) و401 (من غير توكن) بيتعدّوا ويظهروا في admin/metrics', async () => {
    for (let i = 0; i < 3; i++) expect((await h.call('cust1', 'admin/export', {})).status).toBe(403);
    expect((await h.raw('sync', {})).status).toBe(401);
    await flushMetrics(h.env, true);
    const row = h.FS.get(`metrics/${day()}`); expect(row.d403).toBeGreaterThanOrEqual(3); expect(row.d401).toBeGreaterThanOrEqual(1);
    const m = await h.call('admin1', 'admin/metrics', {}); const d = m.days.find((x) => x.day === day());
    expect(d.d403).toBeGreaterThanOrEqual(3); expect(d.d401).toBeGreaterThanOrEqual(1); expect(d.d429).toBe(0);
  });
  it('الطلبات الناجحة ما بتتعدّش كمرفوضة', async () => {
    const before = h.FS.get(`metrics/${day()}`); const b3 = before.d403 || 0;
    expect((await h.call('admin1', 'admin/metrics', {})).status).toBe(200); await flushMetrics(h.env, true);
    expect(h.FS.get(`metrics/${day()}`).d403 || 0).toBe(b3);
  });
});
