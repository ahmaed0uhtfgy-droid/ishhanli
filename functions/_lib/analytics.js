// لوحة البيانات: تجميع طلبات ومستخدمين لفترتين (الحالية والسابقة) — دالة صافية (من غير Firestore) عشان تتختبر.
export const SERIES_KEYS = ['orders', 'completed', 'cancelled', 'customers', 'drivers', 'companies', 'revenue', 'commission'];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const zero = () => Object.fromEntries(SERIES_KEYS.map((k) => [k, 0]));
const serviceOf = (o) => { try { const s = JSON.parse(o.data || '{}')?.service; return typeof s === 'string' && /^[\w-]{1,24}$/.test(s) ? s : 'other'; } catch { return 'other'; } };

/**
 * days/prevDays: مفاتيح الأيام (YYYY-MM-DD) للفترة الحالية والسابقة. dayOf(ms) = اليوم بتوقيت القاهرة.
 * الإيراد = مجموع سعر الطلبات المكتملة، والعمولة = مجموع عمولتها المحسوبة (القيمة الفاضية = 0) — الاتنين على يوم إنشاء الطلب مش يوم الإكمال.
 */
export function buildAnalytics({ orders = [], users = [], days, prevDays, dayOf }) {
  const rows = Object.fromEntries(days.map((d) => [d, { day: d, ...zero() }])), prevSet = new Set(prevDays), prev = zero();
  const breakdown = { status: {}, service: {} }, funnel = { created: 0, accepted: 0, completed: 0, cancelled: 0 }, n = { orders: 0, ordersPrev: 0, users: 0, usersPrev: 0 };
  for (const o of orders) {
    const d = dayOf(o.created_at), cur = rows[d], pv = prevSet.has(d), b = cur || (pv ? prev : null); if (!b) continue;
    b.orders++; if (o.status === 'completed') { b.completed++; b.revenue += num(o.price); b.commission += num(o.commission); } if (o.status === 'cancelled') b.cancelled++;
    if (!cur) { n.ordersPrev++; continue; }
    n.orders++; const st = String(o.status || 'unknown').slice(0, 30), sv = serviceOf(o);
    breakdown.status[st] = (breakdown.status[st] || 0) + 1; breakdown.service[sv] = (breakdown.service[sv] || 0) + 1;
    funnel.created++; if (o.driver_id) funnel.accepted++; if (o.status === 'completed') funnel.completed++; if (o.status === 'cancelled') funnel.cancelled++;
  }
  for (const u of users) {
    const d = dayOf(u.created_at), cur = rows[d], pv = prevSet.has(d), b = cur || (pv ? prev : null); if (!b) continue;
    const k = u.role === 'customer' ? 'customers' : u.role === 'driver' ? (u.account_type === 'company' ? 'companies' : 'drivers') : null;
    if (k) b[k]++; if (cur) n.users++; else n.usersPrev++;
  }
  const list = days.map((d) => rows[d]), cur = zero(); for (const r of list) for (const k of SERIES_KEYS) cur[k] += r[k];
  return { days: list, cur, prev, breakdown, funnel, n };
}
