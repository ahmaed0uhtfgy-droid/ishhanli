// مساعدات مشتركة بين مسارات الـAPI (تحقق المدخلات، الصلاحيات، الفلوس، الطلبات). أي تعديل هنا بيأثر على أكتر من ملف.
import { HttpError } from '../core.js';
import { F, now, rateTake, rateTakeMem, walletCredit, walletTx, userOut, loadOrder, hydrateOrder, orderUpdate } from '../db.js';
import { totpMatch, openSecret } from '../totp.js';
import { loadSettings, effectiveCommissionPct, couponDiscount, haversineM, split, lateKinds, codStatements, codBlocked, cfOn, cfBlocked, cfDue, dcBlocked, dcPayable, dcFeesOn, dcFixedFee, kmFeeOf, vehicleOfSize, fineCredit } from '../logic.js';
import { sweepOrphanFiles } from '../files.js';
import { notify, adminIds, orderNo } from '../push.js';


// ---------- تحقق من المدخلات ----------
export const str = (v, min, max, code = 'bad_input') => {
  const s = String(v ?? '').trim();
  if (s.length < min || s.length > max) throw new HttpError(400, code);
  return s;
};
// منع تكرار الطلب: المفتاح من العميل + uid => نفس معرّف الطلب دايماً (ضغطة مرتين/إعادة محاولة ما تعملش طلب تاني)
export const idemId = async (uid, key) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${uid}:${key}`)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 20);
export const dupOrder = async (env, id, uid) => {
  const row = await F.get(env, `orders/${id}`); if (!row || row.customer_id !== uid) return null;
  let d = {}; try { d = JSON.parse(row.data || '{}'); } catch { /* ignore */ }
  return { id, price: row.price, prepay: d.payMode === 'before', discount: d.discount || 0, amountDue: d.amountDue ?? row.price, duplicate: true };
};
export const int = (v, min, max, code = 'bad_input') => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, code);
  return n;
};
export const docId = (v) => { const s = String(v ?? ''); if (!/^[A-Za-z0-9]{10,40}$/.test(s)) throw new HttpError(400, 'bad_id'); return s; };
export const uidOf = (v) => { const s = String(v ?? ''); if (!/^[A-Za-z0-9_-]{4,128}$/.test(s)) throw new HttpError(400, 'bad_id'); return s; };
export const fileRef = (v) => { const s = String(v ?? ''); if (!/^fs:[A-Za-z0-9]{10,40}$/.test(s)) throw new HttpError(400, 'bad_file'); return s; };
export const fileRefs = (arr, max, min = 0) => {
  if (!Array.isArray(arr) || arr.length > max || arr.length < min) throw new HttpError(400, 'bad_files');
  return arr.map(fileRef);
};
export const point = (p, withAddress = true) => {
  const lat = Number(p?.lat), lng = Number(p?.lng);
  if (!(lat >= 21.5 && lat <= 32 && lng >= 24.5 && lng <= 37)) throw new HttpError(400, 'outside_egypt');
  return withAddress ? { lat, lng, address: str(p.address ?? '', 0, 200) } : { lat, lng };
};
// عناوين العميل المحفوظة (اسم + نقطة على الخريطة) — بتتخزن كـ JSON نصي على مستند المستخدم
export const MAX_ADDRESSES = 10;
export const parseAddresses = (arr) => {
  if (!Array.isArray(arr) || arr.length > MAX_ADDRESSES) throw new HttpError(400, 'bad_addresses');
  return arr.map((a) => ({ label: str(a?.label ?? '', 1, 30), ...point(a, true) }));
};
// قفل تعديل بيانات الحساب: المدة الفعّالة (عامة أو مخصّصة للمستخدم) + آخر تعديل + الميعاد الجاي. الأدمن معفى دايماً.
export const editLock = (r, s) => {
  const days = r?.profile_edit_days != null ? Number(r.profile_edit_days) : s.profileEditCooldownDays;
  const lastAt = Number(r?.profile_edited_at || 0), nextAt = lastAt + days * 86400e3;
  const enabled = !!r && r.role !== 'admin' && s.profileEditEnabled && days > 0;
  return { enabled, days, lastAt, nextAt, locked: enabled && now() < nextAt };
};
export const phoneOf = (v) => {
  let p = String(v ?? '').replace(/\D/g, '');
  if (p.startsWith('20') && p.length === 12) p = '0' + p.slice(2);
  if (!/^01[0125]\d{8}$/.test(p)) throw new HttpError(400, 'bad_phone');
  return p;
};
export const L = (status, by, extra = {}) => ({ status, by, ...extra }); // سجل الحالات (دليل في النزاعات) — الوقت بيتضاف في orderUpdate

// معرّف العرض = رقم الطلب + "_" + uid السواق  (مستند واحد لكل سواق على كل طلب = منع تكرار العروض المعلّقة)
export const offerKey = (orderId, uid) => `${orderId}_${uid}`;
// ----- الدفع عند الاستلام (COD): قراية الحساب + حراسة السواق المتأخر -----
export const codOf = (v, s) => {
  if (v === undefined || v === null || v === '' || Number(v) === 0) return null;
  if (!s.codEnabled) throw new HttpError(400, 'cod_disabled');
  const x = Number(v); if (!Number.isInteger(x) || x < 1 || x > s.codMaxAmount) throw new HttpError(400, 'bad_cod');
  return { amount: x };
};
export const codEntriesOf = (env, driverId) => F.query(env, 'cod', { eq: { driver_id: driverId }, limit: 500 });
export const codPaysOf = async (env, driverId) => Object.fromEntries((await F.query(env, 'cod_pay', { eq: { driver_id: driverId }, limit: 100 })).map((p) => [p.period, p]));
export const codStatementsOf = async (env, driverId, s) => codStatements(await codEntriesOf(env, driverId), await codPaysOf(env, driverId), s, now());
/** السواق اللي عدّى موعد سداد كشف حسابه بيتوقف تلقائياً (نطاق التوقف من الإعدادات). لو النظام مقفول مفيش توقيف. */
export const codGate = async (env, uid, s, o) => {
  if (!s.codEnabled) return;
  if (s.codBlockScope !== 'all' && !(o?.cod?.amount > 0)) return;
  if (codBlocked(await codStatementsOf(env, uid, s))) throw new HttpError(403, 'cod_blocked');
};
// ----- نظام الدفع المباشر + عمولة المنصة (dc) -----
/** السواق اللي إجمالي مكسبه غير المسدَّد وصل للحد (أو عدّاه) ما ياخدش طلبات جديدة لحد ما يسدّد. الطلبات الشغّالة بتكمّل عادي. النظام مقفول أو النسبة 0 = مفيش توقيف. */
export const dcGate = async (env, uid, s, row) => {
  if (!dcFeesOn(s)) return; // مفيش رسوم (نسبة أو كيلومتر) = مفيش توقيف
  { const dr = row !== undefined ? row : await F.get(env, `users/${uid}`); if (dcBlocked(dr?.dc_gross || 0, s, dr?.dc_orders || 0)) throw new HttpError(403, 'dc_blocked'); }
};
// ----- رسوم شركات الشحن (cf): عدّادين — إجمالي ما جمّعته الشركة (cf_total، ما بيتصفّرش) وعدّاد الدورة (cf_cycles/<uid>_<رقم الدورة>، بيتصفّر بالسداد) -----
export const cfIsCo = (ur) => ur?.account_type === 'company';
export const cfSum = async (env, uid, ur) => (await F.get(env, `cf_cycles/${uid}_${ur?.cf_no || 0}`))?.sum || 0;
/** شركة وصل عدّاد دورتها للحد = ما تقبلش طلبات جديدة (الطلبات الشغّالة تكمّل). الحد بيتفحص قبل القبول مش بعده. */
export const cfBlockedNow = async (env, uid, ur, s) => cfOn(s) && cfIsCo(ur) && cfBlocked(await cfSum(env, uid, ur), s);
export const cfGate = async (env, uid, s, row) => { if (!cfOn(s)) return; if (await cfBlockedNow(env, uid, row !== undefined ? row : await F.get(env, `users/${uid}`), s)) throw new HttpError(403, 'cf_blocked'); };
/** لقطة العدّ وقت قبول الطلب: بتتخزّن في الطلب (cfAmount/cfNo) عشان الإلغاء يرجّع بالظبط من نفس الدورة. crossed = القبول ده هو اللي وصّل العدّاد للحد (بنبعت تنبيه) */
export const cfCount = async (env, s, ur, uid, amount) => {
  const a = Math.max(0, Math.round(Number(amount) || 0));
  if (!cfOn(s) || !cfIsCo(ur) || !a) return { patch: {}, ops: [], crossed: false };
  const no = ur.cf_no || 0, before = await cfSum(env, uid, ur);
  return { patch: { cfAmount: a, cfNo: no }, ops: [F.inc(`users/${uid}`, { cf_total: a }), F.inc(`cf_cycles/${uid}_${no}`, { sum: a }, { uid, no })], crossed: !cfBlocked(before, s) && cfBlocked(before + a, s), due: cfDue(before + a, s) };
};
export const cfNotifyCrossed = (c, s, uid, cf) => cf.crossed && bg(c, notify(c.env, [uid], 'cf_limit_reached', { limit: s.cfLimit, due: cf.due }, { url: '/#/driver/fees' }));
// ----- عمولة السواق (dc) وقت القبول: الطلب المباشر بيتسجّل على عدّاد السواق (dc_gross) لحظة القبول، واللقطة بتتخزّن في الطلب (dcAmount) عشان الإلغاء/خروج السواق يرجّعها بالظبط (orderUpdate في db.js). وقت الإكمال بيتسجّل الفرق بس (directDoneStmts) فمفيش حساب مرتين. -----
export const dcCount = (s, ur, uid, o, amount) => {
  const a = Math.max(0, Math.round(Number(amount) || 0));
  if (o.direct !== true || !dcFeesOn(s) || !a) return { patch: {}, ops: [], crossed: false };
  const before = Number(ur?.dc_gross) || 0, ob = Math.max(0, Number(ur?.dc_orders) || 0);
  return { patch: { dcAmount: a }, ops: [F.inc(`users/${uid}`, { dc_gross: a, dc_orders: 1 })], crossed: !dcBlocked(before, s, ob) && dcBlocked(before + a, s, ob + 1), due: dcPayable(before + a, s.dcPct, ur?.dc_credit, ur?.dc_fines_held, ur?.dc_kmfee).amount };
};
/** كتابة slot السواق (patch على مستند السواق بشرط updateTime) لازم تفضل كتابة واحدة لنفس المستند: زيادة dc_gross بتتدمج جواها (كتابة تانية قبلها كانت هتبوّظ الشرط). من غير slot (شركة) بتتكتب لوحدها. */
export const dcSlot = (slot, dc, cf) => {
  if (!slot) return [...cf.ops, ...dc.ops];
  const own = [...cf.ops.slice(0, 1), ...dc.ops]; // زيادات على مستند السواق نفسه (شركة لسه ما اتراجعتش ليها slot ورسوم مع بعض)
  return [own.length ? { ...slot, incs: Object.assign({}, slot.incs, ...own.map((o) => o.incs)) } : slot, ...cf.ops.slice(1)];
};
export const dcNotifyCrossed = (c, s, uid, d) => d.crossed && bg(c, notify(c.env, [uid], 'dc_limit_reached', { limit: s.dcLimit, due: d.due }, { url: '/#/driver/fees' }));
export const cfPayOut = (r) => ({ id: r.id, companyId: r.company_id, name: r.company_name, cycle: r.cycle, amount: r.amount, method: r.method, reference: r.reference, proof: r.proof, status: r.status, note: r.note, createdAt: r.created_at, decidedAt: r.decided_at });
// ----- تعويض السواق وغرامة العميل (الدفع المباشر) -----
export const parseObjJson = (v) => { try { const o = JSON.parse(v || 'null'); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
export const parseJson = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
export const fineOn = (s) => s.finesEnabled === true && s.dcEnabled === true; // الغرامات مرتبطة بنظام الدفع المباشر
export const curFine = async (env, uid) => Math.max(0, Math.floor((await F.get(env, `users/${uid}`))?.fine_due || 0));
export const claimOut = (r) => ({ id: r.id, orderId: r.order_id, driverId: r.driver_id, driverName: r.driver_name, customerId: r.customer_id, customerName: r.customer_name, kind: r.kind, amount: r.amount, credit: r.credit || 0, remaining: r.remaining || 0, status: r.status, createdAt: r.created_at, applyAt: r.apply_at, appliedAt: r.applied_at || null, declaredAt: r.declared_at || null, objected: r.objected === true, objectNote: r.object_note || null, note: r.note || null });
/** موقع السواق: اللي بعته مع الطلب لو صالح، وإلا آخر موقع متسجّل في «متاح لاستقبال الطلبات» */
export const driverLoc = async (c) => {
  if (c.body?.loc) { try { return point(c.body.loc, false); } catch { /* موقع غلط: نرجع لآخر موقع معروف */ } }
  const r = await F.get(c.env, `driver_presence/${c.uid}`);
  return r && r.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null;
};
/** نطاق الطلبات: الطلب بعيد عن موقع السواق أكتر من الحد = ممنوع (من غير موقع معروف مبنمنعش — القائمة أصلاً مابتعرضش حاجة من غير موقع) */
export const radiusGate = async (c, s, o) => {
  if (!(s.jobsRadiusKm > 0) || c.adminAssign === true) return; // تعيين الأدمن للسواق: الأدمن هو اللي قرر
  const me = await driverLoc(c);
  if (me && o.pickup && haversineM(me, o.pickup) > s.jobsRadiusKm * 1000) throw new HttpError(403, 'out_of_range');
};
export const s0Block = (s, row) => dcBlocked(row?.dc_gross || 0, s, row?.dc_orders || 0);
export const dcRefKey = (method, ref) => sha256hex(`${method}:${String(ref).toLowerCase().replace(/\s+/g, '')}`); // نفس رقم المرجع ما يتستخدمش مرتين (منع تكرار إثبات التحويل)
export const cpPayOut = (p) => ({ id: p.id, customerId: p.customer_id, name: p.customer_name, orders: p.orders || 0, amount: p.amount, method: p.method, reference: p.reference, proof: p.proof, status: p.status, note: p.note, createdAt: p.created_at, decidedAt: p.decided_at });
export const dcPayOut = (r) => ({ id: r.id, driverId: r.driver_id, name: r.driver_name, gross: r.gross, pct: r.pct, amount: r.amount, commission: r.commission ?? r.amount, km: r.km || 0, kmFee: r.km_fee || 0, creditUsed: r.credit_used || 0, finesHeld: r.fines_held || 0, method: r.method, reference: r.reference, proof: r.proof, status: r.status, note: r.note, createdAt: r.created_at, decidedAt: r.decided_at });
export const offerId = (v) => { const s = String(v ?? ''); const m = /^([A-Za-z0-9]{10,40})_([A-Za-z0-9_-]{4,128})$/.exec(s); if (!m) throw new HttpError(400, 'bad_id'); return { key: s, orderId: m[1], uid: m[2] }; };
export const byDesc = (f) => (a, b) => (b[f] ?? 0) - (a[f] ?? 0);
export const RL_MEM = new Set(['inbox/count', 'chat/list', 'orders/get', 'orders/location', 'driver/presence']); // استطلاع/تتبّع: حدّ في الذاكرة بدل كتابة rl في Firestore مع كل استدعاء
export const RL_SKIP = new Set(['sync', 'me', 'settings', 'health']); // مسارات كتير ومتكررة (Polling) — ما تتحسبش في الحدّ المركزي
// توكن جلسة 2FA (حروف وأرقام فقط، 40 حرف = newId()+newId()): أي شكل تاني يتجاهل — بدونه الهيدر كان بيدخل في مسار Firestore (../ بيغيّر المستند)
export const tfaToken = (v) => { const t = String(v ?? '').trim(); return /^[A-Za-z0-9]{20,64}$/.test(t) ? t : ''; };
export const sha256hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const dayKey = (t) => new Date(t + 2 * 3600e3).toISOString().slice(0, 10); // يوم بتوقيت مصر (تقريباً)

// ---------- المستخدم الحالي ----------
/** أدمن من غير جلسة تحقق بخطوتين سارية؟ بيرجّع كود الرفض، وإلا null.
 *  REQUIRE_ADMIN_2FA=1 (متغيّر Cloudflare): الأدمن لازم يفعّل التحقق بخطوتين قبل أي صلاحية إدارة. */
export async function tfaLock(c, r) {
  if (r?.role !== 'admin') return null;
  if (!r.totp_enabled) return c.env.REQUIRE_ADMIN_2FA === '1' ? 'totp_setup_required' : null;
  const tk = tfaToken(c.request?.headers?.get('x-2fa'));
  const s = tk ? await F.get(c.env, `admin_2fa/${tk}`) : null;
  return !s || s.uid !== c.uid || Number(s.exp || 0) < now() ? 'totp_required' : null;
}
export async function need(c, roles, opts = {}) {
  const r = await F.get(c.env, `users/${c.uid}`);
  if (!r) throw new HttpError(403, 'no_profile');
  // الأدمن بيستخدم المنصة كمستخدم عادي (عميل) كمان: مسارات العميل بس — مش مسارات السواق ولا صلاحيات الأدمن
  const asCustomer = r.role === 'admin' && roles.includes('customer') && !roles.includes('admin');
  if (!roles.includes(r.role) && !asCustomer) throw new HttpError(403, 'forbidden');
  if (r.status !== 'active' && r.role !== 'admin') throw new HttpError(403, 'account_not_active'); // الأدمن مستثنى زي viewer() — الدور بيحمي المسارات
  // التحقق بخطوتين للأدمن (ما عدا شاشات الإعداد نفسها، واستخدامه كعميل)
  const lock = !opts.skip2fa && !asCustomer ? await tfaLock(c, r) : null;
  if (lock) throw new HttpError(403, lock);
  return userOut(r);
}
// حدّ محاولات التحقق بخطوتين (كود 6 أرقام): 8 محاولات كل 10 دقايق للمستخدم — بدونها التخمين محدود بالحد العام بس
/** M7: جلسات 2FA بتاعة الأدمن: all=true كلها (تعطيل/إعادة إعداد)، وإلا المنتهية بس (تنضيف). */
export async function tfaSessionDels(env, uid, all) {
  const rows = await F.query(env, 'admin_2fa', { eq: { uid }, limit: 100 });
  return rows.filter((r) => all || Number(r.exp || 0) < now()).map((r) => F.del(`admin_2fa/${r._id}`));
}
export async function totpGate(c) { if (c.env.API_RATE_DISABLED === '1') return; await rateTake(c.env, 'totp', c.uid, 600e3, 8, 'too_many_attempts'); }
/** يتحقق من كود TOTP ويمنع إعادة استخدامه: لازم عدّاد أحدث من آخر عدّاد اتقبل (totp_last). بيرجّع العدّاد عشان يتكتب مع الـpatch بتاع نفس العملية. */
export async function totpUse(env, u, code) {
  let secret; try { secret = await openSecret(env, u.totp_secret); } catch { throw new HttpError(503, 'totp_key_missing'); }
  const k = await totpMatch(secret, code);
  if (k == null || k <= Number(u.totp_last || 0)) throw new HttpError(400, 'totp_bad_code');
  return k;
}
export async function needCompany(c) { const u = await need(c, ['driver']); if (u.accountType !== 'company') throw new HttpError(403, 'company_only'); return u; }
export async function viewer(c) { // أي مستخدم مفعّل (أو أدمن) للقراءة
  const r = await F.get(c.env, `users/${c.uid}`), u = userOut(r);
  if (!u) throw new HttpError(403, 'no_profile');
  if (u.status !== 'active' && u.role !== 'admin') throw new HttpError(403, 'account_not_active');
  const lock = await tfaLock(c, r); // أدمن من غير 2FA: يتعامل كعميل (بياناته هو بس)
  return lock ? { ...u, role: 'customer', tfaLock: lock } : u;
}

export const REPORT_REASONS = ['abuse', 'harassment', 'unsafe', 'fraud', 'no_show', 'other'];
export const CHAT_OPEN = ['accepted', 'payment_review', 'paid', 'heading_pickup', 'picked_up', 'in_transit', 'delivered', 'disputed']; // حالات يُسمح فيها بإرسال رسائل
export const HELD = ['paid', 'heading_pickup', 'picked_up', 'in_transit', 'delivered'];
export const ACTIVE = ['heading_pickup', 'picked_up', 'in_transit'];
export const NEXT = { paid: 'heading_pickup', heading_pickup: 'picked_up', picked_up: 'in_transit', in_transit: 'delivered' };
export const ADMIN_CANCELLABLE = ['accepted', 'paid', 'heading_pickup']; // payment_review: الأدمن يأكد/يرفض الدفع الأول
// إرسال الإشعارات في الخلفية: ما بيبطّأش الرد، وأي فشل فيه ما بيكسّرش العملية الأساسية
// كود التسليم: بيتولّد من الطلب نفسه بـ HMAC بسر السيرفر (مش متخزّن في أي مكان فمش ممكن يتسرّب من تصدير أو قاعدة بيانات)
export const codeNeeded = (env, s, o) => !!env.DELIVERY_CODE_SECRET && (s.deliveryCode === true || o.guard === 'high'); // الشحنة العالية (حراسة القيمة) كودها إجباري حتى لو الإعداد العام مقفول
export async function deliveryCodeOf(env, orderId, label = 'dc') { // 'dc' = كود التسليم، 'sc' = كود بداية الرحلة
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.DELIVERY_CODE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(label + ':' + orderId)));
  return String((((sig[0] << 24) | (sig[1] << 16) | (sig[2] << 8) | sig[3]) >>> 0) % 1000000).padStart(6, '0');
}
export const safeEq = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// تحرير الفلوس للسواق/الشركة (مشترك بين تأكيد العميل والتحرير التلقائي — نفس الشروط الذرّية بالظبط)
export async function releaseStmts(env, o, s, by, note) {
  const driver = await F.get(env, `users/${o.driverId}`);
  const pct = effectiveCommissionPct(s, o.commissionPct, driver); // خصم مستوى الثقة + عمولة السواق الجديد
  const { commission, net } = split(o.price, pct);
  return { net, commission, stmts: [
    ...orderUpdate(env, o, { status: 'completed', escrowStatus: 'released', commission, driverNet: net, commissionPctApplied: pct, completedAt: now() }, L('completed', by, note ? { note } : {})),
    walletCredit(o.driverId, net),
    walletTx({ uid: o.driverId, type: 'earning', orderId: o.id, amount: net, gross: o.price, commission }),
    F.inc(`users/${o.driverId}`, { completed_orders: 1 }), F.inc(`users/${o.customerId}`, { completed_orders: 1 }),
  ] };
}

// إكمال طلب الدفع المباشر (تأكيد السواق/العميل أو الإكمال التلقائي): مفيش ضمان ولا محفظة (العميل دفع للسواق مباشرة). بنسجّل مكسب السواق في دفتر العمولة (لو النظام شغّال والنسبة > 0).
// مستند الدفتر معرّفه = رقم الطلب و create بيفشل لو موجود => الطلب ما يتحسبش مرتين.
// غرامة العميل اللي السواق حصّلها مع الطلب (الرقم اللي كان شايفه وقت القبول، بحد أقصى المتبقي على العميل فعلاً) بتتوزّع على مطالباته من الأقدم،
// وبتبقى مبلغ مطلوب تحويله للمنصة (dc_fines_held) بعد نسبة المحصِّل (fineCollectorPct).
export async function directDoneStmts(env, o, s, patch, log) {
  const gross = collectedOf(o), t = now(), km = Math.max(0, Math.round((Number(o.distanceKm) || 0) * 10) / 10), vk = o.vehiclePick || vehicleOfSize(s, o.size);
  const kmFee = kmFeeOf(s, km, vk) + dcFixedFee(s), rec = dcFeesOn(s) && (gross > 0 || kmFee > 0); // بنسجّل في الدفتر لو فيه رسوم (نسبة أو كيلومترات)
  const accrued = Math.max(0, Number(o.dcAmount) || 0), dcDelta = (rec ? gross : 0) - accrued; // المكسب اتسجّل على السواق وقت القبول (dcAmount): بنضيف الفرق بس (لو السعر اتغيّر بعد القبول)، فمايتحسبش مرتين
  let take = 0, claims = [];
  if ((o.fineDue || 0) > 0) {
    take = Math.min(Math.floor(o.fineDue), await curFine(env, o.customerId));
    if (take > 0) claims = (await F.query(env, 'fines', { eq: { customer_id: o.customerId }, limit: 50 })).filter((x) => x.status === 'applied' && (x.remaining || 0) > 0).sort((x, y) => (x.applied_at || 0) - (y.applied_at || 0));
  }
  const keep = Math.floor((take * (s.fineCollectorPct || 0)) / 100), owe = take - keep, claimWrites = [];
  let left = take;
  for (const x of claims) {
    if (left <= 0) break;
    const use = Math.min(left, x.remaining); left -= use;
    claimWrites.push(F.patch(`fines/${x.id}`, { remaining: x.remaining - use, status: x.remaining - use === 0 ? 'collected' : 'applied', collected_by: JSON.stringify([...parseJson(x.collected_by), { order_id: o.id, driver_id: o.driverId, amount: use, at: t }]) }, x._ut)); // المصفوفات بتتخزّن كنص JSON
  }
  return [
    ...orderUpdate(env, o, { ...patch, status: 'completed', completedAt: t, ...(accrued > 0 ? { dcAmount: 0 } : {}), directGross: gross, directKm: km, ...(rec && kmFee > 0 ? { kmFee } : {}), ...(take > 0 ? { fineCollected: take, fineKept: keep } : {}) }, log),
    F.inc(`users/${o.driverId}`, { completed_orders: 1, km_total: km, ...(dcDelta !== 0 ? { dc_gross: dcDelta } : {}), ...(rec ? { dc_km: km, dc_kmfee: kmFee } : {}), ...(owe > 0 ? { dc_fines_held: owe } : {}) }),
    F.inc(`users/${o.customerId}`, { completed_orders: 1, ...(take > 0 ? { fine_due: -take } : {}) }),
    ...claimWrites,
    ...(rec ? [F.create(`dc_ledger/${o.driverId}/entries/${o.id}`, { id: o.id, order_id: o.id, driver_id: o.driverId, gross, km, km_fee: kmFee, vehicle: vk || null, at: t })] : []),
  ];
}

// بعد إكمال طلب مباشر: لو السواق عدّى حد الأرباح بالطلب ده بالذات نبلّغه فوراً إنه اتوقف عن قبول طلبات جديدة وإزاي يسدّد (مرة واحدة لكل مرة بيوصل فيها للحد)
export async function dcNotifyLimit(env, o, s) {
  try {
    if (!dcFeesOn(s) || !o.driverId) return;
    const r = await F.get(env, `users/${o.driverId}`), now_ = r?.dc_gross || 0, prev = now_ - (collectedOf(o) - Math.max(0, Number(o.dcAmount) || 0)); // اللي اتسجّل وقت القبول اتبلّغ عنه وقتها
    if (dcBlocked(now_, s, r.dc_orders || 0) && !dcBlocked(prev, s, r.dc_orders || 0)) await notify(env, [o.driverId], 'dc_limit_reached', { limit: s.dcLimit, due: dcPayable(now_, s.dcPct, r.dc_credit, r.dc_fines_held, r.dc_kmfee).amount }, { url: '/#/driver/fees' });
  } catch { /* الإشعار مش لازم يوقّف إكمال الطلب */ }
}

// تفاصيل الشحنة اللي السواق بيوافق عليها: بصمة (hash) بتتحفظ لحظة الموافقة كدليل إن الوصف ما اتغيّرش
export const manifestHash = (o) => sha256hex(JSON.stringify([o.description || '', o.itemsCount || 1, o.declaredValue || 0, o.photos || [], o.category || '', o.size || '', o.weightKg || 0]));
export const ACTIVE_JOB = ['accepted', 'payment_review', 'paid', 'heading_pickup', 'picked_up', 'in_transit']; // طلبات شغّالة على السواق (المسلَّم ما بيتحسبش)
// طلبات السواق الشغّالة: استعلام لكل حالة (مساواة فقط = من غير فهارس مركّبة). استعلام عام بـ limit كان ممكن يفوّت الشغّال لو السواق عنده طلبات تاريخ كتير.
export const activeJobsOf = async (env, uid) => (await Promise.all(ACTIVE_JOB.map((st) => F.query(env, 'orders', { eq: { driver_id: uid, status: st }, limit: 50 })))).flat();
/** السواق الفرد: أقصى عدد طلبات شغّالة في نفس الوقت (الافتراضي 1). الشركات بتتحدد بسواق الأسطول في orders/handler.
 *  بيرجّع كتابة على مستند السواق بشرط النسخة: قبولين متوازيين بيفشل التاني (409) بدل ما الاتنين يعدّوا. */
export async function driverSlot(env, uid, s, exceptOrderId, rowIn) {
  const row = rowIn !== undefined ? rowIn : await F.get(env, `users/${uid}`); // rowIn: صف السواق لو اتقرا في نفس الطلب
  if (!row) throw new HttpError(409, 'driver_unavailable');
  if (row.account_type === 'company' && !row.unreviewed) return null;
  const mine = (await activeJobsOf(env, uid)).filter((r) => r.id !== exceptOrderId);
  if (mine.length >= (row.unreviewed ? 1 : s.maxActiveJobs)) throw new HttpError(409, 'driver_busy'); // قبل المراجعة: طلب واحد بس (أفراد وشركات)
  return F.patch(`users/${uid}`, { last_accept_at: now() }, row._ut);
}

export const bg = (c, p) => { const safe = Promise.resolve(p).catch(() => {}); if (c.waitUntil) c.waitUntil(safe); return safe; };
// ---------- الكوبونات ----------
export const normCode = (v) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
export const collectedOf = (o) => (o.amountDue ?? o.price); // المبلغ اللي العميل بيدفعه فعلاً (بعد الخصم)
export const couponOut = (r) => r && ({
  id: r.id, code: r.code, type: r.type, value: r.value, maxDiscount: r.max_discount || 0, minPrice: r.min_price || 0,
  maxUses: r.max_uses || 0, perUser: r.per_user || 0, active: r.active === true, expiresAt: r.expires_at || 0,
  usedCount: r.used_count || 0, createdAt: r.created_at, updatedAt: r.updated_at,
});
/** بيتحقق من الكوبون لمستخدم معيّن ويرجّع قيمة الخصم. بيرمي HttpError برمز واضح لو مش ساري. */
export async function applyCoupon(env, code, price, uid) {
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new HttpError(400, 'coupon_not_found'); // نفس شكل كود الإنشاء: يمنع إدخال / أو .. في مسار المستند
  const coupon = await F.get(env, `coupons/${code}`);
  if (!coupon) throw new HttpError(400, 'coupon_not_found');
  const discount = couponDiscount(coupon, price);
  let use = null;
  if (coupon.per_user > 0 && discount > 0) {
    use = await F.get(env, `coupons/${code}/uses/${uid}`);
    if ((use?.n || 0) >= coupon.per_user) throw new HttpError(400, 'coupon_user_limit');
  }
  return { code, discount, coupon, use };
}

// استرجاع واحد بس لكل طلب (معرّف المستند = رقم الطلب، و create بيفشل لو موجود = منع التكرار)
export const refundInsert = (env, o, reason, amount = collectedOf(o)) => F.create(`refunds/${o.id}`, { id: o.id, order_id: o.id, customer_id: o.customerId, amount, reason, status: 'pending', created_at: now() });
export const afterRefundRequest = (c, o, amount = collectedOf(o)) => {
  toAdmins(c, 'refund_due', { no: orderNo(o.id), amount }, '/#/admin/refunds');
  bg(c, notify(c.env, [o.customerId], 'refund_pending', { no: orderNo(o.id), amount }, { url: `/#/order/${o.id}` }));
};
/** طلب مدفوع مقدماً ماحدش قبله لحد ميعاده + المهلة: بيتلغي ويتسجّل استرجاع للعميل (بدون Cron: بيتنفذ عند القراءة) */
export async function expireOrder(env, o) {
  try {
    await F.run(env, [
      ...orderUpdate(env, o, { status: 'cancelled', escrowStatus: 'refund_pending', cancelledBy: 'system', cancelReason: 'no_driver' }, L('cancelled', 'system', { note: 'expired_no_driver' })),
      refundInsert(env, o, 'no_driver'),
    ]);
  } catch (e) { if (e.code === 'conflict') return false; throw e; }
  const amt = collectedOf(o);
  await notify(env, [o.customerId], 'refund_pending', { no: orderNo(o.id), amount: amt }, { url: `/#/order/${o.id}` });
  await notify(env, await adminIds(env), 'refund_due', { no: orderNo(o.id), amount: amt }, { url: '/#/admin/refunds' });
  return true;
}
export let lastSweep = 0, lastFileSweep = 0;
export async function sweepExpired(env) {
  if (Date.now() - lastSweep < Number(env.SWEEP_MIN_INTERVAL_MS ?? 120000)) return; // نفحص كل دقيقتين كحد أقصى (كل مرة بتتحاسب ≈ مستند لكل طلب شغّال؛ القياس: 121 قراءة لـ160 طلب) — التأخير مش محسوس لأن المهام بالدقايق/الساعات
  lastSweep = Date.now();
  if (Date.now() - lastFileSweep > Number(env.FILE_SWEEP_INTERVAL_MS ?? 3600e3)) { lastFileSweep = Date.now(); await sweepOrphanFiles(env).catch((e) => console.error('file_sweep_failed', e?.message)); } // M8: ملفات يتيمة (مرة كل ساعة كحد أقصى)
  const s = await loadSettings(env);
  const cutoff = now() - s.prepaidGraceMin * 60000;
  const rows = (await F.queryAll(env, 'orders', { eq: { status: 'open', escrow_status: 'held' } }, { max: 500 })).rows.filter((r) => r.scheduled_at < cutoff).slice(0, 10);
  for (const r of rows) await expireOrder(env, hydrateOrder(r)).catch((e) => console.error('expire_failed', e?.message));
  // تحرير تلقائي: مسلَّم + محجوز + عدّى المدة + مفيش نزاع (النزاع بيغيّر الحالة لـ disputed فمش بيدخل هنا) + اتسلّم بكود (التسليم بدون كود بيستنّى تأكيد العميل)
  if (s.autoReleaseHours > 0) {
    const cut = now() - s.autoReleaseHours * 3600000;
    const due = (await F.queryAll(env, 'orders', { eq: { status: 'delivered', escrow_status: 'held' } }, { max: 500 })).rows.map(hydrateOrder)
      .filter((o) => o.guard !== 'high' && o.deliveredAt && o.deliveredAt < cut && !o.late && o.deliveryVerified === 'code').slice(0, 10);
    for (const o of due) await autoRelease(env, o, s).catch((e) => console.error('auto_release_failed', e?.message));
  }
  const moving = (await Promise.all(['picked_up', 'in_transit', 'paid', 'heading_pickup'].map((st) => F.query(env, 'orders', { eq: { status: st }, limit: 50 })))).flat().map(hydrateOrder); // paid/heading_pickup: لتتبّع ميعاد الاستلام
  // الدفع المباشر: الشحنة اتستلمت وفضل الطلب مفتوح المدة دي من غير تأكيد (من السواق أو العميل) = اتسلّمت. بتتكمّل تلقائي وبتتحسب في عمولة السواق.
  const staleIds = new Set();
  if (s.dcAutoCompleteHours > 0) {
    const cutD = now() - s.dcAutoCompleteHours * 3600000;
    const stale = moving.filter((o) => o.direct === true && ['picked_up', 'in_transit'].includes(o.status) && (o.pickedUpAt || o.startedAt) && (o.pickedUpAt || o.startedAt) < cutD).slice(0, 10);
    for (const o of stale) { staleIds.add(o.id); await autoDirectDone(env, o, s).catch((e) => console.error('auto_direct_failed', e?.message)); }
  }
  if (fineOn(s)) { // مطالبات التعويض اللي مهلتها خلصت من غير تسوية مباشرة: بتتطبّق (إعفاء للسواق + غرامة على العميل)
    const t0 = now(), due = [...(await F.query(env, 'fines', { eq: { status: 'open' }, limit: 20 })), ...(await F.query(env, 'fines', { eq: { status: 'customer_paid' }, limit: 20 }))].filter((x) => (x.apply_at || 0) <= t0).slice(0, 10);
    for (const cl of due) await applyClaim(env, cl, s, 'system').catch((e) => console.error('apply_claim_failed', e?.message));
  }
  for (const o of moving) if (!staleIds.has(o.id)) await watchOrder(env, o, s).catch((e) => console.error('watch_failed', e?.message));
}
/** مطالبة تعويض على العميل: مفتوحة لحد ما السواق والعميل يتسوّوا مباشرة أو المهلة تخلص فتتطبّق. بترجع { stmt } أو { limited } (حد المطالبات اليومي) أو {} (مفيش مبلغ) */
export async function claimStmt(env, o, kind, amount, s) {
  if (!(amount > 0)) return {};
  const t = now(), mine = (await F.queryAll(env, 'fines', { eq: { driver_id: o.driverId } })).rows; // كل الغرامات (على صفحات) مش أول 100 بالمعرّف
  if (s.fineMaxClaimsPerDay > 0 && mine.filter((x) => (x.created_at || 0) > t - 86400000).length >= s.fineMaxClaimsPerDay) return { limited: true };
  return { stmt: F.create(`fines/${o.id}`, { id: o.id, order_id: o.id, driver_id: o.driverId, driver_name: o.driverName || null, customer_id: o.customerId, customer_name: o.customerName || null, kind, amount, credit: 0, remaining: 0, status: 'open', created_at: t, apply_at: t + s.fineClaimHours * 3600000, applied_at: null, declared_at: null, objected: false, object_note: null, note: null }) };
}
/** تطبيق المطالبة: المنصة بتتنازل عن جزء من عمولة السواق (نسبة من الغرامة، بسقف شهري) والغرامة الكاملة بتتسجّل على العميل. الشرط الذرّي على المطالبة بيمنع التطبيق مرتين. */
export async function applyClaim(env, cl, s, by) {
  const t = now();
  let credit = fineCredit(cl.amount, s.fineDriverSharePct);
  if (credit > 0 && s.fineMonthlyCap > 0) {
    const used = (await F.queryAll(env, 'fines', { eq: { driver_id: cl.driver_id } })).rows.filter((x) => x.id !== cl.id && (x.credit || 0) > 0 && (x.applied_at || 0) > t - 30 * 86400000).reduce((a, x) => a + x.credit, 0);
    credit = Math.max(0, Math.min(credit, s.fineMonthlyCap - used));
  }
  await F.run(env, [
    F.patch(`fines/${cl.id}`, { status: 'applied', credit, credit_mode: s.fineCreditToWallet === true ? 'wallet' : 'commission', remaining: cl.amount, applied_at: t, applied_by: by }, cl._ut),
    F.inc(`users/${cl.customer_id}`, { fine_due: cl.amount }),
    ...(credit > 0 ? [s.fineCreditToWallet === true ? walletCredit(cl.driver_id, credit) : F.inc(`users/${cl.driver_id}`, { dc_credit: credit })] : []),
  ]);
  await notify(env, [cl.customer_id], 'fine_applied', { amount: cl.amount, no: orderNo(cl.order_id) }, { url: '/#/customer' }).catch(() => {});
  if (credit > 0) await notify(env, [cl.driver_id], 'credit_granted', { credit, no: orderNo(cl.order_id) }, { url: '/#/driver/dashboard' }).catch(() => {});
  return { credit };
}
export async function autoDirectDone(env, o, s) {
  await F.run(env, await directDoneStmts(env, o, s, { deliveredAt: now(), deliveryVerified: 'auto' }, L('completed', 'system', { note: 'direct_auto' }))); // الشرط الذرّي في orderUpdate بيمنع التكرار لو اتأكد في نفس اللحظة
  await dcNotifyLimit(env, o, s);
  const v = { no: orderNo(o.id), hours: s.dcAutoCompleteHours };
  await notify(env, [o.customerId], 'direct_auto', v, { url: `/#/order/${o.id}` }).catch(() => {});
  await notify(env, [o.driverId], 'direct_auto', v, { url: '/#/driver/dashboard' }).catch(() => {});
}
// متابعة المستلم: أقل قدر من البيانات — حالة + اسم أول + نوع العربية + موقع تقريبي (≈550م) أثناء الرحلة فقط. مفيش تليفون ولا سعر ولا عنوان استلام ولا هوية.
export async function publicTrack(request, env) {
  const H = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  const out = (st, body) => new Response(JSON.stringify(body), { status: st, headers: H });
  try {
    const raw = await request.text(); if (raw.length > 300) return out(413, { error: 'too_large' });
    let t = ''; try { t = String(JSON.parse(raw || '{}').t ?? ''); } catch { /* ignore */ }
    if (!/^[A-Za-z0-9_-]{32}$/.test(t)) return out(404, { error: 'not_found' }); // رمز بشكل غلط: رد فوري من غير ما نلمس Firestore (الحد ده كان بيكتب مستند لكل طلب عشوائي)
    const ipH = (await sha256hex('ip:' + (request.headers.get('CF-Connecting-IP') || 'local'))).slice(0, 24);
    rateTakeMem('trk:' + ipH, 60000, 60, 'too_many_requests'); // حد خفيف في الذاكرة الأول: الطلبات الزايدة بتترفض من غير أي عملية Firestore
    await rateTake(env, 'trk', ipH, 60000, 30, 'too_many_requests');
    const sh = await F.get(env, `shares/${await sha256hex(t)}`);
    if (!sh || sh.revoked || sh.expires_at < now()) return out(404, { error: 'not_found' });
    const o = await loadOrder(env, sh.order_id).catch(() => null);
    if (!o) return out(404, { error: 'not_found' });
    if (['completed', 'cancelled', 'resolved', 'expired'].includes(o.status)) return out(200, { status: o.status, final: true });
    const rnd = (v) => Math.round(v / 0.005) * 0.005;
    const l = ['picked_up', 'in_transit'].includes(o.status) ? await F.get(env, `live_locations/${o.id}`) : null;
    const fresh = l && now() - l.at < 600000;
    return out(200, { status: o.status, final: false, driver: String(o.driverName || '').split(/\s+/)[0] || null, vehicleType: o.driverVehicle || null,
      location: fresh ? { lat: rnd(l.lat), lng: rnd(l.lng) } : null, dropoff: o.dropoff ? { lat: rnd(o.dropoff.lat), lng: rnd(o.dropoff.lng) } : null, updatedAt: fresh ? l.at : null });
  } catch (e) {
    if (e instanceof HttpError) return out(e.status, { error: e.code || 'error' });
    console.error('track_failed', e?.message); return out(500, { error: 'server_error' });
  }
}
// تنبيه التأخير/الوقوف أثناء الرحلة: مرة واحدة لكل طلب. الطلب المتأخر بيتعلّم (late) وما بيتحررش تلقائي.
export async function watchOrder(env, o, s) {
  const t = now(), add = {}; let late = false, stall = false;
  if (o.deadlineAt && t > o.deadlineAt && !o.lateNotified) { add.late = true; add.lateNotified = true; late = true; }
  if (s.stallMinutes > 0 && !o.stallNotified && o.startedAt && t - o.startedAt > s.stallMinutes * 60000) {
    const l = await F.get(env, `live_locations/${o.id}`);
    // «وقوف» = المواقع بتوصل (آخر موقع من أقل من 5 دقايق) لكن مفيش حركة. لو الإرسال واقف (الصفحة مقفولة) ده مش وقوف فمفيش تنبيه كاذب.
    if (l && t - l.at < 5 * 60000 && t - Math.max(l.moved_at || 0, o.startedAt) > s.stallMinutes * 60000) { add.stallNotified = true; stall = true; }
  }
  const ask = lateKinds(o, t); // ميعاد استلام/تسليم متفق عليه فات + المدة (تتبّع اختياري) → العميل يقرر نقطة أو مسامحة
  if (ask.length) add.lateMarks = { ...(o.lateMarks || {}), ...Object.fromEntries(ask.map((k) => [k, { state: 'asked', at: t }])) };
  if (!late && !stall && !ask.length) return;
  await F.run(env, orderUpdate(env, o, add, L(o.status, 'system', { note: late ? 'late' : stall ? 'stalled' : 'late_ask' })));
  if (late || stall) {
    const type = late ? 'late_delivery' : 'stall_alert', vars = { no: orderNo(o.id) };
    await notify(env, [o.customerId], type, vars, { url: `/#/order/${o.id}` }).catch(() => {});
    await notify(env, await adminIds(env), type, vars, { url: '/#/admin/orders' }).catch(() => {});
  }
  for (const k of ask) await notify(env, [o.customerId], `late_ask_${k}`, { no: orderNo(o.id) }, { url: `/#/order/${o.id}` }).catch(() => {});
}
export async function autoRelease(env, o, s) {
  if (o.guard === 'high') return; // حراسة القيمة: الشحنة العالية مفيهاش تحرير تلقائي أبداً (العميل هو اللي يأكّد)
  const { net, stmts } = await releaseStmts(env, o, s, 'system', 'auto_release'); // orderUpdate شرطه الذرّي بيمنع الصرف المزدوج لو العميل أكّد في نفس اللحظة
  await F.run(env, stmts);
  await notify(env, [o.driverId], 'completed', { net, no: orderNo(o.id) }, { url: '/#/driver/wallet' }).catch(() => {});
  await notify(env, [o.customerId], 'auto_released', { no: orderNo(o.id), hours: s.autoReleaseHours }, { url: '/#/customer' }).catch(() => {});
  await rewardReferral({ env }, o.customerId, o.id).catch(() => {}); await rewardReferral({ env }, o.driverId, o.id).catch(() => {});
}
export const toAdmins = (c, type, vars, url) => bg(c, (async () => notify(c.env, await adminIds(c.env), type, vars, { url }))());

/** سواق اتوقف وعنده طلبات: تنبيه للأدمن يتصرف. */
export async function alertStuck(c, u) {
  const n = (await activeJobsOf(c.env, u.uid)).length;
  if (n) toAdmins(c, 'driver_stopped_orders', { name: u.name || '', n }, '/#/admin/users');
}

// مكافأة الإحالة: بتتصرف مرة واحدة عند أول طلب مكتمل للمُحال (عميل أو سواق).
// منفصلة عن عملية تأكيد الطلب (best-effort) عشان ما تعطّلش المال الأساسي، ومحمية بـ guard على حالة الإحالة (مفيش صرف مزدوج).
export async function rewardReferral(c, uid, orderId) {
  if (!uid) return;
  const s = await loadSettings(c.env);
  const bR = Math.max(0, Math.floor(Number(s.referralBonusReferrer) || 0));
  const bD = Math.max(0, Math.floor(Number(s.referralBonusReferred) || 0));
  const W0 = Math.max(0, Math.floor(Number(s.referralWaiver) || 0)), cap = Math.max(0, Math.floor(Number(s.referralWaiverCap) || 0));
  if (!s.referralEnabled || (bR <= 0 && bD <= 0 && W0 <= 0)) return;
  const ref = await F.get(c.env, `referrals/${uid}`);
  if (!ref || ref.status !== 'pending') return;
  // إعفاء الداعي من الرسوم (سواق/شركة): رصيد إعفاء بمبلغ ثابت من الأدمن، بسقف شهري. شركة + رسوم الشركات شغّالة = cf_credit، غير كده سواق = dc_credit (بيتخصم من المستحق عند السداد)
  let W = 0, rr = null; const ym = new Date().toISOString().slice(0, 7);
  if (W0 > 0 && ref.referrer) {
    rr = await F.get(c.env, `users/${ref.referrer}`);
    if (rr && rr.role === 'driver') { const used = rr.ref_waive_m === ym ? rr.ref_waive_amt || 0 : 0; W = cap > 0 ? Math.max(0, Math.min(W0, cap - used)) : W0; }
  }
  const writes = [F.patch(`referrals/${uid}`, { status: 'rewarded', rewarded_at: now(), order_id: orderId, bonus_referrer: bR, bonus_referred: bD, waiver: W }, ref._ut)];
  if (W > 0) {
    const used = rr.ref_waive_m === ym ? rr.ref_waive_amt || 0 : 0, field = rr.account_type === 'company' && cfOn(s) ? 'cf_credit' : 'dc_credit';
    writes.push(F.inc(`users/${ref.referrer}`, { [field]: W }, { ref_waive_m: ym, ref_waive_amt: used + W, updated_at: now() }, rr._ut));
  }
  if (bR > 0 && ref.referrer) { writes.push(walletCredit(ref.referrer, bR), walletTx({ uid: ref.referrer, type: 'referral', amount: bR, orderId })); }
  if (bD > 0) { writes.push(walletCredit(uid, bD), walletTx({ uid, type: 'referral_bonus', amount: bD, orderId })); }
  await F.run(c.env, writes);
}

// ================= ربط المواقع (partner) =================
// موقع شريك (متاجر) بيكلّم اشحنلي من السيرفر بمفتاح خاص: التاجر يختار شركة → الشركة توافق من حسابها (تأكيد من الطرفين) → طلبات التاجر بتتسجّل على الشركة وبتتضاف على عدّاداتها (رسوم الشركات).
// المفتاح مخزّن كـهاش بس (SHA-256)؛ بيتعرض للأدمن مرة واحدة عند الإنشاء/التدوير. الطلبات idempotent برقم الطلب في الموقع الشريك.
export const hex32 = async (s) => (await sha256hex(s)).slice(0, 32);
export const partnerKeyNew = (siteId) => { const b = crypto.getRandomValues(new Uint8Array(24)); return `${siteId}.${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`; };
export const partnerAuth = async (env, request) => {
  const m = /^([A-Za-z0-9]{10,40})\.([A-Za-z0-9]{32,64})$/.exec((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
  if (!m) throw new HttpError(401, 'unauthenticated');
  rateTakeMem('pk:' + (await sha256hex('ip:' + (request.headers.get('CF-Connecting-IP') || 'local'))).slice(0, 24), 60000, 60, 'too_many_requests'); // محاولات مفتاح غلط ما توصلش لـ Firestore بلا حد
  const site = await F.get(env, `partner_sites/${m[1]}`);
  if (!site || site.enabled !== true || (await sha256hex(m[2])) !== site.key_hash) throw new HttpError(401, 'unauthenticated');
  await rateTake(env, 'partner', site.id, 60000, 120, 'too_many_requests');
  return site;
};
export const partnerCompany = async (env, id) => { const u = await F.get(env, `users/${uidOf(id)}`); if (!u || u.role !== 'driver' || u.account_type !== 'company' || u.status !== 'active') throw new HttpError(404, 'company_not_found'); return u; };
export const partnerLinkOut = (l) => ({ id: l.id, site: l.site_name, merchant: l.merchant_name, merchantRef: l.merchant_ref, companyId: l.company_id, status: l.status, createdAt: l.created_at, decidedAt: l.decided_at });
