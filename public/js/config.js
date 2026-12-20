// ⚙️ عدّل القيم دي فقط: Firebase Console → Project settings → Your apps → Web app → Config
// (Firebase بيُستخدم لتسجيل الدخول + قاعدة البيانات Firestore (من السيرفر بس) + الإشعارات. السيرفر والمنطق على Cloudflare)
// المفتاح مش مكتوب هنا: بييجي من functions/js/firebase-key.js.js (متغير بيئة FIREBASE_WEB_API_KEY على Cloudflare).
// بنستورده بأمان: لو الدالة مش مرفوعة أو فشلت، التطبيق بيفضل شغّال (الصفحات العامة) وبيظهر شريط تحذير واضح بدل ما يقع بصمت.
let apiKey = '';
try { ({ apiKey } = await import('./firebase-key.js')); } catch { globalThis.__keyMissing = 'fetch'; }
if (!apiKey) globalThis.__keyMissing = globalThis.__keyMissing || 'empty';
export const firebaseConfig = {
  apiKey,
  authDomain: 'ishhanli.firebaseapp.com',
  projectId: 'ishhanli',
  appId: '1:288713296891:web:39a65a07e32547e48d195e',
  messagingSenderId: '288713296891',   // للإشعارات (Project settings → Cloud Messaging)
};

// Sentry (مراقبة أخطاء الواجهة). الـDSN علني بطبيعته (مفتاح إرسال بس، مفيهوش قراءة). فاضي = متوقف.
export const SENTRY_DSN = 'https://578165ac686e4c1e7047e4a2d9d4c628@o4512629582921728.ingest.de.sentry.io/4512629584953424';

// مضاعف فاصل التحديث الدوري. 2 = مناسب للخطة المجانية (Spark: 50 ألف قراءة/يوم) مع التحديث الذكي (sync). حطه 1 لو رقّيت لـ Blaze.
export const POLL_SCALE = 2;
globalThis.POLL_SCALE = POLL_SCALE;

export const APP = {
  // تحقق OTP بالـ SMS عبر Firebase Phone Auth (بيتحاسب لكل رسالة على خطة Blaze). الافتراضي: مراجعة الأدمن يدوياً.
  // مفتاح الإشعارات: Firebase Console → Project settings → Cloud Messaging → Web Push certificates → Generate key pair
  vapidKey: 'BPQn6flTUPKWqnbTMb3lSBRGtf987T4M7_oBaqJTdR0H6UFFEOTlhtFTPF2zUSMN6BgdWiMbc_NuxIQ65gMj7Pw', // مفتاح Web Push العلني (Firebase Console ← Cloud Messaging ← Web Push certificates)
  phoneOTP: false,
  defaultLang: 'ar',
  mapCenter: [30.0444, 31.2357], // القاهرة
  mapZoom: 11,
};
