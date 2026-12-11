// M7: سر TOTP مشفّر في الراحة (لو TOTP_ENC_KEY) + جلسات 2FA بتتنضّف وبتتلغي
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { totpCode, sealSecret, openSecret, isSealed, randomBase32 } from '../../functions/_lib/totp.js';
let h; const ctr = (off = 0) => Math.floor(Date.now() / 30000) + off;
const code = (secret, off = 0) => totpCode(secret, ctr(off));
beforeAll(async () => { h = await boot({ TOTP_ENC_KEY: 'unit-test-key-0001', API_RATE_DISABLED: '1' }); });
afterAll(() => h.restore());
describe('sealSecret / openSecret', () => {
  it('ذهاب وعودة، وكل مرة IV مختلف، والتشفير مش بيكشف السر', async () => {
    const env = { TOTP_ENC_KEY: 'k1' }, s = randomBase32(32);
    const a = await sealSecret(env, s), b = await sealSecret(env, s);
    expect(isSealed(a)).toBe(true); expect(a).not.toContain(s); expect(a).not.toBe(b); expect(await openSecret(env, a)).toBe(s);
  });
  it('من غير مفتاح: بيرجّع النص زي ما هو، والمشفّر من غير مفتاح = خطأ، ومفتاح غلط = خطأ', async () => {
    expect(await sealSecret({}, 'ABC')).toBe('ABC'); expect(await openSecret({}, 'ABC')).toBe('ABC');
    const a = await sealSecret({ TOTP_ENC_KEY: 'k1' }, 'ABC'); await expect(openSecret({}, a)).rejects.toThrow(); await expect(openSecret({ TOTP_ENC_KEY: 'k2' }, a)).rejects.toThrow();
  });
});
describe('مسارات 2FA', () => {
  it('setup بيخزّن السر مشفّر، وenable وverify بيشتغلوا بيه', async () => {
    h.user('adm2fa1', { role: 'admin' });
    const s = await h.call('adm2fa1', 'admin/2fa/setup', {}); expect(s.status).toBe(200);
    expect(isSealed(h.FS.get('users/adm2fa1').totp_secret)).toBe(true); expect(h.FS.get('users/adm2fa1').totp_secret).not.toContain(s.secret);
    expect((await h.call('adm2fa1', 'admin/2fa/enable', { code: await code(s.secret) })).status).toBe(200);
    const v = await h.call('adm2fa1', 'admin/2fa/verify', { code: await code(s.secret, 1) }); expect(v.status, JSON.stringify(v)).toBe(200); expect(v.token).toBeTruthy();
  });
  it('سر قديم نص عادي: بيشتغل، وبيتشفّر تلقائياً عند أول verify ناجح', async () => {
    const secret = randomBase32(32); h.user('adm2fa2', { role: 'admin', totp_enabled: true, totp_secret: secret, totp_last: 0 });
    expect((await h.call('adm2fa2', 'admin/2fa/verify', { code: await code(secret) })).status).toBe(200);
    expect(isSealed(h.FS.get('users/adm2fa2').totp_secret)).toBe(true); expect(await openSecret({ TOTP_ENC_KEY: 'unit-test-key-0001' }, h.FS.get('users/adm2fa2').totp_secret)).toBe(secret);
  });
  it('سر مشفّر والمفتاح اتشال من البيئة = 503 totp_key_missing (مش تعطيل صامت)', async () => {
    const secret = randomBase32(32); h.user('adm2fa3', { role: 'admin', totp_enabled: true, totp_secret: await sealSecret({ TOTP_ENC_KEY: 'unit-test-key-0001' }, secret), totp_last: 0 });
    const token = await h.sign({ sub: 'adm2fa3', email: 'a@x.com', auth_time: Math.floor(Date.now() / 1000) });
    const r = await h.raw('admin/2fa/verify', { token, body: { code: await code(secret) }, e: { ...h.env, TOTP_ENC_KEY: undefined } }); expect(r.status).toBe(503); expect(r.json.error).toBe('totp_key_missing');
  });
  it('جلسات: verify بيمسح المنتهية، وdisable بيمسح كل جلسات الأدمن (وجلسات غيره لأ)', async () => {
    const secret = randomBase32(32); h.user('adm2fa4', { role: 'admin', totp_enabled: true, totp_secret: secret, totp_last: 0 });
    h.FS.put('admin_2fa/old1', { token: 'old1', uid: 'adm2fa4', exp: Date.now() - 1000, at: 1 }); h.FS.put('admin_2fa/other1', { token: 'other1', uid: 'someoneelse', exp: Date.now() - 1000, at: 1 });
    const v = await h.call('adm2fa4', 'admin/2fa/verify', { code: await code(secret) }); expect(v.status).toBe(200);
    expect(h.FS.get('admin_2fa/old1')).toBeFalsy(); expect(h.FS.get(`admin_2fa/${v.token}`)).toBeTruthy(); expect(h.FS.get('admin_2fa/other1')).toBeTruthy();
    const d = await h.call('adm2fa4', 'admin/2fa/disable', { code: await code(secret, 1) }, { 'x-2fa': v.token }); expect(d.status, JSON.stringify(d)).toBe(200);
    expect(h.FS.list('admin_2fa').filter((x) => x.uid === 'adm2fa4').length).toBe(0); expect(h.FS.get('admin_2fa/other1')).toBeTruthy();
  });
});
