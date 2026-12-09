// رسم لوحة البيانات (SVG): مفاتيح متعددة + محورين
import { describe, it, expect } from 'vitest';
import { chartSvgStr } from '../../public/js/analytics-chart.js';
const chartSvg = (d, s) => chartSvgStr(d, s, (k) => k, 'x'); const loadErr = null;
const days = Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, orders: i, completed: i / 2, cancelled: 0, customers: 3, drivers: 1, companies: 0, revenue: i * 1000, commission: i * 100 }));
describe('chartSvg', () => {
  const svg = (sel) => chartSvg(days, sel);
  it('بيرسم كل مفتاح مختار: خط = polyline، أعمدة = rect', () => {
    const s = svg([{ key: 'orders', type: 'bar' }, { key: 'customers', type: 'line' }, { key: 'drivers', type: 'line' }]);
    expect((s.match(/<polyline/g) || []).length).toBe(2); expect((s.match(/<rect /g) || []).length).toBe(10);
  });
  it('الفلوس على محور تاني: أرقام المحور الأيمن (x=660) بتظهر بس لو مفتاح فلوس متفعّل، والأقصى 9000 = 9.0k', () => {
    expect(svg([{ key: 'orders', type: 'line' }])).not.toContain('x="660"');
    const m = svg([{ key: 'orders', type: 'line' }, { key: 'revenue', type: 'line' }]); expect(m).toContain('x="660"'); expect(m).toContain('9.0k');
  });
  it('مفتاح واحد ويوم واحد ما بيكسرش', () => { expect(() => chartSvg([days[0]], [{ key: 'orders', type: 'line' }])).not.toThrow(); });
});
