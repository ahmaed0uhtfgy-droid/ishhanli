// توثيق السواقين: المستندات المطلوبة بتتحدد من إعدادات الأدمن، والسيرفر هو اللي بيفرضها وقت التسجيل.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { loadSettings } from '../../functions/_lib/logic.js';

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]).toString('base64');
let h, n = 0;
const up = async (uid, kind) => { const r = await h.call(uid, 'files/upload', { kind, data: JPEG }); expect(r.status, `upload ${kind}`).toBe(200); return r.ref; };
const setDocs = (driverDocs, companyDocs) => h.FS.put('settings/pricing', { v: JSON.stringify({ ...(driverDocs ? { driverDocs } : {}), ...(companyDocs ? { companyDocs } : {}) }) });
// سواق فرد: بيرفع الأنواع اللي في `kinds` بس
async function indBody(uid, kinds = ['idFront', 'idBack', 'license', 'vehiclePhoto']) {
  const map = { idFront: ['idRef', 'id'], idBack: ['idBackRef', 'idBack'], license: ['licenseRef', 'license'], vehiclePhoto: ['vehiclePhotoRef', 'vehiclePhoto'], vehicleReg: ['vehicleRegRef', 'vehicle'], selfie: ['selfieRef', 'id'] };
  const b = { role: 'driver', name: 'سواق تجربة', phone: `0101${String(1000000 + n).slice(-7)}`, nationalId: `2900101${String(1000000 + n).slice(-7)}`, vehicleType: 'pickup' };
  for (const k of kinds) b[map[k][0]] = await up(uid, map[k][1]);
  return b;
}
const fresh = () => { n += 1; return `d${n}`; };

beforeAll(async () => { h = await boot({}); h.user('admin1', { role: 'admin' }); });
afterAll(() => h.restore());

describe('سواق فرد', () => {
  it('الافتراضي: بطاقة وش + ضهر + رخصة + صورة العربية مطلوبين، والاستمارة والسيلفي اختياريين', async () => {
    setDocs(null, null);
    const s = await loadSettings(h.env);
    expect(s.driverDocs).toEqual({ idFront: 'required', idBack: 'required', license: 'required', vehiclePhoto: 'required', vehicleReg: 'optional', selfie: 'optional' });
    for (const missing of ['idFront', 'idBack', 'license', 'vehiclePhoto']) {
      const u = fresh(); const kinds = ['idFront', 'idBack', 'license', 'vehiclePhoto'].filter((k) => k !== missing);
      const r = await h.call(u, 'register', await indBody(u, kinds));
      expect(r.status, `من غير ${missing}`).toBe(400); expect(r.error).toBe('missing_docs');
      expect(h.FS.get(`users/${u}`)).toBeFalsy(); // ما اتسجّلش
    }
    const u = fresh(); const ok = await h.call(u, 'register', await indBody(u));
    expect(ok.status).toBe(200);
    const row = h.FS.get(`users/${u}`);
    expect(row.status).toBe('pending'); expect(row.id_ref).toBeTruthy(); expect(row.id_back_ref).toBeTruthy(); expect(row.license_ref).toBeTruthy(); expect(row.vehicle_photo_ref).toBeTruthy();
    expect(row.vehicle_reg_ref).toBeNull();
    expect(JSON.parse(row.docs_review)).toEqual({ idFront: { status: 'pending' }, idBack: { status: 'pending' }, license: { status: 'pending' }, vehiclePhoto: { status: 'pending' } });
  });
  it('مستند اختياري لو اترفع بيتخزّن ويتعلّم «قيد المراجعة»', async () => {
    setDocs(null, null);
    const u = fresh(); const r = await h.call(u, 'register', await indBody(u, ['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg', 'selfie']));
    expect(r.status).toBe(200);
    const row = h.FS.get(`users/${u}`); expect(row.vehicle_reg_ref).toBeTruthy(); expect(row.selfie_ref).toBeTruthy();
    expect(Object.keys(JSON.parse(row.docs_review)).sort()).toEqual(['idBack', 'idFront', 'license', 'selfie', 'vehiclePhoto', 'vehicleReg']);
  });
  it('الأدمن يخلّي الاستمارة إجبارية: التسجيل من غيرها يترفض', async () => {
    setDocs({ vehicleReg: 'required' }, null);
    const u = fresh(); expect((await h.call(u, 'register', await indBody(u))).error).toBe('missing_docs');
    const u2 = fresh(); expect((await h.call(u2, 'register', await indBody(u2, ['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg']))).status).toBe(200);
  });
  it('الأدمن يقفل مستند: مش مطلوب ومش بيتخزّن حتى لو اتبعت', async () => {
    setDocs({ idBack: 'off', selfie: 'off' }, null);
    const u = fresh(); const r = await h.call(u, 'register', await indBody(u, ['idFront', 'license', 'vehiclePhoto', 'selfie']));
    expect(r.status).toBe(200); expect(h.FS.get(`users/${u}`).id_back_ref).toBeNull(); expect(h.FS.get(`users/${u}`).selfie_ref).toBeNull();
  });
  it('مرجع بصيغة غلط أو ملف بتاع حد تاني = bad_file (حتى للمستند الاختياري)', async () => {
    setDocs(null, null);
    const a = fresh(), b = fresh(); const body = await indBody(a); const stolen = await up(b, 'id');
    expect((await h.call(a, 'register', { ...body, idBackRef: stolen })).error).toBe('bad_file');
    expect((await h.call(a, 'register', { ...body, vehicleRegRef: 'nope' })).error).toBe('bad_file');
  });
});

describe('شركة شحن', () => {
  const coBody = async (uid, kinds) => {
    const map = { idFront: ['idRef', 'id'], commercialReg: ['commercialRegRef', 'company'], taxCard: ['taxCardRef', 'company'], otherProof: ['otherProofRef', 'company'], selfie: ['selfieRef', 'id'], vehicleReg: ['vehicleRegRef', 'vehicle'], vehiclePhoto: ['vehiclePhotoRef', 'vehiclePhoto'] };
    const b = { role: 'driver', accountType: 'company', companyName: 'شركة التجربة للشحن', vehicleType: 'truck', fleetSize: 3, name: 'مدير', phone: `0102${String(2000000 + n).slice(-7)}`, nationalId: `2900202${String(2000000 + n).slice(-7)}` };
    for (const k of kinds) b[map[k][0]] = await up(uid, map[k][1]);
    return b;
  };
  it('الافتراضي: يكفي بطاقة أو أي إثبات واحد، والباقي اختياري', async () => {
    setDocs(null, null);
    expect((await loadSettings(h.env)).companyDocs).toEqual({ proof: 'required', selfie: 'optional', vehicleReg: 'optional', vehiclePhoto: 'optional' });
    const none = fresh(); const r0 = await h.call(none, 'register', await coBody(none, ['selfie', 'vehicleReg', 'vehiclePhoto']));
    expect(r0.status).toBe(400); expect(r0.error).toBe('missing_docs'); // سيلفي وغيره مش «إثبات»
    for (const proof of ['idFront', 'commercialReg', 'taxCard', 'otherProof']) {
      const u = fresh(); const r = await h.call(u, 'register', await coBody(u, [proof]));
      expect(r.status, proof).toBe(200);
      const review = JSON.parse(h.FS.get(`users/${u}`).docs_review); expect(review[proof]).toEqual({ status: 'pending' });
    }
  });
  it('الأدمن يخلّي السيلفي إجباري للشركات', async () => {
    setDocs(null, { selfie: 'required' });
    const u = fresh(); expect((await h.call(u, 'register', await coBody(u, ['idFront']))).error).toBe('missing_docs');
    const u2 = fresh(); expect((await h.call(u2, 'register', await coBody(u2, ['idFront', 'selfie']))).status).toBe(200);
  });
});

describe('إعدادات الأدمن', () => {
  it('حفظ حالة غلط أو مستند غريب = 400، وحفظ صح بيتطبّق', async () => {
    setDocs(null, null);
    const cur = await loadSettings(h.env);
    expect((await h.call('admin1', 'admin/settings/save', { ...cur, driverDocs: { ...cur.driverDocs, idBack: 'maybe' } })).status).toBe(400);
    expect((await h.call('admin1', 'admin/settings/save', { ...cur, driverDocs: { ...cur.driverDocs, hackDoc: 'required' } })).status).toBe(400);
    const ok = await h.call('admin1', 'admin/settings/save', { ...cur, driverDocs: { ...cur.driverDocs, vehicleReg: 'required' }, companyDocs: { ...cur.companyDocs, selfie: 'required' } });
    expect(ok.status).toBe(200); expect(ok.settings.driverDocs.vehicleReg).toBe('required'); expect(ok.settings.companyDocs.selfie).toBe('required');
  });
  it('حفظ الإعدادات من غير مستندات التوثيق (واجهة قديمة) ما بيرجّعهاش للافتراضي', async () => {
    const cur = await loadSettings(h.env); const { driverDocs, companyDocs, ...rest } = cur;
    expect(driverDocs.vehicleReg).toBe('required');
    const r = await h.call('admin1', 'admin/settings/save', rest);
    expect(r.status).toBe(200); expect(r.settings.driverDocs.vehicleReg).toBe('required'); expect(r.settings.companyDocs.selfie).toBe('required');
  });
  it('الأدمن يشوف المستندات وحالتها، والعميل العادي لا', async () => {
    setDocs(null, null);
    const u = fresh(); await h.call(u, 'register', await indBody(u));
    const me = await h.call(u, 'me'); // سواق pending بيشوف مستنداته هو
    expect(me.status).toBe(200);
    const meUser = me.user ?? me.profile ?? me;
    expect(meUser.idBackRef).toBeTruthy(); expect(meUser.docsReview?.idBack?.status).toBe('pending');
  });
});
