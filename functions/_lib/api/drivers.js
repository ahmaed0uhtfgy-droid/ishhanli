// السواق والعروض وأسطول الشركة
import { HttpError, newId } from '../core.js';
import { F, now, rateTake, fleetOut, txOut, loadOrder, hydrateOrder, orderUpdate } from '../db.js';
import { docState, ALL_DOC_KEYS, REF_FIELD, DOC_LABELS } from '../docs.js';
import { loadSettings, effectiveCommissionPct, canServe } from '../logic.js';
import { ownFiles } from '../files.js';
import { notify, notifyOrderTaken, notifyOpenNearby, orderNo } from '../push.js';
import { trustOf } from '../trust.js';
import { str, int, docId, fileRef, point, phoneOf, L, offerKey, codGate, dcGate, cfBlockedNow, cfGate, cfCount, cfNotifyCrossed, dcCount, dcSlot, dcNotifyCrossed, parseObjJson, fineOn, curFine, radiusGate, s0Block, offerId, need, needCompany, manifestHash, activeJobsOf, driverSlot, bg, toAdmins } from './helpers.js';

export default {

  // ---------- سواقين شركة الشحن: كل سواق بيانات كاملة (بطاقة/رخصة/لوحة) — والشركة بتحدد مين استلم كل شحنة ----------
  async 'fleet/list'(c) {
    const u = await needCompany(c);
    const rows = (await F.query(c.env, 'fleet_drivers', { eq: { company_uid: u.uid }, limit: 100 })).filter((r) => r.active !== false);
    return { drivers: rows.sort((a, b) => b.created_at - a.created_at).map(fleetOut) };
  },
  async 'fleet/add'(c) {
    const u = await needCompany(c), b = c.body;
    const name = str(b.name, 2, 80), phone = phoneOf(b.phone), plate = str(b.plate, 3, 20), vehicleType = str(b.vehicleType, 2, 40);
    const nid = String(b.nationalId ?? '').replace(/\D/g, '');
    if (!/^[23]\d{13}$/.test(nid)) throw new HttpError(400, 'bad_national_id');
    const idRef = fileRef(b.idRef), licenseRef = fileRef(b.licenseRef), vehiclePhotoRef = b.vehiclePhotoRef ? fileRef(b.vehiclePhotoRef) : null;
    await ownFiles(c.env, u.uid, [idRef, licenseRef, vehiclePhotoRef]);
    const active = (await F.query(c.env, 'fleet_drivers', { eq: { company_uid: u.uid }, limit: 100 })).filter((r) => r.active !== false);
    if (active.length >= 50) throw new HttpError(409, 'fleet_full');
    if (active.some((r) => r.national_id === nid)) throw new HttpError(409, 'duplicate');
    const id = newId();
    await F.run(c.env, [F.create(`fleet_drivers/${id}`, { id, company_uid: u.uid, name, phone, national_id: nid, plate, vehicle_type: vehicleType, id_ref: idRef, license_ref: licenseRef, vehicle_photo_ref: vehiclePhotoRef, active: true, created_at: now() })]);
    return { ok: true, id };
  },
  async 'fleet/remove'(c) { // إيقاف (مش مسح): السجل بيفضل عشان الشحنات القديمة تفضل مربوطة بسواقها
    const u = await needCompany(c);
    const r = await F.get(c.env, `fleet_drivers/${docId(c.body.id)}`);
    if (!r || r.company_uid !== u.uid) throw new HttpError(404, 'not_found');
    await F.run(c.env, [F.patch(`fleet_drivers/${r.id}`, { active: false, removed_at: now() })]);
    return { ok: true };
  },

  // ---------- عروض الأسعار: السعر اقتراحي من الموقع، والسواق يقدر يقترح سعر مختلف، والعميل يختار ----------
  async 'offers/create'(c) {
    const u = await need(c, ['driver']);
    const s = await loadSettings(c.env);
    if (!s.offersEnabled) throw new HttpError(403, 'offers_disabled');
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status !== 'open') throw new HttpError(409, 'order_not_open');
    if (o.escrowStatus === 'held' || o.payMode === 'before') throw new HttpError(409, 'prepaid_fixed'); // السعر ثابت لأنه اتدفع مقدماً
    if (o.service === 'passengers' && !canServe(u.vehicleType, o)) throw new HttpError(403, 'vehicle_mismatch');
    await codGate(c.env, c.uid, s, o);
    await dcGate(c.env, c.uid, s);
    await cfGate(c.env, c.uid, s);
    await radiusGate(c, s, o);
    const lo = Math.max(Math.ceil(s.minPrice), Math.ceil((o.price * s.offerMinPct) / 100)), hi = Math.ceil((o.price * s.offerMaxPct) / 100);
    if (o.service !== 'passengers' && c.body.agree !== true) throw new HttpError(400, 'must_agree');
    const price = int(c.body.price, lo, hi, 'offer_out_of_range');
    const note = str(c.body.note ?? '', 0, 200);
    const key = offerKey(o.id, c.uid), mine = await F.get(c.env, `offers/${key}`), t = now();
    await F.run(c.env, [
      F.guard({ _ut: o._ut }, `orders/${o.id}`), // لو الطلب اتغيّر (اتقبل/اتلغى) في نفس اللحظة العملية تفشل
      mine && mine.status === 'pending' ? F.patch(`offers/${key}`, { price, note, updated_at: t, agreed_at: t, manifest_hash: await manifestHash(o) }, mine._ut)
        : F.set(`offers/${key}`, { id: key, order_id: o.id, driver_id: c.uid, price, note, status: 'pending', created_at: t, updated_at: t, agreed_at: t, manifest_hash: await manifestHash(o) }),
    ]);
    bg(c, notify(c.env, [o.customerId], 'offer', { price, no: orderNo(o.id), driver: u.name }, { url: `/#/order/${o.id}`, tag: 'offer-' + o.id }));
    return { ok: true, min: lo, max: hi };
  },
  async 'offers/withdraw'(c) {
    await need(c, ['driver']);
    const f = await F.get(c.env, `offers/${offerKey(docId(c.body.orderId), c.uid)}`);
    if (!f || f.status !== 'pending') throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`offers/${f._id}`, { status: 'withdrawn', updated_at: now() }, f._ut)]);
    try { const o = await loadOrder(c.env, docId(c.body.orderId)); if (o.status === 'open') bg(c, notify(c.env, [o.customerId], 'offer_withdrawn', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` })); } catch { /* الطلب مش موجود */ }
    return { ok: true };
  },
  async 'offers/accept'(c) {
    await need(c, ['customer']);
    const f = await F.get(c.env, `offers/${offerId(c.body.offerId).key}`);
    if (!f) throw new HttpError(404, 'not_found');
    if (f.status !== 'pending') throw new HttpError(409, 'bad_state');
    const o = await loadOrder(c.env, f.order_id);
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.status !== 'open') throw new HttpError(409, 'order_not_open');
    const d = await F.get(c.env, `users/${f.driver_id}`);
    if (!d || d.role !== 'driver' || d.status !== 'active') throw new HttpError(409, 'driver_unavailable');
    if (await cfBlockedNow(c.env, d.uid, d, await loadSettings(c.env))) throw new HttpError(409, 'driver_unavailable'); // شركة وصلت لحد رسوم الشركات بعد ما بعتت عرضها
    if (s0Block(await loadSettings(c.env), d)) throw new HttpError(409, 'driver_unavailable'); // السواق اتوقف (عمولة غير مسدّدة) بعد ما بعت عرضه: العميل يختار عرض غيره
    await codGate(c.env, d.uid, await loadSettings(c.env), o).catch((e) => { throw e instanceof HttpError ? new HttpError(409, 'driver_unavailable') : e; }); // اتأخر في سداد الدفع عند الاستلام بعد ما بعت عرضه
    const slot = await driverSlot(c.env, d.uid, await loadSettings(c.env), o.id); // السواق مشغول بطلب تاني؟ العميل يختار عرض غيره
    const others = (await F.query(c.env, 'offers', { eq: { order_id: o.id }, limit: 100 })).filter((r) => r.status === 'pending' && r._id !== f._id);
    const amountDue = Math.max(0, f.price - Math.min(o.discount || 0, f.price)); // لو فيه كوبون: الخصم يفضل مطبّق على السعر المتفق عليه
    const sCf = await loadSettings(c.env), cf = await cfCount(c.env, sCf, d, d.uid, f.price), dc = dcCount(sCf, d, d.uid, o, amountDue);
    await F.run(c.env, [
      F.patch(`offers/${f._id}`, { status: 'accepted', updated_at: now() }, f._ut), // شرط: العرض لسه معلّق
      ...orderUpdate(c.env, o, { ...cf.patch, ...dc.patch, status: o.direct === true ? 'paid' : 'accepted', ...(o.direct === true && fineOn(await loadSettings(c.env)) ? { fineDue: await curFine(c.env, o.customerId) } : {}), driverId: d.uid, driverName: d.name, driverPhone: d.phone, driverVehicle: d.vehicle_type, driverVehiclePhoto: d.vehicle_photo_ref || null, acceptedAt: now(), price: f.price, amountDue, priceNegotiated: true, driverAgreedAt: f.agreed_at || null, manifestHash: f.manifest_hash || null }, L(o.direct === true ? 'paid' : 'accepted', c.uid, { note: 'offer', price: f.price })),
      ...others.map((r) => F.patch(`offers/${r._id}`, { status: 'rejected', updated_at: now() })),
      ...dcSlot(slot, dc, cf),
    ]);
    cfNotifyCrossed(c, sCf, d.uid, cf);
    dcNotifyCrossed(c, sCf, d.uid, dc);
    bg(c, notify(c.env, [d.uid], 'offer_accepted', { price: f.price, no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    bg(c, notify(c.env, others.map((r) => r.driver_id), 'offer_rejected', { no: orderNo(o.id) }, { url: '/#/driver' }));
    bg(c, notifyOrderTaken(c.env, o, sCf, [d.uid, ...others.map((r) => r.driver_id)])); // السواقين التانيين اللي ماقدّموش عرض
    return { ok: true };
  },
  async 'offers/reject'(c) {
    await need(c, ['customer']);
    const f = await F.get(c.env, `offers/${offerId(c.body.offerId).key}`);
    if (!f) throw new HttpError(404, 'not_found');
    const ord = await F.get(c.env, `orders/${f.order_id}`);
    if (f.status !== 'pending' || !ord || ord.customer_id !== c.uid) throw new HttpError(409, 'bad_state');
    await F.run(c.env, [F.patch(`offers/${f._id}`, { status: 'rejected', updated_at: now() }, f._ut)]);
    bg(c, notify(c.env, [f.driver_id], 'offer_rejected', { no: orderNo(f.order_id) }, { url: '/#/driver' }));
    return { ok: true };
  },

  // ---------- "متاح لاستقبال الطلبات" (زي أوبر) + آخر موقع معروف ----------
  async 'driver/presence'(c) {
    await need(c, ['driver']);
    if (c.body.online === undefined) {
      const r = await F.get(c.env, `driver_presence/${c.uid}`);
      return { online: !!r?.online, seenAt: r?.seen_at || null };
    }
    const online = c.body.online === true;
    const ts = Number.isFinite(+c.body.ts) && +c.body.ts > 0 ? Math.floor(+c.body.ts) : null; // توقيت الجهاز: رسالة أقدم من اللي اتسجّل ما تمسحش الأحدث
    let prev = null;
    if (ts) { prev = await F.get(c.env, `driver_presence/${c.uid}`); if (prev?.client_ts > ts) return { online: !!prev.online, stale: true }; }
    const data = { uid: c.uid, online, seen_at: now(), ...(ts ? { client_ts: ts } : {}) };
    if (c.body.lat != null) { const p = point(c.body, false); data.lat = p.lat; data.lng = p.lng; data.loc_at = now(); } // من غير إحداثيات: بنحتفظ بآخر موقع معروف
    await F.run(c.env, [F.patch(`driver_presence/${c.uid}`, data)]);
    // لسه بقى «متاح» (كان مش متاح أو النبض واقف من +10 دقايق) ومعاه موقع: نبلّغه بالطلبات المفتوحة القريبة اللي تناسبه. من غير قراءات زيادة (prev متقري أصلاً)
    if (online && ts && data.lat != null && !(prev?.online && prev.seen_at > now() - 600000)) {
      const [u, s] = await Promise.all([F.get(c.env, `users/${c.uid}`), loadSettings(c.env)]);
      if (u?.status === 'active') bg(c, notifyOpenNearby(c.env, c.uid, { lat: data.lat, lng: data.lng }, u.vehicle_type, s));
    }
    return { online };
  },

  // لوحة بيانات السواق: كل حاجة تخصه في قراءة واحدة (قراءة فقط — ما بتغيّر أي رصيد)
  async 'driver/dashboard'(c) {
    await need(c, ['driver']);
    const s = await loadSettings(c.env);
    const [row, w, tx, wd, orders, disputes] = await Promise.all([
      F.get(c.env, `users/${c.uid}`), F.get(c.env, `wallets/${c.uid}`),
      F.query(c.env, `wallets/${c.uid}/tx`, { order: ['at', 'desc'], limit: 300 }),
      F.query(c.env, 'withdrawals', { eq: { uid: c.uid }, limit: 100 }),
      F.query(c.env, 'orders', { eq: { driver_id: c.uid }, limit: 200 }),
      F.query(c.env, 'disputes', { eq: { driver_id: c.uid }, limit: 100 }),
    ]);
    const activeRows = (await activeJobsOf(c.env, c.uid)).map(hydrateOrder);
    const t = now(), DAY = 86400000, EARN = ['earning', 'dispute_earning', 'cancel_compensation', 'mismatch_compensation'];
    const ms = (v) => (!v ? NaN : v.toDate ? v.toDate().getTime() : v instanceof Date ? v.getTime() : new Date(v).getTime());
    const blank = () => ({ trips: 0, gross: 0, commission: 0, net: 0 });
    const earn = { d1: blank(), d7: blank(), d30: blank() };
    for (const r of tx.map(txOut)) {
      if (!EARN.includes(r.type)) continue;
      const at = ms(r.at); if (isNaN(at)) continue;
      for (const [k, span] of [['d1', DAY], ['d7', 7 * DAY], ['d30', 30 * DAY]]) if (t - at <= span) { const p = earn[k]; p.net += r.amount; p.gross += r.gross || 0; p.commission += r.commission || 0; if (r.type === 'earning') p.trips += 1; }
    }
    earn.all = { trips: row.completed_orders || 0, net: w?.total_earned || 0 }; // إجمالي مدى الحياة من المحفظة نفسها
    const os = orders.map(hydrateOrder);
    const rated = os.filter((o) => o.rateByCustomer).sort((a, b) => (b.rateByCustomer.at || 0) - (a.rateByCustomer.at || 0)).slice(0, 8)
      .map((o) => ({ no: orderNo(o.id), stars: o.rateByCustomer.stars, comment: o.rateByCustomer.comment || '', at: o.rateByCustomer.at, onTime: o.rateByCustomer.onTime ?? null, intact: o.rateByCustomer.intact ?? null, polite: o.rateByCustomer.polite ?? null }));
    const pct = (x, n) => (n ? Math.round((x / n) * 100) : null);
    const win = t - (row.mm_start || 0) > 30 * DAY ? 0 : row.mm_n || 0;
    return {
      profile: { name: row.name, phone: row.phone, status: row.status, accountType: row.account_type || 'individual', companyName: row.company_name || null, vehicleType: row.vehicle_type || null, phoneVerified: !!row.phone_verified, createdAt: row.created_at,
        docs: { id: !!row.id_ref, license: !!row.license_ref, vehicleReg: !!row.vehicle_reg_ref, vehiclePhoto: !!row.vehicle_photo_ref }, walletFrozen: !!row.wallet_frozen },
      wallet: { balance: w?.balance || 0, totalEarned: w?.total_earned || 0, pendingWithdrawals: wd.filter((x) => x.status === 'pending').reduce((a, x) => a + (x.amount || 0), 0), paidWithdrawals: wd.filter((x) => x.status === 'paid').reduce((a, x) => a + (x.amount || 0), 0) },
      earnings: earn,
      orders: {
        active: activeRows.slice(0, 10).map((o) => ({ id: o.id, no: orderNo(o.id), status: o.status, price: o.price, pickup: o.pickup?.address || '', dropoff: o.dropoff?.address || '', scheduledAt: o.scheduledAt || null, late: !!o.late })),
        activeCount: activeRows.length, maxActive: row.unreviewed ? 1 : s.maxActiveJobs,
        completed: row.completed_orders || 0, cancelledByYou: row.cancel_count || 0, lateCount: os.filter((o) => o.late === true).length, sample: os.length,
        disputesOpen: disputes.filter((d) => d.status === 'open').length, disputesTotal: disputes.length,
      },
      ratings: { avg: row.rating_count ? Math.round((row.rating_sum / row.rating_count) * 10) / 10 : null, count: row.rating_count || 0, recent: rated,
        quick: row.q_n ? { n: row.q_n, onTime: pct(row.q_ontime || 0, row.q_n), intact: pct(row.q_intact || 0, row.q_n), polite: pct(row.q_polite || 0, row.q_n) } : null },
      trust: { ...trustOf(row, s), commissionPct: effectiveCommissionPct(s, s.commissionPct, row) },
      protection: { mismatchUsed: win, mismatchLimit: s.mismatchMaxPer30d },
    };
  },

  // السواق (حتى وهو pending) يرفع بديل لمستند مرفوض/مطلوب/ناقص. من غير need() لأنه بيرفض الحساب غير المفعّل؛ الفحص هنا يدوي.
  async 'driver/doc-upload'(c) {
    const u = await F.get(c.env, `users/${c.uid}`);
    if (!u || u.role !== 'driver') throw new HttpError(403, 'forbidden');
    if (!['pending', 'active'].includes(u.status)) throw new HttpError(403, 'account_not_active');
    const doc = String(c.body.doc ?? '');
    if (!ALL_DOC_KEYS.includes(doc)) throw new HttpError(400, 'bad_doc');
    const company = u.account_type === 'company', st = docState(await loadSettings(c.env), company ? 'company' : 'individual', doc);
    if (!st || st === 'off') throw new HttpError(400, 'doc_not_allowed');
    const ref = fileRef(c.body.ref);
    if (c.env.API_RATE_DISABLED !== '1') await rateTake(c.env, 'docup', c.uid, 600e3, 20, 'too_many_requests');
    await ownFiles(c.env, c.uid, [ref]);
    for (let i = 0; i < 4; i++) {
      const r = i ? await F.get(c.env, `users/${c.uid}`) : u;
      const review = parseObjJson(r.docs_review) || {}, status = review[doc]?.status;
      if (r[REF_FIELD[doc]] && !['rejected', 'requested'].includes(status)) throw new HttpError(409, status === 'approved' ? 'doc_approved' : 'doc_under_review');
      review[doc] = { status: 'pending', at: now() };
      try { await F.run(c.env, [F.patch(`users/${c.uid}`, { [REF_FIELD[doc]]: ref, docs_review: JSON.stringify(review) }, r._ut)]); break; }
      catch (e) { if (e.code !== 'conflict') throw e; if (i === 3) throw new HttpError(409, 'conflict'); }
    }
    const [ar, en] = DOC_LABELS[doc];
    toAdmins(c, 'doc_uploaded', { name: u.name || '', doc: ar, docEn: en }, '/#/admin/users');
    return { ok: true, review: { status: 'pending' } };
  },
};
