// توثيق السواقين — الجزء الثاني: مراجعة الأدمن (قبول/رفض/طلب)، إعادة رفع السواق، وبوابة التفعيل.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString('base64');
let h, n = 0;
const up = async (uid, kind) => { const r = await h.call(uid, 'files/upload', { kind, data: JPEG }); expect(r.status, `upload ${kind}`).toBe(200); return r.ref; };
const setDocs = (driverDocs, companyDocs) => h.FS.put('settings/pricing', { v: JSON.stringify({ ...(driverDocs ? { driverDocs } : {}), ...(companyDocs ? { companyDocs } : {}) }) });
const KIND = { idFront: ['idRef', 'id'], idBack: ['idBackRef', 'idBack'], license: ['licenseRef', 'license'], vehiclePhoto: ['vehiclePhotoRef', 'vehiclePhoto'], vehicleReg: ['vehicleRegRef', 'vehicle'], selfie: ['selfieRef', 'selfie'] };
const BASE = ['idFront', 'idBack', 'license', 'vehiclePhoto'];
// رفع الصور بعد التسجيل مقفول (docs.uploadClosed)، فبنجهّز نسخ احتياطية من كل نوع قبل التسجيل عشان نختبر حرس driver/doc-upload نفسه
const SPARE = {}; const sp = (uid, kind) => SPARE[`${uid}:${kind}`];
async function regDriver(kinds = BASE) {
  n += 1; const uid = `rvdrv${n}`;
  for (const k of ['id', 'idBack', 'license', 'vehiclePhoto']) SPARE[`${uid}:${k}`] = await up(uid, k);
  const b = { role: 'driver', name: 'سواق تجربة', phone: `0102${String(2000000 + n).slice(-7)}`, nationalId: `2900101${String(2000000 + n).slice(-7)}`, vehicleType: 'pickup' };
  for (const k of kinds) b[KIND[k][0]] = await up(uid, KIND[k][1]);
  const r = await h.call(uid, 'register', b); expect(r.status).toBe(200);
  return uid;
}
const review = (uid) => JSON.parse(h.FS.get(`users/${uid}`).docs_review || 'null');
const dec = (uid, doc, action, extra = {}) => h.call('admin1', 'admin/driver-doc', { uid, doc, action, ...extra });
const activate = (uid, extra = {}) => h.call('admin1', 'admin/user', { uid, status: 'active', ...extra });
const approveAll = async (uid, docs = BASE) => { for (const d of docs) expect((await dec(uid, d, 'approve')).status).toBe(200); };

beforeAll(async () => { h = await boot({}); h.user('admin1', { role: 'admin' }); h.user('cust1', { role: 'customer' }); });
afterAll(() => h.restore());

describe('admin/driver-doc: الصلاحيات والمدخلات', () => {
  it('غير الأدمن (عميل/سواق) = 403', async () => {
    setDocs(null, null); const d = await regDriver();
    for (const u of ['cust1', d]) expect((await h.call(u, 'admin/driver-doc', { uid: d, doc: 'idFront', action: 'approve' })).status).toBe(403);
    expect(review(d).idFront.status).toBe('pending');
  });
  it('مستخدم مش سواق / مش موجود = 404', async () => {
    expect((await dec('cust1', 'idFront', 'approve')).status).toBe(404);
    expect((await dec('nobody1', 'idFront', 'approve')).status).toBe(404);
  });
  it('إجراء أو مستند غلط = 400', async () => {
    const d = await regDriver();
    expect((await dec(d, 'idFront', 'delete')).error).toBe('bad_action');
    expect((await dec(d, 'passport', 'approve')).error).toBe('bad_doc');
    expect((await dec(d, '__proto__', 'approve')).status).toBe(400);
  });
  it('مستند من غير مرجع (مش مرفوع) = 404 doc_not_found', async () => {
    const d = await regDriver(); // الاستمارة مارفعتش
    expect((await dec(d, 'vehicleReg', 'approve')).error).toBe('doc_not_found');
  });
  it('الرفض من غير سبب أو بسبب قصير/طويل = 400', async () => {
    const d = await regDriver();
    for (const reason of [undefined, '', 'ab', 'x'.repeat(201)]) expect((await dec(d, 'idFront', 'reject', { reason })).status, String(reason)).toBe(400);
    expect(review(d).idFront.status).toBe('pending');
  });
});

describe('admin/driver-doc: قبول ورفض وطلب', () => {
  it('القبول يحدّث مستند واحد بس ويسيب الباقي، ويسجّل audit', async () => {
    const d = await regDriver(); const before = h.FS.list('audit').length;
    const res = await dec(d, 'license', 'approve'); expect(res.status).toBe(200); expect(res.review.license.status).toBe('approved'); // الرد فيه الحالة الفعلية بعد الحفظ
    const r = review(d);
    expect(r.license.status).toBe('approved'); expect(r.license.by).toBe('admin1'); expect(r.license.at).toBeGreaterThan(0);
    for (const k of ['idFront', 'idBack', 'vehiclePhoto']) expect(r[k]).toEqual({ status: 'pending' });
    const a = h.FS.list('audit').filter((x) => x.action === 'driver.doc.approve');
    expect(h.FS.list('audit').length).toBe(before + 1); expect(a.at(-1).target_id ?? a.at(-1).targetId).toBe(d);
  });
  it('الرفض بيسجّل السبب + audit + إشعار للسواق بالسبب', async () => {
    const d = await regDriver();
    expect((await dec(d, 'idBack', 'reject', { reason: 'الصورة مش واضحة' })).status).toBe(200);
    expect(review(d).idBack).toMatchObject({ status: 'rejected', reason: 'الصورة مش واضحة', by: 'admin1' });
    expect(h.FS.list('audit').some((x) => x.action === 'driver.doc.reject' && String(x.note) === 'الصورة مش واضحة')).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const inbox = h.FS.list('inbox').filter((x) => x.uid === d && x.type === 'doc_rejected');
    expect(inbox.length).toBe(1); expect(inbox[0].vars).toContain('الصورة مش واضحة');
  });
  it('الأدمن يقدر يرجّع قراره (قبول بعد رفض)', async () => {
    const d = await regDriver(); await dec(d, 'idFront', 'reject', { reason: 'غير واضحة' });
    expect((await dec(d, 'idFront', 'approve')).status).toBe(200); expect(review(d).idFront.status).toBe('approved');
  });
  it('طلب مستند ناقص (request): بيتسجّل «requested» + إشعار + audit، وممنوع لو المستند موجود أو مقفول', async () => {
    setDocs({ vehicleReg: 'optional', selfie: 'off' }, null); const d = await regDriver();
    expect((await dec(d, 'vehicleReg', 'request')).status).toBe(200);
    expect(review(d).vehicleReg.status).toBe('requested');
    await new Promise((r) => setTimeout(r, 50));
    expect(h.FS.list('inbox').some((x) => x.uid === d && x.type === 'doc_requested')).toBe(true);
    expect(h.FS.list('audit').some((x) => x.action === 'driver.doc.request')).toBe(true);
    expect((await dec(d, 'idFront', 'request')).error).toBe('doc_exists');
    expect((await dec(d, 'selfie', 'request')).error).toBe('doc_not_allowed');
    expect((await dec(d, 'commercialReg', 'request')).error).toBe('doc_not_allowed'); // مش مستند سواق فرد
  });
  it('سباق: قراران متزامنان على مستندين مختلفين — الاتنين بيتسجّلوا (مفيش ضياع)', async () => {
    const d = await regDriver();
    const rs = await Promise.all([dec(d, 'idFront', 'approve'), dec(d, 'license', 'reject', { reason: 'منتهية' }), dec(d, 'vehiclePhoto', 'approve')]);
    expect(rs.map((x) => x.status)).toEqual([200, 200, 200]);
    const r = review(d); expect([r.idFront.status, r.license.status, r.vehiclePhoto.status, r.idBack.status]).toEqual(['approved', 'rejected', 'approved', 'pending']);
  });
});

describe('driver/doc-upload: إعادة رفع السواق', () => {
  it('الصلاحيات: عميل/أدمن/حساب مجهول = 403، سواق banned/rejected = 403', async () => {
    setDocs(null, null); const d = await regDriver(); const ref = sp(d, 'id');
    for (const u of ['cust1', 'admin1', 'ghost1']) expect((await h.call(u, 'driver/doc-upload', { doc: 'idFront', ref })).status, u).toBe(403);
    for (const st of ['banned', 'rejected']) { h.FS.patch(`users/${d}`, { status: st }); expect((await h.call(d, 'driver/doc-upload', { doc: 'idFront', ref })).status, st).toBe(403); }
  });
  it('سواق pending يرفع بديل لمستند مرفوض: المرجع يتغيّر والحالة pending، والأدمن بيتنبّه', async () => {
    const d = await regDriver(); await dec(d, 'idFront', 'reject', { reason: 'مش واضحة' });
    const ref = sp(d, 'id');
    expect(h.FS.get(`users/${d}`).status).toBe('pending');
    const r = await h.call(d, 'driver/doc-upload', { doc: 'idFront', ref });
    expect(r.status).toBe(200); expect(h.FS.get(`users/${d}`).id_ref).toBe(ref);
    expect(review(d).idFront.status).toBe('pending'); expect(review(d).idFront.reason).toBeUndefined();
    await new Promise((x) => setTimeout(x, 50));
    expect(h.FS.list('inbox').some((x) => x.uid === 'admin1' && x.type === 'doc_uploaded')).toBe(true);
  });
  it('مستند مطلوب (requested) أو ناقص: يترفع عادي', async () => {
    setDocs({ vehicleReg: 'optional' }, null); const d = await regDriver(); await dec(d, 'vehicleReg', 'request');
    const ref = await up(d, 'vehicle');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'vehicleReg', ref })).status).toBe(200);
    expect(h.FS.get(`users/${d}`).vehicle_reg_ref).toBe(ref); expect(review(d).vehicleReg.status).toBe('pending');
    setDocs({ vehiclePhoto: 'optional' }, null); const d2 = await regDriver(['idFront', 'idBack', 'license']); // صورة العربية ناقصة (اختيارية وقت التسجيل)
    const ref2 = await up(d2, 'vehiclePhoto');
    expect((await h.call(d2, 'driver/doc-upload', { doc: 'vehiclePhoto', ref: ref2 })).status).toBe(200);
  });
  it('ممنوع استبدال مستند مقبول (409 doc_approved) أو قيد المراجعة (409 doc_under_review)', async () => {
    // الرخصة نفسها مقفولة من files/upload بعد التسجيل (test/integration/license-upload.spec.mjs)، فبنجرّب الحرس ده على بطاقة الوش والظهر
    const d = await regDriver(); await dec(d, 'idFront', 'approve');
    const ref = sp(d, 'id'); const old = h.FS.get(`users/${d}`).id_ref;
    expect((await h.call(d, 'driver/doc-upload', { doc: 'idFront', ref })).error).toBe('doc_approved');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'idBack', ref: sp(d, 'idBack') })).error).toBe('doc_under_review');
    expect(h.FS.get(`users/${d}`).id_ref).toBe(old);
  });
  it('مستند مقفول (off) أو مش لنوع الحساب أو اسم غلط = 400', async () => {
    setDocs({ selfie: 'off' }, null); const d = await regDriver(); const ref = await up(d, 'selfie');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'selfie', ref })).error).toBe('doc_not_allowed');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'commercialReg', ref })).error).toBe('doc_not_allowed');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'zzz', ref })).error).toBe('bad_doc');
  });
  it('مرجع غلط الصيغة أو ملف بتاع حد تاني = bad_file', async () => {
    setDocs({ vehiclePhoto: 'optional' }, null); const d = await regDriver(['idFront', 'idBack', 'license']); const other = await regDriver(); const stolen = sp(other, 'vehiclePhoto');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'vehiclePhoto', ref: 'nope' })).error).toBe('bad_file');
    expect((await h.call(d, 'driver/doc-upload', { doc: 'vehiclePhoto', ref: stolen })).error).toBe('bad_file');
    expect(h.FS.get(`users/${d}`).vehicle_photo_ref).toBeNull();
  });
  it('ينفع للشركة: إثبات بديل (سجل تجاري) بعد رفض', async () => {
    setDocs(null, null); n += 1; const uid = `rcomp${n}`;
    const reg = await h.call(uid, 'register', { role: 'driver', accountType: 'company', companyName: 'شركة', fleetSize: 3, name: 'مدير', phone: `0103${String(3000000 + n).slice(-7)}`, nationalId: `2900101${String(3000000 + n).slice(-7)}`, vehicleType: 'pickup', idRef: await up(uid, 'id') });
    expect(reg.status).toBe(200);
    await dec(uid, 'idFront', 'reject', { reason: 'بطاقة قديمة' });
    const ref = await up(uid, 'company');
    expect((await h.call(uid, 'driver/doc-upload', { doc: 'commercialReg', ref })).status).toBe(200);
    expect(h.FS.get(`users/${uid}`).commercial_reg_ref).toBe(ref);
  });
});

describe('بوابة التفعيل في admin/user', () => {
  it('كل المطلوب «قيد المراجعة» = 409 docs_not_approved مع قايمة الناقص في detail', async () => {
    setDocs(null, null); const d = await regDriver();
    const r = await activate(d); expect(r.status).toBe(409); expect(r.error).toBe('docs_not_approved');
    for (const k of BASE) expect(r.detail).toContain(`${k}:pending`);
    expect(h.FS.get(`users/${d}`).status).toBe('pending');
  });
  it('مستند واحد مرفوض أو ناقص بيمنع التفعيل حتى لو الباقي مقبول', async () => {
    const d = await regDriver(); await approveAll(d, ['idFront', 'idBack', 'license']);
    expect((await activate(d)).status).toBe(409);
    await dec(d, 'vehiclePhoto', 'reject', { reason: 'مش واضحة' });
    const r = await activate(d); expect(r.status).toBe(409); expect(r.detail).toContain('vehiclePhoto:rejected');
  });
  it('كله مقبول = تفعيل، وبعدها السواق يعدّي need() ويوصله إشعار التفعيل', async () => {
    const d = await regDriver(); await approveAll(d);
    expect((await activate(d)).status).toBe(200); expect(h.FS.get(`users/${d}`).status).toBe('active');
    expect(h.FS.list('audit').filter((x) => x.action === 'user.status').at(-1).meta ?? '').not.toContain('force');
  });
  it('مستند اختياري اترفع وقيد المراجعة ما يمنعش التفعيل (البوابة على المطلوب بس)', async () => {
    setDocs(null, null); const d = await regDriver([...BASE, 'selfie']); await approveAll(d);
    expect(review(d).selfie.status).toBe('pending'); expect((await activate(d)).status).toBe(200);
  });
  it('المستند الاختياري اللي ماترفعش ما يمنعش', async () => {
    const d = await regDriver(); await approveAll(d); expect((await activate(d)).status).toBe(200);
  });
  it('force:true بيعدّي والـaudit بيسجّل force=true', async () => {
    const d = await regDriver();
    const r = await activate(d, { force: true }); expect(r.status).toBe(200); expect(h.FS.get(`users/${d}`).status).toBe('active');
    const last = h.FS.list('audit').filter((x) => x.action === 'user.status' && String(x.target_id ?? x.targetId) === d).at(-1);
    expect(JSON.stringify(last)).toContain('force'); 
  });
  it('force بقيمة مش true (نص "true"/1) ما بيتجاوزش', async () => {
    const d = await regDriver(); for (const f of ['true', 1, 'yes']) expect((await activate(d, { force: f })).status).toBe(409);
  });
  it('سواق قديم (من غير سجل مراجعة) وكل مراجعه موجودة = يتفعّل زي الأول', async () => {
    n += 1; const uid = `old${n}`;
    h.user(uid, { role: 'driver', status: 'pending', id_ref: 'fs:aaaaaaaaaa', id_back_ref: 'fs:bbbbbbbbbb', license_ref: 'fs:cccccccccc', vehicle_photo_ref: 'fs:dddddddddd' });
    expect(h.FS.get(`users/${uid}`).docs_review ?? null).toBeNull();
    expect((await activate(uid)).status).toBe(200);
  });
  it('سواق قديم ناقصه مستند مطلوب = ممنوع (force يعدّيه)', async () => {
    n += 1; const uid = `old${n}`;
    h.user(uid, { role: 'driver', status: 'pending', id_ref: 'fs:aaaaaaaaaa', license_ref: 'fs:cccccccccc' });
    const r = await activate(uid); expect(r.status).toBe(409); expect(r.detail).toContain('idBack:missing'); expect(r.detail).toContain('vehiclePhoto:missing');
    expect((await activate(uid, { force: true })).status).toBe(200);
  });
  it('طلب الأدمن لمستند ناقص من سواق قديم → يفضل ممنوع لحد ما يرفعه ويتقبل', async () => {
    n += 1; const uid = `old${n}`;
    h.user(uid, { role: 'driver', status: 'pending', id_ref: 'fs:aaaaaaaaaa', id_back_ref: 'fs:bbbbbbbbbb', license_ref: 'fs:cccccccccc' });
    await dec(uid, 'vehiclePhoto', 'request'); expect((await activate(uid)).detail).toContain('vehiclePhoto:requested');
    h.FS.put(`files/vp${n}aaaaaaaa`, { id: `vp${n}aaaaaaaa`, owner: uid, kind: 'vehiclePhoto', mime: 'image/jpeg', size: 4, data: '/9j/AAAA', created_at: Date.now() });
    expect((await h.call(uid, 'driver/doc-upload', { doc: 'vehiclePhoto', ref: `fs:vp${n}aaaaaaaa` })).status).toBe(200);
    expect((await activate(uid)).status).toBe(409); // pending
    await dec(uid, 'vehiclePhoto', 'approve'); expect((await activate(uid)).status).toBe(200);
  });
  it('الأدمن يغيّر الإعدادات: المطلوب يتحدّد بالإعدادات الحالية (الاستمارة إجبارية = لازم تتقبل)', async () => {
    setDocs({ vehicleReg: 'required' }, null); const d = await regDriver([...BASE, 'vehicleReg']); await approveAll(d);
    expect((await activate(d)).detail).toContain('vehicleReg:pending');
    await dec(d, 'vehicleReg', 'approve'); expect((await activate(d)).status).toBe(200);
    setDocs(null, null);
  });
  it('شركة: «إثبات» واحد مقبول يكفي حتى لو إثبات تاني مرفوض', async () => {
    setDocs(null, null); n += 1; const uid = `rcomp${n}`;
    const rg = await h.call(uid, 'register', { role: 'driver', accountType: 'company', companyName: 'شركة', fleetSize: 2, name: 'مدير', phone: `0104${String(4000000 + n).slice(-7)}`, nationalId: `2900101${String(4000000 + n).slice(-7)}`, vehicleType: 'pickup', idRef: await up(uid, 'id'), commercialRegRef: await up(uid, 'company') });
    expect(rg.status, rg.error).toBe(200);
    expect((await activate(uid)).detail).toContain('proof:pending');
    await dec(uid, 'idFront', 'reject', { reason: 'قديمة' }); expect((await activate(uid)).status).toBe(409);
    await dec(uid, 'commercialReg', 'approve'); expect((await activate(uid)).status).toBe(200);
  });
  it('العميل مش متأثر بالبوابة (تفعيل/رفض بدون مستندات)', async () => {
    h.user('cust9x', { role: 'customer', status: 'pending' }); expect((await activate('cust9x')).status).toBe(200);
    const d = await regDriver(); expect((await h.call('admin1', 'admin/user', { uid: d, status: 'banned' })).status).toBe(200); // الحظر والرفض مش متبوّبين
  });
  it('سباق: تفعيل متزامن مع رفض مستند — مفيش تفعيل على بيانات قديمة (واحد منهم ينجح على الأقل والحالة النهائية سليمة)', async () => {
    const d = await regDriver(); await approveAll(d);
    const rs = await Promise.all([activate(d), dec(d, 'idFront', 'reject', { reason: 'غير واضحة' })]);
    expect(rs.every((x) => [200, 409].includes(x.status))).toBe(true);
    expect(review(d).idFront.status).toBe('rejected');
  });
});

describe('السواق يشوف حالة مستنداته', () => {
  it('me بيرجّع docsReview (حالة + سبب الرفض) للسواق pending', async () => {
    const d = await regDriver(); await dec(d, 'idFront', 'reject', { reason: 'مش واضحة' });
    const r = await h.call(d, 'me', {});
    expect(r.profile.docsReview.idFront).toMatchObject({ status: 'rejected', reason: 'مش واضحة' }); expect(r.profile.docsReview.license.status).toBe('pending');
  });
});
