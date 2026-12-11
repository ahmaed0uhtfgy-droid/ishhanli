// M6: السحب يحتاج دخول حديث (auth_time خلال 10 دقايق)؛ باقي المسارات مش متأثرة
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
let h; const now = () => Math.floor(Date.now() / 1000);
const wd = async (uid, extra, env) => { const token = await h.sign({ sub: uid, email: `${uid}@x.com`, ...extra }); const r = await h.raw('withdrawals/create', { token, body: { amount: 500, method: 'instapay', account: '01000000000' }, ...(env ? { e: env } : {}) }); return { ...(r.json || {}), status: r.status }; };
beforeAll(async () => { h = await boot({}); for (const u of ['rldrv1', 'rldrv2', 'rldrv3', 'rldrv4']) { h.user(u, { role: 'driver', name: 'سواق', phone: '0100000' + u.slice(-1) + '000' }); h.FS.put(`wallets/${u}`, { uid: u, balance: 5000, updated_at: Date.now() }); } });
afterAll(() => h.restore());
describe('withdrawals/create: دخول حديث', () => {
  it('دخول من 3 دقايق = بيعدّي', async () => { const r = await wd('rldrv1', { auth_time: now() - 180 }); expect(r.status, JSON.stringify(r)).toBe(200); });
  it('دخول من ساعة = 403 recent_login_required، والرصيد ما اتخصمش ومفيش طلب سحب', async () => {
    const r = await wd('rldrv2', { auth_time: now() - 3600 }); expect(r.status).toBe(403); expect(r.error).toBe('recent_login_required');
    expect(h.FS.get('wallets/rldrv2').balance).toBe(5000); expect(h.FS.list('withdrawals').filter((x) => x.uid === 'rldrv2').length).toBe(0);
  });
  it('توكن من غير auth_time (أو صفر) = 403', async () => { for (const a of [undefined, 0, 'x']) { const r = await wd('rldrv3', { auth_time: a }); expect(r.status, String(a)).toBe(403); } });
  it('الحد على حدّه: 9 دقايق تعدّي، 11 دقيقة لأ', async () => { expect((await wd('rldrv4', { auth_time: now() - 540 })).status).toBe(200); expect((await wd('rldrv4', { auth_time: now() - 660 })).status).toBe(403); });
  it('RECENT_LOGIN_MIN=0 بيقفل الشرط (للطوارئ)', async () => { const r = await wd('rldrv2', { auth_time: now() - 3600 }, { ...h.env, RECENT_LOGIN_MIN: '0' }); expect(r.status, JSON.stringify(r)).toBe(200); });
  it('مسارات تانية مش متأثرة بقدم الدخول (طلب sync بتوكن قديم)', async () => { const token = await h.sign({ sub: 'rldrv1', email: 'rldrv1@x.com', auth_time: now() - 86400 }); expect((await h.raw('sync', { token })).status).toBe(200); });
});
