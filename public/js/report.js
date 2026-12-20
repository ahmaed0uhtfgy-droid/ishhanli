// بلاغات أخطاء الواجهة: (1) للسيرفر (تاب «المراقبة» عند الأدمن) و(2) لـSentry.
// (1) محدودة بتخنق بسيط: بلاغ واحد كل 30 ثانية، وحد أقصى 5 لكل تحميل صفحة، ولليوزر المسجّل بس.
// (2) Sentry بدون SDK (صفر KB): بنبعت envelope مباشرة. بيشتغل للزوار كمان، وبيتوقف على localhost.
//     خصوصية: مابنبعتش بيانات يوزر، وبنقصّ الـURL لمسار الصفحة بس (من غير query ولا تفاصيل الـhash اللي فيها معرّفات طلبات/رموز تتبّع).
import { api } from './api.js';
import { state } from './state.js';
import { SENTRY_DSN } from './config.js';
import { parseDsn, buildEnvelope } from './sentry.js';

const MAX_PER_LOAD = 5;
const MIN_GAP_MS = 30000;
const SENTRY_MAX_PER_LOAD = 10;
const SENTRY_MIN_GAP_MS = 2000;
const IGNORE = /^(Script error\.?|ResizeObserver loop)/i; // ضوضاء المتصفح: مفيهاش معلومة نتصرف فيها

export function initErrorReporting() {
  let last = 0, n = 0, sLast = 0, sN = 0;
  const seen = new Set();
  const dsn = parseDsn(SENTRY_DSN);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  const toSentry = (message, stack, type) => {
    try {
      if (!dsn || local || sN >= SENTRY_MAX_PER_LOAD) return;
      const msg = String(message || 'error');
      if (IGNORE.test(msg) || seen.has(msg)) return; // نفس الرسالة مرة واحدة لكل تحميل
      const at = Date.now();
      if (at - sLast < SENTRY_MIN_GAP_MS) return;
      sLast = at; sN++; seen.add(msg);
      fetch(dsn.url, { method: 'POST', body: buildEnvelope(SENTRY_DSN, { message: msg, stack, type, href: location.href, env: 'production' }), keepalive: true, mode: 'cors', credentials: 'omit' }).catch(() => {});
    } catch { /* ماينفعش نكسر التطبيق بسبب بلاغ */ }
  };

  const toServer = (message, stack) => {
    try {
      if (!state.user || n >= MAX_PER_LOAD) return;
      const at = Date.now();
      if (at - last < MIN_GAP_MS) return;
      last = at; n++;
      api('client/error', {
        message: String(message || 'error').slice(0, 400),
        stack: String(stack || '').slice(0, 1500),
        url: location.href.slice(0, 250),
        route: location.hash.slice(0, 100),
      }).catch(() => {});
    } catch { /* ماينفعش نكسر التطبيق بسبب بلاغ */ }
  };

  const send = (message, stack, type) => { toSentry(message, stack, type); toServer(message, stack); };
  window.addEventListener('error', (e) => send(e?.message, e?.error?.stack, e?.error?.name || 'Error'));
  window.addEventListener('unhandledrejection', (e) => send(e?.reason?.message || e?.reason, e?.reason?.stack, e?.reason?.name || 'UnhandledRejection'));
}
