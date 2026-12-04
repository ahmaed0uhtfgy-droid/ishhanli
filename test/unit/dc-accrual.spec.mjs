// عمولة السواق وقت القبول: التراجع في orderUpdate (إلغاء / خروج السواق) ودمج الزيادات المتطابقة في commit واحد.
import { describe, it, expect } from 'vitest';
import { orderUpdate } from '../../functions/_lib/db.js';
import * as F from '../../functions/_lib/firestore.js';

const base = { id: 'ORD1', status: 'paid', driverId: 'drv1', customerId: 'c1', _v: 1, _ut: 'T1' };
const incsOf = (ws, path) => ws.filter((w) => w.path === path && w.incs).map((w) => w.incs);

describe('orderUpdate: تراجع عمولة السواق (dc)', () => {
  it('إلغاء الطلب = يشيل dcAmount من dc_gross ويصفّر اللقطة', () => {
    const ws = orderUpdate({}, { ...base, dcAmount: 300 }, { status: 'cancelled' });
    expect(incsOf(ws, 'users/drv1')).toEqual([{ dc_gross: -300, dc_orders: -1 }]);
    const data = JSON.parse(ws[0].data.data);
    expect(data.dcAmount).toBe(0); expect(data.dcRefunded).toBe(300);
  });
  it('خروج السواق من الطلب (driverId = null) = يشيل', () => {
    const ws = orderUpdate({}, { ...base, dcAmount: 120 }, { status: 'open', driverId: null });
    expect(incsOf(ws, 'users/drv1')).toEqual([{ dc_gross: -120, dc_orders: -1 }]);
  });
  it('الإكمال أو أي تحديث عادي مابيشيلش', () => {
    for (const patch of [{ status: 'completed', dcAmount: 0 }, { status: 'heading_pickup' }, { status: 'resolved', resolution: 'refund' }]) {
      expect(incsOf(orderUpdate({}, { ...base, dcAmount: 300 }, patch), 'users/drv1')).toEqual([]);
    }
  });
  it('من غير dcAmount (طلب قديم / غير مباشر) = مفيش تراجع', () => {
    expect(incsOf(orderUpdate({}, { ...base }, { status: 'cancelled' }), 'users/drv1')).toEqual([]);
    expect(incsOf(orderUpdate({}, { ...base, dcAmount: 0 }, { status: 'cancelled' }), 'users/drv1')).toEqual([]);
  });
  it('الإلغاء مرتين مايشيلش مرتين (اللقطة اتصفّرت)', () => {
    const first = orderUpdate({}, { ...base, dcAmount: 300 }, { status: 'cancelled' });
    const after = { ...base, status: 'cancelled', ...JSON.parse(first[0].data.data), _v: 2 };
    expect(incsOf(orderUpdate({}, after, { status: 'cancelled' }), 'users/drv1')).toEqual([]);
  });
  it('شركة: رسوم cf + عمولة dc على نفس مستند السواق بيتدمجوا في كتابة واحدة', () => {
    const ws = F.mergeIncs(orderUpdate({}, { ...base, dcAmount: 100, cfAmount: 100, cfNo: 2 }, { status: 'cancelled' }));
    const mine = ws.filter((w) => w.path === 'users/drv1');
    expect(mine).toHaveLength(1);
    expect(mine[0].incs).toEqual({ cf_total: -100, dc_gross: -100, dc_orders: -1 });
  });
});

describe('mergeIncs', () => {
  it('بيدمج الزيادات المتطابقة المسار من غير شروط', () => {
    const out = F.mergeIncs([F.inc('users/a', { x: 1 }), F.inc('users/a', { x: 2, y: 5 }), F.inc('users/b', { x: 1 })]);
    expect(out).toHaveLength(2); expect(out[0].incs).toEqual({ x: 3, y: 5 });
  });
  it('مابيلمسش الكتابات اللي عليها شرط (updateTime) ولا الـpatch ولا البيانات', () => {
    const slot = F.patch('users/a', { last_accept_at: 1 }, 'T9');
    const withData = F.inc('users/a', { n: 1 }, { uid: 'a' });
    const out = F.mergeIncs([F.inc('users/a', { x: 1 }), slot, withData, F.del('orders/z')]);
    expect(out).toHaveLength(4);
    expect(out[1]).toBe(slot);
  });
  it('مابيعدّلش الكتابات الأصلية (من غير آثار جانبية)', () => {
    const a = F.inc('users/a', { x: 1 }), b = F.inc('users/a', { x: 2 });
    F.mergeIncs([a, b]); expect(a.incs).toEqual({ x: 1 }); expect(b.incs).toEqual({ x: 2 });
  });
});
