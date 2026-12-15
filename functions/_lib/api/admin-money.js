// الأدمن: الماليات والسحب والعمولات والغرامات والكوبونات
import { HttpError } from '../core.js';
import { F, now, walletCredit, walletTx, withdrawalOut, auditLog } from '../db.js';
import { loadSettings, codPeriodBounds, codStatements, codBlocked, cpOn, cpBlocked, cfOn, cfBlocked, cfDue, dcBlocked, dcPayable } from '../logic.js';
import { notify, orderNo } from '../push.js';
import { str, int, docId, uidOf, codEntriesOf, cfSum, cfPayOut, claimOut, cpPayOut, dcPayOut, need, bg, normCode, couponOut } from './helpers.js';

export default {
  async 'admin/referrals'(c) {
    await need(c, ['admin']);
    const E = c.env, s = await loadSettings(E);
    const [rows, pending, agg] = await Promise.all([
      F.query(E, 'referrals', { order: ['created_at', 'desc'], limit: 200 }),
      F.count(E, 'referrals', { eq: { status: 'pending' } }),
      F.aggregate(E, 'referrals', { eq: { status: 'rewarded' } }, { r: ['sum', 'bonus_referrer'], d: ['sum', 'bonus_referred'], w: ['sum', 'waiver'] }),
    ]);
    const uids = [...new Set(rows.flatMap((r) => [r.uid, r.referrer]).filter(Boolean))];
    const us = await F.getMany(E, 'users', uids);
    const nameOf = Object.fromEntries(us.filter(Boolean).map((u) => [u.uid, u.name]));
    return {
      config: { enabled: s.referralEnabled, bonusReferrer: s.referralBonusReferrer, bonusReferred: s.referralBonusReferred, waiver: s.referralWaiver, waiverCap: s.referralWaiverCap },
      pending, rewarded: rows.filter((r) => r.status === 'rewarded').length,
      paid: { referrer: Number(agg.r || 0), referred: Number(agg.d || 0), waiver: Number(agg.w || 0) },
      rows: rows.map((r) => ({ id: r.id, uid: r.uid, userName: nameOf[r.uid] || r.uid, referredBy: r.referrer, referrerName: nameOf[r.referrer] || r.referrer, referrerRole: r.referrer_role, role: r.role, status: r.status, createdAt: r.created_at, rewardedAt: r.rewarded_at, orderId: r.order_id, bonusReferrer: r.bonus_referrer, bonusReferred: r.bonus_referred })),
    };
  },

  // تقرير مالي لفترة: كله بتجميع Firestore (sum/count) — بيتحسب بقراءات قليلة جداً من غير ما نقرا الطلبات نفسها.
  // الأرقام حسب تاريخ إنشاء الطلب (مش تاريخ التسوية). الاسترجاع والسحب حسب تاريخ طلبهم.
  async 'admin/finance'(c) {
    await need(c, ['admin']);
    const from = int(c.body.from, 0, 4e12, 'bad_range'), to = int(c.body.to, 1, 4e12, 'bad_range');
    if (to <= from || to - from > 366 * 86400e3) throw new HttpError(400, 'bad_range');
    const rng = { range: [['created_at', '>=', from], ['created_at', '<', to]] };
    const [o, rf, wd] = await Promise.all([
      F.aggregate(c.env, 'orders', rng, { n: ['count'], commission: ['sum', 'commission'], driver: ['sum', 'driver_net'], refund: ['sum', 'customer_refund'] }),
      F.aggregate(c.env, 'refunds', rng, { n: ['count'], amount: ['sum', 'amount'] }),
      F.aggregate(c.env, 'withdrawals', rng, { n: ['count'], amount: ['sum', 'amount'] }),
    ]);
    return { from, to, orders: o.n, commission: o.commission, driverNet: o.driver, customerRefund: o.refund, settledGross: o.commission + o.driver + o.refund, refunds: { n: rf.n, amount: rf.amount }, withdrawals: { n: wd.n, amount: wd.amount } };
  },
  // الأدمن: كل السواقين اللي حصّلوا مبالغ، كشوفهم، ومين متوقف، + المبالغ اللي لسه ليها تتحول للمرسلين.
  async 'admin/cod/list'(c) {
    await need(c, ['admin']);
    const s = await loadSettings(c.env), t = now();
    const entries = await F.query(c.env, 'cod', { limit: 1000 }), pays = await F.query(c.env, 'cod_pay', { limit: 500 });
    const payMap = (uid) => Object.fromEntries(pays.filter((p) => p.driver_id === uid).map((p) => [p.period, p]));
    const uids = [...new Set(entries.map((e) => e.driver_id))], custIds = [...new Set(entries.map((e) => e.customer_id))];
    const [ds, cs] = await Promise.all([F.getMany(c.env, 'users', uids), F.getMany(c.env, 'users', custIds)]);
    const name = (m, id) => m.find?.((u) => u && (u._id === id || u.uid === id))?.name ?? '';
    const drivers = uids.map((uid) => {
      const mine = entries.filter((e) => e.driver_id === uid), st = codStatements(mine, payMap(uid), s, t);
      return { driverId: uid, name: name(ds, uid), blocked: codBlocked(st), collected: mine.reduce((x, e) => x + (e.amount || 0), 0), statements: st };
    }).sort((a, b) => Number(b.blocked) - Number(a.blocked) || b.collected - a.collected);
    const paidSet = new Set(pays.filter((p) => p.status === 'paid').map((p) => `${p.driver_id}_${p.period}`));
    const payouts = entries.map((e) => ({ orderId: e.order_id, no: orderNo(e.order_id), driverId: e.driver_id, driverName: name(ds, e.driver_id), customerId: e.customer_id, customerName: name(cs, e.customer_id), amount: e.amount, commission: e.commission, net: e.net, period: e.period, collectedAt: e.collected_at, ref: e.payout_ref ?? null, status: e.payout === 'paid' ? 'paid' : paidSet.has(`${e.driver_id}_${e.period}`) ? 'due' : 'waiting' }))
      .sort((a, b) => b.collectedAt - a.collectedAt);
    return { enabled: s.codEnabled, pct: s.codCommissionPct, periodDays: s.codPeriodDays, graceDays: s.codGraceDays, scope: s.codBlockScope, drivers, payouts, truncated: entries.length >= 1000 };
  },
  // الأدمن بيأكد إن السواق سدّد إجمالي فترة (بعد ما شاف التحويل). ده اللي بيفكّ التوقيف.
  async 'admin/cod/confirm'(c) {
    const admin = await need(c, ['admin']);
    const uid = str(c.body.driverId, 4, 128), period = String(c.body.period ?? ''), note = str(c.body.note ?? '', 0, 300);
    if (!codPeriodBounds(period)) throw new HttpError(400, 'bad_input');
    const entries = (await codEntriesOf(c.env, uid)).filter((e) => e.period === period);
    if (!entries.length) throw new HttpError(404, 'not_found');
    const cur = (await F.get(c.env, `cod_pay/${uid}_${period}`)) || null;
    if (cur?.status === 'paid') throw new HttpError(409, 'bad_state');
    const sum = entries.reduce((x, e) => ({ amount: x.amount + (e.amount || 0), commission: x.commission + (e.commission || 0), net: x.net + (e.net || 0) }), { amount: 0, commission: 0, net: 0 });
    const data = { driver_id: uid, period, status: 'paid', ref: cur?.ref ?? null, amount: sum.amount, commission: sum.commission, net: sum.net, count: entries.length, paid_at: now(), paid_by: admin.uid, reported_at: cur?.reported_at ?? null };
    await F.run(c.env, [cur ? F.set(`cod_pay/${uid}_${period}`, data, cur._ut) : F.create(`cod_pay/${uid}_${period}`, data), auditLog(admin, 'cod.confirm', { targetType: 'user', targetId: uid, note, meta: { period, ...sum, count: entries.length } })]);
    bg(c, notify(c.env, [uid], 'cod_paid', { amount: sum.amount }, { url: '/#/driver/dashboard' }));
    return { ok: true, ...sum };
  },
  // الأدمن بيسجّل إنه حوّل صافي المبلغ للمرسل (بعد ما سداد فترة السواق اتأكد). التحويل نفسه بيتم برّه المنصة.
  async 'admin/cod/payout'(c) {
    const admin = await need(c, ['admin']);
    const oid = docId(c.body.orderId), ref = str(c.body.ref, 3, 100);
    const e = await F.get(c.env, `cod/${oid}`); if (!e) throw new HttpError(404, 'not_found');
    if (e.payout === 'paid') throw new HttpError(409, 'bad_state');
    const pay = await F.get(c.env, `cod_pay/${e.driver_id}_${e.period}`);
    if (pay?.status !== 'paid') throw new HttpError(409, 'period_unpaid'); // ما نحوّلش للمرسل قبل ما السواق يسدّد
    await F.run(c.env, [F.patch(`cod/${oid}`, { payout: 'paid', payout_ref: ref, payout_at: now(), payout_by: admin.uid }, e._ut), auditLog(admin, 'cod.payout', { targetType: 'order', targetId: oid, note: ref, meta: { net: e.net, amount: e.amount, commission: e.commission, customerId: e.customer_id } })]);
    bg(c, notify(c.env, [e.customer_id], 'cod_payout', { net: e.net, no: orderNo(oid) }, { url: `/#/order/${oid}` }));
    return { ok: true, net: e.net };
  },

  async 'admin/withdrawals'(c) {
    await need(c, ['admin']);
    const [pend, recent] = await Promise.all([F.query(c.env, 'withdrawals', { eq: { status: 'pending' }, limit: 200 }), F.query(c.env, 'withdrawals', { order: ['created_at', 'desc'], limit: 200 })]);
    const seen = new Map(); for (const r of [...pend, ...recent]) seen.set(r.id, r);
    const rows = [...seen.values()].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.created_at - a.created_at).slice(0, 200);
    return { withdrawals: rows.map(withdrawalOut) };
  },

  async 'admin/withdrawal'(c) {
    const admin = await need(c, ['admin']);
    const w = await F.get(c.env, `withdrawals/${docId(c.body.id)}`);
    if (!w) throw new HttpError(404, 'not_found');
    if (w.status !== 'pending') throw new HttpError(409, 'bad_state');
    const note = str(c.body.note ?? '', 0, 200);
    const mark = (s) => F.patch(`withdrawals/${w.id}`, { status: s, note, decided_by: admin.uid, decided_at: now() }, w._ut); // شرط: لسه معلّق
    if (c.body.action === 'paid' && (await F.get(c.env, `users/${w.uid}`))?.wallet_frozen) throw new HttpError(409, 'wallet_frozen');
    if (c.body.action === 'paid') await F.run(c.env, [mark('paid'), auditLog(admin, 'withdrawal.paid', { targetType: 'withdrawal', targetId: w.id, note, meta: { uid: w.uid, amount: w.amount } })]);
    else if (c.body.action === 'reject') await F.run(c.env, [mark('rejected'), walletCredit(w.uid, w.amount), walletTx({ uid: w.uid, type: 'withdrawal_refund', amount: w.amount, withdrawalId: w.id }), auditLog(admin, 'withdrawal.reject', { targetType: 'withdrawal', targetId: w.id, note, meta: { uid: w.uid, amount: w.amount } })]);
    else throw new HttpError(400, 'bad_action');
    bg(c, notify(c.env, [w.uid], c.body.action === 'paid' ? 'withdrawal_paid' : 'withdrawal_rejected', { amount: w.amount }, { url: '/#/driver/wallet' }));
    return { ok: true };
  },
  async 'admin/cp/list'(c) {
    await need(c, ['admin']);
    const s = await loadSettings(c.env);
    const [pending, recent, owing] = await Promise.all([
      F.query(c.env, 'cp_pay', { eq: { status: 'pending' }, limit: 100 }),
      F.query(c.env, 'cp_pay', { order: ['created_at', 'desc'], limit: 30 }),
      F.query(c.env, 'users', { range: [['cp_orders', '>=', Math.max(1, Math.floor(s.cpOrders * 0.5))]], limit: 300 }), // العملاء القريبين من الحد أو عدّوه
    ]);
    const customers = owing.filter((u) => u.role === 'customer').map((u) => ({ id: u.uid, name: u.name, phone: u.phone, orders: Math.max(0, u.cp_orders || 0), blocked: cpBlocked(u.cp_orders, s) })).sort((a, b) => b.orders - a.orders);
    return { enabled: cpOn(s), limit: s.cpOrders, fee: s.cpFee, customers, pending: pending.sort((a, b) => a.created_at - b.created_at).map(cpPayOut), recent: recent.filter((x) => x.status !== 'pending').map(cpPayOut) };
  },
  async 'admin/cp/confirm'(c) {
    const admin = await need(c, ['admin']);
    const p = await F.get(c.env, `cp_pay/${docId(c.body.id)}`);
    if (!p) throw new HttpError(404, 'not_found');
    if (p.status !== 'pending') throw new HttpError(409, 'bad_state');
    const note = str(c.body.note ?? '', 0, 200), t = now();
    if (c.body.action === 'confirm') {
      const ur = await F.get(c.env, `users/${p.customer_id}`);
      if (!ur) throw new HttpError(404, 'not_found');
      await F.run(c.env, [
        F.patch(`cp_pay/${p.id}`, { status: 'paid', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.patch(`users/${p.customer_id}`, { cp_orders: Math.max(0, (ur.cp_orders || 0) - (p.orders || 0)), updated_at: t }, ur._ut), // بنخصم العدد اللي اتحسب وقت السداد بس (أي طلب بعده يفضل محسوب)
        auditLog(admin, 'cp.confirm', { targetType: 'user', targetId: p.customer_id, note, meta: { payId: p.id, orders: p.orders, amount: p.amount } }),
      ]);
      bg(c, notify(c.env, [p.customer_id], 'cp_paid', { amount: p.amount }, { url: '/#/customer' }));
      return { ok: true };
    }
    if (c.body.action === 'reject') {
      if (note.length < 3) throw new HttpError(400, 'bad_input'); // سبب الرفض إجباري
      await F.run(c.env, [
        F.patch(`cp_pay/${p.id}`, { status: 'rejected', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.del(`cp_ref/${p.ref_key}`), // رقم المرجع يتحرر عشان العميل يبعت التحويل الصحيح
        auditLog(admin, 'cp.reject', { targetType: 'user', targetId: p.customer_id, note, meta: { payId: p.id, amount: p.amount } }),
      ]);
      bg(c, notify(c.env, [p.customer_id], 'cp_rejected', { amount: p.amount }, { url: '/#/customer/plan' }));
      return { ok: true };
    }
    throw new HttpError(400, 'bad_action');
  },
  async 'admin/cp/reset'(c) { // الأدمن يصفّر عدّاد عميل (مجاملة/تصحيح) بسبب إجباري
    const admin = await need(c, ['admin']);
    const ur = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!ur || ur.role !== 'customer') throw new HttpError(404, 'not_found');
    const note = str(c.body.note, 3, 200), t = now();
    await F.run(c.env, [F.patch(`users/${ur.uid}`, { cp_orders: 0, updated_at: t }, ur._ut), auditLog(admin, 'cp.reset', { targetType: 'user', targetId: ur.uid, note, meta: { was: ur.cp_orders || 0 } })]);
    return { ok: true };
  },
  async 'admin/dc/list'(c) {
    await need(c, ['admin']);
    const s = await loadSettings(c.env);
    const [pending, recent, owing] = await Promise.all([
      F.query(c.env, 'dc_pay', { eq: { status: 'pending' }, limit: 100 }),
      F.query(c.env, 'dc_pay', { order: ['created_at', 'desc'], limit: 30 }),
      F.query(c.env, 'users', { range: [['dc_gross', '>', 0]], limit: 300 }),
    ]);
    const drivers = owing.filter((u) => u.role === 'driver').map((u) => ({ id: u.uid, name: u.company_name || u.name, phone: u.phone, gross: u.dc_gross || 0, orders: Math.max(0, u.dc_orders || 0), due: dcPayable(u.dc_gross, s.dcPct, u.dc_credit, u.dc_fines_held, u.dc_kmfee).amount, km: u.dc_km || 0, kmFee: u.dc_kmfee || 0, kmTotal: u.km_total || 0, credit: u.dc_credit || 0, finesHeld: u.dc_fines_held || 0, blocked: dcBlocked(u.dc_gross, s) })).sort((a, b) => b.gross - a.gross);
    return { enabled: s.dcEnabled, pct: s.dcPct, limit: s.dcLimit, drivers, pending: pending.sort((a, b) => a.created_at - b.created_at).map(dcPayOut), recent: recent.filter((x) => x.status !== 'pending').map(dcPayOut) };
  },
  async 'admin/dc/confirm'(c) {
    const admin = await need(c, ['admin']);
    const p = await F.get(c.env, `dc_pay/${docId(c.body.id)}`);
    if (!p) throw new HttpError(404, 'not_found');
    if (p.status !== 'pending') throw new HttpError(409, 'bad_state');
    const note = str(c.body.note ?? '', 0, 200), t = now();
    if (c.body.action === 'confirm') {
      const ur = await F.get(c.env, `users/${p.driver_id}`);
      if (!ur) throw new HttpError(404, 'not_found');
      const left = (ur.dc_gross || 0) - p.gross; // بنخصم المبلغ اللي اتحسب وقت الطلب بالظبط (أي طلب اتقبل بعده يفضل محسوب). لو طلب مدفوع عمولته اتلغى قبل التأكيد/بعده الرصيد بيبقى سالب = رصيد للسواق بيتخصم من مكسبه الجاي (مابيضيعش)
      await F.run(c.env, [
        F.patch(`dc_pay/${p.id}`, { status: 'paid', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.patch(`users/${p.driver_id}`, { dc_gross: left, dc_orders: Math.max(0, (ur.dc_orders || 0) - (p.orders || 0)), dc_km: Math.max(0, Math.round(((ur.dc_km || 0) - (p.km || 0)) * 10) / 10), dc_kmfee: Math.max(0, (ur.dc_kmfee || 0) - (p.km_fee || 0)), dc_credit: Math.max(0, (ur.dc_credit || 0) - (p.credit_used || 0)), dc_fines_held: Math.max(0, (ur.dc_fines_held || 0) - (p.fines_held || 0)), dc_paid_total: (ur.dc_paid_total || 0) + p.amount, updated_at: t }, ur._ut),
        auditLog(admin, 'dc.confirm', { targetType: 'user', targetId: p.driver_id, note, meta: { payId: p.id, gross: p.gross, pct: p.pct, amount: p.amount, creditUsed: p.credit_used || 0, finesHeld: p.fines_held || 0, left } }),
      ]);
      bg(c, notify(c.env, [p.driver_id], 'dc_paid', { amount: p.amount }, { url: '/#/driver/dashboard' }));
      return { ok: true, left };
    }
    if (c.body.action === 'reject') {
      if (note.length < 3) throw new HttpError(400, 'bad_input'); // سبب الرفض إجباري
      await F.run(c.env, [
        F.patch(`dc_pay/${p.id}`, { status: 'rejected', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.del(`dc_ref/${p.ref_key}`), // رقم المرجع يتحرر عشان السواق يبعت التحويل الصحيح
        auditLog(admin, 'dc.reject', { targetType: 'user', targetId: p.driver_id, note, meta: { payId: p.id, amount: p.amount } }),
      ]);
      bg(c, notify(c.env, [p.driver_id], 'dc_rejected', { amount: p.amount }, { url: '/#/driver/dashboard' }));
      return { ok: true };
    }
    throw new HttpError(400, 'bad_action');
  },
  async 'admin/cf/list'(c) {
    await need(c, ['admin']);
    const s = await loadSettings(c.env);
    const [pending, recent, owing] = await Promise.all([
      F.query(c.env, 'cf_pay', { eq: { status: 'pending' }, limit: 100 }),
      F.query(c.env, 'cf_pay', { order: ['created_at', 'desc'], limit: 30 }),
      F.query(c.env, 'users', { range: [['cf_total', '>', 0]], limit: 200 }),
    ]);
    const cos = owing.filter((u) => u.account_type === 'company');
    const companies = (await Promise.all(cos.map(async (u) => { const cycle = await cfSum(c.env, u.uid, u); return { id: u.uid, name: u.company_name || u.name, phone: u.phone, total: u.cf_total || 0, cycle: Math.max(0, cycle), due: cycle > 0 ? cfDue(cycle, s) : 0, credit: u.cf_credit || 0, paidTotal: u.cf_paid_total || 0, blocked: cfBlocked(cycle, s) }; }))).sort((a, b) => b.cycle - a.cycle);
    return { enabled: cfOn(s), type: s.cfType, value: s.cfValue, limit: s.cfLimit, companies, pending: pending.sort((a, b) => a.created_at - b.created_at).map(cfPayOut), recent: recent.filter((x) => x.status !== 'pending').map(cfPayOut) };
  },
  async 'admin/cf/confirm'(c) {
    const admin = await need(c, ['admin']);
    const p = await F.get(c.env, `cf_pay/${docId(c.body.id)}`);
    if (!p) throw new HttpError(404, 'not_found');
    if (p.status !== 'pending') throw new HttpError(409, 'bad_state');
    const note = str(c.body.note ?? '', 0, 200), t = now();
    if (c.body.action === 'confirm') {
      const ur = await F.get(c.env, `users/${p.company_id}`);
      if (!ur) throw new HttpError(404, 'not_found');
      const no = ur.cf_no || 0;
      if (no !== p.no) throw new HttpError(409, 'bad_state'); // الدورة اتقفلت بسداد/تعديل تاني
      const cur = (await F.get(c.env, `cf_cycles/${p.company_id}_${no}`))?.sum || 0, left = cur - p.cycle; // لو الطلبات اتلغت بعد طلب السداد الفرق بيفضل رصيد للشركة // اللي اتقبل بعد طلب السداد بيترحّل للدورة الجديدة
      await F.run(c.env, [
        F.patch(`cf_pay/${p.id}`, { status: 'paid', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.patch(`users/${p.company_id}`, { cf_no: no + 1, cf_paid_total: (ur.cf_paid_total || 0) + p.amount, cf_credit: Math.max(0, (ur.cf_credit || 0) - (p.credit_used || 0)), updated_at: t }, ur._ut),
        F.set(`cf_cycles/${p.company_id}_${no + 1}`, { uid: p.company_id, no: no + 1, sum: left }),
        auditLog(admin, 'cf.confirm', { targetType: 'user', targetId: p.company_id, note, meta: { payId: p.id, cycle: p.cycle, amount: p.amount, left } }),
      ]);
      bg(c, notify(c.env, [p.company_id], 'cf_paid', { amount: p.amount }, { url: '/#/driver/fees' }));
      return { ok: true, left };
    }
    if (c.body.action === 'reject') {
      if (note.length < 3) throw new HttpError(400, 'bad_input'); // سبب الرفض إجباري
      await F.run(c.env, [
        F.patch(`cf_pay/${p.id}`, { status: 'rejected', note, decided_at: t, decided_by: admin.uid }, p._ut),
        F.del(`dc_ref/${p.ref_key}`),
        auditLog(admin, 'cf.reject', { targetType: 'user', targetId: p.company_id, note, meta: { payId: p.id, amount: p.amount } }),
      ]);
      bg(c, notify(c.env, [p.company_id], 'cf_rejected', { amount: p.amount }, { url: '/#/driver/fees' }));
      return { ok: true };
    }
    throw new HttpError(400, 'bad_action');
  },
  // تعديل يدوي من الأدمن لعدّادات شركة (عدّاد الدورة و/أو الإجمالي): بسبب إجباري وبيتسجّل بالقيمة قبل وبعد
  async 'admin/cf/adjust'(c) {
    const admin = await need(c, ['admin']);
    const uid = uidOf(c.body.uid), note = str(c.body.note, 3, 200);
    const ur = await F.get(c.env, `users/${uid}`);
    if (!ur || ur.role !== 'driver' || ur.account_type !== 'company') throw new HttpError(404, 'not_found');
    const no = ur.cf_no || 0, prevCycle = await cfSum(c.env, uid, ur);
    const cycle = c.body.cycle === undefined ? null : int(c.body.cycle, 0, 1000000000), total = c.body.total === undefined ? null : int(c.body.total, 0, 1000000000);
    if (cycle === null && total === null) throw new HttpError(400, 'bad_input');
    await F.run(c.env, [
      ...(cycle !== null ? [F.set(`cf_cycles/${uid}_${no}`, { uid, no, sum: cycle })] : []),
      ...(total !== null ? [F.patch(`users/${uid}`, { cf_total: total, updated_at: now() }, ur._ut)] : []),
      auditLog(admin, 'cf.adjust', { targetType: 'user', targetId: uid, note, meta: { cycleFrom: prevCycle, cycleTo: cycle, totalFrom: ur.cf_total || 0, totalTo: total } }),
    ]);
    return { ok: true };
  },
  // تصحيح يدوي لإجمالي مكسب السواق غير المسدَّد (خطأ تسجيل/إعفاء): بسبب إجباري وبيتسجّل في سجل التدقيق بالقيمة قبل وبعد
  async 'admin/dc/adjust'(c) {
    const admin = await need(c, ['admin']);
    const uid = uidOf(c.body.uid), gross = int(c.body.gross, 0, 1000000000), note = str(c.body.note, 3, 200);
    const ur = await F.get(c.env, `users/${uid}`);
    if (!ur || ur.role !== 'driver') throw new HttpError(404, 'not_found');
    await F.run(c.env, [
      F.patch(`users/${uid}`, { dc_gross: gross, updated_at: now() }, ur._ut),
      auditLog(admin, 'dc.adjust', { targetType: 'user', targetId: uid, note, meta: { from: ur.dc_gross || 0, to: gross } }),
    ]);
    return { ok: true };
  },

  async 'admin/fines/list'(c) {
    await need(c, ['admin']);
    const [objected, recent, owing] = await Promise.all([
      F.query(c.env, 'fines', { eq: { objected: true }, limit: 100 }),
      F.query(c.env, 'fines', { order: ['created_at', 'desc'], limit: 60 }),
      F.query(c.env, 'users', { range: [['fine_due', '>', 0]], limit: 200 }),
    ]);
    return { objected: objected.filter((x) => x.status === 'applied').map(claimOut), recent: recent.map(claimOut), customers: owing.filter((u) => u.role === 'customer').map((u) => ({ id: u.uid, name: u.name, phone: u.phone, due: u.fine_due || 0 })).sort((a, b) => b.due - a.due) };
  },
  // قرار الأدمن في مطالبة: waive = إعفاء العميل (المنصة بتتحمّل وتعويض السواق بيفضل)، reject = ادعاء غير صحيح (بيتشال الغرامة والتعويض وإنذار للسواق)، settle = العميل سدّد للمنصة مباشرة
  async 'admin/fines/decide'(c) {
    const admin = await need(c, ['admin']);
    const cl = await F.get(c.env, `fines/${docId(c.body.id)}`);
    if (!cl) throw new HttpError(404, 'not_found');
    const action = c.body.action, note = str(c.body.note ?? '', action === 'reject' ? 3 : 0, 300), t = now();
    if (!['waive', 'reject', 'settle'].includes(action)) throw new HttpError(400, 'bad_action');
    const applied = cl.status === 'applied';
    if (action === 'reject' ? !['open', 'customer_paid', 'applied'].includes(cl.status) : !applied) throw new HttpError(409, 'bad_state');
    const rem = applied ? cl.remaining || 0 : 0, credit = applied && action === 'reject' ? cl.credit || 0 : 0;
    const stmts = [F.patch(`fines/${cl.id}`, { status: action === 'waive' ? 'waived' : action === 'reject' ? 'rejected' : 'paid_platform', remaining: 0, ...(action === 'reject' ? { credit: 0 } : {}), note, decided_at: t, decided_by: admin.uid }, cl._ut)];
    if (rem > 0) { const cu = await F.get(c.env, `users/${cl.customer_id}`); if (cu) stmts.push(F.patch(`users/${cl.customer_id}`, { fine_due: Math.max(0, (cu.fine_due || 0) - rem) }, cu._ut)); }
    if (action === 'reject') {
      const dr = await F.get(c.env, `users/${cl.driver_id}`);
      if (cl.credit_mode === 'wallet' && credit > 0) { // التعويض اتصرف لمحفظة السواق: بنسحب اللي لسه موجود منه (لو كان اتسحب مابنخلّيش الرصيد سالب)
        const w = await F.get(c.env, `wallets/${cl.driver_id}`), back = Math.min(credit, Math.max(0, Math.floor(w?.balance || 0)));
        if (back > 0) stmts.push(walletCredit(cl.driver_id, -back));
        if (dr) stmts.push(F.patch(`users/${cl.driver_id}`, { false_claims: (dr.false_claims || 0) + 1 }, dr._ut));
      } else if (dr) stmts.push(F.patch(`users/${cl.driver_id}`, { dc_credit: Math.max(0, (dr.dc_credit || 0) - credit), false_claims: (dr.false_claims || 0) + 1 }, dr._ut));
    }
    stmts.push(auditLog(admin, `fine.${action}`, { targetType: 'order', targetId: cl.order_id, note, meta: { claim: cl.id, remaining: rem, credit, customer: cl.customer_id, driver: cl.driver_id } }));
    await F.run(c.env, stmts);
    if (rem > 0) bg(c, notify(c.env, [cl.customer_id], 'fine_cleared', { amount: rem }, { url: '/#/customer' }));
    return { ok: true };
  },
  // تصحيح يدوي لغرامات عميل (بسبب إجباري + سجل تدقيق)
  async 'admin/fines/adjust'(c) {
    const admin = await need(c, ['admin']);
    const uid = uidOf(c.body.uid), due = int(c.body.due, 0, 1000000), note = str(c.body.note, 3, 200);
    const cu = await F.get(c.env, `users/${uid}`);
    if (!cu || cu.role !== 'customer') throw new HttpError(404, 'not_found');
    await F.run(c.env, [F.patch(`users/${uid}`, { fine_due: due }, cu._ut), auditLog(admin, 'fine.adjust', { targetType: 'user', targetId: uid, note, meta: { from: cu.fine_due || 0, to: due } })]);
    return { ok: true };
  },

  // ---------- كوبونات الخصم (يتحكم فيها الأدمن) ----------
  async 'admin/coupons'(c) {
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'coupons', { order: ['created_at', 'desc'], limit: 200 });
    return { coupons: rows.map(couponOut) };
  },
  async 'admin/coupon'(c) {
    const admin = await need(c, ['admin']);
    const b = c.body;
    if (b.action === 'delete') {
      const id = normCode(b.id);
      if (!/^[A-Z0-9_-]{3,20}$/.test(id)) throw new HttpError(400, 'bad_code');
      const cur = await F.get(c.env, `coupons/${id}`);
      if (!cur) throw new HttpError(404, 'not_found');
      await F.run(c.env, [F.del(`coupons/${id}`), auditLog(admin, 'coupon.delete', { targetType: 'coupon', targetId: id, meta: { code: id } })]);
      return { ok: true };
    }
    const isNew = !b.id;
    const id = normCode(isNew ? b.code : b.id);
    if (!/^[A-Z0-9_-]{3,20}$/.test(id)) throw new HttpError(400, 'bad_code');
    const cur = await F.get(c.env, `coupons/${id}`);
    if (isNew && cur) throw new HttpError(409, 'coupon_exists');
    if (!isNew && !cur) throw new HttpError(404, 'not_found');
    const type = b.type === 'amount' ? 'amount' : 'percent';
    const value = int(b.value, 1, type === 'percent' ? 100 : 1000000, 'bad_value');
    const fields = {
      code: id, type, value,
      max_discount: Math.floor(int(b.maxDiscount ?? 0, 0, 1000000)),
      min_price: Math.floor(int(b.minPrice ?? 0, 0, 10000000)),
      max_uses: Math.floor(int(b.maxUses ?? 0, 0, 1000000)),
      per_user: Math.floor(int(b.perUser ?? 0, 0, 1000000)),
      active: b.active !== false,
      expires_at: b.expiresAt ? Math.floor(int(b.expiresAt, 0, 9007199254740991, 'bad_date')) : 0,
      updated_at: now(),
    };
    await F.run(c.env, [
      isNew ? F.create(`coupons/${id}`, { id, ...fields, used_count: 0, created_at: now() }) : F.patch(`coupons/${id}`, fields, cur._ut),
      auditLog(admin, isNew ? 'coupon.create' : 'coupon.update', { targetType: 'coupon', targetId: id, meta: { type, value, active: fields.active, maxUses: fields.max_uses, perUser: fields.per_user } }),
    ]);
    return { ok: true, id };
  },
};
