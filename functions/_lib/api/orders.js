// الطلبات من ناحية العميل والسواق (+ الشات والبلاغات والاستغاثة)
import { HttpError, newId } from '../core.js';
import { F, now, rateLimit, rateTake, rateTakeMulti, ratePeekMulti, walletCredit, walletTx, loadOrder, hydrateOrder, orderUpdate, orderOut, auditLog } from '../db.js';
import { loadSettings, distanceKm, calcPrice, calcPassengerPrice, canServe, cancelSplit, haversineM, dueOf, lateKinds, guardOf, cpOn, cpBlocked, fineCredit } from '../logic.js';
import { ownFiles } from '../files.js';
import { QUOTA, orderCreateWindows } from '../quotas.js';
import { notify, dispatchNewOrder, notifyOrderTaken, orderNo } from '../push.js';
import { isDay, cairoDayRange } from '../day.js';
import { trustOf } from '../trust.js';
import { str, idemId, dupOrder, int, docId, uidOf, fileRef, fileRefs, point, L, offerKey, codOf, codGate, dcGate, cfGate, cfCount, cfNotifyCrossed, dcCount, dcSlot, dcNotifyCrossed, fineOn, curFine, driverLoc, radiusGate, dcRefKey, byDesc, sha256hex, dayKey, need, needCompany, viewer, REPORT_REASONS, CHAT_OPEN, ACTIVE, NEXT, codeNeeded, deliveryCodeOf, safeEq, releaseStmts, directDoneStmts, dcNotifyLimit, manifestHash, ACTIVE_JOB, activeJobsOf, driverSlot, bg, normCode, collectedOf, applyCoupon, refundInsert, afterRefundRequest, expireOrder, sweepExpired, claimStmt, toAdmins, rewardReferral } from './helpers.js';

// أحدث N طلب: بيجرّب الترتيب في Firestore (محتاج فهرس مركّب)، ولو الفهرس لسه ما اتعملش بيرجع للسلوك القديم (عيّنة بالمعرّف) ومابيعيدش المحاولة قبل 5 دقايق.
// من غير الترتيب كان العميل/الشركة اللي عنده أكتر من الحد بيفقد أحدث طلباته. الفهارس المطلوبة: orders (customer_id ↑ + created_at ↓)، (driver_id ↑ + updated_at ↓)، (status ↑ + created_at ↓).
let orderedDownAt = 0;
export async function newestFirst(env, eq, cap, field) {
  if (Date.now() - orderedDownAt > 300000) {
    try { return await F.query(env, 'orders', { eq, order: [field, 'desc'], limit: cap }); }
    catch (e) { orderedDownAt = Date.now(); console.warn('ordered_query_needs_index', field, e?.message || e); }
  }
  return F.query(env, 'orders', { eq, limit: cap });
}

// آخر موقع مباشر وصل للسيرفر من السواق (لو أحدث من 90 ثانية) — بنقارن بيه موقع «وصلت»/«العميل مش موجود» عشان موقع مزوّر في الطلب لوحده مايكفيش.
// مفيش موقع حديث = مش قادرين نتأكد (مش رفض): مايتحسبش «موثّق» ومايجمّدش حساب العميل.
async function freshLive(env, o) {
  const l = await F.get(env, `live_locations/${o.id}`);
  return l && typeof l.at === 'number' && l.at > now() - 90000 ? { lat: l.lat, lng: l.lng } : null;
}
const liveSlackM = (s) => Math.max(Number(s.geofenceMeters) || 0, 100) * 3;

export default {

  // ---------- عرض سعر ----------
  async quote(c) {
    await need(c, ['customer']);
    const s = await loadSettings(c.env);
    const a = point(c.body.pickup, false), b = point(c.body.dropoff, false);
    const d = await distanceKm(a, b, s);
    let out;
    if (c.body.service === 'passengers') {
      if (!s.passengersEnabled) throw new HttpError(403, 'service_disabled');
      out = { distanceKm: d.km, source: d.source, ...calcPassengerPrice(s, Math.max(d.km, 0.5), c.body.vehicleClass) };
    } else {
      const qv = s.vehicleGuideOn !== false && c.body.vehiclePick && s.vehicleGuide?.[String(c.body.vehiclePick)]?.size === c.body.size ? String(c.body.vehiclePick) : null; // العربية المختارة (لو متطابقة مع الحجم) بتحدد التسعير
      out = { distanceKm: d.km, source: d.source, ...calcPrice(s, Math.max(d.km, 0.5), c.body.category, c.body.size, qv) };
    }
    const code = normCode(c.body.coupon); // الكوبون اختياري: بنرجّع الخصم أو سبب رفضه (من غير ما نمنع عرض السعر)
    if (code && s.dcEnabled) out = { ...out, couponError: 'coupon_unavailable' }; // الدفع المباشر: مفيش كوبونات (الخصم كان هيتحمله السواق)
    else if (code) {
      try {
        const { discount } = await applyCoupon(c.env, code, out.price, c.uid);
        out = { ...out, couponCode: code, discount, amountDue: out.price - discount };
      } catch (e) { out = { ...out, couponError: e.code || 'coupon_invalid' }; }
    }
    return out;
  },
  // الشركة بتحدد السواق التابع ليها اللي هيستلم الشحنة (قبل الاستلام بس). الحالة بتتسجّل في الطلب كدليل.
  async 'orders/handler'(c) {
    const u = await needCompany(c);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== u.uid) throw new HttpError(403, 'forbidden');
    if (!['accepted', 'payment_review', 'paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    const f = await F.get(c.env, `fleet_drivers/${docId(c.body.fleetDriverId)}`);
    if (!f || f.company_uid !== u.uid || f.active === false) throw new HttpError(404, 'not_found');
    const busyN = (await activeJobsOf(c.env, u.uid)).filter((r) => r.id !== o.id && JSON.parse(r.data || '{}').handler?.fleetDriverId === f.id).length;
    if (busyN >= (await loadSettings(c.env)).maxActiveJobs) throw new HttpError(409, 'fleet_driver_busy'); // سواق الأسطول معاه شحنة شغّالة
    const handler = { fleetDriverId: f.id, name: f.name, phone: f.phone, nationalId: f.national_id, plate: f.plate, vehicleType: f.vehicle_type, idRef: f.id_ref, licenseRef: f.license_ref, vehiclePhotoRef: f.vehicle_photo_ref || null, companyName: u.companyName, assignedAt: now() };
    await F.run(c.env, orderUpdate(c.env, o, { handler, handlerHistory: [...(o.handlerHistory || []), { fleetDriverId: f.id, name: f.name, nationalId: f.national_id, plate: f.plate, at: now() }] }));
    bg(c, notify(c.env, [o.customerId], 'handler_assigned', { name: f.name, plate: f.plate, no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },

  // ---------- الطلبات: قراءة ----------
  async 'orders/list'(c) {
    const u = await viewer(c);
    if (u.tfaLock && c.body.scope !== 'mine') throw new HttpError(403, u.tfaLock);
    bg(c, sweepExpired(c.env)); // إنهاء الطلبات المدفوعة مقدماً اللي ماحدش قبلها (واسترجاعها)
    let rows;
    const cap = (await loadSettings(c.env)).ordersListLimit; // من الأدمن (الإعدادات)
    const mine = u.role === 'customer' || (u.role === 'admin' && c.body.scope === 'mine'); // الأدمن كعميل: طلباته هو بس
    // ETag (توفير قراءات): عدّاد القايمة = عدد الطلبات + مجموع version (كل تعديل على طلب بيزوّد version).
    // لو العميل بعت etag بنحسب العدّاد بقراءة واحدة (aggregation) ولو طابق نرد notModified من غير ما نقرا الطلبات. من غير etag (أول فتح) بنحسبه من الصفوف اللي اتقرت فعلاً من غير قراءة زيادة.
    // العميل اللي عنده طلب مفتوح بنجيب له القايمة كاملة دايماً (عدد العروض المعلّقة في collection تانية). السواق: الموقع ونطاق البحث جزء من الـetag.
    const drvMine = u.role === 'driver' && c.body.scope === 'mine';
    const etagOn = (mine || u.role === 'driver') && !c.body.status && !String(c.body.q ?? '').trim();
    const filt = mine ? { customer_id: c.uid } : drvMine ? { driver_id: c.uid } : { status: 'open' };
    let etag = null, locKey = '';
    if (etagOn && u.role === 'driver' && !drvMine && cap > 0) { const s0 = await loadSettings(c.env); if (s0.jobsRadiusKm > 0) { const me = await driverLoc(c); locKey = `${me ? `${me.lat.toFixed(3)},${me.lng.toFixed(3)}` : 'x'}@${s0.jobsRadiusKm}`; } }
    const aggTag = async () => { const a = await F.aggregate(c.env, 'orders', { eq: filt }, { n: ['count'], v: ['sum', 'version'] }); return `${a.n}.${a.v}.${locKey}`; };
    if (etagOn && c.body.etag) {
      const [tag, openMine] = await Promise.all([aggTag(), mine ? F.count(c.env, 'orders', { eq: { customer_id: c.uid, status: 'open' } }) : 0]);
      etag = tag;
      if (c.body.etag === tag && !openMine) return { notModified: true };
    }
    if (mine) rows = (await newestFirst(c.env, { customer_id: c.uid }, cap, 'created_at')).sort(byDesc('created_at'));
    else if (u.role === 'driver') {
      rows = c.body.scope === 'mine'
        ? (await newestFirst(c.env, { driver_id: c.uid }, cap, 'updated_at')).sort(byDesc('updated_at'))
        : (await newestFirst(c.env, { status: 'open' }, cap, 'created_at')).sort(byDesc('created_at'));
    } else {
      const status = c.body.status ? String(c.body.status) : null, lim = String(c.body.q ?? '').trim() ? 300 : int(c.body.limit ?? 200, 1, 300); // مع البحث بنفحص آخر 300 طلب
      const from = isDay(c.body.from) ? cairoDayRange(c.body.from).start : 0, to = isDay(c.body.to) ? cairoDayRange(c.body.to).end : 0;
      if (from || to) { // فلتر تاريخ من السيرفر (أي يوم قديم): بنفلتر الحالة في الذاكرة عشان نتجنب فهرس مركّب
        const range = [...(from ? [['created_at', '>=', from]] : []), ...(to ? [['created_at', '<', to]] : [])];
        rows = (await F.query(c.env, 'orders', { range, order: ['created_at', 'desc'], limit: 300 })).filter((r) => !status || r.status === status);
      } else rows = status ? (await F.query(c.env, 'orders', { eq: { status }, limit: lim })).sort(byDesc('created_at'))
        : await F.query(c.env, 'orders', { order: ['created_at', 'desc'], limit: lim });
    }
    let objs = rows.map(hydrateOrder), extra = {};
    if (u.role === 'driver' && c.body.scope !== 'mine') { // السواق بيشوف الطلبات اللي في نطاقه بس (دايرة نصف قطرها من الإعدادات حوالين موقعه)
      const s = await loadSettings(c.env);
      if (s.jobsRadiusKm > 0) {
        const me = await driverLoc(c);
        extra = { radiusKm: s.jobsRadiusKm };
        if (!me) { objs = []; extra.needLocation = true; }
        else objs = objs.map((o) => ({ o, d: haversineM(me, o.pickup) })).filter((x) => x.d <= s.jobsRadiusKm * 1000).map((x) => Object.assign(x.o, { fromMeKm: Math.round(x.d / 100) / 10 }));
      }
    }
    const out = objs.map((o) => orderOut(o, u, { brief: true }));
    const q = u.role === 'admin' && !mine ? String(c.body.q ?? '').trim().replace(/^#/, '').slice(0, 40).toLowerCase() : ''; // بحث الأدمن: رقم الطلب / اسم أو موبايل العميل أو السواق
    if (q) { const has = (v) => String(v ?? '').toLowerCase().includes(q); return { orders: out.filter((o) => has(o.id.slice(0, 6)) || has(o.customerName) || has(o.customerPhone) || has(o.driverName) || has(o.driverPhone)) }; }
    if (mine) { // عدد العروض المعلّقة على كل طلب مفتوح
      const open = out.filter((o) => o.status === 'open').map((o) => o.id);
      if (open.length) {
        const m = {};
        for (const f of await F.query(c.env, 'offers', { inn: { order_id: open } })) if (f.status === 'pending') m[f.order_id] = (m[f.order_id] || 0) + 1;
        out.forEach((o) => { o.offerCount = m[o.id] || 0; });
      }
    }
    if (etagOn && !etag) etag = rows.length < cap ? `${rows.length}.${rows.reduce((t, r) => t + (Number(r.version) || 0), 0)}.${locKey}` : await aggTag(); // القايمة كاملة (أقل من الحد) = العدّاد من الصفوف نفسها؛ لو وصلت للحد نحسبه بالـaggregation
    return { orders: out, ...extra, ...(etag ? { etag } : {}) };
  },

  async 'orders/get'(c) {
    const u = await viewer(c);
    let o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status === 'open' && o.escrowStatus === 'held') { // انتهى ميعاده وماحدش قبله؟ نرجّع الفلوس دلوقتي
      const st_ = await loadSettings(c.env);
      if (o.scheduledAt < now() - st_.prepaidGraceMin * 60000 && (await expireOrder(c.env, o).catch(() => false))) o = await loadOrder(c.env, o.id);
    }
    const allowed = u.role === 'admin' || o.customerId === c.uid || o.driverId === c.uid || (u.role === 'driver' && o.status === 'open');
    if (!allowed) throw new HttpError(403, u.tfaLock || 'forbidden');
    let location = null;
    if (ACTIVE.includes(o.status) && u.role !== 'driver') {
      const l = await F.get(c.env, `live_locations/${o.id}`);
      if (l) location = { lat: l.lat, lng: l.lng, at: l.at };
    }
    const out = orderOut(o, u), ts = await loadSettings(c.env); // ts: إعدادات شروط الثقة
    if (o.status === 'open') {
      if (u.role === 'customer' || u.role === 'admin') { // العميل يشوف العروض (بدون رقم السواق لحد ما يقبل)
        const offs = (await F.query(c.env, 'offers', { eq: { order_id: o.id }, limit: 60 })).filter((f) => f.status === 'pending').sort((a, b) => a.price - b.price).slice(0, 30);
        const ds = await F.getMany(c.env, 'users', offs.map((f) => f.driver_id));
        out.offers = offs.map((f, i) => ({ f, d: ds[i] })).filter((x) => x.d).map(({ f, d }) => ({
          id: f.id, price: f.price, note: f.note, createdAt: f.created_at, driverName: d.name, vehicleType: d.vehicle_type, ratingSum: d.rating_sum, ratingCount: d.rating_count,
          completedOrders: d.completed_orders, trust: trustOf(d, ts), vehiclePhotoRef: d.vehicle_photo_ref || null, // صورة العربية بتتشاف قبل القبول (نوع «vehiclePhoto» مشترك أصلاً، مفيش بيانات خاصة)
        }));
      } else if (u.role === 'driver') {
        const f = await F.get(c.env, `offers/${offerKey(o.id, c.uid)}`);
        out.myOffer = f ? { id: f.id, price: f.price, note: f.note, status: f.status } : null;
      }
    }
    if (o.driverId && (u.role === 'customer' || u.role === 'admin')) { // العميل يشوف مستوى وشارات سواق طلبه
      const d = await F.get(c.env, `users/${o.driverId}`);
      if (d) out.driverTrust = trustOf(d, ts);
    }
    if (u.role === 'customer' || u.role === 'admin') { // حالة الاسترجاع
      const rf = await F.get(c.env, `refunds/${o.id}`);
      if (rf) out.refund = { status: rf.status, amount: rf.amount, reason: rf.reason };
    }
    if (o.driverId && (u.role === 'admin' || o.customerId === c.uid || o.driverId === c.uid)) { // مؤشر الشات
      const m = await F.get(c.env, `chatmeta/${o.id}`);
      out.chat = { count: m?.n || 0, lastAt: m?.at ?? null };
    }
    return { order: out, location };
  },

  // السواق بيبعت موقعه (الواجهة بتبعته كل ~15 ثانية)
  async 'orders/location'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid || !ACTIVE.includes(o.status)) throw new HttpError(403, 'forbidden');
    const p = point(c.body, false);
    const prev = await F.get(c.env, `live_locations/${o.id}`), t = now();
    const moved = !prev || haversineM(p, { lat: prev.lat, lng: prev.lng }) > 100;
    const trailDue = (!prev?.trail_at || t - prev.trail_at >= 60000) && (prev?.trail_n || 0) < 600; // نقطة مسار كل دقيقة (دليل في النزاعات)
    if (prev && !moved && !trailDue && t - prev.at < 45000) return { ok: true, skipped: true }; // واقف مكانه: مفيش كتابة جديدة (بنوفّر كتابات Firestore المجانية)
    await F.run(c.env, [
      F.patch(`live_locations/${o.id}`, { order_id: o.id, lat: p.lat, lng: p.lng, acc: int(c.body.acc ?? 0, 0, 100000), at: t, ...(moved ? { moved_at: t } : {}), ...(trailDue ? { trail_at: t, trail_n: (prev?.trail_n || 0) + 1 } : {}) }),
      ...(trailDue ? [F.create(`order_trail/${o.id}_${t}`, { order_id: o.id, lat: p.lat, lng: p.lng, at: t })] : []),
    ]);
    return { ok: true };
  },

  // ---------- إنشاء طلب ----------
  async 'orders/create'(c) {
    const u = await need(c, ['customer']);
    const s = await loadSettings(c.env), b = c.body;
    if (u.role === 'customer' && !u.phone) throw new HttpError(400, 'phone_required'); // رقم التواصل إجباري (السواق محتاج يوصل للعميل)
    const cpCount = u.role === 'customer' && cpOn(s); // باقة العميل: وصل لحد الطلبات = متوقف لحد ما يسدّد
    if (cpCount && cpBlocked(u.cpOrders, s)) throw new HttpError(403, 'cp_blocked');
    const key = typeof b.key === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(b.key) ? b.key : null, keyedId = key ? await idemId(c.uid, key) : null;
    if (keyedId) { const dup = await dupOrder(c.env, keyedId, c.uid); if (dup) return dup; } // نفس الطلب اتبعت قبل كده: نرجّع نتيجته من غير ما نعمل طلب تاني
    if (c.env.API_RATE_DISABLED !== '1') await ratePeekMulti(c.env, 'ord_create', c.uid, orderCreateWindows(u, now()), 'too_many_orders'); // رفض بدري (قراءة واحدة) قبل الشغل التقيل؛ التسجيل الفعلي قبل الـcommit تحت
    const lock = await F.get(c.env, `order_locks/${c.uid}`); // M2: قفل خفيف لكل عميل (مش على مستند المستخدم عشان ما نحرّكش عدّاد users): الـcommit بيكتبه بشرط النسخة/عدم الوجود، فطلبين متزامنين مايعدّوش الحد (10 مفتوحة / نقطة الاستلام) مع بعض
    // M1: الفلترة بالحالة جوه الاستعلام (IN) مش بعد limit:100 عشوائي، فالحد (10) ونقطة الاستلام صح حتى لو العميل عنده مئات الطلبات القديمة
    const mine = await F.query(c.env, 'orders', { eq: { customer_id: c.uid }, inn: { status: ['open', 'accepted', 'payment_review', 'awaiting_payment', 'paid', 'heading_pickup'] }, limit: 100 });
    const mineOpen = mine.filter((r) => ['open', 'accepted', 'payment_review', 'awaiting_payment'].includes(r.status)).length;
    if (mineOpen >= 10) throw new HttpError(429, 'too_many_open');
    const trip = b.service === 'passengers'; // نقل ركاب (مقفول افتراضياً) أو شحن بضاعة/توصيل
    if (trip && !s.passengersEnabled) throw new HttpError(403, 'service_disabled');
    const pickup = point(b.pickup), dropoff = point(b.dropoff);
    const photos = fileRefs(b.photos ?? [], 5, trip ? 0 : 1);
    await ownFiles(c.env, c.uid, photos);
    // طلبين مع بعض من نفس النقطة: حد أقصى للطلبات الشغّالة (قبل الاستلام) من نفس العميل جوه النطاق — عشان سواقين ما يروحوش لنفس المكان على الفاضي
    if (s.samePickupMax > 0 && s.samePickupMeters > 0) {
      const near = mine.filter((r) => ['open', 'accepted', 'awaiting_payment', 'paid', 'heading_pickup'].includes(r.status)).map(hydrateOrder).filter((x) => x.pickup && haversineM(x.pickup, pickup) <= s.samePickupMeters).length;
      if (near >= s.samePickupMax) throw new HttpError(409, 'same_pickup_limit');
    }
    let fineDue = 0; // غرامات على العميل بتتحصّل مع سعر الطلب (السواق بيشوفها قبل ما يقبل)
    if (fineOn(s)) {
      fineDue = await curFine(c.env, c.uid);
      if (s.fineBlockLimit > 0 && fineDue >= s.fineBlockLimit) throw new HttpError(403, 'fine_blocked');
      if (fineDue > 0 && mine.some((r) => ['open', 'accepted', 'awaiting_payment', 'paid', 'heading_pickup', 'picked_up', 'in_transit'].includes(r.status))) throw new HttpError(409, 'fine_one_order'); // الغرامة بتتحصّل مع طلب واحد بس
    }
    const d = await distanceKm(pickup, dropoff, s), km = Math.max(d.km, 0.5);
    let price, spec;
    if (trip) {
      const cls = s.passengerClasses[b.vehicleClass];
      if (!cls) throw new HttpError(400, 'bad_category');
      ({ price } = calcPassengerPrice(s, km, b.vehicleClass));
      if (b.codAmount !== undefined && b.codAmount !== null && b.codAmount !== '') throw new HttpError(400, 'bad_cod');
      spec = { service: 'passengers', vehicleClass: b.vehicleClass, passengers: int(b.passengers, 1, cls.seats, 'bad_passengers') };
    } else {
      // العربية المختارة (اختياري): لازم تكون مفعّلة وحجمها هو نفس الحجم المبعوت. وهي اللي بتحدد التسعير الخاص بيها (لو الأدمن حدد لها سعر)
      const vp = s.vehicleGuideOn !== false && b.vehiclePick ? String(b.vehiclePick) : null;
      if (vp && !(s.vehicleGuide?.[vp]?.maxKg > 0 && s.vehicleGuide[vp].size === b.size)) throw new HttpError(400, 'bad_vehicle');
      ({ price } = calcPrice(s, km, b.category, b.size, vp));
      spec = { service: 'cargo', category: b.category, size: b.size, weightKg: int(b.weightKg, 1, 50000), itemsCount: int(b.itemsCount ?? 1, 1, 10000), declaredValue: int(b.declaredValue ?? 0, 0, 100000000),
        vehiclePick: vp, companion: s.companionAsk !== false && typeof b.companion === 'boolean' ? b.companion : null,
        cod: codOf(b.codAmount, s) }; // الدفع عند الاستلام: المستلم بيدفع المبلغ ده للسواق (null = مفيش) // companion: العميل هيرافق الشحنة؟ (null = ما اتسألش)
    }
    const when = new Date(b.scheduledAt);
    if (isNaN(when) || when.getTime() < Date.now() - 3600e3 || when.getTime() > Date.now() + 365 * 86400e3) throw new HttpError(400, 'bad_date'); // حد أعلى: سنة
    const guard = trip ? null : guardOf(s, spec.declaredValue); // حراسة القيمة (لو الأدمن فعّلها)
    if (guard && !c.env.DELIVERY_CODE_SECRET) throw new HttpError(409, 'guard_needs_code'); // مش هنقبل شحنة عالية من غير القدرة على فرض الكود
    // تتبّع التأخير (اختياري): ميعاد تسليم + مدة تأخير مسموح بالدقايق. من غير المدة مفيش تتبّع للطلب.
    const graceMin = b.graceMin === undefined || b.graceMin === null || b.graceMin === '' ? null : int(b.graceMin, 0, 10080, 'bad_grace');
    let deliveryAt = null;
    if (b.deliveryAt) { const dt = new Date(b.deliveryAt).getTime(); if (!Number.isFinite(dt) || dt <= when.getTime() || dt > when.getTime() + 30 * 86400e3) throw new HttpError(400, 'bad_delivery_time'); deliveryAt = dt; }
    const code = normCode(b.coupon); // كود خصم اختياري: السيرفر هو اللي بيحسب الخصم (مش العميل)
    if (code && s.dcEnabled) throw new HttpError(400, 'coupon_unavailable');
    const cp = code ? await applyCoupon(c.env, code, price, c.uid) : null;
    const discount = cp ? cp.discount : 0;
    const amountDue = price - discount;
    const id = keyedId || newId(), t = now();
    const direct = s.dcEnabled === true; // الدفع المباشر: العميل بيدفع للسواق، مفيش دفع على المنصة
    const prepay = !direct && (trip || b.prepay === true), first = prepay ? 'awaiting_payment' : 'open'; // الركاب دايماً دفع مقدم؛ البضاعة باختيار العميل (إلا في الدفع المباشر)
    const data = {
      customerName: u.name, customerPhone: u.phone, ...spec,
      description: trip ? str(b.description ?? '', 0, 500) : str(b.description ?? '', 10, 1000), landmark: str(String(b.landmark ?? '').slice(0, 120), 0, 120), photos, pickup, dropoff, distanceKm: d.km, distanceSource: d.source,
      graceMin, deliveryAt, guard, priceOriginal: price, couponCode: code || null, discount, amountDue, instant: prepay ? true : b.instant !== false, payMode: direct ? 'direct' : prepay ? 'before' : 'after', direct, ...(direct && fineDue > 0 ? { fineDue } : {}), commissionPct: s.commissionPct, ...(cpCount ? { cpCounted: true } : {}), log: [{ ...L(first, c.uid), at: t }],
    };
    if (c.env.API_RATE_DISABLED !== '1') await rateTakeMulti(c.env, 'ord_create', c.uid, orderCreateWindows(u, now()), 'too_many_orders'); // بيتحسب الطلب بس لو عدّى كل التحققات
    try { await F.run(c.env, [
      F.create(`orders/${id}`, { id, customer_id: c.uid, driver_id: null, status: first, escrow_status: 'none', price, commission: null, driver_net: null, customer_refund: null, scheduled_at: when.getTime(), created_at: t, updated_at: t, version: 1, data: JSON.stringify(data) }),
      F.inc(`daily/${dayKey(t)}`, { n: 1 }, { day: dayKey(t) }), // عدّاد يومي للإحصائيات (من غير ما نقرا كل الطلبات)
      lock ? F.patch(`order_locks/${c.uid}`, { at: t }, lock._ut) : F.create(`order_locks/${c.uid}`, { uid: c.uid, at: t }),
      ...(cpCount ? [F.inc(`users/${c.uid}`, { cp_orders: 1 })] : []), // باقة العميل: الطلب بيتحسب في نفس الـcommit (والإلغاء بيشيله)
      ...(code ? [ // استهلاك الكوبون (إجمالي + لكل مستخدم) في نفس الـ commit بتاع الطلب
        // شروط ذرّية: لو اتغيّر عدّاد الكوبون/استخدام المستخدم من وقت ما قرينا (طلب متوازي) الـ commit بيفشل بدل ما الحد يتخطّى
        F.inc(`coupons/${code}`, { used_count: 1 }, { updated_at: t }, cp.coupon.max_uses > 0 ? cp.coupon._ut : undefined),
        { ...F.inc(`coupons/${code}/uses/${c.uid}`, { n: 1 }, { uid: c.uid, code, updated_at: t }), ...(cp.coupon.per_user > 0 && cp.discount > 0 ? { pre: cp.use ? { updateTime: cp.use._ut } : { exists: false } } : {}) },
      ] : []),
    ]); } catch (e) { // طلبين متزامنين بنفس المفتاح: التاني بيفشل في commit ونرجّع الطلب الأول
      if (keyedId && e?.status === 409) { const dup = await dupOrder(c.env, keyedId, c.uid); if (dup) return dup; }
      if (e?.status === 409 && e?.code === 'conflict') throw new HttpError(409, 'order_busy'); // طلب تاني للعميل اتسجّل في نفس اللحظة: يعيد المحاولة
      throw e;
    }
    if (!prepay) bg(c, dispatchNewOrder(c.env, { id, ...spec, pickup, dropoff, price }, s)); // المدفوع مقدماً بيتبعت للسواقين بعد تأكيد الدفع
    return { id, price, prepay, discount, amountDue };
  },

  // ---------- السواق يقبل (أول واحد يكسب: شرط النسخة بيفشّل التاني) ----------
  async 'orders/accept'(c) {
    const u = await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status !== 'open') throw new HttpError(409, 'order_not_open');
    if (o.instant === false) throw new HttpError(409, 'offers_only'); // العميل اختار يستقبل عروض أسعار بدل القبول الفوري
    if (o.service === 'passengers' && !canServe(u.vehicleType, o)) throw new HttpError(403, 'vehicle_mismatch'); // ركاب: لازم عربية ركاب مناسبة (أمان)
    if (o.service !== 'passengers' && c.body.agree !== true) throw new HttpError(400, 'must_agree'); // السواق لازم يوافق صراحةً على وصف الشحنة وصورها
    const sCf = await loadSettings(c.env), me = await F.get(c.env, `users/${c.uid}`); // صف السواق بيتقرا مرة واحدة ويتمرّر للفحوصات (كان بيتقرا 5 مرات ورا بعض)
    await codGate(c.env, c.uid, sCf, o); // سواق متأخر في سداد الدفع عند الاستلام = متوقف
    await dcGate(c.env, c.uid, sCf, me); // وصل لحد المكسب غير المسدَّد = متوقف لحد ما يسدّد عمولة المنصة
    await cfGate(c.env, c.uid, sCf, me); // شركة وصلت لحد رسوم الشركات = متوقفة لحد ما تسدّد
    await radiusGate(c, sCf, o); // الطلب لازم يكون في نطاق السواق
    const slot = await driverSlot(c.env, c.uid, sCf, o.id, me);
    const direct = o.direct === true, prepaid = o.escrowStatus === 'held'; // مدفوع مقدماً أو دفع مباشر: السواق يبدأ فوراً (الحالة paid)
    const [fineNow, pendAll, cf] = await Promise.all([ // قراءات مستقلة: بالتوازي بدل ورا بعض
      direct && fineOn(sCf) ? curFine(c.env, o.customerId) : null, // غرامة العميل وقت القبول (اللقطة اللي هتتحصّل)
      F.query(c.env, 'offers', { eq: { order_id: o.id }, limit: 100 }),
      cfCount(c.env, sCf, me, c.uid, o.price),
    ]);
    const pend = pendAll.filter((f) => f.status === 'pending'), dc = dcCount(sCf, me, c.uid, o, collectedOf(o));
    await F.run(c.env, [
      ...orderUpdate(c.env, o, { ...cf.patch, ...dc.patch, status: prepaid || direct ? 'paid' : 'accepted', ...(fineNow !== null ? { fineDue: fineNow } : {}), driverId: c.uid, driverName: u.name, driverPhone: u.phone, driverVehicle: u.vehicleType, driverVehiclePhoto: u.vehiclePhotoRef || null, acceptedAt: now(), ...(o.service !== 'passengers' ? { driverAgreedAt: now(), manifestHash: await manifestHash(o) } : {}) }, L(prepaid || direct ? 'paid' : 'accepted', c.uid, prepaid ? { note: 'accepted_prepaid' } : direct ? { note: 'accepted_direct' } : {})),
      ...dcSlot(slot, dc, cf),
      ...pend.map((f) => F.patch(`offers/${f._id}`, { status: f.driver_id === c.uid ? 'withdrawn' : 'rejected', updated_at: now() })),
    ]);
    cfNotifyCrossed(c, sCf, c.uid, cf);
    dcNotifyCrossed(c, sCf, c.uid, dc);
    bg(c, notifyOrderTaken(c.env, o, sCf, [c.uid])); // باقي السواقين المقترح عليهم الطلب: اتاخد، الزرار يروح ومحدش تاني ياخده
    bg(c, notify(c.env, [o.customerId], direct ? 'accepted_direct' : prepaid ? 'accepted_prepaid' : 'accepted', { driver: u.name, no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },

  // ---------- العميل يرفع إثبات التحويل (InstaPay) ----------
  async 'orders/pay'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.status !== (o.payMode === 'before' ? 'awaiting_payment' : 'accepted')) throw new HttpError(409, 'bad_state');
    const proof = fileRef(c.body.proofRef); await ownFiles(c.env, c.uid, [proof]);
    const reference = str(c.body.reference ?? '', 0, 40);
    // رقم مرجع التحويل مرة واحدة بس (زي سداد السواق/باقة العميل): نفس التحويل ما يتقدّمش لأكتر من طلب. مرجع أقصر من 4 حروف مش بيتفحص (اختياري زي الأول)
    const refKey = reference.replace(/\s+/g, '').length >= 4 ? await dcRefKey('op', reference) : null;
    const used = refKey ? await F.get(c.env, `op_ref/${refKey}`) : null;
    if (used && used.order_id !== o.id) throw new HttpError(409, 'reference_used');
    try {
      await F.run(c.env, [...orderUpdate(c.env, o, { status: 'payment_review', paymentProof: proof, paymentRef: reference, paymentSubmittedAt: now(), paymentRejectReason: null }, L('payment_review', c.uid)),
        ...(refKey && !used ? [F.create(`op_ref/${refKey}`, { order_id: o.id, uid: c.uid, at: now() })] : [])]);
    } catch (e) {
      if (e.code === 'conflict' && refKey && !used) { const now2 = await F.get(c.env, `op_ref/${refKey}`); if (now2 && now2.order_id !== o.id) throw new HttpError(409, 'reference_used'); } // طلبين بنفس المرجع في نفس اللحظة: التاني يخسر
      throw e;
    }
    toAdmins(c, 'proof', { no: orderNo(o.id) }, '/#/admin/payments');
    return { ok: true };
  },


  // ---------- السواق يغيّر حالة التنفيذ (صورة + فحص GPS) ----------
  async 'orders/status'(c) {
    const du = await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    const next = NEXT[o.status];
    if (!next || c.body.next !== next) throw new HttpError(409, 'bad_state');
    if (next === 'delivered' && o.cod?.amount > 0 && !o.codCollectedAt) throw new HttpError(409, 'cod_not_collected'); // لازم السواق يأكد إنه استلم مبلغ التحصيل الأول
    if (next === 'picked_up' && du.accountType === 'company' && !o.handler) throw new HttpError(409, 'handler_required'); // الشركة لازم تحدد السواق اللي هيستلم الشحنة
    const s = await loadSettings(c.env);
    const patch = { status: next }; let loc = null;
    if (c.body.loc) loc = point(c.body.loc, false);
    const target = next === 'picked_up' ? o.pickup : next === 'delivered' ? o.dropoff : null;
    if (target) {
      if (o.service !== 'passengers' || c.body.photoRef) { // صورة إجبارية للبضاعة، واختيارية في رحلات الركاب
        const photo = fileRef(c.body.photoRef); await ownFiles(c.env, c.uid, [photo]);
        patch[next === 'picked_up' ? 'pickupPhoto' : 'deliveryPhoto'] = photo;
      }
      patch[next === 'picked_up' ? 'pickedUpAt' : 'deliveredAt'] = now();
      if (next === 'picked_up') { // عدّاد الرحلة + مهلة التسليم (مدة متوقعة من المسافة + وقت إضافي) — الاتنين بيشوفوهم
        patch.startedAt = now(); patch.deadlineAt = now() + Math.round(((o.distanceKm || 0) / s.avgSpeedKmh) * 60 + s.deliveryBufferMin) * 60000;
      }
      if (s.geofenceMeters > 0) {
        if (!loc) throw new HttpError(400, 'location_required');
        if (haversineM(loc, target) > s.geofenceMeters) throw new HttpError(403, 'too_far');
        if (next === 'delivered') patch.deliveryVerified = 'geo'; // اتسلّم جوه نطاق العميل (شرط للتحرير التلقائي)
      }
      if (next === 'picked_up' && o.service !== 'passengers' && s.startCode === true && c.env.DELIVERY_CODE_SECRET) { // كود بداية الرحلة: العميل بيدّيه للسواق وقت التحميل
        if (c.body.noCode === true) { patch.startVerified = 'none'; patch.noStartCodeReason = str(c.body.noCodeReason ?? '', 0, 120); }
        else {
          const given = String(c.body.code ?? '').replace(/\D/g, '');
          await rateTake(c.env, 'scode', o.id, 30 * 86400e3, 6, 'too_many_attempts');
          if (!safeEq(given, await deliveryCodeOf(c.env, o.id, 'sc'))) throw new HttpError(403, 'bad_start_code');
          patch.startVerified = 'code';
        }
      }
      if (next === 'delivered' && o.service !== 'passengers' && codeNeeded(c.env, s, o)) { // كود التسليم: دليل إن المستلم الحقيقي استلم
        if (c.body.noCode === true) { patch.deliveredWithoutCode = true; patch.noCodeReason = str(c.body.noCodeReason ?? '', 0, 120); } // بديل لو العميل مش متاح: بيتعلّم ومش بيتحرر تلقائي
        else {
          const given = String(c.body.code ?? '').replace(/\D/g, '');
          await rateTake(c.env, 'dcode', o.id, 30 * 86400e3, 6, 'too_many_attempts'); // حد محاولات ذرّي على الطلب نفسه
          if (!safeEq(given, await deliveryCodeOf(c.env, o.id))) throw new HttpError(403, 'bad_delivery_code');
          patch.deliveredWithCode = true; patch.deliveryVerified = 'code';
        }
      }
    }
    const lateNow = lateKinds({ ...o, ...patch }, now()); // السواق وصل/سلّم بعد الميعاد + المدة → العميل يتسأل (يسجّل نقطة أو يسامح)
    if (lateNow.length) patch.lateMarks = { ...(o.lateMarks || {}), ...Object.fromEntries(lateNow.map((k) => [k, { state: 'asked', at: now() }])) };
    const direct = o.direct === true && next === 'delivered'; // الدفع المباشر: تأكيد السواق للتسليم = إكمال الطلب وتسجيل مكسبه في دفتر العمولة
    await F.run(c.env, direct ? await directDoneStmts(c.env, o, s, patch, L('completed', c.uid, { note: 'direct_delivered', ...(loc ? { lat: loc.lat, lng: loc.lng } : {}) }))
      : orderUpdate(c.env, o, patch, L(next, c.uid, loc ? { lat: loc.lat, lng: loc.lng } : {})));
    if (direct) await dcNotifyLimit(c.env, o, s);
    // مكافآت الإحالة مش بتتصرف على طلبات الدفع المباشر: مفيش فلوس متحقق منها عند المنصة، فكانت هتبقى ثغرة لزراعة المكافآت بحسابات وهمية
    for (const k of lateNow) bg(c, notify(c.env, [o.customerId], `late_ask_${k}`, { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    const tpl = direct ? 'delivered_direct' : next === 'picked_up' && patch.startVerified ? (patch.startVerified === 'code' ? 'trip_started' : 'trip_started_nocode') : o.service === 'passengers' ? `${next}_p` : next;
    bg(c, notify(c.env, [o.customerId], tpl, { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, status: direct ? 'completed' : next };
  },

  // ---------- العميل يأكد الاستلام => تحرير الـ Escrow وخصم العمولة وتحويل الباقي لمحفظة السواق ----------
  async 'orders/confirm'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.direct === true) { // الدفع المباشر: تأكيد العميل بعد الاستلام بيكفي (زي تأكيد السواق للتسليم) — الطلب بيتكمّل ومكسب السواق بيتسجّل
      if (!['picked_up', 'in_transit'].includes(o.status)) throw new HttpError(409, 'bad_state');
      const s2 = await loadSettings(c.env);
      await F.run(c.env, await directDoneStmts(c.env, o, s2, { deliveredAt: now(), deliveryVerified: 'customer' }, L('completed', c.uid, { note: 'direct_customer_confirm' })));
      await dcNotifyLimit(c.env, o, s2);
      bg(c, notify(c.env, [o.driverId], 'direct_confirmed', { no: orderNo(o.id) }, { url: '/#/driver/dashboard' }));
      return { ok: true };
    }
    if (o.status !== 'delivered' || o.escrowStatus !== 'held') throw new HttpError(409, 'bad_state');
    const s = await loadSettings(c.env);
    const { net, commission, stmts } = await releaseStmts(c.env, o, s, c.uid);
    await F.run(c.env, stmts);
    bg(c, notify(c.env, [o.driverId], 'completed', { net, no: orderNo(o.id) }, { url: '/#/driver/wallet' }));
    bg(c, rewardReferral(c, o.customerId, o.id)); // مكافأة إحالة المُحال (مرة واحدة، لو مفعّلة)
    bg(c, rewardReferral(c, o.driverId, o.id));
    return { ok: true, net, commission };
  },

  // ---------- كود التسليم (للعميل فقط) ----------
  async 'orders/code'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    const s = await loadSettings(c.env);
    const res = { active: false };
    if (o.service === 'passengers' || !c.env.DELIVERY_CODE_SECRET) return res;
    if ((s.deliveryCode === true || o.guard === 'high') && ['accepted', 'paid', 'heading_pickup', 'picked_up', 'in_transit'].includes(o.status)) { res.active = true; res.code = await deliveryCodeOf(c.env, o.id); }
    if (s.startCode === true && ['accepted', 'paid', 'heading_pickup'].includes(o.status)) res.startCode = await deliveryCodeOf(c.env, o.id, 'sc');
    return res;
  },

  // ---------- رابط متابعة للمستلم (من غير تسجيل دخول): رمز عشوائي 192-bit متخزّن مشفّر، بيتلغي بنهاية الطلب أو بعد 72 ساعة ----------
  async 'orders/share'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!['accepted', 'paid', 'heading_pickup', 'picked_up', 'in_transit', 'delivered'].includes(o.status)) throw new HttpError(409, 'bad_state');
    await rateTake(c.env, 'share', c.uid, 3600e3, 10, 'too_many_requests');
    const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const expiresAt = now() + 72 * 3600e3;
    await F.run(c.env, [F.create(`shares/${await sha256hex(token)}`, { order_id: o.id, customer_id: c.uid, expires_at: expiresAt, revoked: false, created_at: now() })]);
    return { token, expiresAt };
  },
  async 'orders/unshare'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    const rows = await F.query(c.env, 'shares', { eq: { order_id: o.id }, limit: 50 });
    await F.run(c.env, rows.filter((r) => !r.revoked).map((r) => F.patch(`shares/${r._id}`, { revoked: true })));
    return { ok: true };
  },

  // ---------- السواق راح يستلم ولقى الشحنة مش زي وصف العميل: يرفض يستلمها ويخد تعويض (من الأدمن) والباقي يترد للعميل ----------
  // لو السواق عايز ياخدها عادي بيكمّل الاستلام وما بيستخدمش الزرار ده. الحماية من الإساءة: لازم يكون في موقع الاستلام + سبب مكتوب + حد بلاغات في الشهر + سجل تدقيق.
  async 'orders/mismatch'(c) {
    const du = await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid || o.service === 'passengers') throw new HttpError(403, 'forbidden');
    if (o.escrowStatus !== 'held' || !['paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    const s = await loadSettings(c.env);
    if (s.geofenceMeters > 0) {
      if (!c.body.loc) throw new HttpError(400, 'location_required');
      if (haversineM(point(c.body.loc, false), o.pickup) > s.geofenceMeters) throw new HttpError(403, 'too_far'); // لازم يكون فعلاً في مكان الاستلام
    }
    const reason = str(c.body.reason, 5, 300); // سبب مكتوب إجباري
    const row = await F.get(c.env, `users/${c.uid}`), t = now();
    const win = t - (row.mm_start || 0) > 30 * 86400e3 ? { start: t, n: 0 } : { start: row.mm_start, n: row.mm_n || 0 };
    if (win.n >= s.mismatchMaxPer30d) throw new HttpError(429, 'mismatch_limit');
    const collected = collectedOf(o), comp = Math.min(s.mismatchCompensation, collected), back = collected - comp;
    const stmts = [
      ...orderUpdate(c.env, o, { status: 'cancelled', escrowStatus: 'settled', cancelledBy: 'driver', cancelReason: 'goods_mismatch', mismatchNote: reason, commission: 0, driverNet: comp, customerRefund: back }, L('cancelled', c.uid, { note: 'goods_mismatch', reason })),
      F.patch(`users/${c.uid}`, { mm_start: win.start, mm_n: win.n + 1 }, row._ut), // بيمنع بلاغين متوازيين يتخطّوا الحد
      auditLog(du, 'order.mismatch', { targetType: 'order', targetId: o.id, note: reason, meta: { compensation: comp, refund: back, claimsInWindow: win.n + 1 } }),
    ];
    if (comp > 0) stmts.push(walletCredit(c.uid, comp), walletTx({ uid: c.uid, type: 'mismatch_compensation', orderId: o.id, amount: comp, gross: collected, commission: 0 }));
    if (back > 0) stmts.push(refundInsert(c.env, o, 'goods_mismatch', back));
    await F.run(c.env, stmts);
    bg(c, notify(c.env, [o.customerId], 'goods_mismatch', { no: orderNo(o.id), amount: comp }, { url: `/#/order/${o.id}` }));
    if (back > 0) afterRefundRequest(c, o, back);
    return { ok: true, compensation: comp, refund: back };
  },

  // ---------- مواعيد الاستلام/التسليم + نقاط التأخير (تتبّع اختياري: العميل هو اللي بيحدد مدة التأخير المسموح) ----------
  // السواق يقترح تعديل المواعيد (العميل بس هو اللي يوافق). اقتراح واحد معلّق، وحد أقصى 5 اقتراحات للطلب.
  async 'orders/propose_times'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.graceMin == null) throw new HttpError(409, 'no_time_tracking');
    if (!ACTIVE_JOB.includes(o.status)) throw new HttpError(409, 'bad_state');
    if ((o.proposalCount || 0) >= 5) throw new HttpError(429, 'too_many_proposals');
    const t = now(), pickedUp = ['picked_up', 'in_transit'].includes(o.status);
    const when = (v) => { if (v === undefined || v === null || v === '') return null; const d = new Date(v).getTime(); if (!Number.isFinite(d) || d < t - 60000 || d > t + 30 * 86400e3) throw new HttpError(400, 'bad_date'); return d; };
    const pickupAt = when(c.body.pickupAt), deliveryAt = when(c.body.deliveryAt);
    if (pickupAt === null && deliveryAt === null) throw new HttpError(400, 'bad_input');
    if (pickupAt !== null && pickedUp) throw new HttpError(409, 'bad_state'); // الاستلام حصل خلاص
    const effP = pickupAt ?? dueOf(o, 'pickup'), effD = deliveryAt ?? dueOf(o, 'delivery');
    if (effP && effD && effD <= effP) throw new HttpError(400, 'bad_delivery_time');
    const proposal = { ...(pickupAt !== null ? { pickupAt } : {}), ...(deliveryAt !== null ? { deliveryAt } : {}), at: t };
    await F.run(c.env, orderUpdate(c.env, o, { timeProposal: proposal, proposalCount: (o.proposalCount || 0) + 1 }, L(o.status, c.uid, { note: 'time_proposed' })));
    bg(c, notify(c.env, [o.customerId], 'time_proposed', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },
  async 'orders/answer_times'(c) {
    await need(c, ['customer']);
    if (typeof c.body.accept !== 'boolean') throw new HttpError(400, 'bad_input');
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    const p = o.timeProposal; if (!p) throw new HttpError(409, 'no_proposal');
    const t = now(), patch = { timeProposal: null };
    if (c.body.accept) {
      const pickedUp = ['picked_up', 'in_transit', 'delivered'].includes(o.status);
      if ((p.pickupAt != null && !pickedUp && p.pickupAt < t) || (p.deliveryAt != null && p.deliveryAt < t)) throw new HttpError(409, 'proposal_expired'); // الميعاد المقترح فات — العميل يرفض والسواق يقترح تاني
      const agreed = { ...(o.agreed || {}), at: t }, marks = { ...(o.lateMarks || {}) };
      if (p.pickupAt != null && !pickedUp) { agreed.pickupAt = p.pickupAt; if (marks.pickup?.state === 'asked') delete marks.pickup; } // سؤال معلّق عن ميعاد اتغيّر بيتلغي؛ اللي اتحسم بيفضل
      if (p.deliveryAt != null) { agreed.deliveryAt = p.deliveryAt; if (marks.delivery?.state === 'asked') delete marks.delivery; }
      patch.agreed = agreed; patch.lateMarks = Object.keys(marks).length ? marks : null;
    }
    await F.run(c.env, orderUpdate(c.env, o, patch, L(o.status, c.uid, { note: c.body.accept ? 'times_agreed' : 'times_rejected' })));
    bg(c, notify(c.env, [o.driverId], c.body.accept ? 'time_agreed' : 'time_rejected', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },
  // العميل بعد ما السواق يتأخر: يسجّل نقطة تأخير أو يسامح. من غير رد = مسامحة (مفيش نقطة). نقطة واحدة بس لكل ميعاد (create بيمنع التكرار).
  async 'orders/late_decision'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid || !o.driverId) throw new HttpError(403, 'forbidden');
    const kind = c.body.kind; if (!['pickup', 'delivery'].includes(kind) || typeof c.body.point !== 'boolean') throw new HttpError(400, 'bad_input');
    const m = o.lateMarks?.[kind]; if (m?.state !== 'asked') throw new HttpError(409, 'bad_state');
    const t = now(), s = await loadSettings(c.env), pointIt = c.body.point === true;
    const marks = { ...o.lateMarks, [kind]: { state: pointIt ? 'point' : 'forgiven', at: t, askedAt: m.at } };
    const stmts = [...orderUpdate(c.env, o, { lateMarks: marks }, L(o.status, c.uid, { note: pointIt ? 'late_point' : 'late_forgiven', kind }))];
    let prev = 0;
    if (pointIt) {
      prev = (await F.get(c.env, `users/${o.driverId}`))?.late_points || 0;
      stmts.push(F.create(`late_points/${o.id}_${kind}_${o.driverId}`, { order_id: o.id, driver_id: o.driverId, customer_id: c.uid, kind, due_at: dueOf(o, kind), grace_min: o.graceMin, at: t }), F.inc(`users/${o.driverId}`, { late_points: 1 }));
    }
    await F.run(c.env, stmts);
    if (pointIt) {
      bg(c, notify(c.env, [o.driverId], 'late_point', { no: orderNo(o.id) }, { url: '/#/driver/dashboard' }));
      if (s.latePointsLimit > 0 && prev < s.latePointsLimit && prev + 1 >= s.latePointsLimit) toAdmins(c, 'late_limit', { name: o.driverName || '', n: prev + 1 }, '/#/admin/drivers'); // وصل الحد → يروح للأدمن (حظر أو مسح)
    }
    return { ok: true, state: marks[kind].state };
  },
  // نقاط التأخير: السواق يشوف نقاطه هو، والأدمن يشوف نقاط أي سواق (مع العميل اللي سجّلها)
  async 'late/list'(c) {
    const u = await need(c, ['driver', 'admin']);
    const uid = u.role === 'admin' ? uidOf(c.body.uid) : c.uid;
    const user = await F.get(c.env, `users/${uid}`); if (!user) throw new HttpError(404, 'user_not_found');
    const since = user.late_cleared_at || 0;
    const rows = (await F.query(c.env, 'late_points', { eq: { driver_id: uid }, limit: 100 })).filter((r) => r.at > since).sort((a, b) => b.at - a.at);
    return { points: user.late_points || 0, items: rows.map((r) => ({ orderId: r.order_id, no: orderNo(r.order_id), kind: r.kind, dueAt: r.due_at, graceMin: r.grace_min, at: r.at, ...(u.role === 'admin' ? { customerId: r.customer_id } : {}) })) };
  },

  // ---------- إلغاء ----------
  async 'orders/cancel'(c) {
    const me = await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    const s = await loadSettings(c.env);
    const reason = str(c.body.reason ?? '', 0, 200);
    const asCustomer = o.customerId === c.uid, asDriver = o.driverId === c.uid;
    if (asCustomer && ['open', 'accepted', 'awaiting_payment', 'paid', 'heading_pickup'].includes(o.status) && c.env.API_RATE_DISABLED !== '1') await rateTake(c.env, 'cust_cancel', c.uid, 86400e3, QUOTA.customerCancel.day, 'too_many_cancels'); // إلغاءات العميل في اليوم (الطلب لازم يكون قابل للإلغاء أصلاً)
    const held = o.escrowStatus === 'held'; // المبلغ محجوز (مدفوع)
    // زيادة عدّاد الإلغاء وتجميد الحساب تلقائياً عند الوصول للحد
    const cancelCount = () => F.inc(`users/${c.uid}`, { cancel_count: 1 }, (me.cancelCount || 0) + 1 >= s.maxCancellations ? { status: 'suspended', status_reason: 'auto_cancellations' } : {});

    let claim = null, claimInfo = null; // غرامة/تعويض السواق على إلغاء العميل بعد ما السواق تحرّك (الدفع المباشر)
    // (1) العميل بعد قبول سواق على طلب مدفوع: إلغاء برسوم — نسبة تعويض للسواق + نسبة للمنصة + الباقي للعميل (النسب من الأدمن)
    if (asCustomer && held && ['paid', 'heading_pickup'].includes(o.status)) {
      const heading = o.status === 'heading_pickup';
      const dp = heading ? s.cancelHeadingDriverPct : s.cancelPaidDriverPct, pp = heading ? s.cancelHeadingPlatformPct : s.cancelPaidPlatformPct;
      const { driver, platform, refund: back } = cancelSplit(collectedOf(o), dp, pp);
      const stmts = [
        ...orderUpdate(c.env, o, { status: 'cancelled', escrowStatus: 'settled', cancelledBy: 'customer', cancelReason: reason, commission: platform, driverNet: driver, customerRefund: back, cancelFee: { driverPct: dp, platformPct: pp } }, L('cancelled', c.uid, { note: 'cancel_after_accept', reason })),
        cancelCount(),
      ];
      if (driver > 0) stmts.push(walletCredit(o.driverId, driver), walletTx({ uid: o.driverId, type: 'cancel_compensation', orderId: o.id, amount: driver, gross: o.price, commission: platform }));
      if (back > 0) stmts.push(refundInsert(c.env, o, 'cancelled_after_accept', back));
      await F.run(c.env, stmts);
      bg(c, notify(c.env, [o.driverId], driver > 0 ? 'cancel_comp' : 'cancel_plain', { no: orderNo(o.id), amount: driver }, { url: '/#/driver/wallet' }));
      if (back > 0) afterRefundRequest(c, o, back);
      return { ok: true, fee: driver + platform, driver, platform, refund: back };
    }

    let patch, status, counts = false, refund = false;
    if (asCustomer && ['open', 'accepted', 'awaiting_payment'].includes(o.status)) {
      refund = o.status === 'open' && held; // مدفوع مقدماً وماحدش قبله => استرجاع كامل
      patch = { status: 'cancelled', cancelledBy: 'customer', cancelReason: reason, ...(refund ? { escrowStatus: 'refund_pending' } : {}) }; status = 'cancelled'; counts = o.status === 'accepted';
    } else if (asCustomer && o.direct === true && ['paid', 'heading_pickup'].includes(o.status)) { // الدفع المباشر: مفيش فلوس محجوزة، فالإلغاء بدون رسوم (بيتحسب عليه إلغاء)
      patch = { status: 'cancelled', cancelledBy: 'customer', cancelReason: reason }; status = 'cancelled'; counts = true;
      if (fineOn(s)) { // بعد فترة الإلغاء المجاني: السواق في الطريق = غرامة أقل، بعد وصوله = غرامة أكبر (والمبالغ من الأدمن)
        const free = o.acceptedAt && now() - o.acceptedAt <= s.fineFreeCancelMin * 60000;
        const kind = free ? null : o.arrivedAt ? 'cancel_arrived' : o.status === 'heading_pickup' ? 'cancel_enroute' : null;
        const amount = kind === 'cancel_arrived' ? s.fineArrivedAmount : kind === 'cancel_enroute' ? s.fineEnRouteAmount : 0;
        const r = kind ? await claimStmt(c.env, o, kind, amount, s) : {};
        if (r.stmt) { claim = r.stmt; claimInfo = { kind, amount }; }
      }
    } else if (asDriver && ['accepted', 'paid', 'heading_pickup'].includes(o.status)) {
      // السواق اعتذر: الطلب بيرجع مفتوح لسواقين تانيين (ولو مدفوع، المبلغ بيفضل محجوز) وبيتحسب عليه إلغاء
      patch = { status: 'open', driverId: null, driverName: null, driverPhone: null, driverVehicle: null, driverVehiclePhoto: null, acceptedAt: null, agreed: null, timeProposal: null, proposalCount: 0, lateMarks: null, ...(held ? { instant: true } : {}) }; status = 'open'; counts = true;
    } else throw new HttpError(409, 'cannot_cancel'); // بعد الاستلام: يتم فتح نزاع
    const stmts = orderUpdate(c.env, o, patch, L(status, c.uid, asDriver ? { note: 'driver_cancelled', reason } : { reason }));
    if (refund) stmts.push(refundInsert(c.env, o, 'cancelled'));
    const pendingOffers = status === 'cancelled' ? (await F.query(c.env, 'offers', { eq: { order_id: o.id }, limit: 100 })).filter((r) => r.status === 'pending') : [];
    for (const f of pendingOffers) stmts.push(F.patch(`offers/${f._id}`, { status: 'rejected', updated_at: now() }));
    if (counts) stmts.push(cancelCount());
    if (claim) stmts.push(claim);
    await F.run(c.env, stmts);
    if (asCustomer && status === 'cancelled' && o.driverId) bg(c, notify(c.env, [o.driverId], 'customer_cancelled', { no: orderNo(o.id) }, { url: '/#/driver', tag: `cancel-${o.id}` })); // السواق متعيّن (قبول بدون دفع محجوز / دفع مباشر): لازم يعرف
    if (pendingOffers.length) bg(c, notify(c.env, [...new Set(pendingOffers.map((f) => f.driver_id))], 'order_cancelled_offer', { no: orderNo(o.id) }, { url: '/#/driver' }));
    if (claimInfo) bg(c, notify(c.env, [o.customerId], 'cancel_claim', { no: orderNo(o.id), amount: claimInfo.amount, hours: s.fineClaimHours }, { url: '/#/customer' }));
    if (refund) afterRefundRequest(c, o);
    if (asDriver) { // الطلب رجع مفتوح: نبلّغ العميل ونعيد توزيعه على السواقين القريبين (في كل الحالات، مش المدفوع/المباشر بس)
      bg(c, notify(c.env, [o.customerId], o.direct === true ? 'driver_cancelled_direct' : held ? 'driver_cancelled' : 'driver_withdrew', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
      bg(c, dispatchNewOrder(c.env, { id: o.id, service: o.service, size: o.size, vehicleClass: o.vehicleClass, passengers: o.passengers, pickup: o.pickup, dropoff: o.dropoff, price: o.price }, s, [c.uid]));
    }
    return { ok: true, refund, ...(claimInfo ? { fine: claimInfo.amount } : {}) };
  },

  // ---------- تقييم ----------
  async 'orders/rate'(c) {
    await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.status !== 'completed') throw new HttpError(409, 'bad_state');
    const asCustomer = o.customerId === c.uid;
    if (!asCustomer && o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    const field = asCustomer ? 'rateByCustomer' : 'rateByDriver';
    if (o[field]) throw new HttpError(409, 'already_rated');
    const stars = int(c.body.stars, 1, 5);
    // أسئلة سريعة من العميل عن السواق (وصل في الميعاد؟ البضاعة سليمة؟ تعامل كويس؟) — لازم الـ3 مع بعض ومن العميل بس
    let q = null;
    if (asCustomer && c.body.onTime !== undefined) {
      const v = [c.body.onTime, c.body.intact, c.body.polite];
      if (!v.every((x) => typeof x === 'boolean')) throw new HttpError(400, 'bad_input');
      q = { onTime: v[0], intact: v[1], polite: v[2] };
    }
    await F.run(c.env, [
      ...orderUpdate(c.env, o, { [field]: { stars, comment: str(c.body.comment ?? '', 0, 300), at: now(), ...(q || {}) } }),
      F.inc(`users/${asCustomer ? o.driverId : o.customerId}`, { rating_sum: stars, rating_count: 1, ...(q ? { q_n: 1, q_ontime: q.onTime ? 1 : 0, q_intact: q.intact ? 1 : 0, q_polite: q.polite ? 1 : 0 } : {}) }),
    ]);
    bg(c, notify(c.env, [asCustomer ? o.driverId : o.customerId], 'rated', { no: orderNo(o.id), stars }, { url: `/#/order/${o.id}` }));
    return { ok: true };
  },

  // ---------- بلاغات (سلوك مسيء/احتيال/قيادة غير آمنة...) ----------
  async 'reports/create'(c) {
    const u = await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid && o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!o.driverId) throw new HttpError(409, 'bad_state');
    if (!REPORT_REASONS.includes(c.body.reason)) throw new HttpError(400, 'bad_reason');
    const limit = await rateLimit(c.env, 'report', c.uid, 3600e3, 5, 'too_many_reports');
    const chat = (await F.query(c.env, `orders/${o.id}/messages`, { order: ['seq', 'desc'], limit: 30 })).reverse()
      .map((m) => ({ from: m.sender_id === o.customerId ? 'customer' : m.sender_id === o.driverId ? 'driver' : 'admin', body: m.body, at: m.created_at })); // لقطة من الشات كدليل
    const id = newId();
    await F.run(c.env, [limit, F.create(`reports/${id}`, {
      id, reporter_id: c.uid, target_id: c.uid === o.customerId ? o.driverId : o.customerId, order_id: o.id, reason: c.body.reason, details: str(c.body.details ?? '', 0, 1000),
      context: JSON.stringify({ chat, orderStatus: o.status }), status: 'open', admin_note: null, handled_by: null, handled_at: null, created_at: now(),
    })]);
    toAdmins(c, 'report', { no: orderNo(o.id), name: u.name }, '/#/admin/reports');
    return { ok: true, id };
  },

  // ---------- زر الطوارئ (رحلات الركاب أثناء التنفيذ فقط) ----------
  async 'sos/trigger'(c) {
    const u = await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid && o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (o.service !== 'passengers' || !['heading_pickup', 'picked_up', 'in_transit'].includes(o.status)) throw new HttpError(409, 'bad_state');
    let lat = null, lng = null;
    if (c.body.lat != null) { const p = point(c.body, false); lat = p.lat; lng = p.lng; }
    const open = (await F.query(c.env, 'sos_events', { eq: { order_id: o.id, user_id: c.uid }, limit: 20 })).filter((e) => e.status === 'open').sort(byDesc('created_at'))[0];
    let id, notifyNow = true;
    if (open) { // ضغطة تانية على نفس الاستغاثة المفتوحة: نحدّث الموقع بس (وما نزعجش الأدمن أكتر من مرة كل دقيقة)
      id = open.id; notifyNow = now() - open.updated_at > 60000;
      await F.run(c.env, [F.patch(`sos_events/${id}`, { ...(lat != null ? { lat, lng } : {}), updated_at: now() })]);
    } else {
      const limit = await rateLimit(c.env, 'sos', c.uid, 3600e3, 3, 'too_many_reports');
      id = newId();
      await F.run(c.env, [limit, F.create(`sos_events/${id}`, { id, order_id: o.id, user_id: c.uid, lat, lng, status: 'open', note: null, handled_by: null, handled_at: null, created_at: now(), updated_at: now() })]);
    }
    if (notifyNow) toAdmins(c, 'sos', { no: orderNo(o.id), name: u.name }, '/#/admin/reports');
    return { ok: true, id, emergency: { police: '122', ambulance: '123' } };
  },

  // ---------- الشات بين العميل والسواق (بيفتح بعد ما سواق يتحدد) ----------
  // الرسائل مستندات داخل الطلب نفسه (orders/{id}/messages) — فالاستعلام بيجيب الجديد بس (seq > after) وبيتحاسب على الجديد فقط.
  async 'chat/list'(c) {
    const u = await viewer(c);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (!(o.customerId === c.uid || o.driverId === c.uid || u.role === 'admin')) throw new HttpError(403, u.tfaLock || 'forbidden');
    if (!o.driverId) throw new HttpError(409, 'chat_closed');
    const rows = await F.query(c.env, `orders/${o.id}/messages`, { range: [['seq', '>', Math.max(0, Math.floor(Number(c.body.after) || 0))]], order: ['seq', 'asc'], limit: 200 });
    return { open: CHAT_OPEN.includes(o.status), messages: rows.map((m) => ({ seq: m.seq, id: m.id, mine: m.sender_id === c.uid, from: m.sender_id === o.customerId ? 'customer' : m.sender_id === o.driverId ? 'driver' : 'admin', body: m.body, at: m.created_at })) };
  },
  async 'chat/send'(c) {
    const u = await need(c, ['customer', 'driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid && o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!o.driverId || !CHAT_OPEN.includes(o.status)) throw new HttpError(409, 'chat_closed');
    const body = str(c.body.body, 1, 500);
    const limit = await rateLimit(c.env, 'chat', c.uid, 60000, 20, 'too_many_messages');
    const id = newId(), t = now(), seq = t * 1000 + Math.floor(Math.random() * 1000); // seq تصاعدي بحسب الوقت (الواجهة بتطلب اللي بعد آخر seq شافته)
    await F.run(c.env, [limit,
      F.create(`orders/${o.id}/messages/${id}`, { id, order_id: o.id, sender_id: c.uid, body, created_at: t, seq }),
      F.inc(`chatmeta/${o.id}`, { n: 1 }, { order_id: o.id, at: t })]);
    bg(c, notify(c.env, [c.uid === o.customerId ? o.driverId : o.customerId], 'chat', { name: u.name, text: body.slice(0, 120) }, { url: `/#/order/${o.id}`, tag: `chat-${o.id}` }));
    return { ok: true, id };
  },

  // =====================  وصول السواق / عدم حضور العميل / تعويض وغرامة (الدفع المباشر)  =====================
  // «وصلت»: بيتسجّل وقت ومكان وصول السواق (لازم يكون جوه نطاق نقطة الاستلام) — ده الإثبات اللي بيتبني عليه أي تعويض.
  async 'orders/arrived'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    const s = await loadSettings(c.env);
    if (!fineOn(s) || o.direct !== true) throw new HttpError(409, 'fines_off');
    if (!['paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    if (o.arrivedAt) return { ok: true, arrivedAt: o.arrivedAt };
    const loc = point(c.body.loc, false);
    if (s.geofenceMeters > 0 && haversineM(loc, o.pickup) > s.geofenceMeters) throw new HttpError(403, 'too_far');
    const lv = await freshLive(c.env, o);
    if (lv && haversineM(loc, lv) > liveSlackM(s)) throw new HttpError(403, 'location_mismatch'); // الموقع المبعوت مش متطابق مع موقعه المباشر
    const t = now();
    await F.run(c.env, orderUpdate(c.env, o, { arrivedAt: t, arrivedLoc: { lat: loc.lat, lng: loc.lng }, arrivedVerified: !!lv }, L(o.status, c.uid, { note: 'arrived', lat: loc.lat, lng: loc.lng })));
    bg(c, notify(c.env, [o.customerId], 'driver_arrived', { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }));
    return { ok: true, arrivedAt: t };
  },
  // علامة مميزة عند نقطة الاستلام (العميل بيكتبها/بيعدّلها قبل الاستلام) — السواق بتاع الطلب بس هو اللي بيشوفها
  async 'orders/landmark'(c) {
    await need(c, ['customer']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.customerId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!['open', 'accepted', 'awaiting_payment', 'payment_review', 'paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    const landmark = str(String(c.body.landmark ?? '').slice(0, 120), 0, 120);
    const limit = await rateLimit(c.env, 'landmark', c.uid, 60000, 10, 'too_many_messages');
    await F.run(c.env, [limit, ...orderUpdate(c.env, o, { landmark }, L(o.status, c.uid, { note: 'landmark' }))]);
    if (o.driverId && landmark !== (o.landmark || '')) bg(c, notify(c.env, [o.driverId], 'landmark_updated', { no: orderNo(o.id), place: landmark || '—' }, { url: `/#/order/${o.id}`, tag: `lm-${o.id}` }));
    return { ok: true, landmark };
  },
  // السواق واقف عند نقطة الاستلام: رسالة في شات الطلب + إشعار Push لموبايل العميل (مجاني). بتتحقق من الموقع (نفس نطاق «وصلت») وبينتظر دقيقتين بين كل رسالة والتانية
  async 'orders/waiting'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    if (!['paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    const s = await loadSettings(c.env), loc = point(c.body.loc, false);
    if (s.geofenceMeters > 0 && haversineM(loc, o.pickup) > s.geofenceMeters) throw new HttpError(403, 'too_far');
    if (o.waitingAt && now() - o.waitingAt < 120000) throw new HttpError(429, 'wait_a_bit');
    const limit = await rateLimit(c.env, 'waiting', c.uid, 600000, 6, 'too_many_messages');
    const id = newId(), t = now(), seq = t * 1000 + Math.floor(Math.random() * 1000), place = o.landmark || '';
    const body = place ? `🚗 السواق واقف مستنيك عند العلامة: ${place}` : '🚗 السواق وصل ومستنيك عند نقطة الاستلام.';
    await F.run(c.env, [limit, ...orderUpdate(c.env, o, { waitingAt: t }, L(o.status, c.uid, { note: 'waiting', lat: loc.lat, lng: loc.lng })),
      F.create(`orders/${o.id}/messages/${id}`, { id, order_id: o.id, sender_id: c.uid, body, created_at: t, seq }),
      F.inc(`chatmeta/${o.id}`, { n: 1 }, { order_id: o.id, at: t })]);
    bg(c, notify(c.env, [o.customerId], 'driver_waiting', { no: orderNo(o.id), place: place || '—' }, { url: `/#/order/${o.id}`, tag: `wait-${o.id}` }));
    return { ok: true, waitingAt: t };
  },
  // «العميل مش موجود»: بعد وصول مثبّت + مهلة انتظار (من الأدمن). الطلب بيتلغي بسبب العميل وبتتفتح مطالبة تعويض (تسوية مباشرة أو تعويض المنصة + غرامة)
  async 'orders/noshow'(c) {
    await need(c, ['driver']);
    const o = await loadOrder(c.env, docId(c.body.orderId));
    if (o.driverId !== c.uid) throw new HttpError(403, 'forbidden');
    const s = await loadSettings(c.env);
    if (!fineOn(s) || o.direct !== true) throw new HttpError(409, 'fines_off');
    if (!['paid', 'heading_pickup'].includes(o.status)) throw new HttpError(409, 'bad_state');
    if (!o.arrivedAt) throw new HttpError(409, 'not_arrived');
    if (o.arrivedAt + s.fineWaitMin * 60000 > now()) throw new HttpError(409, 'wait_more');
    const lv = await freshLive(c.env, o);
    if (lv && haversineM(lv, o.pickup) > liveSlackM(s)) throw new HttpError(409, 'left_pickup'); // السواق سايب نقطة الاستلام
    const cu = await F.get(c.env, `users/${o.customerId}`);
    const r = await claimStmt(c.env, o, 'no_show', s.fineArrivedAmount, s);
    if (r.limited) throw new HttpError(429, 'claims_limit');
    const stmts = [
      ...orderUpdate(c.env, o, { status: 'cancelled', cancelledBy: 'customer', cancelReason: 'no_show', noShow: true }, L('cancelled', c.uid, { note: 'no_show' })),
      // التجميد التلقائي بس لو وصول السواق كان موثّق بموقعه المباشر؛ بلاغ من غير توثيق بيزوّد العدّاد من غير ما يجمّد الحساب (الإلغاء مابيترجعش)
      F.inc(`users/${o.customerId}`, { cancel_count: 1 }, o.arrivedVerified === true && (cu?.cancel_count || 0) + 1 >= s.maxCancellations ? { status: 'suspended', status_reason: 'auto_cancellations' } : {}),
    ];
    if (r.stmt) stmts.push(r.stmt);
    await F.run(c.env, stmts);
    if (r.stmt) bg(c, notify(c.env, [o.customerId], 'noshow_claim', { no: orderNo(o.id), amount: s.fineArrivedAmount, hours: s.fineClaimHours }, { url: '/#/customer' }));
    return { ok: true, amount: r.stmt ? s.fineArrivedAmount : 0, credit: r.stmt ? fineCredit(s.fineArrivedAmount, s.fineDriverSharePct) : 0 };
  },
};
