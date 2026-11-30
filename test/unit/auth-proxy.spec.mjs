// وكيل تسجيل الدخول /__/auth/*: الدومين الهدف ثابت، المسار بيتفحص، الطرق محدودة، الرؤوس بتتصفّى، وتحويلات Firebase بترجع لدومين الموقع.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { onRequest, upstreamHost } from '../../functions/__/auth/[[path]].js';

const ENV = { FIREBASE_PROJECT_ID: 'ishhanli' };
const call = (path, { method = 'GET', headers = {}, body, env = ENV, qs = '' } = {}) =>
  onRequest({ request: new Request(`https://ishhanli.pages.dev/__/auth/${path.join('/')}${qs}`, { method, headers, body }), env, params: { path } });
afterEach(() => vi.unstubAllGlobals());

describe('auth proxy', () => {
  it('بيمرّر handler من دومين Firebase الثابت مع الـquery، ويرجّع المحتوى', async () => {
    const f = vi.fn(async () => new Response('<html>handler</html>', { status: 200, headers: { 'content-type': 'text/html', 'set-cookie': 'x=1', 'content-security-policy': "default-src 'none'" } }));
    vi.stubGlobal('fetch', f);
    const r = await call(['handler'], { qs: '?apiKey=k&mode=select', headers: { cookie: 'secret=1', authorization: 'Bearer t', accept: 'text/html' } });
    expect(f.mock.calls[0][0]).toBe('https://ishhanli.firebaseapp.com/__/auth/handler?apiKey=k&mode=select');
    const sent = f.mock.calls[0][1].headers;
    expect(sent.get('cookie')).toBeNull(); expect(sent.get('authorization')).toBeNull(); expect(sent.get('accept')).toBe('text/html');
    expect(r.status).toBe(200); expect(await r.text()).toContain('handler');
    expect(r.headers.get('set-cookie')).toBeNull(); expect(r.headers.get('content-security-policy')).toBeNull();
    expect(r.headers.get('x-frame-options')).toBe('SAMEORIGIN'); expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
  it('مسار فيه .. أو رموز غريبة = 400 ومفيش طلب خارجي', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    for (const p of [['..', 'secret'], ['a', '..', 'b'], ['a%2e%2e'], ['a b'], ['x?y'], ['.']]) expect((await call(p)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('طرق غير مسموحة = 405', async () => {
    vi.stubGlobal('fetch', vi.fn());
    for (const m of ['PUT', 'DELETE', 'PATCH']) expect((await call(['handler'], { method: m })).status).toBe(405);
  });
  it('مفيش FIREBASE_PROJECT_ID صالح = 503 واضح (مش طلب لدومين تاني)', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    for (const env of [{}, { FIREBASE_PROJECT_ID: '' }, { FIREBASE_PROJECT_ID: 'evil.com/x' }, { FIREBASE_PROJECT_ID: 'a.b' }]) expect((await call(['handler'], { env })).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
    expect(upstreamHost({ FIREBASE_PROJECT_ID: 'ishhanli' })).toBe('ishhanli.firebaseapp.com');
  });
  it('تحويل لنفس دومين Firebase بيرجع لدومين الموقع، والخارجي زي ما هو', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://ishhanli.firebaseapp.com/__/auth/handler?x=1' } })));
    expect((await call(['handler'])).headers.get('location')).toBe('https://ishhanli.pages.dev/__/auth/handler?x=1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://accounts.google.com/o/oauth2/auth?a=1' } })));
    expect((await call(['handler'])).headers.get('location')).toBe('https://accounts.google.com/o/oauth2/auth?a=1');
  });
  it('POST بيمرّر الجسم، وفشل الاتصال بالأصل = 502', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 })); vi.stubGlobal('fetch', f);
    await call(['handler'], { method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(f.mock.calls[0][1].method).toBe('POST'); expect(f.mock.calls[0][1].body).toBeTruthy();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down'); }));
    expect((await call(['handler'])).status).toBe(502);
  });
});
