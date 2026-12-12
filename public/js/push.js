// إشعارات Push عبر Firebase Cloud Messaging (مجاني). بتشتغل على أندرويد/كمبيوتر مباشرة، وعلى آيفون بعد "إضافة للشاشة الرئيسية" (iOS 16.4+).
import { app, auth } from './firebase.js';
import { api } from './api.js';
import { APP, firebaseConfig } from './config.js';
import { t, registerRows } from './i18n.js';

registerRows([
  ['push.test', 'إشعار تجريبي', 'Send test notification'],
  ['push.testSent', 'اتبعت إشعار تجريبي — لو ماوصلش خلال ثواني افتح إعدادات الإشعارات للموقع في المتصفح.', 'Test sent — if it does not arrive in seconds, check the site’s notification settings in your browser.'],
  ['push.test.no_token', 'الجهاز ده مش مسجّل للإشعارات. دوس «فعّل إشعارات الجهاز» الأول.', 'This device is not registered. Tap “Enable device notifications” first.'],
  ['push.test.token_gone', 'تسجيل الجهاز كان منتهي واتمسح. دوس «فعّل إشعارات الجهاز» تاني.', 'The device registration had expired and was removed. Enable notifications again.'],
  ['push.test.server_disabled', 'الإشعارات مقفولة من إعدادات السيرفر.', 'Notifications are turned off on the server.'],
  ['push.test.service_account', 'حساب خدمة Firebase على السيرفر فيه مشكلة (FIREBASE_SERVICE_ACCOUNT).', 'The server’s Firebase service account has a problem (FIREBASE_SERVICE_ACCOUNT).'],
  ['push.test.fcm_error', 'Firebase رفض الإرسال — غالباً FCM API مش مفعّلة أو صلاحية حساب الخدمة.', 'Firebase rejected the send — usually the FCM API is disabled or the service account lacks permission.'],
]);

/** آخر سبب فشل في تسجيل الجهاز (بدل ما يتبلع) — بيظهر للمستخدم في التوست */
export let lastPushError = '';
const DAY = 24 * 3600e3;

const V = 'https://www.gstatic.com/firebasejs/10.14.1';
const configured = () => !/^YOUR_/.test(APP.vapidKey || 'YOUR_') && !/^YOUR_/.test(firebaseConfig.messagingSenderId || 'YOUR_');
const keyOf = (token) => `${auth.currentUser?.uid}:${token}`;

/** 'unsupported' | 'not_configured' | 'default' | 'granted' | 'denied' */
export function pushSupport() {
  if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) return 'unsupported';
  if (!configured()) return 'not_configured';
  return Notification.permission;
}

/** بيطلب الإذن (لو ask) ويسجّل جهاز المستخدم عند السيرفر. بيرجّع الحالة النهائية. */
export async function enablePush({ ask = true } = {}) {
  const s = pushSupport();
  if (['unsupported', 'not_configured', 'denied'].includes(s)) return s;
  if (s === 'default') {
    if (!ask) return s;
    if ((await Notification.requestPermission()) !== 'granted') return Notification.permission;
  }
  const { getMessaging, getToken, isSupported } = await import(`${V}/firebase-messaging.js`);
  if (!(await isSupported())) return 'unsupported';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let token;
  try { token = await getToken(getMessaging(app), { vapidKey: APP.vapidKey, serviceWorkerRegistration: reg }); } catch (e) { lastPushError = String(e?.code || e?.message || e).slice(0, 120); console.warn('push_token_failed', lastPushError); return 'error'; }
  if (!token) { lastPushError = 'no_token'; return 'error'; }
  lastPushError = '';
  // تجديد التسجيل كل 24 ساعة على الأقل: السيرفر بيمسح التوكن لو FCM قال إنه منتهي، والجهاز كان فاكر نفسه مسجّل للأبد
  const stale = Date.now() - Number(localStorage.getItem('pushAt') || 0) > DAY;
  if (stale || localStorage.getItem('pushKey') !== keyOf(token)) { await api('push/register', { token }); localStorage.setItem('pushKey', keyOf(token)); localStorage.setItem('pushToken', token); localStorage.setItem('pushAt', String(Date.now())); }
  return 'granted';
}

/** عند تسجيل الخروج: نفصل الجهاز عن الحساب عشان إشعارات المستخدم مايوصلوش لشخص تاني على نفس الجهاز */
export async function unregisterPush() {
  try {
    const token = localStorage.getItem('pushToken');
    if (token) await api('push/unregister', { token });
  } catch { /* best effort */ }
  localStorage.removeItem('pushKey'); localStorage.removeItem('pushToken'); localStorage.removeItem('pushAt');
}

/** إشعار تجريبي من السيرفر لأجهزة المستخدم: بيرجّع رسالة جاهزة للعرض + هل نجح */
export async function pushTest() {
  try { const r = await api('push/test', {}); return r.ok ? { ok: true, msg: t('push.testSent') } : { ok: false, msg: t(`push.test.${r.step}`) + (r.detail ? ` [${r.status || ''} ${r.detail}]` : '') }; }
  catch (e) { return { ok: false, msg: String(e?.code || e?.message || e) }; }
}
