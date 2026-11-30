// وكيل تسجيل الدخول (Firebase Auth) على نفس دومين الموقع (/__/auth/*): صفحة handler وiframe بتاعة تسجيل الدخول بجوجل بتشتغل من دومين الموقع نفسه،
// فمايتأثرش بمنع التخزين الخارجي (third-party storage) في Safari/iOS (التطبيق المثبّت) وChrome، ويبقى سلوك الموقع والتطبيق واحد.
// خامل لحد ما authDomain في public/js/config.js يتغيّر لدومين الموقع (الخطوات في CHANGES.md) — تغيير authDomain من غير الخطوات دي بيوقف الدخول بجوجل.
// الدومين الهدف ثابت من FIREBASE_PROJECT_ID (مش من الطلب) فمفيش SSRF، والمسار بيتفحص، والطرق GET/HEAD/POST/OPTIONS بس.
const PATH_RE = /^[A-Za-z0-9._\-/]*$/;
const FWD = ['content-type', 'accept', 'accept-language', 'user-agent', 'if-none-match'];
const KEEP = ['content-type', 'cache-control', 'etag', 'content-language', 'location', 'vary'];

export const upstreamHost = (env) => (/^[a-z0-9-]{4,30}$/.test(env?.FIREBASE_PROJECT_ID || '') ? `${env.FIREBASE_PROJECT_ID}.firebaseapp.com` : null);

export async function onRequest({ request, env, params }) {
  const host = upstreamHost(env);
  if (!host) return new Response('auth proxy not configured', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  if (!['GET', 'HEAD', 'POST', 'OPTIONS'].includes(request.method)) return new Response('method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST, OPTIONS' } });
  const path = Array.isArray(params?.path) ? params.path.join('/') : String(params?.path || '');
  if (!PATH_RE.test(path) || path.split('/').some((p) => p === '..' || p === '.')) return new Response('bad path', { status: 400 });
  const url = new URL(request.url);
  const headers = new Headers();
  for (const k of FWD) { const v = request.headers.get(k); if (v) headers.set(k, v); }
  const hasBody = request.method === 'POST';
  let up;
  try {
    up = await fetch(`https://${host}/__/auth/${path}${url.search}`, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual' });
  } catch { return new Response('auth upstream unreachable', { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
  const out = new Headers();
  for (const k of KEEP) { const v = up.headers.get(k); if (v) out.set(k, v); }
  const loc = out.get('location'); // تحويل لنفس دومين Firebase يرجع لدومين الموقع (تحويلات جوجل الخارجية زي ما هي)
  if (loc) out.set('location', loc.replace(`https://${host}`, url.origin));
  out.set('X-Content-Type-Options', 'nosniff');
  out.set('X-Frame-Options', 'SAMEORIGIN'); // الـiframe بتاع Firebase بيتحمّل جوه صفحاتنا بس
  out.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return new Response(request.method === 'HEAD' ? null : up.body, { status: up.status, headers: out });
}
