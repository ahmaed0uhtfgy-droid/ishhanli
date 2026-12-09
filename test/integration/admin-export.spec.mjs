// H4: تصدير البيانات بقى مسجّل في الـaudit، وله حد طلبات، وقراءة حركات المحافظ محدودة وبتتبلّغ لو اتقطعت
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
let h;
beforeAll(async () => { h = await boot({ API_RATE_DISABLED: '0' }); h.user('admin1', { role: 'admin' }); h.user('adm2xx', { role: 'admin' }); h.user('cust1', { role: 'customer' }); });
afterAll(() => h.restore());
const auditN = () => h.FS.list('audit').filter((a) => a.action === 'admin.export');
describe('admin/export', () => {
  it('غير الأدمن 403 ومفيش audit', async () => { expect((await h.call('cust1', 'admin/export', {})).status).toBe(403); expect(auditN().length).toBe(0); });
  it('التصدير الكامل: بيتسجّل في الـaudit، والتاني خلال 30 دقيقة = 429 (ومش بيتسجّل)', async () => {
    const a = await h.call('admin1', 'admin/export', {}); expect(a.status).toBe(200); expect(a.truncated).toEqual({ walletTx: false, collections: [] });
    expect(auditN().length).toBe(1); expect(auditN()[0].admin_uid).toBe('admin1');
    expect((await h.call('admin1', 'admin/export', {})).status).toBe(429); expect(auditN().length).toBe(1);
    expect((await h.call('adm2xx', 'admin/export', {})).status).toBe(200); // الحد لكل أدمن
  });
  it('مجموعة واحدة: 10 كل 10 دقايق ثم 429، وكل واحد بيتسجّل باسم المجموعة', async () => {
    for (let i = 0; i < 10; i++) expect((await h.call('admin1', 'admin/export', { col: 'users' })).status, String(i)).toBe(200);
    expect((await h.call('admin1', 'admin/export', { col: 'users' })).status).toBe(429);
    expect(auditN().filter((x) => x.target_id === 'users' || x.note === 'users').length).toBe(10);
  });
  it('حركات المحافظ: أكتر من 100 محفظة = truncated.walletTx=true وأقصى 100 محفظة في walletTx', async () => {
    h.user('adm3xx', { role: 'admin' });
    for (let i = 0; i < 101; i++) h.FS.put(`wallets/w${String(i).padStart(4, '0')}`, { uid: `w${String(i).padStart(4, '0')}`, balance: 0 });
    h.FS.put('wallets/w0000/tx/t1', { id: 't1', type: 'referral', amount: 5, at: 1 });
    const r = await h.call('adm3xx', 'admin/export', { col: 'wallets' }); expect(r.status).toBe(200);
    expect(r.truncated.walletTx).toBe(true); expect(Object.keys(r.walletTx).length).toBeLessThanOrEqual(100); expect(r.walletTx.w0000?.[0]?.type).toBe('referral');
  });
});
