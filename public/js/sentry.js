// دوال Sentry النقية (من غير DOM ولا شبكة) عشان تتختبر لوحدها. الإرسال نفسه في report.js.

/** يقصّ الرابط لـ origin + path + أول جزء من الـhash (اسم الصفحة بس). */
export function scrubUrl(href) {
  try {
    const u = new URL(href);
    const seg = u.hash.replace(/^#\/?/, '').split('/')[0].split('?')[0];
    return u.origin + u.pathname + (seg ? '#/' + seg : '');
  } catch { return ''; }
}

/** يفكّ الـDSN لـ{ url, key }. بيرجّع null لو فاضي أو غلط. */
export function parseDsn(dsn) {
  try {
    const u = new URL(String(dsn || ''));
    const project = u.pathname.replace(/^\//, '');
    if (!u.username || !/^\d+$/.test(project)) return null;
    return { key: u.username, url: `${u.protocol}//${u.host}/api/${project}/envelope/?sentry_key=${u.username}&sentry_version=7` };
  } catch { return null; }
}

const hex32 = () => { const a = new Uint8Array(16); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); };

/** يبني envelope لحدث خطأ واحد. دالة نقية (قابلة للاختبار). */
export function buildEnvelope(dsn, { message, stack, type = 'Error', href = '', env = 'production' }) {
  const id = hex32(), at = new Date().toISOString();
  const event = {
    event_id: id, timestamp: at, platform: 'javascript', level: 'error', environment: env,
    exception: { values: [{ type, value: String(message || 'error').slice(0, 500) }] },
    request: { url: scrubUrl(href) },
    extra: { stack: String(stack || '').slice(0, 3000) },
    tags: { app: 'ishhanli-web' },
  };
  return [JSON.stringify({ event_id: id, sent_at: at, dsn }), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n');
}
