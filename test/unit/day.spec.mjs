// يوم القاهرة: بداية/نهاية اليوم بدقة (شتا وصيف) وتحقق التاريخ
import { describe, it, expect } from 'vitest';
import { cairoDayRange, cairoDayOf, isDay } from '../../functions/_lib/day.js';
describe('day.js', () => {
  it('شتا (UTC+2): 2026-12-02 يبدأ 2026-12-01T22:00Z وطوله 24 ساعة', () => { const r = cairoDayRange('2026-12-02'); expect(new Date(r.start).toISOString()).toBe('2026-12-01T22:00:00.000Z'); expect(r.end - r.start).toBe(864e5); });
  it('كل يوم: أول لحظة جوّاه وآخر لحظة جوّاه، وقبله وبعده برّه (بما فيهم أيام تغيير التوقيت الصيفي)', () => {
    for (const d of ['2026-01-15', '2026-04-23', '2026-04-24', '2026-04-25', '2026-07-15', '2026-10-29', '2026-10-30', '2026-10-31', '2026-12-31']) {
      const { start, end } = cairoDayRange(d);
      expect(cairoDayOf(start)).toBe(d); expect(cairoDayOf(start - 1)).not.toBe(d); expect(cairoDayOf(end - 1)).toBe(d); expect(cairoDayOf(end)).not.toBe(d);
    }
  });
  it('isDay بيرفض التواريخ الغلط', () => { for (const x of ['2026-13-01', '2026-02-30', 'abc', '2026-1-1', '', null, undefined, 20261201]) expect(isDay(x)).toBe(false); expect(isDay('2026-12-02')).toBe(true); });
});
