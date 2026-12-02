// «التطبيق المثبّت اتفتح»: السيرفر بيفتكر آخر فتح عشان شريط التثبيت مايظهرش للمستخدم في المتصفح.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
let h;
beforeAll(async () => { h = await boot({}); h.user('pc1', { role: 'customer', phone: '01000004001' }); h.user('pc2', { role: 'customer', phone: '01000004002' }); });
afterAll(() => h.restore());
describe('me/pwa', () => {
  it('بيسجّل آخر فتح للمستخدم ده بس، وme بيرجّعه', async () => {
    expect((await h.call('pc1', 'me', {})).profile.pwaSeenAt).toBe(0);
    const t0 = Date.now(); expect((await h.call('pc1', 'me/pwa', {})).status).toBe(200);
    const mine = (await h.call('pc1', 'me', {})).profile.pwaSeenAt; expect(mine).toBeGreaterThanOrEqual(t0);
    expect((await h.call('pc2', 'me', {})).profile.pwaSeenAt).toBe(0);
  });
  it('من غير تسجيل دخول مرفوض', async () => { const r = await h.raw('me/pwa', { body: {} }); expect([401, 403]).toContain(r.status); });
  it('مستخدم من غير ملف شخصي مرفوض (no_profile)', async () => { expect((await h.call('ghost-no-profile', 'me/pwa', {})).status).toBe(403); });
});
