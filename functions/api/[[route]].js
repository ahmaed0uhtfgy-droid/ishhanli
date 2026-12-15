// مدخل الـAPI: توثيق، حد الطلبات، وتوجيه كل مسار لملفه في _lib/api/. المنطق نفسه مش هنا.
// لإضافة مسار جديد: اكتبه في الملف المناسب في _lib/api/ (test/unit/api-modules.spec.mjs بيمنع تكرار الاسم).
import { HttpError, verifyIdToken } from '../_lib/core.js';
import { F, rateTake, rateTakeMem } from '../_lib/db.js';
import { loadSettings } from '../_lib/logic.js';
import { readFile } from '../_lib/files.js';
import { pushEnabled } from '../_lib/push.js';
import * as Blog from '../_lib/blog.js';
import { flushMetrics, recordError, sentryCapture, noteDenied } from '../_lib/metrics.js';
import { RL_MEM, RL_SKIP, sha256hex, tfaLock, publicTrack, partnerAuth } from '../_lib/api/helpers.js';
import account from '../_lib/api/account.js';
import orders from '../_lib/api/orders.js';
import drivers from '../_lib/api/drivers.js';
import money from '../_lib/api/money.js';
import adminUsers from '../_lib/api/admin-users.js';
import adminOrders from '../_lib/api/admin-orders.js';
import adminMoney from '../_lib/api/admin-money.js';
import adminSystem from '../_lib/api/admin-system.js';
import PARTNER_ROUTES from '../_lib/api/partner-api.js';

const ROUTES = { ...account, ...orders, ...drivers, ...money, ...adminUsers, ...adminOrders, ...adminMoney, ...adminSystem };

// =====================================================================
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

// تشخيص الربط: افتح /api/health بعد النشر. بيرجّع true/false فقط (بدون أي قيم سرية).
let healthCache = { at: 0, key: '', v: null }; // كاش 30 ثانية: الـendpoint عام، وبدون كاش كل طلب كان بيعمل قراءة Firestore (استنزاف كوتا). المفتاح مشتق من الإعدادات (مش هوية الـenv) عشان لو الإعدادات اتغيّرت النتيجة القديمة ما تتعرضش

async function health(env) {
  const sa = String(typeof env.FIREBASE_SERVICE_ACCOUNT === 'string' ? env.FIREBASE_SERVICE_ACCOUNT : JSON.stringify(env.FIREBASE_SERVICE_ACCOUNT ?? ''));
  const key = `${env.FIREBASE_PROJECT_ID}|${sa.length}|${sa.slice(-24)}|${env.PUSH_DISABLED ?? ''}`;
  if (healthCache.v && healthCache.key === key && Date.now() - healthCache.at < 30e3) return healthCache.v;
  const out = { db: !!env.FIREBASE_SERVICE_ACCOUNT, firestore: false, push: pushEnabled(env), projectId: !!env.FIREBASE_PROJECT_ID && !String(env.FIREBASE_PROJECT_ID).startsWith('YOUR_') };
  if (out.db && out.projectId) out.firestore = await F.get(env, 'settings/pricing').then(() => true).catch(() => false); // null (مفيش مستند) برضو معناها إن Firestore شغّال
  out.ok = out.db && out.firestore && out.projectId;
  healthCache = { at: Date.now(), key, v: out };
  return out;
}

export async function onRequest({ request, env, params, waitUntil }) {
  let route = '', uid = null;
  const bg2 = (p) => { if (waitUntil) { try { waitUntil(p); } catch { /* waitUntil مش متاح */ } } };
  try {
    route = [].concat(params.route || []).join('/');
    if (request.method === 'GET' && route === 'health') return json(await health(env));
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new HttpError(500, 'missing_service_account');
    if (request.method === 'POST' && route === 'track') return publicTrack(request, env); // من غير تسجيل دخول (محمي بالرمز العشوائي + حد محاولات بالـIP)
    if (request.method === 'GET' && route === 'about') { // بيانات الشركة للصفحة الرئيسية العامة (من غير تسجيل دخول): الحقول دي بس
      const st = await loadSettings(env);
      return new Response(JSON.stringify({ company: st.company, docs: { driver: st.driverDocs, company: st.companyDocs } }), { // docs = المستندات المطلوبة للتسجيل (الفورم بيعرضها حسب إعداد الأدمن)
         headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=120' } });
    }
    if (route === 'blog/cron' && (request.method === 'POST' || request.method === 'GET')) { // تشغيل خارجي بمفتاح (اختياري: cron-job.org مثلاً): هيدر x-cron-key = BLOG_CRON_KEY
      const k = request.headers.get('x-cron-key') || '';
      if (!env.BLOG_CRON_KEY || k.length !== env.BLOG_CRON_KEY.length || !(await sha256hex(k) === await sha256hex(env.BLOG_CRON_KEY))) throw new HttpError(403, 'forbidden');
      return json(await Blog.autoTick(env, { throttle: false }));
    }
    if (route.startsWith('partner-api/')) { // اتصال سيرفر-لسيرفر من موقع شريك (مفتاح خاص، مش تسجيل دخول Firebase)
      if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
      const h = Object.hasOwn(PARTNER_ROUTES, route) ? PARTNER_ROUTES[route] : null;
      if (!h) throw new HttpError(404, 'not_found');
      const site = await partnerAuth(env, request), raw2 = await request.text();
      if (raw2.length > 20000) throw new HttpError(413, 'too_large');
      let body2 = {}; try { body2 = JSON.parse(raw2 || '{}'); } catch { /* جسم غلط => {} */ }
      if (!body2 || typeof body2 !== 'object' || Array.isArray(body2)) body2 = {};
      const out2 = await h({ env, site, body: body2, request, waitUntil });
      bg2(flushMetrics(env));
      return json(out2);
    }
    const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const isFileGet = request.method === 'GET' && route.startsWith('files/');
    if (request.method !== 'POST' && !isFileGet) throw new HttpError(405, 'method_not_allowed');
    if (!bearer) throw new HttpError(401, 'unauthenticated');
    const token = await verifyIdToken(bearer, env.FIREBASE_PROJECT_ID);
    uid = token.uid;
    // حدّ مركزي لكل مستخدم على كل المسارات الحسّاسة (حماية موحّدة من الإساءة). مسارات الاستطلاع/القراءة مستثناة لتوفير الكوتا.
    if (env.API_RATE_DISABLED !== '1' && !isFileGet && !RL_SKIP.has(route)) {
      const max = Number(env.API_RATE_PER_MIN) > 0 ? Number(env.API_RATE_PER_MIN) : 240;
      if (RL_MEM.has(route)) rateTakeMem(token.uid, 60000, max, 'too_many_requests');
      else await rateTake(env, 'api', token.uid, 60000, max, 'too_many_requests');
    }
    if (isFileGet) {
      const r = await F.get(env, `users/${token.uid}`);
      const lock = await tfaLock({ env, uid: token.uid, request }, r);
      const res = await readFile(env, { uid: token.uid, role: lock ? 'customer' : r?.role }, route.slice(6))
        .catch((e) => { throw lock && e.status === 403 ? new HttpError(403, lock) : e; });
      bg2(flushMetrics(env));
      return res;
    }
    const handler = Object.hasOwn(ROUTES, route) ? ROUTES[route] : null;
    if (!handler) throw new HttpError(404, 'not_found');
    const rawBody = await request.text(); // سقف حجم الطلب (أكبر طلب مشروع = رفع صورة ~0.9MB)
    if (rawBody.length > 1_600_000) throw new HttpError(413, 'too_large');
    let body = {}; try { body = JSON.parse(rawBody || '{}'); } catch { /* جسم فاضي/غلط => {} */ }
    if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    const out = await handler({ env, uid: token.uid, token, body, request, waitUntil });
    bg2(flushMetrics(env));
    return json(out);
  } catch (e) {
    if (e instanceof HttpError) { noteDenied(e.status); bg2(flushMetrics(env)); const out = json(e.detail && route.startsWith('admin/') ? { error: e.code, detail: e.detail } : { error: e.code }, e.status); if (e.retryAfter) out.headers.set('Retry-After', String(e.retryAfter)); return out; } // تفاصيل Firestore (رابط الفهرس) للأدمن بس
    console.error(e);
    bg2(recordError(env, { source: 'server', route, uid, status: 500, message: e?.message || String(e), stack: e?.stack }));
    bg2(sentryCapture(env, e, { route, uid }));
    bg2(flushMetrics(env));
    return json({ error: 'server_error' }, 500);
  }
}
