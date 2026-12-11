// M5: ربط الموبايل المتوثّق بالتسجيل + تحرير حجز uniq/* بقرار الأدمن
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
let h;
const reg = async (uid, phone, claims = {}) => { const token = await h.sign({ sub: uid, email: `${uid}@x.com`, ...claims }); const r = await h.raw('register', { token, body: { role: 'customer', name: 'عميل تجربة', phone } }); return { ...(r.json || {}), status: r.status }; };
beforeAll(async () => { h = await boot({}); h.user('admin1', { role: 'admin' }); });
afterAll(() => h.restore());
describe('register: الموبايل المتوثّق', () => {
  it('توكن متوثّق برقم مختلف = 400 phone_mismatch (والحجز ما اتعملش)', async () => {
    const r = await reg('m5user1', '01011112222', { phone_number: '+201099998888' }); expect(r.status).toBe(400); expect(r.error).toBe('phone_mismatch'); expect(h.FS.get('uniq/phone_01011112222')).toBeFalsy();
  });
  it('نفس الرقم بصيغة دولية (+20) أو محلية = يعدّي', async () => {
    expect((await reg('m5user2', '01022223333', { phone_number: '+201022223333' })).status).toBe(200);
    expect((await reg('m5user3', '+201033334444', { phone_number: '+201033334444' })).status).toBe(200);
  });
  it('من غير توثيق موبايل: زي الأول (مفيش تغيير)', async () => { expect((await reg('m5user4', '01044445555')).status).toBe(200); });
});
describe('admin/user/free-ids', () => {
  it('حساب منتحل مرفوض: الأدمن يحرّر الحجز، وصاحب الرقم الحقيقي يسجّل', async () => {
    expect((await reg('squat001', '01055556666')).status).toBe(200);
    expect((await reg('real0001', '01055556666')).error).toBe('duplicate');
    expect((await h.call('admin1', 'admin/user', { uid: 'squat001', status: 'rejected', reason: 'انتحال' })).status).toBe(200);
    const r = await h.call('admin1', 'admin/user/free-ids', { uid: 'squat001', reason: 'انتحال رقم' }); expect(r).toMatchObject({ ok: true, freed: 1 });
    expect(h.FS.list('audit').some((a) => a.action === 'user.free_ids')).toBe(true);
    expect((await reg('real0001', '01055556666')).status).toBe(200);
  });
  it('الحساب النشط ممنوع (409)، وغير الأدمن 403، ومستخدم مش موجود 404، وتحرير حجز حد تاني مش بيحصل', async () => {
    h.FS.patch('users/m5user2', { status: 'pending' }); expect((await h.call('admin1', 'admin/user/free-ids', { uid: 'm5user2' })).status).toBe(200); // pending مش active
    h.FS.patch('users/m5user4', { status: 'active' });
    expect((await h.call('admin1', 'admin/user/free-ids', { uid: 'm5user4' })).status).toBe(409);
    expect((await h.call('m5user4', 'admin/user/free-ids', { uid: 'm5user2' })).status).toBe(403);
    expect((await h.call('admin1', 'admin/user/free-ids', { uid: 'nobody123' })).status).toBe(404);
    h.FS.put('uniq/phone_01077778888', { uid: 'someoneelse' }); h.FS.put('users/m5user5', { uid: 'm5user5', role: 'customer', status: 'rejected', phone: '01077778888' });
    expect((await h.call('admin1', 'admin/user/free-ids', { uid: 'm5user5' })).freed).toBe(0); expect(h.FS.get('uniq/phone_01077778888')).toBeTruthy();
  });
});
