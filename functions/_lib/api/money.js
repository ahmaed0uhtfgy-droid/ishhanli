// فلوس المستخدم: المحفظة والسحب والنزاعات والعمولات والغرامات
import { HttpError, newId } from '../core.js';
import { F, now, rateTake, walletTx, withdrawalOut, txOut, loadOrder, orderUpdate } from '../db.js';
import { loadSettings, codPeriodOf, codPeriodBounds, codSplit, codBlocked, cpOn, cpBlocked, cfOn, cfBlocked, cfDue, dcBlocked, dcPayable } from '../logic.js';
import { ownFiles } from '../files.js';
import { notify, orderNo } from '../push.js';
import { str, int, docId, fileRef, fileRefs, L, codEntriesOf, codStatementsOf, cfSum, cfPayOut, fineOn, claimOut, dcRefKey, cpPayOut, dcPayOut, byDesc, need, needCompany, HELD, bg, applyClaim, toAdmins, partnerLinkOut } from './helpers.js';

export default {

  // ---------- المحفظة والسحب ----------
  async wallet(c) {
    await need(c, ['driver']);
    const [w, tx, wd] = await Promise.all([
      F.get(c.env, `wallets/${c.uid}`),
      F.query(c.env, `wallets/${c.uid}/tx`, { order: ['at', 'desc'], limit: 40 }),
      F.query(c.env, 'withdrawals', { eq: { uid: c.uid }, limit: 100 }),
    ]);
    return { wallet: { balance: w?.balance || 0, totalEarned: w?.total_earned || 0 }, tx: tx.map(txOut), withdrawals: wd.sort(byDesc('created_at')).slice(0, 40).map(withdrawalOut) };
  },

  // تقرير مالي أسبوعي للسواق (آخر 8 أسابيع، الأسبوع يبدأ الاثنين) — قراءة واحدة على حركات المحفظة
  async 'wallet/weekly'(c) {
    await need(c, ['driver']);
    const rows = await F.query(c.env, `wallets/${c.uid}/tx`, { order: ['at', 'desc'], limit: 300 });
    const EARN = ['earning', 'dispute_earning', 'cancel_compensation', 'mismatch_compensation'];
    const ms = (v) => (!v ? NaN : v.toDate ? v.toDate().getTime() : v instanceof Date ? v.getTime() : new Date(v).getTime());
    const weeks = new Map();
    for (const r of rows.map(txOut)) {
      const d = new Date(ms(r.at)); if (isNaN(d.getTime())) continue;
      const ws = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime(); // بداية الأسبوع (اثنين)
      const w = weeks.get(ws) || { start: ws, earned: 0, withdrawn: 0, refunded: 0, trips: 0, gross: 0, commission: 0 };
      if (EARN.includes(r.type)) { w.earned += r.amount; w.trips += 1; w.gross += r.gross || 0; w.commission += r.commission || 0; }
      else if (r.type === 'withdrawal') w.withdrawn += -r.amount;
      else if (r.type === 'withdrawal_refund') w.refunded += r.amount;
      weeks.set(ws, w);
    }
    const list = [...weeks.values()].sort((a, b) => b.start - a.start).slice(0, 8).map((w) => ({ ...w, net: w.earned - w.withdrawn }));
    return { weeks: list };
  },

  // بيخصم من المحفظة فوراً ويحجز المبلغ لحد قرار الأدمن. شرط النسخة على المحفظة بيمنع السحب المزدوج.
  async 'withdrawals/create'(c) {
    const u = await need(c, ['driver']);
    if (u.unreviewed) throw new HttpError(403, 'review_pending'); // تفعيل فوري: مفيش سحب قبل مراجعة المستندات
    // M6: السحب يحتاج دخول حديث (آخر RECENT_LOGIN_MIN دقيقة، الافتراضي 10؛ 0 = مقفول) عشان توكن/جلسة مسروقة ماتسحبش فلوس. الواجهة بتطلب الباسورد وتكمّل.
    const recentMin = Number(c.env.RECENT_LOGIN_MIN ?? 10);
    if (recentMin > 0 && (!c.token?.authTime || Date.now() / 1000 - c.token.authTime > recentMin * 60)) throw new HttpError(403, 'recent_login_required');
    const s = await loadSettings(c.env);
    const amount = int(c.body.amount, s.minWithdraw, 10000000, 'below_min');
    const method = c.body.method;
    if (!['instapay', 'vodafone', 'bank'].includes(method)) throw new HttpError(400, 'bad_method');
    const account = str(c.body.account, 5, 60), id = newId();
    if ((await F.get(c.env, `users/${c.uid}`))?.wallet_frozen) throw new HttpError(403, 'wallet_frozen'); // فيه بلاغ فقدان مفتوح على السواق
    const w = await F.get(c.env, `wallets/${c.uid}`);
    if (!w || (w.balance || 0) < amount) throw new HttpError(400, 'insufficient_balance');
    try {
      await F.run(c.env, [
        F.inc(`wallets/${c.uid}`, { balance: -amount }, { updated_at: now() }, w._ut), // لو الرصيد اتغيّر بعد القراءة => تفشل
        F.create(`withdrawals/${id}`, { id, uid: c.uid, name: u.name, phone: u.phone, amount, method, account, status: 'pending', note: null, created_at: now(), decided_at: null, decided_by: null }),
        walletTx({ uid: c.uid, type: 'withdrawal', amount: -amount, withdrawalId: id }),
      ]);
    } catch (e) { throw e.code === 'conflict' ? new HttpError(400, 'insufficient_balance') : e; }
    return { ok: true, id };
  },

  // ---------- نزاع ----------
  async 'disputes/create'(c) {
    await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    const asCustomer = o.customerId === c.uid;
    if (!asCustomer && o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.direct === true) throw new HttpError(409, 'direct_no_dispute'); // الدفع المباشر: مفيش فلوس محجوزة عند المنصة (للبلاغات استخدم «إبلاغ»)
    if (!HELD.includes(o.status)) throw new HttpError(409, 'bad_state'); // الفلوس لسه محجوزة
    if (!['damaged', 'delay', 'not_as_described', 'payment', 'no_show', 'missing', 'other'].includes(c.body.reason)) throw new HttpError(400, 'bad_reason');
    const missing = c.body.reason === 'missing';
    if (missing && (!asCustomer || !['picked_up', 'in_transit', 'delivered'].includes(o.status))) throw new HttpError(409, 'bad_state'); // بلاغ فقدان: العميل بعد ما السواق استلم الشحنة
    const evidence = fileRefs(c.body.evidence ?? [], 5); await ownFiles(c.env, c.uid, evidence);
    const id = newId();
    await F.run(c.env, [
      ...orderUpdate(c.env, o, { status: 'disputed', prevStatus: o.status, disputeId: id }, L('disputed', c.uid)),
      F.create(`disputes/${id}`, {
        id, order_id: o.id, customer_id: o.customerId, driver_id: o.driverId, opened_by: c.uid, opened_by_role: asCustomer ? 'customer' : 'driver', reason: c.body.reason,
        details: str(c.body.details ?? '', 0, 1000), evidence: JSON.stringify(evidence), order_price: o.price, status: 'open', decision: null, customer_pct: null,
        customer_refund: null, driver_net: null, commission: null, note: null, refund_paid: false, created_at: now(), resolved_at: null, resolved_by: null,
      }),
      ...(missing ? [F.patch(`users/${o.driverId}`, { wallet_frozen: true, wallet_frozen_order: o.id })] : []), // تجميد محفظة السواق وسحوباته لحد قرار الأدمن
    ]);
    toAdmins(c, missing ? 'missing_report' : 'dispute', { no: orderNo(o.id) }, '/#/admin/disputes');
    bg(c, notify(c.env, [asCustomer ? o.driverId : o.customerId], 'dispute', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, id };
  },

  // ---------- الدفع عند الاستلام (COD) — مخفي ومقفول افتراضياً (إعداد codEnabled) ----------
  // السواق بيأكد إنه استلم مبلغ التحصيل من المستلم (لازم قبل «تم التسليم»). المبلغ بيتسجّل في دفتر منفصل (cod/) مع نسبة العمولة المثبّتة وقتها.
  async 'cod/collect'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!(o.cod?.amount > 0)) throw new HttpError(409, 'bad_state');
    if (o.codCollectedAt) return { ok: true, already: true };
    if (!['picked_up', 'in_transit'].includes(o.status)) throw new HttpError(409, 'bad_state');
    const s = await loadSettings(c.env), t = now(), sp = codSplit(o.cod.amount, s.codCommissionPct);
    await F.run(c.env, [
      F.create(`cod/${o.id}`, { order_id: o.id, driver_id: c.uid, customer_id: o.customerId, amount: sp.amount, pct: s.codCommissionPct, commission: sp.commission, net: sp.net, period: codPeriodOf(t, s.codPeriodDays).key, collected_at: t, payout: 'pending' }),
      ...orderUpdate(c.env, o, { codCollectedAt: t }),
    ]);
    bg(c, notify(c.env, [o.customerId], 'cod_collected', { amount: sp.amount, no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, amount: sp.amount };
  },
  // كشف حساب السواق: كل فترة فيها إجمالي اللي حصّله وحالة السداد، وهل هو متوقف.
  async 'cod/summary'(c) {
    await need(c, ['driver']);
    const s = await loadSettings(c.env), st = await codStatementsOf(c.env, c.uid, s);
    return { enabled: s.codEnabled, blocked: s.codEnabled && codBlocked(st), scope: s.codBlockScope, pct: s.codCommissionPct, periodDays: s.codPeriodDays, graceDays: s.codGraceDays, statements: st.slice(0, 12) };
  },
  // السواق بيبلّغ إنه حوّل إجمالي فترة اتقفلت (مرجع التحويل). مابيفكّش التوقيف لحد ما الأدمن يأكد.
  async 'cod/remit'(c) {
    await need(c, ['driver']);
    const period = String(c.body.period ?? ''), b = codPeriodBounds(period);
    if (!b) throw new HttpError(400, 'bad_input');
    const ref = str(c.body.ref, 3, 100), t = now();
    if (t < b.end) throw new HttpError(409, 'period_open');
    const entries = (await codEntriesOf(c.env, c.uid)).filter((e) => e.period === period);
    if (!entries.length) throw new HttpError(404, 'not_found');
    const cur = (await F.get(c.env, `cod_pay/${c.uid}_${period}`)) || null;
    if (cur?.status === 'paid') throw new HttpError(409, 'bad_state');
    const amount = entries.reduce((x, e) => x + (e.amount || 0), 0), data = { driver_id: c.uid, period, status: 'reported', ref, amount, reported_at: t };
    await F.run(c.env, [cur ? F.set(`cod_pay/${c.uid}_${period}`, data, cur._ut) : F.create(`cod_pay/${c.uid}_${period}`, data)]);
    return { ok: true };
  },

  // =====================  نظام الدفع المباشر + عمولة المنصة (السواق/الشركة)  =====================
  // العميل بيدفع للسواق مباشرة. كل شحنة ناجحة بتتسجّل في دفتر السواق (dc_gross). لما الإجمالي غير المسدَّد يوصل للحد (من الأدمن) السواق بيتوقف عن قبول طلبات
  // جديدة لحد ما يسدّد نسبة المنصة (محفظة/إنستا باي + صورة التحويل)، والأدمن بيأكّد يدوي لحد ما تتركّب بوابة الدفع.
  async 'dc/summary'(c) {
    await need(c, ['driver']);
    const s = await loadSettings(c.env);
    const [r, pays, entries] = await Promise.all([
      F.get(c.env, `users/${c.uid}`),
      F.query(c.env, 'dc_pay', { eq: { driver_id: c.uid }, limit: 100 }),
      F.query(c.env, `dc_ledger/${c.uid}/entries`, { order: ['at', 'desc'], limit: 15 }),
    ]);
    const gross = Math.max(0, r?.dc_gross || 0), carry = Math.max(0, -(r?.dc_gross || 0)), list = pays.sort(byDesc('created_at')), pb = dcPayable(gross, s.dcPct, r?.dc_credit, r?.dc_fines_held, r?.dc_kmfee);
    const pending = list.find((x) => x.status === 'pending') || null;
    return {
      enabled: s.dcEnabled, pct: s.dcPct, limit: s.dcLimit, limitOrders: s.dcLimitOrders, perOrder: s.dcPerOrder, orders: Math.max(0, r?.dc_orders || 0), perKm: s.dcPerKm, km: r?.dc_km || 0, kmFee: r?.dc_kmfee || 0, kmTotal: r?.km_total || 0, gross, carry, due: pb.amount, commission: pb.commission, credit: r?.dc_credit || 0, creditUsed: pb.creditUsed, finesHeld: pb.fines, blocked: dcBlocked(gross, s, r?.dc_orders || 0),
      pay: { instapay: s.instapay, wallet: s.dcPay }, pending: pending && dcPayOut(pending),
      history: list.filter((x) => x.status !== 'pending').slice(0, 10).map(dcPayOut),
      entries: entries.map((e) => ({ orderId: e.order_id, gross: e.gross, at: e.at })),
    };
  },
  async 'dc/pay'(c) {
    const u = await need(c, ['driver']);
    const s = await loadSettings(c.env);
    if (!s.dcEnabled) throw new HttpError(403, 'dc_off');
    const r = await F.get(c.env, `users/${c.uid}`), ords = Math.max(0, r?.dc_orders || 0), gross = Math.max(0, r?.dc_gross || 0), pb = dcPayable(gross, s.dcPct, r?.dc_credit, r?.dc_fines_held, r?.dc_kmfee), amount = pb.amount;
    if (amount <= 0) {
      if (gross <= 0 && !(r?.dc_kmfee > 0) && !(r?.dc_fines_held > 0)) throw new HttpError(409, 'nothing_due');
      // العمولة كلها اتغطّت برصيد التعويض: بتتسوّى فوراً من غير تحويل (والحساب يرجع يقبل طلبات)
      const idc = newId(), tc = now();
      try {
        await F.run(c.env, [
          F.patch(`users/${c.uid}`, { dc_gross: (r.dc_gross || 0) - gross, dc_orders: Math.max(0, (r.dc_orders || 0) - ords), dc_km: 0, dc_kmfee: 0, dc_credit: Math.max(0, (r.dc_credit || 0) - pb.creditUsed), updated_at: tc }, r._ut),
          F.create(`dc_pay/${idc}`, { id: idc, driver_id: c.uid, driver_name: u.companyName || u.name, gross, orders: ords, km: r.dc_km || 0, km_fee: r.dc_kmfee || 0, pct: s.dcPct, amount: 0, commission: pb.commission, credit_used: pb.creditUsed, fines_held: 0, method: 'credit', reference: 'credit', ref_key: null, proof: null, status: 'paid', note: 'covered_by_credit', created_at: tc, decided_at: tc, decided_by: 'system' }),
        ]);
      } catch (e) { throw e.code === 'conflict' ? new HttpError(409, 'dc_conflict') : e; }
      return { ok: true, covered: true, amount: 0 };
    }
    const method = c.body.method;
    if (!['instapay', 'wallet'].includes(method)) throw new HttpError(400, 'bad_method');
    const proof = fileRef(c.body.proofRef); await ownFiles(c.env, c.uid, [proof]);
    const reference = str(c.body.reference, 4, 40);
    await rateTake(c.env, 'dcpay', c.uid, 3600e3, 6, 'too_many_requests');
    if ((await F.query(c.env, 'dc_pay', { eq: { driver_id: c.uid, status: 'pending' }, limit: 1 })).length) throw new HttpError(409, 'dc_pending'); // طلب سداد واحد معلّق في المرة
    const id = newId(), refKey = await dcRefKey(method, reference), t = now();
    try {
      await F.run(c.env, [
        F.guard(r, `users/${c.uid}`), // لو طلب خلص في نفس اللحظة والإجمالي اتغيّر: العملية تفشل ويعيد السواق (المبلغ يفضل مطابق للي اتحسب)
        F.create(`dc_ref/${refKey}`, { pay_id: id, uid: c.uid, at: t }), // رقم المرجع مرة واحدة بس
        F.create(`dc_pay/${id}`, { id, driver_id: c.uid, driver_name: u.companyName || u.name, gross, orders: ords, km: r?.dc_km || 0, km_fee: r?.dc_kmfee || 0, pct: s.dcPct, amount, commission: pb.commission, credit_used: pb.creditUsed, fines_held: pb.fines, method, reference, ref_key: refKey, proof, status: 'pending', note: null, created_at: t, decided_at: null, decided_by: null }),
      ]);
    } catch (e) { throw e.code === 'conflict' ? new HttpError(409, 'dc_conflict') : e; }
    toAdmins(c, 'dc_review', { name: u.companyName || u.name, amount }, '/#/admin/dc');
    return { ok: true, id, amount };
  },

  // ===== باقة العميل: بعد cpOrders طلب يدفع cpFee (بإثبات تحويل زي سداد السواق). الأدمن بيأكّد أو يرفض أو يصفّر العدّاد =====
  async 'cp/summary'(c) {
    await need(c, ['customer']);
    const s = await loadSettings(c.env);
    const [r, pays] = await Promise.all([F.get(c.env, `users/${c.uid}`), F.query(c.env, 'cp_pay', { eq: { customer_id: c.uid }, limit: 100 })]);
    const orders = Math.max(0, r?.cp_orders || 0), list = pays.sort(byDesc('created_at')), pending = list.find((x) => x.status === 'pending') || null;
    return { enabled: cpOn(s), orders, limit: s.cpOrders, fee: s.cpFee, blocked: cpBlocked(orders, s), pay: { instapay: s.instapay, wallet: s.dcPay }, pending: pending && cpPayOut(pending), history: list.filter((x) => x.status !== 'pending').slice(0, 10).map(cpPayOut) };
  },
  async 'cp/pay'(c) {
    const u = await need(c, ['customer']);
    const s = await loadSettings(c.env);
    if (!cpOn(s)) throw new HttpError(403, 'cp_off');
    const r = await F.get(c.env, `users/${c.uid}`), ords = Math.max(0, r?.cp_orders || 0);
    if (!cpBlocked(ords, s)) throw new HttpError(409, 'cp_not_due'); // بيدفع لما يوصل للحد بس
    const method = c.body.method;
    if (!['instapay', 'wallet'].includes(method)) throw new HttpError(400, 'bad_method');
    const proof = fileRef(c.body.proofRef); await ownFiles(c.env, c.uid, [proof]);
    const reference = str(c.body.reference, 4, 40);
    await rateTake(c.env, 'cppay', c.uid, 3600e3, 6, 'too_many_requests');
    if ((await F.query(c.env, 'cp_pay', { eq: { customer_id: c.uid, status: 'pending' }, limit: 1 })).length) throw new HttpError(409, 'cp_pending'); // طلب سداد واحد معلّق في المرة
    const id = newId(), refKey = await dcRefKey('cp-' + method, reference), t = now();
    try {
      await F.run(c.env, [
        F.guard(r, `users/${c.uid}`), // لو العدّاد اتغيّر في نفس اللحظة (إلغاء طلب): العملية تفشل ويعيد العميل
        F.create(`cp_ref/${refKey}`, { pay_id: id, uid: c.uid, at: t }), // رقم المرجع مرة واحدة بس
        F.create(`cp_pay/${id}`, { id, customer_id: c.uid, customer_name: u.name, orders: ords, amount: s.cpFee, method, reference, ref_key: refKey, proof, status: 'pending', note: null, created_at: t, decided_at: null, decided_by: null }),
      ]);
    } catch (e) { throw e.code === 'conflict' ? new HttpError(409, 'cp_conflict') : e; }
    toAdmins(c, 'cp_review', { name: u.name, amount: s.cpFee }, '/#/admin/plan');
    return { ok: true, id, amount: s.cpFee };
  },
  // ================= رسوم شركات الشحن (cf) =================
  // عدّادين لكل شركة: إجمالي (ما بيتصفّرش) + عدّاد دورة بيتصفّر لما الشركة تسدّد. لما عدّاد الدورة يوصل للحد (من الأدمن) الشركة بتتوقف عن قبول طلبات لحد ما تسدّد الرسم (ثابت أو نسبة) وتأكّده الإدارة.
  async 'cf/summary'(c) {
    await needCompany(c);
    const s = await loadSettings(c.env);
    const [r, pays] = await Promise.all([F.get(c.env, `users/${c.uid}`), F.query(c.env, 'cf_pay', { eq: { company_id: c.uid }, limit: 100 })]);
    const cycle = await cfSum(c.env, c.uid, r), list = pays.sort(byDesc('created_at')), pending = list.find((x) => x.status === 'pending') || null;
    const credit = Math.max(0, r?.cf_credit || 0), dueRaw = cycle > 0 ? cfDue(cycle, s) : 0;
    return { enabled: cfOn(s), type: s.cfType, value: s.cfValue, limit: s.cfLimit, total: r?.cf_total || 0, cycle: Math.max(0, cycle), credit, due: Math.max(0, dueRaw - credit), dueFull: dueRaw, blocked: cfBlocked(cycle, s), pay: { instapay: s.instapay, wallet: s.dcPay }, pending: pending && cfPayOut(pending), history: list.filter((x) => x.status !== 'pending').slice(0, 10).map(cfPayOut) };
  },
  async 'cf/pay'(c) {
    const u = await needCompany(c);
    const s = await loadSettings(c.env);
    if (!cfOn(s)) throw new HttpError(403, 'cf_off');
    const r = await F.get(c.env, `users/${c.uid}`), no = r?.cf_no || 0, cd = await F.get(c.env, `cf_cycles/${c.uid}_${no}`), cycle = cd?.sum || 0, amount = cfDue(cycle, s);
    if (cycle <= 0 || amount <= 0) throw new HttpError(409, 'nothing_due');
    const credit = Math.max(0, r?.cf_credit || 0), use = Math.min(credit, amount);
    if (use >= amount) { // رصيد الإعفاء غطّى الرسم كله: بنقفل الدورة فوراً من غير إثبات تحويل
      const t0 = now(), id0 = newId();
      await F.run(c.env, [
        F.guard(cd, `cf_cycles/${c.uid}_${no}`),
        F.patch(`users/${c.uid}`, { cf_no: no + 1, cf_credit: credit - use, updated_at: t0 }, r._ut),
        F.set(`cf_cycles/${c.uid}_${no + 1}`, { uid: c.uid, no: no + 1, sum: 0 }),
        F.create(`cf_pay/${id0}`, { id: id0, company_id: c.uid, company_name: u.companyName || u.name, no, cycle, type: s.cfType, value: s.cfValue, amount: 0, credit_used: use, method: 'credit', reference: 'credit', ref_key: null, proof: null, status: 'paid', note: 'إعفاء الإحالة', created_at: t0, decided_at: t0, decided_by: null }),
      ]);
      return { ok: true, settled: true, amount: 0 };
    }
    const method = c.body.method;
    if (!['instapay', 'wallet'].includes(method)) throw new HttpError(400, 'bad_method');
    const proof = fileRef(c.body.proofRef); await ownFiles(c.env, c.uid, [proof]);
    const reference = str(c.body.reference, 4, 40);
    await rateTake(c.env, 'cfpay', c.uid, 3600e3, 6, 'too_many_requests');
    if ((await F.query(c.env, 'cf_pay', { eq: { company_id: c.uid, status: 'pending' }, limit: 1 })).length) throw new HttpError(409, 'cf_pending'); // طلب سداد واحد معلّق في المرة
    const id = newId(), refKey = await dcRefKey(method, reference), t = now();
    try {
      await F.run(c.env, [
        F.guard(cd, `cf_cycles/${c.uid}_${no}`), // لو العدّاد اتغيّر في نفس اللحظة: العملية تفشل والمبلغ يفضل مطابق للي اتحسب
        F.create(`dc_ref/${refKey}`, { pay_id: id, uid: c.uid, at: t }), // رقم المرجع مرة واحدة بس (مشترك مع سداد السواقين)
        F.create(`cf_pay/${id}`, { id, company_id: c.uid, company_name: u.companyName || u.name, no, cycle, type: s.cfType, value: s.cfValue, amount: amount - use, credit_used: use, method, reference, ref_key: refKey, proof, status: 'pending', note: null, created_at: t, decided_at: null, decided_by: null }),
      ]);
    } catch (e) { throw e.code === 'conflict' ? new HttpError(409, 'cf_conflict') : e; }
    toAdmins(c, 'cf_review', { name: u.companyName || u.name, amount }, '/#/admin/cf');
    return { ok: true, id, amount: amount - use };
  },
  // ---------- ربط المواقع: شركة الشحن (بتوافق على المتاجر) والأدمن (بيدير المواقع والمفاتيح والروابط) ----------
  async 'partner/links'(c) { // روابط المتاجر مع شركتي
    await needCompany(c);
    return { links: (await F.query(c.env, 'partner_links', { eq: { company_id: c.uid }, limit: 100 })).sort(byDesc('created_at')).map(partnerLinkOut) };
  },
  async 'partner/respond'(c) { // الشركة بتوافق/ترفض/تلغي الربط
    await needCompany(c);
    const l = await F.get(c.env, `partner_links/${docId(c.body.id)}`);
    if (!l || l.company_id !== c.uid) throw new HttpError(404, 'not_found');
    const next = { accept: 'active', reject: 'rejected', revoke: 'revoked' }[c.body.action];
    if (!next) throw new HttpError(400, 'bad_action');
    if ((next === 'revoked' ? 'active' : 'pending') !== l.status) throw new HttpError(409, 'bad_state'); // الموافقة/الرفض على المعلّق بس، والإلغاء على المفعّل بس
    await F.run(c.env, [F.patch(`partner_links/${l.id}`, { status: next, decided_at: now() }, l._ut)]);
    return { ok: true, status: next };
  },

  async 'fines/mine'(c) {
    const u = await need(c, ['customer', 'driver']);
    const s = await loadSettings(c.env);
    const [rows, me] = await Promise.all([F.query(c.env, 'fines', { eq: { [u.role === 'driver' ? 'driver_id' : 'customer_id']: c.uid }, limit: 100 }), F.get(c.env, `users/${c.uid}`)]);
    rows.sort(byDesc('created_at'));
    return { enabled: fineOn(s), role: u.role, due: me?.fine_due || 0, credit: me?.dc_credit || 0, held: me?.dc_fines_held || 0, objectHours: s.fineObjectHours, sharePct: s.fineDriverSharePct, claims: rows.slice(0, 30).map(claimOut) };
  },
  // السواق: «اتحصّل» — العميل عوّضه مباشرة (كاش/تحويل) فالمطالبة بتتقفل من غير إعفاء ولا غرامة
  async 'fines/collected'(c) {
    await need(c, ['driver']);
    const cl = await F.get(c.env, `fines/${docId(c.body.orderId)}`);
    if (!cl) throw new HttpError(404, 'not_found');
    if (cl.driver_id !== c.uid) throw new HttpError(403, 'forbidden');
    if (!['open', 'customer_paid'].includes(cl.status)) throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`fines/${cl.id}`, { status: 'settled', note: 'collected', decided_at: now(), decided_by: c.uid }, cl._ut)]);
    return { ok: true };
  },
  // العميل: «عوّضت السواق» — بتستنى تأكيد السواق (من غير تأكيده المطالبة بتتطبّق لما المهلة تخلص)
  async 'fines/declare'(c) {
    await need(c, ['customer']);
    const cl = await F.get(c.env, `fines/${docId(c.body.orderId)}`);
    if (!cl) throw new HttpError(404, 'not_found');
    if (cl.customer_id !== c.uid) throw new HttpError(403, 'forbidden');
    if (cl.status !== 'open') throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`fines/${cl.id}`, { status: 'customer_paid', declared_at: now() }, cl._ut)]);
    bg(c, notify(c.env, [cl.driver_id], 'fine_declared', { no: orderNo(cl.order_id) }, { url: '/#/driver/dashboard' }));
    return { ok: true };
  },
  // السواق: «ماتحصّلش» — تطبيق التعويض والغرامة دلوقتي من غير ما يستنى المهلة
  async 'fines/apply'(c) {
    await need(c, ['driver']);
    const cl = await F.get(c.env, `fines/${docId(c.body.orderId)}`);
    if (!cl) throw new HttpError(404, 'not_found');
    if (cl.driver_id !== c.uid) throw new HttpError(403, 'forbidden');
    if (!['open', 'customer_paid'].includes(cl.status)) throw new HttpError(409, 'bad_state');
    return { ok: true, ...(await applyClaim(c.env, cl, await loadSettings(c.env), 'driver')) };
  },
  async 'fines/object'(c) {
    const u = await need(c, ['customer']);
    const cl = await F.get(c.env, `fines/${docId(c.body.orderId)}`);
    if (!cl) throw new HttpError(404, 'not_found');
    if (cl.customer_id !== c.uid) throw new HttpError(403, 'forbidden');
    const s = await loadSettings(c.env), note = str(c.body.note, 3, 300);
    if (cl.status !== 'applied') throw new HttpError(409, 'bad_state');
    if (cl.objected === true) throw new HttpError(409, 'already_objected');
    if (!(s.fineObjectHours > 0) || now() - (cl.applied_at || 0) > s.fineObjectHours * 3600000) throw new HttpError(409, 'objection_closed');
    await F.run(c.env, [F.patch(`fines/${cl.id}`, { objected: true, object_note: note, objected_at: now() }, cl._ut)]);
    toAdmins(c, 'fine_objection', { name: u.name, amount: cl.remaining || cl.amount }, '/#/admin/fines');
    return { ok: true };
  },
};
