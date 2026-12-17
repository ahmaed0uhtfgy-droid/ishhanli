// الحساب والدخول والإشعارات
import { HttpError, newId } from '../core.js';
import { F, STAMP_KINDS, now, rateLimit, rateTake, userOut } from '../db.js';
import { collectDocs, uploadClosed } from '../docs.js';
import { loadSettings, effectiveCommissionPct } from '../logic.js';
import { saveFile, ownFiles } from '../files.js';
import { QUOTA } from '../quotas.js';
import { testPush, pushEnabled, renderMsg } from '../push.js';
import { trustOf } from '../trust.js';
import { recordError } from '../metrics.js';
import { str, fileRef, parseAddresses, editLock, phoneOf, byDesc, sha256hex, tfaLock, need, bg, sweepExpired, toAdmins } from './helpers.js';

let lastStamp = null; // آخر عدّادات اتقرت بنجاح (للـsync لو القراءة فشلت)

export default {
  // ---------- عام ----------
  // أرخص طلب ممكن (قراءة واحدة، من غير فحص المستخدم): عدّادات "إيه اللي اتغيّر" — الواجهة بتجيب القوائم الكبيرة بس لما عدّاد يتغيّر.
  async sync({ env, waitUntil }) {
    bg({ waitUntil }, sweepExpired(env)); // إنهاء الطلبات المدفوعة مقدماً اللي ماحدش قبلها بيحصل مع التحديث
    let r;
    try { r = await F.stampGet(env); lastStamp = r; }
    catch (e) { // استطلاع متكرر: لو قراءة Firestore فشلت لحظياً نرجّع آخر عدّادات معروفة بدل 500 (الواجهة بتحاول تاني لوحدها) ونسجّل السبب في اللوج
      console.error('sync_stamp_failed', e?.message || e); r = lastStamp;
    }
    return { stamp: Object.fromEntries(STAMP_KINDS.map((k) => [k, r?.[k] || 0])) };
  },
  async settings({ env }) { return { settings: { ...(await loadSettings(env)), deliveryCodeAvailable: !!env.DELIVERY_CODE_SECRET } }; },
  async me({ env, uid }) {
    const r = await F.get(env, `users/${uid}`);
    const profile = userOut(r) || null;
    if (profile) {
      const s = await loadSettings(env);
      profile.edit = editLock(r, s); // حالة تعديل بيانات الحساب (المدة + الميعاد الجاي) — المستخدم لازم يكون عارف
      if (profile.role === 'driver') profile.trust = { ...trustOf(r, s), commissionPct: effectiveCommissionPct(s, s.commissionPct, r) };
    }
    return { profile };
  },

  // ---------- حساب المستخدم: تعديل الاسم/المنطقة/لغة الإشعارات والعناوين المحفوظة ----------
  // ملاحظة: الموبايل والرقم القومي والدور والحالة محمية — بتتغير من الأدمن/التحقق فقط.
  // التعديل محدود بمدة (افتراضي 15 يوم) والأدمن بيتحكم فيها؛ وبيتخطّى للمستخدم اللي الأدمن فتح قفله.
  async 'account/update'(c) {
    await need(c, ['customer', 'driver', 'admin']);
    const r = await F.get(c.env, `users/${c.uid}`), s = await loadSettings(c.env);
    if (editLock(r, s).locked) throw new HttpError(429, 'profile_edit_locked');
    const patch = {};
    if (c.body.name !== undefined) patch.name = str(c.body.name, 2, 80);
    if (c.body.area !== undefined) patch.area = str(c.body.area, 0, 60);
    if (c.body.lang !== undefined) patch.lang = c.body.lang === 'en' ? 'en' : 'ar';
    if (c.body.addresses !== undefined) patch.addresses = JSON.stringify(parseAddresses(c.body.addresses));
    if (!Object.keys(patch).length) throw new HttpError(400, 'nothing_to_update');
    patch.profile_edited_at = now(); // بداية مدة القفل الجديدة
    try { await F.run(c.env, [F.patch(`users/${c.uid}`, patch, r._ut)]); }
    catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'conflict'); throw e; }
    const row = { ...r, ...patch }, profile = userOut(row);
    if (profile.role === 'driver') profile.trust = { ...trustOf(row, s), commissionPct: effectiveCommissionPct(s, s.commissionPct, row) };
    return { ok: true, profile, edit: editLock(row, s) };
  },

  // ---------- التسجيل: فحص القائمة السوداء + منع التكرار (مستندات uniq بـ create = مضمونة ضد السباق) ----------
  async register(c) {
    const { env, uid, token, body, request } = c;
    if (await F.get(env, `users/${uid}`)) throw new HttpError(409, 'already_registered');
    // حدّ تسجيل لكل IP (hash مش الـIP نفسه): 30/ساعة — عالي عشان شبكات الموبايل المشتركة (CGNAT) ما تمنعش ناس حقيقيين، ومنخفض كفاية لمنع إنشاء حسابات بالجملة
    if (env.API_RATE_DISABLED !== '1') await rateTake(env, 'reg', (await sha256hex('ip:' + (request?.headers?.get('CF-Connecting-IP') || 'local'))).slice(0, 24), 3600e3, 30, 'too_many_requests');
    const role = body.role;
    if (!['customer', 'driver'].includes(role)) throw new HttpError(400, 'bad_role');
    const phone = phoneOf(body.phone);
    // M5: لو الحساب متوثّق برقم موبايل (Firebase phone) لازم الرقم المكتوب هو نفسه؛ ده بيمنع حجز رقم حد تاني (uniq/*) بحساب متوثّق برقم مختلف
    if (token.phone_number) { const d = String(token.phone_number).replace(/\D/g, ''), local = d.startsWith('20') ? '0' + d.slice(2) : d; if (local !== phone) throw new HttpError(400, 'phone_mismatch'); }
    const nid = role === 'driver' ? String(body.nationalId ?? '').replace(/\D/g, '') : ''; // الرقم القومي للسواق/الشركة بس — العميل مش بيكتبه
    if (role === 'driver' && !/^[23]\d{13}$/.test(nid)) throw new HttpError(400, 'bad_national_id');
    const name = str(body.name, 2, 80), area = str(body.area ?? '', 0, 60), lang = body.lang === 'en' ? 'en' : 'ar';
    const driver = role === 'driver';
    const company = driver && body.accountType === 'company'; // شركة شحن: بتتعامل كسواق، لكن بمستندات الشركة، وسواقينها بيتسجّلوا لاحقاً
    const s = await loadSettings(env);
    let refs = {}, docsReview = null, vehicleType = null, companyName = null, fleetSize = null;
    if (driver) {
      vehicleType = str(body.vehicleType, 2, 40);
      if (company) {
        companyName = str(body.companyName, 2, 80);
        fleetSize = Math.floor(Number(body.fleetSize)); if (!(fleetSize >= 1 && fleetSize <= 500)) throw new HttpError(400, 'bad_input');
      }
      // المستندات المطلوبة بتتحدد من إعدادات الأدمن (driverDocs / companyDocs). الشركة: بطاقة المسؤول أو أي إثبات يكفي
      ({ refs, review: docsReview } = collectDocs(body, s, company ? 'company' : 'individual', fileRef));
    }
    await ownFiles(env, uid, Object.values(refs));
    const ids = [`phone_${phone}`, ...(nid ? [`nid_${nid}`] : [])];
    if ((await F.getMany(env, 'blacklist', ids)).some(Boolean)) throw new HttpError(403, 'blacklisted');
    if ((await F.getMany(env, 'uniq', ids)).some(Boolean)) throw new HttpError(409, 'duplicate');
    // التفعيل الفوري: collectDocs فوق رفض أي مطلوب ناقص. من غير أي مستند مرفوع مفيش تفعيل فوري حتى لو الأدمن قفل كل المطلوب
    const instant = driver && s.instantDriverActivation === true && Object.keys(refs).length > 0;
    const status = instant || (role === 'customer' && s.autoApproveCustomers) ? 'active' : 'pending';
    // كود الإحالة: مشتق من uid (8 حروف) — يتشاركه المستخدم مع غيره.
    const refCode = String(uid).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();
    // كود إحالة جاي من المُحال (اختياري): نتحقق منه ونربطه.
    let referrer = null;
    const wanted = String(body.referral ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (wanted) {
      const hit = (await F.query(env, 'users', { eq: { referral_code: wanted }, limit: 1 }))[0];
      if (hit && hit.uid !== uid) referrer = hit;
    }
    const writes = [
      F.create(`users/${uid}`, {
        uid, role, status, status_reason: null, ...(instant ? { unreviewed: true } : {}), name, phone, email: token.email ?? null, national_id: nid || null, area, lang, id_ref: refs.idFront ?? null, id_back_ref: refs.idBack ?? null, license_ref: refs.license ?? null,
        vehicle_reg_ref: refs.vehicleReg ?? null, vehicle_photo_ref: refs.vehiclePhoto ?? null, vehicle_type: vehicleType, phone_verified: !!token.phone_number,
        account_type: company ? 'company' : 'individual', company_name: companyName, fleet_size: fleetSize, selfie_ref: refs.selfie ?? null, commercial_reg_ref: refs.commercialReg ?? null, tax_card_ref: refs.taxCard ?? null, other_proof_ref: refs.otherProof ?? null, docs_review: docsReview ? JSON.stringify(docsReview) : null,
        rating_sum: 0, rating_count: 0, completed_orders: 0, cancel_count: 0, reviewed_by: null, reviewed_at: null, created_at: now(),
        referral_code: refCode, referred_by: referrer ? referrer.uid : null,
      }),
      F.create(`uniq/phone_${phone}`, { uid }), ...(nid ? [F.create(`uniq/nid_${nid}`, { uid })] : []),
    ];
    if (referrer) writes.push(F.create(`referrals/${uid}`, {
      id: uid, uid, role, referrer: referrer.uid, referrer_role: referrer.role, status: 'pending',
      created_at: now(), rewarded_at: null, order_id: null, bonus_referrer: 0, bonus_referred: 0,
    }));
    if (driver) writes.push(F.create(`wallets/${uid}`, { uid, balance: 0, total_earned: 0, updated_at: now() }));
    try { await F.run(env, writes); } catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'duplicate'); throw e; }
    if (instant) toAdmins(c, 'driver_instant', { name }, '/#/admin/users');
    return { ok: true, status };
  },

  // ---------- الملفات ----------
  async 'files/upload'(c) {
    const r = await F.get(c.env, `users/${c.uid}`);
    let profile = userOut(r);
    if (await tfaLock(c, r)) profile = { ...profile, role: 'customer' };
    // صور المستندات (بطاقة، رخصة، مركبة...): وقت التسجيل أو لما الأدمن يرفضها/يطلبها بس. بعد ما تتقدّم أو تتقبل مفيش تغيير
    if (r && uploadClosed(r, c.body.kind)) throw new HttpError(403, 'upload_closed');
    return { ref: await saveFile(c.env, c.uid, profile, c.body.kind, c.body.data) };
  },

  // ---------- صندوق الإشعارات (الجرس): آخر الإشعارات للمستخدم + تعليمها مقروءة ----------
  async 'inbox/list'(c) {
    const rows = (await F.query(c.env, 'inbox', { eq: { uid: c.uid }, limit: 100 })).sort(byDesc('at'));
    const old = rows.slice(60); if (old.length) await F.run(c.env, old.map((r) => F.del(`inbox/${r._id}`))); // نحتفظ بآخر 60 بس
    const lang = (await F.get(c.env, `users/${c.uid}`))?.lang === 'en' ? 'en' : 'ar';
    const items = rows.slice(0, 40).map((r) => { let v = {}; try { v = JSON.parse(r.vars || '{}'); } catch { /* تالف */ } const m = renderMsg(r.type, lang, v); return m && { id: r._id, type: r.type, title: m.title, body: m.body, url: r.url || '/', at: r.at, read: r.read === true }; }).filter(Boolean);
    return { items, unread: rows.filter((r) => r.read !== true).length, total: Math.min(rows.length, 60) };
  },
  // استطلاع الجرس الرخيص: عدّادين (aggregation = قراءتين) بدل قراءة كل الإشعارات (لحد 60 مستند) كل 45 ثانية من كل جهاز. الواجهة بتجيب القايمة بس لو العدد اتغيّر.
  async 'inbox/count'(c) {
    const [unread, total] = await Promise.all([F.count(c.env, 'inbox', { eq: { uid: c.uid, read: false } }), F.count(c.env, 'inbox', { eq: { uid: c.uid } })]);
    return { unread, total };
  },
  async 'inbox/read'(c) {
    const id = c.body.id ? str(c.body.id, 10, 64) : null;
    const rows = (await F.query(c.env, 'inbox', { eq: { uid: c.uid }, limit: 100 })).filter((r) => r.read !== true && (!id || r._id === id));
    if (rows.length) await F.run(c.env, rows.map((r) => F.patch(`inbox/${r._id}`, { read: true })));
    return { ok: true, marked: rows.length };
  },

  // ---------- أجهزة الإشعارات (معرّف المستند = SHA-256 للتوكن عشان طوله وحروفه) ----------
  // التطبيق المثبّت اتفتح (standalone): نسجّل آخر مرة عشان شريط «ثبّت التطبيق» ما يظهرش للمستخدم ده في المتصفح (iOS: تخزين Safari منفصل عن التطبيق)
  async 'me/pwa'(c) {
    if (!(await F.get(c.env, `users/${c.uid}`))) throw new HttpError(403, 'no_profile');
    await F.run(c.env, [F.patch(`users/${c.uid}`, { pwa_seen_at: now() })]);
    return { ok: true };
  },
  async 'push/register'(c) {
    if (!(await F.get(c.env, `users/${c.uid}`))) throw new HttpError(403, 'no_profile');
    const token = str(c.body.token, 20, 4096), ua = (c.request?.headers.get('user-agent') || '').slice(0, 120), h = await sha256hex(token), t = now();
    const had = await F.get(c.env, `push_tokens/${h}`);
    if (!had || had.uid !== c.uid) { // توكن جديد (مش تحديث لجهاز متسجّل): حد يومي عشان محدش يملّي الجدول
      if (c.env.API_RATE_DISABLED !== '1') await rateTake(c.env, 'push_new', c.uid, 86400e3, QUOTA.pushNewToken.day, 'too_many_requests');
    } else if (t - (had.last_seen || 0) < 3600e3) return { ok: true, push: pushEnabled(c.env) }; // اتحدّث من أقل من ساعة: مفيش كتابة
    await F.run(c.env, [F.patch(`push_tokens/${h}`, { token, uid: c.uid, ua, created_at: had?.uid === c.uid ? (had.created_at || t) : t, last_seen: t })]);
    const mine = (await F.query(c.env, 'push_tokens', { eq: { uid: c.uid }, limit: 50 })).sort(byDesc('last_seen')).slice(5); // 5 أجهزة كحد أقصى للمستخدم
    if (mine.length) await F.run(c.env, mine.map((r) => F.del(`push_tokens/${r._id}`)));
    return { ok: true, push: pushEnabled(c.env) };
  },
  async 'push/test'(c) { // إشعار تجريبي للمستخدم نفسه + سبب الفشل لو فيه (التشخيص)
    await rateTake(c.env, 'push_test', c.uid, 600e3, 5, 'too_many_requests');
    return testPush(c.env, c.uid);
  },
  async 'push/unregister'(c) {
    const r = await F.get(c.env, `push_tokens/${await sha256hex(str(c.body.token, 20, 4096))}`);
    if (r && r.uid === c.uid) await F.run(c.env, [F.del(`push_tokens/${r._id}`)]);
    return { ok: true };
  },

  // ---------- سجل الدخول: آخر عمليات دخول الأدمن/المستخدم — للأمان ----------
  async 'auth/login'(c) {
    await need(c, ['customer', 'driver', 'admin']);
    const limit = await rateLimit(c.env, 'login_log', c.uid, 3600e3, 30, 'too_many_requests');
    const ua = String(c.request?.headers?.get('user-agent') || '').slice(0, 300);
    const id = newId();
    await F.run(c.env, [
      limit,
      F.create(`login_log/${id}`, { id, uid: c.uid, at: now(), ua }),
    ]);
    return { ok: true };
  },

  // ---------- الإحالة والحوافز: قائمة الإحالات + ملخص ----------
  async 'referral/mine'(c) { // «دعواتي»: كام واحد سجّل بكودي، كام كمّل أول طلب، وكام اتكسب (محفظة/إعفاء)
    await need(c, ['customer', 'driver']);
    const rows = await F.query(c.env, 'referrals', { eq: { referrer: c.uid }, limit: 300 }), done = rows.filter((r) => r.status === 'rewarded');
    return { invited: rows.length, completed: done.length, bonus: done.reduce((a, r) => a + (r.bonus_referrer || 0), 0), waiver: done.reduce((a, r) => a + (r.waiver || 0), 0) };
  },

  // بلاغ خطأ من الواجهة (window.onerror / unhandledrejection). محدود المعدّل عشان مايتحوّلش لإغراق.
  async 'client/error'(c) {
    const limit = await rateLimit(c.env, 'client_error', c.uid, 60000, 10, 'too_many_reports');
    await F.run(c.env, [limit]);
    const msg = str(c.body.message ?? '', 1, 500);
    await recordError(c.env, { source: 'client', route: str(c.body.route ?? '', 0, 120), uid: c.uid, status: 500, message: msg, stack: str(c.body.stack ?? '', 0, 2000), url: str(c.body.url ?? '', 0, 300) });
    return { ok: true };
  },
};
