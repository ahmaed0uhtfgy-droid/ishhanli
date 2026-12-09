// لوحة مراجعة المستندات (منطق صافي) + تطابق قاعدة الواجهة مع قاعدة السيرفر (missingForActivation)
import { describe, it, expect } from 'vitest';
import { docRows, docsGate, reviewState, REVIEW_REF } from '../../public/js/docs-ui.js';
import { missingForActivation, REF_FIELD } from '../../functions/_lib/docs.js';

const U = (o = {}) => ({ accountType: 'individual', idRef: 'fs:a', idBackRef: 'fs:b', licenseRef: 'fs:c', vehiclePhotoRef: 'fs:d', docsReview: null, ...o });
const keys = (rows) => rows.map((r) => `${r.key}:${r.status}`);

describe('docRows', () => {
  it('سواق جديد: كل المرفوع قيد المراجعة بأزرار قبول/رفض', () => {
    const rows = docRows(U({ docsReview: { idFront: { status: 'pending' }, idBack: { status: 'pending' }, license: { status: 'pending' }, vehiclePhoto: { status: 'pending' } } }), {});
    expect(keys(rows)).toEqual(['idFront:pending', 'idBack:pending', 'license:pending', 'vehiclePhoto:pending']);
    expect(rows[0].actions).toEqual(['approve', 'reject']);
  });
  it('المقبول من غير زرار قبول، والمرفوض من غير زرار رفض ومعاه السبب', () => {
    const rows = docRows(U({ docsReview: { idFront: { status: 'approved' }, idBack: { status: 'rejected', reason: 'مش واضحة' } } }), {});
    expect(rows[0].actions).toEqual(['reject']); expect(rows[1].actions).toEqual(['approve']); expect(rows[1].reason).toBe('مش واضحة');
  });
  it('مطلوب وناقص = صف «ناقص» بزرار «اطلب»؛ بعد الطلب = «مطلوب من السواق» من غير أزرار', () => {
    let r = docRows(U({ vehiclePhotoRef: null }), {}).find((x) => x.key === 'vehiclePhoto');
    expect(r).toMatchObject({ status: 'missing', state: 'required', actions: ['request'] });
    r = docRows(U({ vehiclePhotoRef: null, docsReview: { vehiclePhoto: { status: 'requested' } } }), {}).find((x) => x.key === 'vehiclePhoto');
    expect(r).toMatchObject({ status: 'requested', actions: [] });
  });
  it('الاختياري الناقص ما بيظهرش، والمقفول ما بيتطلبش', () => {
    const rows = docRows(U(), { driverDocs: { vehicleReg: 'optional', selfie: 'off' } });
    expect(rows.some((r) => ['vehicleReg', 'selfie'].includes(r.key))).toBe(false);
  });
  it('سواق قديم من غير سجل مراجعة = «من غير مراجعة» وفيه أزرار القبول والرفض', () => {
    const r = docRows(U(), {})[0]; expect(r.status).toBe('unreviewed'); expect(r.actions).toEqual(['approve', 'reject']);
  });
  it('شركة من غير أي إثبات: صف «إثبات» واحد ناقص بزرار طلب بطاقة', () => {
    const rows = docRows({ accountType: 'company', docsReview: null }, {});
    expect(rows[0]).toMatchObject({ key: 'proof', status: 'missing', requestKey: 'idFront' }); expect(rows.length).toBe(1);
  });
  it('شركة: السيلفي مش مطلوب افتراضياً فما يظهرش ناقص', () => { expect(docRows({ accountType: 'company', idRef: 'fs:a' }, {}).some((r) => r.key === 'selfie')).toBe(false); });
  it('مدخلات غريبة ما بتكسرش', () => { expect(() => { docRows(null, null); docRows({}, undefined); docsGate(undefined, {}); docRows({ docsReview: 'x' }, { driverDocs: 5 }); }).not.toThrow(); });
});

describe('تطابق الواجهة مع السيرفر (docsGate = missingForActivation)', () => {
  const ST = ['required', 'optional', 'off'], RV = [undefined, 'pending', 'approved', 'rejected', 'requested'];
  let seed = 20261209; const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; }; const pick = (a) => a[rnd(a.length)];
  it('عدد 3000 حالة عشوائية (مقاس): نفس الناقص ونفس السبب ونفس الترتيب', () => {
    let n = 0, withMissing = 0;
    for (; n < 3000; n++) {
      const company = rnd(2) === 1;
      const settings = { driverDocs: Object.fromEntries(['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg', 'selfie'].map((k) => [k, pick(ST)])), companyDocs: Object.fromEntries(['proof', 'selfie', 'vehicleReg', 'vehiclePhoto'].map((k) => [k, pick(ST)])) };
      const u = { accountType: company ? 'company' : 'individual', docsReview: null }, row = { account_type: u.accountType }, review = {};
      for (const k of Object.keys(REVIEW_REF)) {
        if (rnd(3) > 0) { u[REVIEW_REF[k]] = 'fs:x' + k; row[REF_FIELD[k]] = 'fs:x' + k; }
        const st = pick(RV); if (st) review[k] = { status: st };
      }
      const hasReview = rnd(4) > 0; u.docsReview = hasReview ? review : null;
      const server = missingForActivation(row, settings, hasReview ? review : null), client = docsGate(u, settings);
      expect(client, JSON.stringify({ settings, u })).toEqual(server); if (server.length) withMissing++;
    }
    expect(n).toBe(3000); expect(withMissing).toBeGreaterThan(300); // الحالات اللي فيها ناقص مش نادرة (القياس مش على حالات فاضية)
  });
  it('reviewState: مستند مش مسموح لنوع الحساب = null', () => { expect(reviewState({}, false, 'commercialReg')).toBeNull(); expect(reviewState({}, true, 'idBack')).toBeNull(); expect(reviewState({}, true, 'license')).toBe('optional'); });
});

import { driverDocRows, DOC_KIND } from '../../public/js/docs-ui.js';
describe('driverDocRows (شاشة السواق المعلّق)', () => {
  const U2 = (o) => ({ accountType: 'individual', idRef: 'fs:a', idBackRef: 'fs:b', licenseRef: 'fs:c', vehiclePhotoRef: 'fs:d', ...o });
  it('الرفع متاح للمرفوض والناقص بس؛ قيد المراجعة والمقبول لأ', () => {
    const rows = driverDocRows(U2({ vehiclePhotoRef: null, docsReview: { idFront: { status: 'rejected', reason: 'x' }, idBack: { status: 'approved' }, license: { status: 'pending' } } }), {});
    const by = Object.fromEntries(rows.map((r) => [r.key, r.canUpload]));
    expect(by).toEqual({ idFront: true, idBack: false, license: false, vehiclePhoto: true });
  });
  it('نوع الملف صح لكل مستند (بيتبعت لـuploadImage)', () => {
    const rows = driverDocRows(U2({ vehiclePhotoRef: null, docsReview: { idFront: { status: 'rejected', reason: 'x' } } }), {});
    expect(rows.find((r) => r.key === 'idFront').kind).toBe('id'); expect(rows.find((r) => r.key === 'vehiclePhoto').kind).toBe('vehiclePhoto');
    expect(DOC_KIND.commercialReg).toBe('company'); expect(DOC_KIND.vehicleReg).toBe('vehicle');
  });
  it('شركة من غير إثبات: صف «إثبات» بيرفع بطاقة (idFront)', () => {
    const r = driverDocRows({ accountType: 'company' }, {})[0]; expect(r).toMatchObject({ key: 'proof', canUpload: true, uploadKey: 'idFront', kind: 'id' });
  });
  it('مستند مطلوب من الأدمن (requested) متاح رفعه', () => {
    const r = driverDocRows(U2({ vehiclePhotoRef: null, docsReview: { vehiclePhoto: { status: 'requested' } } }), {}).find((x) => x.key === 'vehiclePhoto'); expect(r.canUpload).toBe(true);
  });
});
