// الأدمن: الإحصائيات والإعدادات والأمان والمدونة وربط المواقع
import { HttpError, newId } from '../core.js';
import { F, now, rateTake, hydrateOrder, orderOut, auditLog } from '../db.js';
import { randomBase32, otpauthURL, sealSecret, isSealed } from '../totp.js';
import { loadSettings, clearSettingsCache, sanitizeSettings } from '../logic.js';
import { notify, orderNo } from '../push.js';
import { isDay, cairoDayRange, cairoDayOf } from '../day.js';
import { buildAnalytics } from '../analytics.js';
import * as Blog from '../blog.js';
import { str, int, docId, byDesc, tfaToken, sha256hex, dayKey, need, tfaSessionDels, totpGate, totpUse, bg, partnerKeyNew, partnerLinkOut } from './helpers.js';

export default {

  // =====================  الأدمن  =====================
  // أرقام الشارات: تجميع count (بيتحسب قراءة واحدة لكل 1000 مستند) — بتتسحب كل ~30 ثانية
  async 'admin/badges'(c) {
    await need(c, ['admin']);
    const n = (col, status) => F.count(c.env, col, { eq: { status } });
    const pendingUsers = async () => (await Promise.all(['customer', 'driver'].map((role) => F.count(c.env, 'users', { eq: { status: 'pending', role } })))).reduce((a, b) => a + b, 0); // من غير حساب الأدمن نفسه
    const [payments, users, withdrawals, disputes, refunds, rep, sos] = await Promise.all([
      n('orders', 'payment_review'), pendingUsers(), n('withdrawals', 'pending'), n('disputes', 'open'), n('refunds', 'pending'), n('reports', 'open'), n('sos_events', 'open'),
    ]);
    return { badges: { payments, users, withdrawals, disputes, refunds, reports: rep + sos } };
  },

  // ---------- سجل عمليات الأدمن (أحدث 200 عملية) — للأمان والمساءلة ----------
  async 'admin/audit'(c) {
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'audit', { order: ['at', 'desc'], limit: 200 });
    const jp = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
    return { entries: rows.map((r) => ({ id: r.id, action: r.action, adminUid: r.admin_uid, adminName: r.admin_name, targetType: r.target_type, targetId: r.target_id, note: r.note, meta: jp(r.meta), at: r.at })) };
  },

  // ---------- المراقبة: استهلاك Firestore اليومي (تقديري) + الأخطاء الأخيرة ----------
  async 'admin/metrics'(c) {
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'metrics', { order: ['day', 'desc'], limit: 30 });
    const limit = Number(c.env.METRICS_READ_ALERT) > 0 ? Number(c.env.METRICS_READ_ALERT) : 40000;
    return {
      limit,
      days: rows.filter((r) => r.day).map((r) => ({ day: r.day, reads: Number(r.reads || 0), writes: Number(r.writes || 0), errors: Number(r.errors || 0), d401: Number(r.d401 || 0), d403: Number(r.d403 || 0), d429: Number(r.d429 || 0) })),
    };
  },

  async 'admin/errors'(c) {
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'errors', { order: ['at', 'desc'], limit: 100 });
    return {
      errors: rows.map((r) => ({ id: r.id, source: r.source, route: r.route, uid: r.uid, status: r.status, message: r.message, stack: r.stack, url: r.url, at: r.at })),
    };
  },

  // ---------- التحقق بخطوتين للأدمن (TOTP) ----------
  async 'admin/2fa/status'(c) {
    await need(c, ['admin'], { skip2fa: true });
    const u = await F.get(c.env, `users/${c.uid}`);
    const tk = tfaToken(c.request?.headers?.get('x-2fa'));
    const s = tk ? await F.get(c.env, `admin_2fa/${tk}`) : null;
    return { enabled: !!u?.totp_enabled, required: c.env.REQUIRE_ADMIN_2FA === '1', verified: !!(s && s.uid === c.uid && Number(s.exp || 0) > now()) };
  },
  async 'admin/2fa/setup'(c) {
    // لو الـ2FA مفعّل بالفعل لازم جلسة 2FA سارية قبل ما يتغيّر السر — وإلا أي حد معاه الباسورد بس يقدر يعطّل الحماية
    const u = await F.get(c.env, `users/${c.uid}`);
    await need(c, ['admin'], { skip2fa: !u?.totp_enabled });
    const secret = randomBase32(32);
    await F.run(c.env, [...(await tfaSessionDels(c.env, c.uid, true)), F.patch(`users/${c.uid}`, { totp_secret: await sealSecret(c.env, secret), totp_enabled: false, totp_last: 0, totp_setup_at: now(), updated_at: now() }, u?._ut)]);
    return { secret, otpauth: otpauthURL(secret, u?.email || c.uid) };
  },
  async 'admin/2fa/enable'(c) {
    const admin = await need(c, ['admin'], { skip2fa: true });
    const u = await F.get(c.env, `users/${c.uid}`);
    if (!u?.totp_secret) throw new HttpError(400, 'totp_no_setup');
    await totpGate(c);
    const k = await totpUse(c.env, u, c.body.code);
    await F.run(c.env, [
      F.patch(`users/${c.uid}`, { totp_enabled: true, totp_enabled_at: now(), totp_last: k, updated_at: now() }, u._ut),
      auditLog(admin, 'admin.2fa.enable', { targetType: 'user', targetId: c.uid }),
    ]);
    return { ok: true, enabled: true };
  },
  async 'admin/2fa/disable'(c) {
    const admin = await need(c, ['admin'], { skip2fa: true });
    const u = await F.get(c.env, `users/${c.uid}`);
    if (!u?.totp_enabled) throw new HttpError(400, 'totp_not_enabled');
    await totpGate(c);
    await totpUse(c.env, u, c.body.code);
    await F.run(c.env, [
      ...(await tfaSessionDels(c.env, c.uid, true)), // M7: تعطيل الـ2FA بيلغي كل جلساته
      F.patch(`users/${c.uid}`, { totp_enabled: false, totp_secret: null, totp_last: 0, totp_disabled_at: now(), updated_at: now() }, u._ut),
      auditLog(admin, 'admin.2fa.disable', { targetType: 'user', targetId: c.uid }),
    ]);
    return { ok: true, enabled: false };
  },
  async 'admin/2fa/verify'(c) {
    await need(c, ['admin'], { skip2fa: true });
    const u = await F.get(c.env, `users/${c.uid}`);
    if (!u?.totp_enabled) throw new HttpError(400, 'totp_not_enabled');
    await totpGate(c);
    const k = await totpUse(c.env, u, c.body.code);
    const token = newId() + newId();
    const exp = now() + 12 * 3600e3;
    // M7: نشيل جلسات الأدمن المنتهية (بتتراكم) ونشفّر السر القديم (نص عادي) لو TOTP_ENC_KEY متحط
    const up = { totp_last: k, ...(c.env.TOTP_ENC_KEY && !isSealed(u.totp_secret) ? { totp_secret: await sealSecret(c.env, u.totp_secret) } : {}) };
    try { await F.run(c.env, [...(await tfaSessionDels(c.env, c.uid, false)), F.patch(`users/${c.uid}`, up, u._ut), F.set(`admin_2fa/${token}`, { token, uid: c.uid, exp, at: now() })]); }
    catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'conflict'); throw e; }
    return { token, exp };
  },

  // ---------- نسخة احتياطية: تصدير البيانات (JSON) — للأدمن فقط. يدوي (التلقائي محتاج Blaze) ----------
  async 'admin/export'(c) {
    const admin = await need(c, ['admin']);
    const E = c.env;
    const CAPS = { orders: 5000, users: 5000, offers: 5000, wallets: 2000, withdrawals: 5000, refunds: 5000, disputes: 5000, coupons: 2000, referrals: 5000, blacklist: 2000, reports: 2000, sos_events: 2000, audit: 2000, dc_pay: 5000 };
    const only = str(c.body?.col ?? '', 0, 40);
    const cols = only && CAPS[only] ? [only] : Object.keys(CAPS);
    // التصدير بيقرا آلاف المستندات (النسخة الكاملة حتى 52,000 قراءة + حركات المحافظ): حد طلبات + سجل في الـaudit لكل تصدير
    if (E.API_RATE_DISABLED !== '1') await rateTake(E, only && CAPS[only] ? 'export1' : 'exportall', admin.uid, only && CAPS[only] ? 600e3 : 1800e3, only && CAPS[only] ? 10 : 1, 'too_many_requests');
    await F.run(E, [auditLog(admin, 'admin.export', { targetType: 'export', targetId: only && CAPS[only] ? only : 'all', note: only && CAPS[only] ? only : 'all', meta: { collections: cols.length } })]);
    const clean = (r) => { const o = { ...r }; delete o._id; delete o._ut; delete o._v; for (const k of Object.keys(o)) if (/secret/i.test(k)) delete o[k]; return o; }; // ما نصدّرش أسرار (totp_secret...) في النسخة الاحتياطية
    const collections = {};
    for (const col of cols) { const rows = await F.query(E, col, { limit: CAPS[col] }); collections[col] = rows.map(clean); }
    const walletTx = {}, TX_WALLETS = 100, TX_PER = 200; let walletTxTruncated = false; // حد صريح: 100 محفظة × 200 حركة (20,000 قراءة كحد أقصى) والقطع بيتبلّغ بـ truncated
    if (!only || only === 'wallets') {
      const ws = collections.wallets || []; walletTxTruncated = ws.length > TX_WALLETS;
      for (const w of ws.slice(0, TX_WALLETS)) {
        const uid = w.uid ?? w.id;
        const rows = await F.query(E, `wallets/${uid}/tx`, { limit: TX_PER });
        if (rows.length >= TX_PER) walletTxTruncated = true;
        if (rows.length) walletTx[uid] = rows.map((r) => ({ id: r.id, type: r.type, amount: r.amount, orderId: r.order_id, gross: r.gross, commission: r.commission, withdrawalId: r.withdrawal_id, at: r.at }));
      }
    }
    const settingsDoc = (await F.get(E, 'settings/pricing'))?.v ?? null;
    return {
      at: now(), version: 1,
      counts: Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])),
      collections, walletTx, settings: settingsDoc, truncated: { walletTx: walletTxTruncated, collections: Object.entries(collections).filter(([k, v]) => v.length >= CAPS[k]).map(([k]) => k) },
    };
  },

  // إحصائيات على كل الطلبات بتجميع Firestore (count/sum) من غير قراءة المستندات. اليومي من عدّادات daily.
  // كل اللي حصل في يوم معيّن (بتوقيت القاهرة): الطلبات، المستخدمين الجدد، المقالات، وخط زمني بالأحداث. للأدمن بس، بيتفتح يدوي (مش Polling)
  async 'admin/day'(c) {
    const admin = await need(c, ['admin']);
    const day = String(c.body.date ?? ''); if (!isDay(day)) throw new HttpError(400, 'bad_date');
    const E = c.env, { start, end } = cairoDayRange(day), rng = (f) => [[f, '>=', start], [f, '<', end]], LIM = 300;
    const [created, touched, users, artC, artP] = await Promise.all([
      F.query(E, 'orders', { range: rng('created_at'), order: ['created_at', 'asc'], limit: LIM }),
      F.query(E, 'orders', { range: rng('updated_at'), order: ['updated_at', 'asc'], limit: LIM }),
      F.query(E, 'users', { range: rng('created_at'), order: ['created_at', 'asc'], limit: LIM }),
      F.query(E, 'articles', { range: rng('created_at'), order: ['created_at', 'asc'], limit: 100 }),
      F.query(E, 'articles', { range: rng('published_at'), order: ['published_at', 'asc'], limit: 100 }),
    ]);
    const brief = (r) => { const o = orderOut(hydrateOrder(r), admin, { brief: true }); return { id: o.id, no: orderNo(o.id), status: o.status, price: o.price, createdAt: o.createdAt, customerName: o.customerName, customerPhone: o.customerPhone, driverName: o.driverName || '', pickup: o.pickup?.address || '', dropoff: o.dropoff?.address || '' }; };
    const orders = created.map(brief), byStatus = {}; for (const o of orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const events = [];
    for (const r of touched) { // أحداث الطلبات (من سجل الحالات) اللي حصلت في اليوم
      const o = hydrateOrder(r), who = (id) => (id === o.customerId ? o.customerName : id === o.driverId ? o.driverName : id) || '';
      for (const e of o.log || []) if (e.at >= start && e.at < end) events.push({ at: e.at, type: 'order', id: o.id, no: orderNo(o.id), status: e.status, note: e.note || '', by: who(e.by) });
    }
    for (const r of users) events.push({ at: r.created_at, type: 'user', uid: r.uid, name: r.name || '', phone: r.phone || '', role: r.account_type === 'company' ? 'company' : r.role });
    for (const r of artP) events.push({ at: r.published_at, type: 'article', id: r._id, title: r.title || '', status: 'published' });
    events.sort((a, b) => a.at - b.at);
    return {
      date: day, start, end, orders, events,
      users: users.map((r) => ({ uid: r.uid, name: r.name || '', phone: r.phone || '', role: r.account_type === 'company' ? 'company' : r.role, status: r.status, createdAt: r.created_at })),
      totals: { orders: orders.length, byStatus, newCustomers: users.filter((r) => r.role === 'customer').length, newDrivers: users.filter((r) => r.role === 'driver').length, articlesCreated: artC.length, articlesPublished: artP.length },
      truncated: created.length >= LIM || touched.length >= LIM || users.length >= LIM,
    };
  },

  // رسم بياني بالأيام: طلبات اتعملت (ومنها كام خلص/اتلغى)، عملاء وسواقين جداد، مقالات منشورة. بيتخزّن 30 دقيقة (قراءة واحدة) عشان ما يكلّفش قراءات كل مرة
  async 'admin/chart'(c) {
    await need(c, ['admin']);
    const n = int(c.body.days ?? 30, 7, 60), E = c.env, t = now();
    const cache = c.body.refresh === true ? null : await F.get(E, 'stats_daily/chart');
    if (cache && cache.days === n && t - cache.at < 1800e3) return { ...JSON.parse(cache.v), cached: true, cachedAt: cache.at };
    const days = Array.from({ length: n }, (_, i) => cairoDayOf(t - (n - 1 - i) * 864e5)), since = cairoDayRange(days[0]).start, CAP = 1500;
    const [os, us, ars] = await Promise.all([
      F.query(E, 'orders', { range: [['created_at', '>=', since]], order: ['created_at', 'asc'], limit: CAP }),
      F.query(E, 'users', { range: [['created_at', '>=', since]], order: ['created_at', 'asc'], limit: CAP }),
      F.query(E, 'articles', { range: [['published_at', '>=', since]], order: ['published_at', 'asc'], limit: 500 }),
    ]);
    const rows = Object.fromEntries(days.map((d) => [d, { day: d, orders: 0, completed: 0, cancelled: 0, customers: 0, drivers: 0, articles: 0 }]));
    for (const r of os) { const b = rows[cairoDayOf(r.created_at)]; if (b) { b.orders++; if (r.status === 'completed') b.completed++; if (r.status === 'cancelled') b.cancelled++; } }
    for (const r of us) { const b = rows[cairoDayOf(r.created_at)]; if (b) { if (r.role === 'driver') b.drivers++; else if (r.role === 'customer') b.customers++; } }
    for (const r of ars) { const b = rows[cairoDayOf(r.published_at)]; if (b) b.articles++; }
    const out = { days: days.map((d) => rows[d]), generatedAt: t, truncated: os.length >= CAP || us.length >= CAP };
    await F.run(E, [F.set('stats_daily/chart', { at: t, days: n, v: JSON.stringify(out) })]);
    return { ...out, cached: false };
  },

  // لوحة البيانات: مفاتيح متعددة (طلبات/مكتملة/ملغية/عملاء/سواقين/شركات/إيراد/عمولة) لفترة 7/30/90 يوم + الفترة اللي قبلها للمقارنة + توزيع + مسار تحويل.
  // بتقرا بحد أقصى 2000 طلب و2000 مستخدم (الأحدث الأول) وبتتخزّن 30 دقيقة (قراءة واحدة)؛ التحديث الإجباري مسموح بعد دقيقتين من آخر حساب بس عشان حصة Firestore.
  async 'admin/analytics'(c) {
    await need(c, ['admin']);
    const n = [7, 30, 90].includes(Number(c.body.days)) ? Number(c.body.days) : 30, E = c.env, t = now(), key = `stats_daily/analytics_${n}`, CAP = 2000;
    const cache = await F.get(E, key);
    if (cache && t - cache.at < 1800e3 && !(c.body.refresh === true && t - cache.at > 120e3)) return { ...JSON.parse(cache.v), cached: true, cachedAt: cache.at };
    const all = Array.from({ length: 2 * n }, (_, i) => cairoDayOf(t - (2 * n - 1 - i) * 864e5)), since = cairoDayRange(all[0]).start;
    const [orders, users] = await Promise.all([
      F.query(E, 'orders', { range: [['created_at', '>=', since]], order: ['created_at', 'desc'], limit: CAP }),
      F.query(E, 'users', { range: [['created_at', '>=', since]], order: ['created_at', 'desc'], limit: CAP }),
    ]);
    const out = { ...buildAnalytics({ orders, users, days: all.slice(n), prevDays: all.slice(0, n), dayOf: cairoDayOf }), periodDays: n, generatedAt: t, truncated: orders.length >= CAP || users.length >= CAP };
    await F.run(E, [F.set(key, { at: t, days: n, v: JSON.stringify(out) })]);
    return { ...out, cached: false };
  },

  async 'admin/stats'(c) {
    await need(c, ['admin']);
    const E = c.env, TERMINAL = ['completed', 'cancelled', 'resolved'];
    const days = Array.from({ length: 15 }, (_, i) => dayKey(now() - (14 - i) * 86400e3));
    // التجميعات المالية ممكن تحتاج فهرس مركّب في Firestore: لو فشلت وحدة، باقي اللوحة تفضل شغالة والمبلغ يظهر «—» مع رابط إنشاء الفهرس
    const soft = (p) => p.then((v) => ({ v }), (e) => { console.error('admin/stats aggregate failed', e?.code, e?.detail || e?.message); return { e }; });
    const [total, terminal, rev, held, drivers, customers, top, daily, refunds, nOpen, nDone, nCancel] = await Promise.all([
      F.count(E, 'orders'),
      F.count(E, 'orders', { inn: { status: TERMINAL } }),
      soft(F.aggregate(E, 'orders', { inn: { escrow_status: ['released', 'settled'] } }, { price: ['sum', 'price'], refund: ['sum', 'customer_refund'], commission: ['sum', 'commission'] })),
      soft(F.aggregate(E, 'orders', { eq: { escrow_status: 'held' } }, { price: ['sum', 'price'] })),
      F.count(E, 'users', { eq: { status: 'active', role: 'driver' } }),
      F.count(E, 'users', { eq: { status: 'active', role: 'customer' } }),
      F.query(E, 'users', { order: ['completed_orders', 'desc'], limit: 40 }),
      F.getMany(E, 'daily', days),
      soft(F.aggregate(E, 'refunds', { eq: { status: 'pending' } }, { n: ['sum', 'amount'] })),
      F.count(E, 'orders', { eq: { status: 'open' } }), F.count(E, 'orders', { inn: { status: ['completed', 'resolved'] } }), F.count(E, 'orders', { eq: { status: 'cancelled' } }), // توزيع الحالات للدونات (عدّاد على حقل واحد: من غير فهارس مركّبة)
    ]);
    const warnings = [['revenue', rev], ['escrowHeld', held], ['refundsDue', refunds]].filter(([, x]) => x.e).map(([what, x]) => ({ what, detail: String(x.e.detail || x.e.code || x.e.message || 'error').slice(0, 700) }));
    const tops = top.filter((u) => u.role === 'driver' && u.completed_orders > 0).slice(0, 5);
    const ws = await F.getMany(E, 'wallets', tops.map((u) => u.uid));
    return {
      totals: { total, active: total - terminal, revenue: rev.e ? null : rev.v.price - rev.v.refund, commission: rev.e ? null : rev.v.commission, held: held.e ? null : held.v.price },
      warnings,
      activeDrivers: drivers, activeCustomers: customers,
      byStatus: { open: nOpen, progress: Math.max(0, total - nOpen - nDone - nCancel), completed: nDone, cancelled: nCancel },
      topDrivers: tops.map((u, i) => ({ name: u.name, n: u.completed_orders, earned: ws[i]?.total_earned || 0 })), // "earned" = إجمالي ربح المحفظة
      perDay: daily.map((r, i) => (r && r.n > 0 ? { d: days[i], n: r.n } : null)).filter(Boolean),
      refundsDue: refunds.e ? null : refunds.v.n,
    };
  },

  async 'admin/reports'(c) {
    await need(c, ['admin']);
    const merge = async (col, lim, openKey) => { // المفتوح الأول ثم الأحدث (من غير فهرس مركّب)
      const [o, r] = await Promise.all([F.query(c.env, col, { eq: { status: 'open' }, limit: lim }), F.query(c.env, col, { order: ['created_at', 'desc'], limit: lim })]);
      const seen = new Map(); for (const x of [...o, ...r]) seen.set(x.id, x);
      return [...seen.values()].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.created_at - a.created_at).slice(0, lim);
    };
    const [rs, ss] = await Promise.all([merge('reports', 100), merge('sos_events', 50)]);
    const [us, os] = await Promise.all([
      F.getMany(c.env, 'users', [...rs.flatMap((r) => [r.reporter_id, r.target_id]), ...ss.map((e) => e.user_id)]),
      F.getMany(c.env, 'orders', ss.map((e) => e.order_id)),
    ]);
    const U = Object.fromEntries(us.filter(Boolean).map((u) => [u.uid, u])), O = Object.fromEntries(os.filter(Boolean).map((o) => [o.id, o]));
    const jp = (x) => { try { return JSON.parse(x || '{}'); } catch { return {}; } };
    return {
      reports: rs.map((r) => ({ id: r.id, orderId: r.order_id, reason: r.reason, details: r.details, status: r.status, adminNote: r.admin_note, createdAt: r.created_at, handledAt: r.handled_at,
        reporter: { name: U[r.reporter_id]?.name, phone: U[r.reporter_id]?.phone }, target: { uid: r.target_id, name: U[r.target_id]?.name, phone: U[r.target_id]?.phone }, context: jp(r.context) })),
      sos: ss.map((e) => { const d = jp(O[e.order_id]?.data); return { id: e.id, orderId: e.order_id, status: e.status, note: e.note, lat: e.lat, lng: e.lng, createdAt: e.created_at, updatedAt: e.updated_at,
        by: { name: U[e.user_id]?.name, phone: U[e.user_id]?.phone }, customer: { name: d.customerName, phone: d.customerPhone }, driver: { name: d.driverName, phone: d.driverPhone }, pickup: d.pickup, dropoff: d.dropoff }; }),
    };
  },
  async 'admin/report'(c) {
    const admin = await need(c, ['admin']);
    const r = await F.get(c.env, `reports/${docId(c.body.id)}`);
    if (!r) throw new HttpError(404, 'not_found');
    if (r.status !== 'open') throw new HttpError(409, 'bad_state');
    if (!['resolve', 'dismiss'].includes(c.body.action)) throw new HttpError(400, 'bad_action');
    await F.run(c.env, [F.patch(`reports/${r.id}`, { status: c.body.action === 'resolve' ? 'resolved' : 'dismissed', admin_note: str(c.body.note ?? '', 0, 500), handled_by: admin.uid, handled_at: now() }, r._ut),
      auditLog(admin, 'report.handle', { targetType: 'order', targetId: r.order_id, note: str(c.body.note ?? '', 0, 200), meta: { action: c.body.action } })]);
    bg(c, notify(c.env, [r.reporter_id], 'report_handled', { no: orderNo(r.order_id) }, { url: `/#/order/${r.order_id}` }));
    return { ok: true };
  },
  async 'admin/sos-handle'(c) {
    const admin = await need(c, ['admin']);
    const e = await F.get(c.env, `sos_events/${docId(c.body.id)}`);
    if (!e || e.status !== 'open') throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`sos_events/${e.id}`, { status: 'handled', note: str(c.body.note ?? '', 0, 500), handled_by: admin.uid, handled_at: now() }, e._ut),
      auditLog(admin, 'sos.handle', { targetType: 'order', targetId: e.order_id, note: str(c.body.note ?? '', 0, 200) })]);
    return { ok: true };
  },
  async 'admin/partner/list'(c) {
    await need(c, ['admin']);
    const [sites, links, orders] = await Promise.all([F.query(c.env, 'partner_sites', { limit: 100 }), F.query(c.env, 'partner_links', { limit: 200 }), F.query(c.env, 'partner_orders', { order: ['created_at', 'desc'], limit: 30 })]);
    return { sites: sites.sort(byDesc('created_at')).map((x) => ({ id: x.id, name: x.name, url: x.url, enabled: x.enabled === true, countFees: x.count_fees !== false, createdAt: x.created_at })), links: links.sort(byDesc('created_at')).map(partnerLinkOut), orders: orders.map((o) => ({ id: o.id, site: o.site_name, merchant: o.merchant_name, companyId: o.company_id, externalId: o.external_id, amount: o.amount, status: o.status, counted: o.cf_amount > 0, createdAt: o.created_at })) };
  },
  async 'admin/partner/save'(c) { // إنشاء/تعديل موقع شريك. الإنشاء بيرجّع المفتاح مرة واحدة بس
    const admin = await need(c, ['admin']);
    const name = str(c.body.name, 2, 80), url = str(c.body.url, 4, 200), enabled = c.body.enabled !== false, countFees = c.body.countFees !== false;
    if (!/^https:\/\/[^\s]+$/i.test(url)) throw new HttpError(400, 'bad_input');
    if (c.body.id) {
      const x = await F.get(c.env, `partner_sites/${docId(c.body.id)}`);
      if (!x) throw new HttpError(404, 'not_found');
      await F.run(c.env, [F.patch(`partner_sites/${x.id}`, { name, url, enabled, count_fees: countFees, updated_at: now() }, x._ut), auditLog(admin, 'partner.edit', { targetType: 'partner', targetId: x.id, note: name, meta: { enabled, countFees } })]);
      return { ok: true };
    }
    const id = newId(), key = partnerKeyNew(id);
    await F.run(c.env, [F.create(`partner_sites/${id}`, { id, name, url, enabled, count_fees: countFees, key_hash: await sha256hex(key.split('.')[1]), created_at: now(), updated_at: now() }), auditLog(admin, 'partner.create', { targetType: 'partner', targetId: id, note: name })]);
    return { ok: true, id, key };
  },
  async 'admin/partner/rotate'(c) { // مفتاح جديد (القديم بيبطل فوراً)
    const admin = await need(c, ['admin']);
    const x = await F.get(c.env, `partner_sites/${docId(c.body.id)}`);
    if (!x) throw new HttpError(404, 'not_found');
    const key = partnerKeyNew(x.id);
    await F.run(c.env, [F.patch(`partner_sites/${x.id}`, { key_hash: await sha256hex(key.split('.')[1]), updated_at: now() }, x._ut), auditLog(admin, 'partner.rotate', { targetType: 'partner', targetId: x.id, note: x.name })]);
    return { ok: true, key };
  },
  async 'admin/partner/link'(c) { // الأدمن بيوقف/يلغي/يفعّل رابط
    const admin = await need(c, ['admin']);
    const l = await F.get(c.env, `partner_links/${docId(c.body.id)}`);
    if (!l) throw new HttpError(404, 'not_found');
    const next = { revoke: 'revoked', activate: 'active' }[c.body.action];
    if (!next) throw new HttpError(400, 'bad_action');
    await F.run(c.env, [F.patch(`partner_links/${l.id}`, { status: next, decided_at: now() }, l._ut), auditLog(admin, 'partner.link', { targetType: 'partner', targetId: l.id, note: next })]);
    return { ok: true };
  },

  async 'admin/settings/save'(c) {
    const admin = await need(c, ['admin']);
    const prev = await loadSettings(c.env);
    const clean = sanitizeSettings({ instantDriverActivation: prev.instantDriverActivation, driverDocs: prev.driverDocs, companyDocs: prev.companyDocs, ...c.body }); // لو الواجهة ما بعتتش مستندات التوثيق: نحافظ على اللي محفوظ بدل ما ترجع للافتراضي
    if (clean.dcEnabled !== prev.dcEnabled) { // تبديل نظام الدفع: ممنوع وفي فلوس/عمليات معلّقة على النظام الحالي
      const open = clean.dcEnabled
        ? (await Promise.all([F.count(c.env, 'orders', { eq: { escrow_status: 'held' } }), F.count(c.env, 'withdrawals', { eq: { status: 'pending' } }), F.count(c.env, 'disputes', { eq: { status: 'open' } }), F.count(c.env, 'refunds', { eq: { status: 'pending' } })])).reduce((a, b) => a + b, 0)
        : await F.count(c.env, 'dc_pay', { eq: { status: 'pending' } });
      if (open > 0) throw new HttpError(409, clean.dcEnabled ? 'switch_blocked_escrow' : 'switch_blocked_direct');
    }
    await F.run(c.env, [F.set('settings/pricing', { k: 'pricing', v: JSON.stringify(clean) }), auditLog(admin, 'settings.save', { meta: { perKm: clean.perKm, commissionPct: clean.commissionPct, offersEnabled: clean.offersEnabled, profileEditEnabled: clean.profileEditEnabled, profileEditCooldownDays: clean.profileEditCooldownDays } })]);
    clearSettingsCache();
    return { settings: await loadSettings(c.env) };
  },

  // ---------- المقالات (SEO) ----------
  async 'admin/blog/list'(c) { await need(c, ['admin']); return Blog.admin.list(c.env); },
  async 'admin/blog/get'(c) { await need(c, ['admin']); return Blog.admin.get(c.env, c.body.id); },
  async 'admin/blog/save'(c) {
    const admin = await need(c, ['admin']);
    const a = await Blog.admin.save(c.env, c.body);
    await F.run(c.env, [auditLog(admin, 'blog.save', { targetType: 'article', targetId: a.id, meta: { status: a.status, source: a.source } })]);
    return { article: a };
  },
  async 'admin/blog/delete'(c) {
    const admin = await need(c, ['admin']);
    await Blog.deleteArticle(c.env, c.body.id);
    await F.run(c.env, [auditLog(admin, 'blog.delete', { targetType: 'article', targetId: String(c.body.id).slice(0, 40) })]);
    return { ok: true };
  },
  async 'admin/blog/generate'(c) { await need(c, ['admin']); return Blog.admin.generate(c.env, c.uid, c.body); },
  async 'admin/blog/config'(c) { await need(c, ['admin']); return Blog.admin.config(c.env); },
  async 'admin/blog/config/save'(c) {
    const admin = await need(c, ['admin']);
    const out = await Blog.admin.configSave(c.env, c.body);
    await F.run(c.env, [auditLog(admin, 'blog.config', { meta: { autoEnabled: out.config.autoEnabled, everyHours: out.config.everyHours, autoPublish: out.config.autoPublish, topics: out.config.topics.length } })]);
    return out;
  },
  async 'admin/blog/run'(c) { await need(c, ['admin']); await rateTake(c.env, 'blogai', c.uid, 3600e3, 40, 'too_many_requests'); return Blog.autoTick(c.env, { force: true }); }, // «شغّل دلوقتي»: مقال واحد من الموضوع التالي في الدورة
};
