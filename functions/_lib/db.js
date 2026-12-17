// طبقة البيانات فوق Firestore: مسارات المستندات، المحفظة، تحويل الصفوف لكائنات الواجهة، وتحديث الطلبات بأمان.
// المستندات بنفس أسماء الأعمدة القديمة (snake_case) — شوف firestore.js للتفاصيل.
import { HttpError, newId } from './core.js';
import * as F from './firestore.js';

export { F };
export { STAMP_KINDS, STAMP_PATH } from './firestore.js';
export const now = () => Date.now();

// ---------- المحفظة ----------
/** زيادة/نقص رصيد السواق ذرّياً (بينشئ المحفظة لو مش موجودة). */
export const walletCredit = (uid, amount) => F.inc(`wallets/${uid}`, { balance: amount, total_earned: Math.max(amount, 0) }, { uid, updated_at: now() });
export const walletTx = (t) => { const id = newId(); return F.create(`wallets/${t.uid}/tx/${id}`, { id, uid: t.uid, type: t.type, amount: t.amount, order_id: t.orderId ?? null, gross: t.gross ?? null, commission: t.commission ?? null, withdrawal_id: t.withdrawalId ?? null, at: now() }); };

// ---------- سجل عمليات الأدمن ----------
/** كتابة سجل لعملية إدارية. بترجّع كتابة بتتحط في نفس الـ commit بتاع العملية نفسها (مفيش أثر ناقص). */
export function auditLog(admin, action, fields = {}) {
  const id = newId();
  return F.create(`audit/${id}`, {
    id, action, admin_uid: admin?.uid || admin?.id || null, admin_name: admin?.name || null,
    target_type: fields.targetType ?? null, target_id: fields.targetId ?? null,
    note: fields.note ? String(fields.note).slice(0, 200) : null,
    meta: fields.meta ? JSON.stringify(fields.meta) : null, at: now(),
  });
}

/**
 * حد معدّل (Rate limit) بنافذة متحركة: مستند واحد لكل (نوع، مستخدم) فيه آخر الأوقات. لو وصل الحد بيرمي 429، وإلا بيرجّع كتابة
 * بتسجّل المحاولة (تتحط في نفس الـ commit بتاع العملية عشان ما يتحسبش إلا لو العملية نجحت).
 */
export async function rateLimit(env, kind, uid, windowMs, max, code = 'too_many_requests') {
  const path = `rl/${kind}_${uid}`, t = now();
  const r = await F.get(env, path);
  let recent = []; try { recent = JSON.parse(r?.t || '[]'); } catch { /* تالف => نبدأ من الأول */ }
  recent = recent.filter((x) => x > t - windowMs);
  if (recent.length >= max) throw new HttpError(429, code);
  const data = { kind, uid, t: JSON.stringify([...recent, t].slice(-max)) };
  // شرط ذرّي: لو حد تاني سجّل محاولة بالتوازي بين قراءتنا وكتابتنا الـ commit بيفشل (409) بدل ما الاتنين يعدّوا
  return r ? F.set(path, data, r._ut) : F.create(path, data);
}

/** نسخة للاستخدام المستقل: بتسجّل المحاولة في commit لوحدها وبتعيد المحاولة عند التعارض (طلبات متوازية شرعية)،
 *  ولو فضل التعارض بعد كذا محاولة بتقفل (429) — الفشل هنا آمن. */
/**
 * زي rateLimit بس بأكتر من نافذة في مستند واحد (مثلاً 4 في الساعة و12 في اليوم): قراءة وكتابة واحدة بدل اتنين.
 * peek=true: بيفحص من غير ما يسجّل (قراءة بس) — للرفض بدري قبل شغل تقيل.
 */
export async function rateLimitMulti(env, kind, uid, windows, code = 'too_many_requests', peek = false) {
  const path = `rl/${kind}_${uid}`, t = now(), longest = Math.max(...windows.map((w) => w[0])), cap = Math.max(...windows.map((w) => w[1]));
  const r = await F.get(env, path);
  let recent = []; try { recent = JSON.parse(r?.t || '[]'); } catch { /* تالف => نبدأ من الأول */ }
  recent = recent.filter((x) => x > t - longest);
  for (const [ms, max] of windows) if (recent.filter((x) => x > t - ms).length >= max) throw new HttpError(429, code);
  if (peek) return null;
  const data = { kind, uid, t: JSON.stringify([...recent, t].slice(-cap)) };
  return r ? F.set(path, data, r._ut) : F.create(path, data);
}
export async function rateTakeMulti(env, kind, uid, windows, code = 'too_many_requests') {
  for (let i = 0; i < 40; i++) {
    try { await F.run(env, [await rateLimitMulti(env, kind, uid, windows, code)]); return; }
    catch (e) {
      if (!(e instanceof HttpError) || e.status !== 409) throw e;
      await new Promise((r) => setTimeout(r, 3 + Math.random() * 12 * Math.min(i + 1, 8)));
    }
  }
  throw new HttpError(429, code);
}
export const ratePeekMulti = (env, kind, uid, windows, code) => rateLimitMulti(env, kind, uid, windows, code, true);

export async function rateTake(env, kind, uid, windowMs, max, code = 'too_many_requests') {
  // 40 محاولة بتأخير عشوائي متدرّج: ضغطة طلبات متوازية شرعية (20-40 طلب) بتعدّي من غير 429 غلط،
  // وبرضه الحد صارم (مفيش تخطّي)، والفشل بعد كل المحاولات بيقفل (429).
  for (let i = 0; i < 40; i++) {
    try { await F.run(env, [await rateLimit(env, kind, uid, windowMs, max, code)]); return; }
    catch (e) {
      if (!(e instanceof HttpError) || e.status !== 409) throw e;
      await new Promise((r) => setTimeout(r, 3 + Math.random() * 12 * Math.min(i + 1, 8)));
    }
  }
  throw new HttpError(429, code);
}

/** حد معدّل في ذاكرة السيرفر (من غير ما يكتب في Firestore): للمسارات المتكررة (Polling) اللي كل استدعاء فيها كان بيكلّف قراءة + كتابة زيادة على rl.
 *  تقريبي (لكل isolate على حدة) بس الحماية من الإساءة الفعلية محفوظة لأن المسارات دي قراءة/تتبّع، وكل المسارات اللي بتكتب بيانات فضلت على الحد الصارم في Firestore. */
const memHits = new Map();
export function rateTakeMem(uid, windowMs, max, code = 'too_many_requests') {
  const t = now();
  let a = memHits.get(uid);
  if (!a) {
    if (memHits.size > 5000) { for (const [k, v] of memHits) if (!v.length || v[v.length - 1] <= t - windowMs) memHits.delete(k); if (memHits.size > 20000) memHits.clear(); } // سقف للذاكرة
    a = []; memHits.set(uid, a);
  }
  while (a.length && a[0] <= t - windowMs) a.shift();
  if (a.length >= max) throw new HttpError(429, code);
  a.push(t);
}
export const _memHitsReset = () => memHits.clear(); // للاختبارات بس

// ---------- تحويل الصفوف ----------
const parseObj = (s) => { try { const o = JSON.parse(s || 'null'); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
const parseArr = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
export const userOut = (r) => r && ({
  id: r.uid, uid: r.uid, role: r.role, status: r.status, statusReason: r.status_reason, name: r.name, phone: r.phone, email: r.email,
  nationalId: r.national_id, area: r.area, lang: r.lang, idRef: r.id_ref, licenseRef: r.license_ref, vehicleRegRef: r.vehicle_reg_ref,
  vehiclePhotoRef: r.vehicle_photo_ref, vehicleType: r.vehicle_type, phoneVerified: !!r.phone_verified, ratingSum: r.rating_sum,
  ratingCount: r.rating_count, completedOrders: r.completed_orders, cancelCount: r.cancel_count, latePoints: r.late_points || 0, addresses: parseArr(r.addresses),
  pwaSeenAt: r.pwa_seen_at || 0, profileEditedAt: r.profile_edited_at || 0, profileEditDays: r.profile_edit_days ?? null, createdAt: r.created_at,
  fineDue: r.fine_due || 0, cpOrders: Math.max(0, r.cp_orders || 0), referralCode: r.referral_code || null, referredBy: r.referred_by || null, totpEnabled: !!r.totp_enabled,
  unreviewed: !!r.unreviewed, accountType: r.account_type || 'individual', companyName: r.company_name || null, commercialRegRef: r.commercial_reg_ref || null, taxCardRef: r.tax_card_ref || null, selfieRef: r.selfie_ref || null, fleetSize: r.fleet_size || null,
  idBackRef: r.id_back_ref || null, otherProofRef: r.other_proof_ref || null, docsReview: parseObj(r.docs_review), // توثيق المستندات: حالة كل مستند (قيد المراجعة/مقبول/مرفوض)
});
// سواق تابع لشركة شحن: بياناته (بطاقة/رخصة/لوحة) بتتسجّل عشان لو الشحنة اتلفت أو اتسرقت يبقى معروف مين استلمها
export const fleetOut = (r) => ({
  id: r.id, companyUid: r.company_uid, name: r.name, phone: r.phone, nationalId: r.national_id, plate: r.plate, vehicleType: r.vehicle_type,
  idRef: r.id_ref, licenseRef: r.license_ref, vehiclePhotoRef: r.vehicle_photo_ref || null, active: r.active !== false, createdAt: r.created_at,
});
export const withdrawalOut = (r) => ({
  id: r.id, uid: r.uid, name: r.name, phone: r.phone, amount: r.amount, method: r.method, account: r.account, status: r.status,
  note: r.note, createdAt: r.created_at, decidedAt: r.decided_at,
});
export const txOut = (r) => ({ id: r.id, uid: r.uid, type: r.type, amount: r.amount, orderId: r.order_id, gross: r.gross, commission: r.commission, at: r.at });
export const disputeOut = (r) => ({
  id: r.id, orderId: r.order_id, customerId: r.customer_id, driverId: r.driver_id, openedBy: r.opened_by, openedByRole: r.opened_by_role,
  reason: r.reason, details: r.details, evidence: JSON.parse(r.evidence || '[]'), orderPrice: r.order_price, status: r.status, decision: r.decision,
  customerPct: r.customer_pct, customerRefund: r.customer_refund, driverNet: r.driver_net, commission: r.commission, note: r.note,
  refundPaid: !!r.refund_paid, createdAt: r.created_at, resolvedAt: r.resolved_at,
});

// ---------- الطلبات ----------
// الحقول اللي ليها أعمدة (للفلترة والتجميع). أي حقل تاني بيتخزن في data (JSON نصي).
const COLS = { status: 'status', escrowStatus: 'escrow_status', price: 'price', commission: 'commission', driverNet: 'driver_net', customerRefund: 'customer_refund', driverId: 'driver_id' };
const META = new Set(['id', 'customerId', 'driverId', 'status', 'escrowStatus', 'price', 'commission', 'driverNet', 'customerRefund', 'scheduledAt', 'createdAt', 'updatedAt', '_v', '_ut']);

export function hydrateOrder(r) {
  return {
    ...JSON.parse(r.data || '{}'),
    id: r.id, customerId: r.customer_id, driverId: r.driver_id, status: r.status, escrowStatus: r.escrow_status, price: r.price,
    commission: r.commission, driverNet: r.driver_net, customerRefund: r.customer_refund, scheduledAt: r.scheduled_at,
    createdAt: r.created_at, updatedAt: r.updated_at, _v: r.version, _ut: r._ut,
  };
}
export async function loadOrder(env, id) {
  const r = await F.get(env, `orders/${id}`);
  if (!r) throw new HttpError(404, 'order_not_found');
  return hydrateOrder(r);
}

/** تحديث طلب بأمان: لو حد غيّر الطلب في نفس اللحظة الـ commit كله بيفشل (409). */
export function orderUpdate(_env, o, patch, log) {
  const cols = {}, data = {};
  for (const [k, v] of Object.entries(o)) if (!META.has(k)) data[k] = v;
  for (const [k, v] of Object.entries(patch)) { if (COLS[k]) cols[COLS[k]] = v; else data[k] = v; }
  if (log) data.log = [...(o.log || []), { ...log, at: now() }];
  // رسوم الشركات: الطلب اتحسب على عدّاد الشركة وقت القبول. لو اتلغى / السواق خرج منه / الشكوى اتحسمت بالاسترداد الكامل بنرجّعه من العدّادين (الإجمالي + عدّاد الدورة اللي اتحسب فيها)
  const back = o.cfAmount > 0 && o.driverId && (patch.status === 'cancelled' || patch.driverId === null || (patch.status === 'resolved' && patch.resolution === 'refund'));
  if (back) { data.cfAmount = 0; data.cfRefunded = o.cfAmount; }
  // عمولة السواق (dc): المكسب اتسجّل على السواق وقت قبول الطلب المباشر (dcAmount). لو الطلب اتلغى / السواق خرج منه قبل الإكمال بنشيله من dc_gross (الإكمال بيصفّر dcAmount فمايترجّعش بعد كده)
  const dback = o.dcAmount > 0 && o.driverId && (patch.status === 'cancelled' || patch.driverId === null);
  if (dback) { data.dcAmount = 0; data.dcRefunded = o.dcAmount; }
  // باقة العميل: الطلب اتحسب على العميل وقت الإنشاء (cpCounted). لو اتلغى بنشيله من العدّاد مرة واحدة بس
  const cpback = o.cpCounted === true && o.customerId && patch.status === 'cancelled';
  if (cpback) data.cpCounted = false;
  return [F.patch(`orders/${o.id}`, { ...cols, data: JSON.stringify(data), updated_at: now(), version: (o._v || 0) + 1 }, o._ut),
    ...(back ? [F.inc(`users/${o.driverId}`, { cf_total: -o.cfAmount }), F.inc(`cf_cycles/${o.driverId}_${o.cfNo || 0}`, { sum: -o.cfAmount }, { uid: o.driverId, no: o.cfNo || 0 })] : []),
    ...(dback ? [F.inc(`users/${o.driverId}`, { dc_gross: -o.dcAmount, dc_orders: -1 })] : []),
    ...(cpback ? [F.inc(`users/${o.customerId}`, { cp_orders: -1 })] : [])];
}

const AFTER_PAYMENT = ['paid', 'heading_pickup', 'picked_up', 'in_transit', 'delivered', 'completed', 'disputed', 'resolved'];
/** الشكل اللي بيوصل للمتصفح — مع إخفاء البيانات الحساسة حسب دور المشاهد (الفلترة على السيرفر مش الواجهة) */
export function orderOut(o, viewer, { brief = false } = {}) {
  const { _v, _ut, ...x } = o;
  x.version = _v;
  if (x.handler && viewer.role !== 'admin' && o.driverId !== viewer.uid) { // العميل يشوف اسم/موبايل/لوحة سواق الشركة بس — مش بطاقته ولا رخصته
    const { name, phone, plate, vehicleType, vehiclePhotoRef } = x.handler; x.handler = { name, phone, plate, vehicleType, vehiclePhotoRef };
  }
  if (viewer.role !== 'admin') delete x.handlerHistory;
  if (viewer.role === 'driver') {
    delete x.paymentProof; delete x.paymentRef; delete x.paymentRejectReason;
    if (o.driverId !== viewer.uid) { delete x.customerName; delete x.customerPhone; delete x.landmark; delete x.waitingAt; } // العلامة المميزة للسواق بتاع الطلب بس
    else if (!AFTER_PAYMENT.includes(o.status)) delete x.customerPhone; // رقم العميل بعد الدفع بس
  }
  if (brief) delete x.log;
  return x;
}
