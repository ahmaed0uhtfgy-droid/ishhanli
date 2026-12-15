// الأدمن: الطلبات والدفع والنزاعات والاسترداد
import { HttpError } from '../core.js';
import { F, now, walletCredit, walletTx, userOut, disputeOut, loadOrder, hydrateOrder, orderUpdate, orderOut, auditLog } from '../db.js';
import { loadSettings, effectiveCommissionPct, split } from '../logic.js';
import { notify, dispatchNewOrder, orderNo } from '../push.js';
import orderRoutes from './orders.js';
import { str, int, docId, uidOf, L, dcRefKey, byDesc, sha256hex, need, ADMIN_CANCELLABLE, releaseStmts, bg, collectedOf, refundInsert, afterRefundRequest, rewardReferral } from './helpers.js';

export default {

  // ---------- الأدمن يسجّل «موافقة السواق على الطلب» بالنيابة عنه (مثلاً اتفقوا بالتليفون): نفس مسار القبول بالظبط بكل فحوصاته، بس بهوية السواق المختار ----------
  async 'admin/order-assign'(c) {
    const admin = await need(c, ['admin']);
    const driverId = uidOf(c.body.driverId), orderId = docId(c.body.orderId), note = str(c.body.note, 5, 300);
    const drv = await F.get(c.env, `users/${driverId}`);
    if (!drv || drv.role !== 'driver' || drv.status !== 'active') throw new HttpError(409, 'bad_driver');
    const out = await orderRoutes['orders/accept']({ ...c, uid: driverId, adminAssign: true, body: { orderId, agree: true } }); // أي فحص بيفشل (حظر، حد عمولة، عربية، طلب اتاخد) بيرمي خطأه هنا
    await F.run(c.env, [auditLog(admin, 'order.assign', { targetType: 'order', targetId: orderId, note, meta: { driverId } })]);
    bg(c, notify(c.env, [driverId], 'admin_advanced', { no: orderNo(orderId) }, { url: `/#/order/${orderId}` }));
    return out;
  },

  // ---------- الأدمن يسجّل استلام/تسليم الشحنة بالنيابة عن السواق (سبب مكتوب إجباري + سجل تدقيق). مش بيحرّر فلوس: التسليم بالنيابة مش «متحقق منه» فالتحرير بيفضل بتأكيد العميل أو الأدمن ----------
  async 'admin/order-advance'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    const FROM = { picked_up: ['paid', 'heading_pickup'], delivered: ['picked_up', 'in_transit'] }, to = String(c.body.to || '');
    if (!FROM[to]?.includes(o.status) || !o.driverId) throw new HttpError(409, 'bad_state');
    const note = str(c.body.note, 5, 300);
    if (o.direct === true || (to === 'delivered' && o.cod?.amount > 0 && !o.codCollectedAt)) throw new HttpError(409, 'admin_use_driver'); // دفع مباشر/تحصيل: دفتر العمولة بيمشي بتأكيد السواق نفسه
    const drv = await F.get(c.env, `users/${o.driverId}`);
    if (to === 'picked_up' && drv?.account_type === 'company' && !o.handler) throw new HttpError(409, 'handler_required');
    const s = await loadSettings(c.env), t = now();
    const patch = { status: to, adminForced: { by: admin.uid, to, at: t, note } };
    if (to === 'picked_up') { patch.pickedUpAt = t; patch.startedAt = t; patch.deadlineAt = t + Math.round(((o.distanceKm || 0) / s.avgSpeedKmh) * 60 + s.deliveryBufferMin) * 60000; }
    else { patch.deliveredAt = t; if (o.service !== 'passengers') { patch.deliveredWithoutCode = true; patch.noCodeReason = 'admin'; } } // من غير تحقق = مفيش تحرير تلقائي
    await F.run(c.env, [...orderUpdate(c.env, o, patch, L(to, admin.uid, { note: 'admin_forced' })), auditLog(admin, 'order.advance', { targetType: 'order', targetId: o.id, note, meta: { to, from: o.status } })]);
    const tpl = o.service === 'passengers' ? `${to}_p` : to;
    bg(c, notify(c.env, [o.customerId], tpl, { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    bg(c, notify(c.env, [o.driverId], 'admin_advanced', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, status: to };
  },

  // الوصول لطلب معيّن: رقم الطلب كامل (id)، أو موبايل العميل/السواق (آخر 50 طلب ليه). رقم الـ6 حروف بيتدوّر عليه في آخر 300 طلب أو يوم محدد من تبويب الطلبات
  async 'admin/find'(c) {
    const admin = await need(c, ['admin']);
    const q = String(c.body.q ?? '').trim().replace(/^#/, '').slice(0, 60), E = c.env;
    if (q.length < 3) throw new HttpError(400, 'bad_input');
    const brief = (r) => { const o = orderOut(hydrateOrder(r), admin, { brief: true }); return { id: o.id, no: orderNo(o.id), status: o.status, price: o.price, createdAt: o.createdAt, customerName: o.customerName, customerPhone: o.customerPhone, driverName: o.driverName || '' }; };
    if (/^[A-Za-z0-9]{15,40}$/.test(q)) { const r = await F.get(E, `orders/${q}`); return { orders: r ? [brief(r)] : [], users: [] }; }
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 8) {
      const us = (await F.query(E, 'users', { eq: { phone: digits }, limit: 5 })).concat(digits.startsWith('0') ? [] : await F.query(E, 'users', { eq: { phone: '0' + digits }, limit: 5 }));
      const seen = new Map(); for (const u of us) seen.set(u.uid, u);
      const lists = await Promise.all([...seen.keys()].slice(0, 3).flatMap((uid) => [F.query(E, 'orders', { eq: { customer_id: uid }, limit: 50 }), F.query(E, 'orders', { eq: { driver_id: uid }, limit: 50 })]));
      const ord = new Map(); for (const r of lists.flat()) ord.set(r._id, r);
      return { users: [...seen.values()].map((u) => ({ uid: u.uid, name: u.name || '', phone: u.phone || '', role: u.role, status: u.status, createdAt: u.created_at })), orders: [...ord.values()].sort(byDesc('created_at')).slice(0, 50).map(brief) };
    }
    const rows = (await F.query(E, 'orders', { order: ['created_at', 'desc'], limit: 300 })).filter((r) => String(r._id).toLowerCase().startsWith(q.toLowerCase()));
    return { orders: rows.map(brief), users: [] };
  },

  // إلغاء طلب سواقه متوقف ولسه ما استلمش الشحنة: استرداد كامل لو المبلغ محجوز، من غير رسوم ولا إلغاء محسوب على حد
  async 'admin/order-cancel'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId)), note = str(c.body.note, 5, 300);
    if (!o.driverId || !ADMIN_CANCELLABLE.includes(o.status)) throw new HttpError(409, 'bad_state');
    const drv = await F.get(c.env, `users/${o.driverId}`);
    if (drv?.status === 'active') throw new HttpError(409, 'driver_still_active');
    const refund = o.escrowStatus === 'held';
    await F.run(c.env, [
      ...orderUpdate(c.env, o, { status: 'cancelled', cancelledBy: 'admin', cancelReason: note, ...(refund ? { escrowStatus: 'refund_pending' } : {}) }, L('cancelled', admin.uid, { note: 'admin_cancel_driver_stopped', reason: note })),
      ...(refund ? [refundInsert(c.env, o, 'driver_stopped')] : []),
      auditLog(admin, 'order.cancel', { targetType: 'order', targetId: o.id, note, meta: { driverId: o.driverId, refund: refund ? collectedOf(o) : 0 } }),
    ]);
    if (refund) afterRefundRequest(c, o);
    bg(c, notify(c.env, [o.customerId, o.driverId], 'order_cancelled_admin', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, refund };
  },

  async 'admin/payment'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status !== 'payment_review') throw new HttpError(409, 'bad_state');
    const pre = o.payMode === 'before'; // دفع مقدم: التأكيد بيفتح الطلب للسواقين. دفع بعد القبول: بيبدأ التنفيذ.
    let patch, logStatus;
    if (c.body.action === 'confirm') { patch = { status: pre ? 'open' : 'paid', escrowStatus: 'held', paidAt: now(), paymentConfirmedBy: admin.uid }; logStatus = patch.status; }
    else if (c.body.action === 'reject') { patch = { status: pre ? 'awaiting_payment' : 'accepted', paymentRejectReason: str(c.body.note ?? '', 0, 200), paymentProof: null, paymentRef: null }; logStatus = 'payment_rejected'; }
    else throw new HttpError(400, 'bad_action');
    const oldRefKey = c.body.action === 'reject' && String(o.paymentRef ?? '').replace(/\s+/g, '').length >= 4 ? await dcRefKey('op', o.paymentRef) : null; // الرفض بيحرّر المرجع عشان العميل يبعت التحويل الصحيح (زي cp/confirm)
    await F.run(c.env, [orderUpdate(c.env, o, patch, L(logStatus, admin.uid, pre && c.body.action === 'confirm' ? { note: 'prepaid_confirmed' } : {})),
      ...(oldRefKey ? [F.del(`op_ref/${oldRefKey}`)] : []),
      auditLog(admin, c.body.action === 'confirm' ? 'payment.confirm' : 'payment.reject', { targetType: 'order', targetId: o.id, note: String(c.body.note ?? ''), meta: { price: o.price, prepaid: pre } })]);
    const url = `/#/order/${o.id}`;
    if (c.body.action === 'confirm') {
      if (pre) {
        bg(c, notify(c.env, [o.customerId], 'prepaid_open', { no: orderNo(o.id) }, { url }));
        bg(c, loadSettings(c.env).then((s) => dispatchNewOrder(c.env, { id: o.id, service: o.service, size: o.size, vehicleClass: o.vehicleClass, passengers: o.passengers, pickup: o.pickup, dropoff: o.dropoff, price: o.price }, s)));
      } else {
        bg(c, notify(c.env, [o.driverId], 'paid_driver', { no: orderNo(o.id) }, { url }));
        bg(c, notify(c.env, [o.customerId], 'paid_customer', { no: orderNo(o.id) }, { url }));
      }
    } else bg(c, notify(c.env, [o.customerId], 'payment_rejected', { no: orderNo(o.id) }, { url }));
    return { ok: true };
  },

  async 'admin/order-price'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (!['open', 'accepted', 'awaiting_payment'].includes(o.status) || o.escrowStatus === 'held') throw new HttpError(409, 'bad_state'); // بعد الدفع السعر ثابت
    const price = int(c.body.price, 1, 10000000, 'bad_price');
    const amountDue = Math.max(0, price - (o.discount || 0)); // لو فيه كوبون، الخصم يفضل ثابت والمبلغ المطلوب يتحدّث
    await F.run(c.env, [...orderUpdate(c.env, o, { price, amountDue, priceOverridden: true, priceNote: str(c.body.note ?? '', 0, 200) }, L(o.status, admin.uid, { note: 'price_override', price })),
      auditLog(admin, 'order.price', { targetType: 'order', targetId: o.id, note: str(c.body.note ?? '', 0, 200), meta: { from: o.price, to: price, discount: o.discount || 0 } })]);
    bg(c, notify(c.env, [o.customerId, o.driverId].filter(Boolean), 'price_changed', { no: orderNo(o.id), price }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },

  // تحرير فلوس محجوزة بقرار أدمن (العميل استلم وما أكدش من غير نزاع). نفس دالة التحرير بتاعة تأكيد العميل (نفس العمولة والمحفظة)، وشرطها الذرّي بيمنع الصرف المزدوج لو العميل أكّد في نفس اللحظة.
  async 'admin/release'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status !== 'delivered' || o.escrowStatus !== 'held' || !o.driverId) throw new HttpError(409, 'bad_state'); // المتنازع عليه بيتحل من أداة النزاعات
    const note = str(c.body.note, 5, 300); // سبب مكتوب إجباري
    const s = await loadSettings(c.env);
    const { net, commission, stmts } = await releaseStmts(c.env, o, s, admin.uid, 'admin_release');
    stmts.push(auditLog(admin, 'order.release', { targetType: 'order', targetId: o.id, note, meta: { price: o.price, net, commission, guard: o.guard || null, deliveredWithoutCode: !!o.deliveredWithoutCode } }));
    await F.run(c.env, stmts);
    bg(c, notify(c.env, [o.driverId], 'completed', { net, no: orderNo(o.id) }, { url: '/#/driver/wallet' }));
    bg(c, notify(c.env, [o.customerId], 'admin_released', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    bg(c, rewardReferral(c, o.customerId, o.id)); bg(c, rewardReferral(c, o.driverId, o.id));
    return { ok: true, net, commission };
  },

  async 'admin/disputes'(c) {
    await need(c, ['admin']);
    const [open, recent] = await Promise.all([F.query(c.env, 'disputes', { eq: { status: 'open' }, limit: 100 }), F.query(c.env, 'disputes', { order: ['created_at', 'desc'], limit: 100 })]);
    const seen = new Map(); for (const r of [...open, ...recent]) seen.set(r.id, r);
    const rows = [...seen.values()].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.created_at - a.created_at).slice(0, 100);
    const ids = [...new Set(rows.map((r) => r.order_id))];
    const orders = (await F.getMany(c.env, 'orders', ids)).filter(Boolean);
    const byId = Object.fromEntries(orders.map((o) => [o.id, orderOut(hydrateOrder(o), { role: 'admin' })]));
    const chats = {}; // المحادثة بتتجاب للنزاعات المفتوحة بس (أول 10) عشان نوفّر قراءات
    await Promise.all([...new Set(rows.filter((r) => r.status === 'open').map((r) => r.order_id))].slice(0, 10).map(async (oid) => {
      chats[oid] = (await F.query(c.env, `orders/${oid}/messages`, { order: ['seq', 'asc'], limit: 100 }))
        .map((m) => ({ from: m.sender_id === byId[oid]?.customerId ? 'customer' : m.sender_id === byId[oid]?.driverId ? 'driver' : 'admin', body: m.body, at: m.created_at }));
    }));
    return { disputes: rows.map((r) => ({ ...disputeOut(r), order: byId[r.order_id] || null, chat: chats[r.order_id] || [] })) };
  },

  // ---------- حسم النزاع: رد كامل للعميل / تحويل كامل للسواق / تقسيم بنسبة ----------
  async 'admin/dispute'(c) {
    const admin = await need(c, ['admin']);
    const d = await F.get(c.env, `disputes/${docId(c.body.id)}`);
    if (!d) throw new HttpError(404, 'not_found');
    if (d.status !== 'open') throw new HttpError(409, 'bad_state');
    const o = await loadOrder(c.env, d.order_id);
    if (o.status !== 'disputed') throw new HttpError(409, 'bad_state');
    const pct = c.body.decision === 'refund' ? 100 : c.body.decision === 'release' ? 0 : c.body.decision === 'split' ? int(c.body.customerPct, 1, 99) : null;
    if (pct === null) throw new HttpError(400, 'bad_decision');
    const note = str(c.body.note ?? '', 0, 500);
    const collected = collectedOf(o); // المبلغ اللي اتحصّل فعلاً (بعد خصم الكوبون لو موجود)
    const customerRefund = Math.round((collected * pct) / 100);
    const driverGross = collected - customerRefund;
    const drv = await F.get(c.env, `users/${o.driverId}`);
    const pct_ = effectiveCommissionPct(await loadSettings(c.env), o.commissionPct, drv);
    const { commission, net } = driverGross > 0 ? split(driverGross, pct_) : { commission: 0, net: 0 };
    const writes = [
      F.patch(`disputes/${d.id}`, { status: 'resolved', decision: c.body.decision, customer_pct: pct, customer_refund: customerRefund, driver_net: net, commission, note, refund_paid: customerRefund === 0, resolved_by: admin.uid, resolved_at: now() }, d._ut), // شرط: لسه مفتوح
      ...orderUpdate(c.env, o, { status: 'resolved', escrowStatus: 'settled', commission, driverNet: net, customerRefund, resolution: c.body.decision }, L('resolved', admin.uid)),
    ];
    if (net > 0) writes.push(walletCredit(o.driverId, net), walletTx({ uid: o.driverId, type: 'dispute_earning', orderId: o.id, amount: net, gross: driverGross, commission }));
    // M3: التجميد علم واحد على السواق: حسم بلاغ فقدان ما يفكّوش لو فيه بلاغ فقدان تاني لسه مفتوح على نفس السواق (بيفضل مجمّد على الطلب التاني)
    if (d.reason === 'missing') {
      const others = (await F.query(c.env, 'disputes', { eq: { driver_id: d.driver_id, status: 'open', reason: 'missing' }, limit: 5 })).filter((x) => x.id !== d.id);
      writes.push(F.patch(`users/${d.driver_id}`, others.length ? { wallet_frozen: true, wallet_frozen_order: others[0].order_id } : { wallet_frozen: false, wallet_frozen_order: null }, drv?._ut)); // بشرط نسخة: لو بلاغ جديد اتفتح في نفس اللحظة = 409 conflict ويعيد الأدمن
    }
    writes.push(auditLog(admin, 'dispute.resolve', { targetType: 'order', targetId: o.id, note, meta: { decision: c.body.decision, customerRefund, driverNet: net } }));
    try { await F.run(c.env, writes); } catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'conflict'); throw e; }
    bg(c, notify(c.env, [o.customerId], 'dispute_resolved_customer', { no: orderNo(o.id), amount: customerRefund }, { url: `/#/order/${o.id}` }));
    if (o.driverId) bg(c, notify(c.env, [o.driverId], 'dispute_resolved_driver', { no: orderNo(o.id), amount: net }, { url: `/#/order/${o.id}` }));
    return { ok: true, customerRefund, driverNet: net };
  },

  // ملف أدلة كامل للطلب (للشرطة/المحامي): التفاصيل المتفق عليها وموافقة السواق، هوية الطرفين، السجل، الصور، مسار الـGPS، الأكواد. بصمة نزاهة (hash) في الآخر.
  async 'admin/evidence'(c) {
    const admin = await need(c, ['admin']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    const [cust, drv, disputes, trail, last] = await Promise.all([F.get(c.env, `users/${o.customerId}`), o.driverId ? F.get(c.env, `users/${o.driverId}`) : null,
      F.query(c.env, 'disputes', { eq: { order_id: o.id }, limit: 20 }), F.query(c.env, 'order_trail', { eq: { order_id: o.id }, limit: 600 }), F.get(c.env, `live_locations/${o.id}`)]);
    const bundle = {
      generatedAt: now(), generatedBy: admin.uid, orderId: o.id,
      order: orderOut(o, { uid: admin.uid, role: 'admin' }),
      agreement: { description: o.description, itemsCount: o.itemsCount || 1, declaredValue: o.declaredValue || 0, photos: o.photos || [], driverAgreedAt: o.driverAgreedAt || null, manifestHash: o.manifestHash || null },
      codes: { startVerified: o.startVerified || null, deliveryVerified: o.deliveryVerified || null, deliveredWithoutCode: !!o.deliveredWithoutCode, noCodeReason: o.noCodeReason || o.noStartCodeReason || null },
      customer: cust ? userOut(cust) : null, driver: drv ? userOut(drv) : null, handler: o.handler || null,
      disputes: disputes.map(disputeOut), lastLocation: last ? { lat: last.lat, lng: last.lng, at: last.at } : null,
      trail: trail.sort((a, b) => a.at - b.at).map((p) => ({ lat: p.lat, lng: p.lng, at: p.at })),
    };
    await F.run(c.env, [auditLog(admin, 'evidence.export', { targetType: 'order', targetId: o.id })]);
    return { evidence: bundle, integrity: await sha256hex(JSON.stringify(bundle)) };
  },

  async 'admin/dispute-refund'(c) { // الأدمن يأكد إنه رد المبلغ للعميل يدوياً (InstaPay)
    const admin = await need(c, ['admin']);
    const d = await F.get(c.env, `disputes/${docId(c.body.id)}`);
    if (!d || d.status !== 'resolved' || d.refund_paid) throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`disputes/${d.id}`, { refund_paid: true, refund_paid_at: now() }, d._ut), auditLog(admin, 'dispute.refund_paid', { targetType: 'dispute', targetId: d.id, meta: { orderId: d.order_id, amount: d.customer_refund } })]);
    try { const o = await loadOrder(c.env, d.order_id); bg(c, notify(c.env, [o.customerId], 'dispute_refund_paid', { no: orderNo(o.id), amount: d.customer_refund }, { url: `/#/order/${o.id}` })); } catch { /* الطلب مش موجود: مفيش حد نبلّغه */ }
    return { ok: true };
  },

  // ---------- استرجاع الفلوس (يدوي على InstaPay) ----------
  async 'admin/refunds'(c) {
    await need(c, ['admin']);
    const [p, r] = await Promise.all([F.query(c.env, 'refunds', { eq: { status: 'pending' }, limit: 200 }), F.query(c.env, 'refunds', { order: ['created_at', 'desc'], limit: 200 })]);
    const seen = new Map(); for (const x of [...p, ...r]) seen.set(x.id, x);
    const rows = [...seen.values()].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.created_at - a.created_at).slice(0, 200);
    const us = await F.getMany(c.env, 'users', rows.map((x) => x.customer_id));
    return { refunds: rows.map((x, i) => ({ id: x.id, orderId: x.order_id, customerId: x.customer_id, customerName: us[i]?.name ?? null, customerPhone: us[i]?.phone ?? null, amount: x.amount, reason: x.reason, status: x.status, note: x.note, createdAt: x.created_at, paidAt: x.paid_at })) };
  },
  async 'admin/refund'(c) { // الأدمن حوّل المبلغ للعميل فعلاً => "تم"
    const admin = await need(c, ['admin']);
    const f = await F.get(c.env, `refunds/${docId(c.body.id)}`);
    if (!f) throw new HttpError(404, 'not_found');
    if (f.status !== 'pending') throw new HttpError(409, 'bad_state');
    const o = await loadOrder(c.env, f.order_id);
    await F.run(c.env, [
      F.patch(`refunds/${f._id}`, { status: 'paid', note: str(c.body.note ?? '', 0, 200), paid_at: now(), paid_by: admin.uid }, f._ut), // شرط: لسه معلّق
      ...orderUpdate(c.env, o, o.escrowStatus === 'refund_pending' ? { escrowStatus: 'refunded' } : {}, L(o.status, admin.uid, { note: 'refund_paid' })), // لو الطلب فيه رسوم إلغاء (settled) بنسيبه زي ما هو عشان الإيراد يفضل محسوب
      auditLog(admin, 'refund.paid', { targetType: 'order', targetId: f.order_id, note: str(c.body.note ?? '', 0, 200), meta: { amount: f.amount, customerId: f.customer_id } }),
    ]);
    bg(c, notify(c.env, [f.customer_id], 'refund_paid', { no: orderNo(f.order_id), amount: f.amount }, { url: `/#/order/${f.order_id}` }));
    return { ok: true };
  },
};
