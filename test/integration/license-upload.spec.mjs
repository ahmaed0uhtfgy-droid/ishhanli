// صورة الرخصة: بتتقبل وقت التسجيل، وبعده بس لو الأدمن رفضها أو طلبها.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString('base64');
let h;
const up = (uid, kind) => h.call(uid, 'files/upload', { kind, data: JPEG });
beforeAll(async () => { h = await boot({}); h.user('admin1', { role: 'admin' }); });
afterAll(() => h.restore());

async function registerDriver(uid, phone, nid) {
  const b = { role: 'driver', name: 'سواق', phone, nationalId: nid, vehicleType: 'pickup' };
  for (const [f, k] of [['idRef', 'id'], ['idBackRef', 'idBack'], ['licenseRef', 'license'], ['vehiclePhotoRef', 'vehiclePhoto']]) b[f] = (await up(uid, k)).ref;
  expect((await h.call(uid, 'register', b)).status).toBe(200);
}

describe('رفع صورة الرخصة', () => {
  it('وقت التسجيل (لسه مفيش حساب): مقبول', async () => {
    expect((await up('newdrv', 'license')).status).toBe(200);
  });
  it('بعد التسجيل: مقفول، وبيتفتح لما الأدمن يرفضها، وبيتقفل تاني بعد الرفع', async () => {
    await registerDriver('drvL', '01066667777', '29001016666777');
    const closed = await up('drvL', 'license');
    expect(closed.status).toBe(403); expect(closed.error).toBe('upload_closed');
    for (const k of ['id', 'idBack', 'vehiclePhoto']) expect((await up('drvL', k)).error, k).toBe('upload_closed'); // كل صور المستندات نفس القفل
    expect((await up('drvL', 'selfie')).status).toBe(200); // selfie ما اترفعتش وقت التسجيل (اختيارية)
    expect((await up('drvL', 'handover')).status).toBe(403); // مش ليه علاقة بالقفل: السواق ما معاهوش طلب (صلاحية عادية)
    expect((await h.call('admin1', 'admin/driver-doc', { uid: 'drvL', doc: 'license', action: 'reject', reason: 'مش واضحة' })).status).toBe(200);
    const open = await up('drvL', 'license'); expect(open.status).toBe(200);
    expect((await h.call('drvL', 'driver/doc-upload', { doc: 'license', ref: open.ref })).status).toBe(200);
    expect((await up('drvL', 'license')).error).toBe('upload_closed'); // اتبعتت للمراجعة: مقفول تاني
  });
  it('سواق عنده حساب ومفيش رخصة مرفوعة (مطلوبة بعد التسجيل): مقبول', async () => {
    h.user('drvN', { role: 'driver', status: 'active' });
    expect((await up('drvN', 'license')).status).toBe(200);
  });
});

describe('شركة الشحن', () => {
  it('بترفع صور رخص وبطاقات سواقينها بنفس الأنواع حتى لو عندها مستنداتها مقبولة', async () => {
    const uid = 'coL', pre = {};
    for (const k of ['id', 'company']) pre[k] = (await up(uid, k)).ref;
    const r = await h.call(uid, 'register', { role: 'driver', accountType: 'company', companyName: 'شركة', fleetSize: 3, name: 'مدير', phone: '01066669999', nationalId: '29001016669999', vehicleType: 'pickup', idRef: pre.id, commercialRegRef: pre.company });
    expect(r.status, JSON.stringify(r)).toBe(200);
    expect((await up(uid, 'id')).status).toBe(200); expect((await up(uid, 'license')).status).toBe(200);
  });
});
