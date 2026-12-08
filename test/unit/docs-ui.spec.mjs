// منطق مستندات التوثيق في فورم التسجيل (من غير DOM)
import { describe, it, expect } from 'vitest';
import { docSpecs, missingDocs, normCfg, DOC_DEFAULTS } from '../../public/js/docs-ui.js';

const keys = (cfg, co) => docSpecs(cfg, co).map((d) => `${d.key}:${d.state}`);
describe('docSpecs', () => {
  it('الافتراضي للسواق الفرد: 4 مطلوبين + استمارة وسيلفي اختياريين', () => {
    expect(keys(undefined, false)).toEqual(['idFront:required', 'idBack:required', 'license:required', 'vehiclePhoto:required', 'vehicleReg:optional', 'selfie:optional']);
  });
  it('الافتراضي للشركة: إثبات (3 اختيارات) مطلوب + باقي اختياري + الرخصة اختيارية دايماً', () => {
    expect(keys(undefined, true)).toEqual(['idFront:required', 'commercialReg:required', 'otherProof:required', 'selfie:optional', 'vehicleReg:optional', 'vehiclePhoto:optional', 'license:optional']);
  });
  it('المقفول بيتشال، والمطلوب/الاختياري بيتغيّر بإعداد الأدمن', () => {
    const cfg = { driver: { idBack: 'off', selfie: 'required', vehicleReg: 'required' }, company: { proof: 'optional', selfie: 'off' } };
    expect(keys(cfg, false)).toEqual(['idFront:required', 'license:required', 'vehiclePhoto:required', 'vehicleReg:required', 'selfie:required']);
    expect(keys(cfg, true).includes('selfie:off')).toBe(false); expect(keys(cfg, true)[0]).toBe('idFront:optional');
  });
  it('إعدادات غريبة أو ناقصة بترجع للافتراضي', () => {
    expect(normCfg({ driver: { idBack: 'maybe', license: 5 }, company: null })).toEqual(DOC_DEFAULTS);
    expect(normCfg(null)).toEqual(DOC_DEFAULTS);
  });
});
describe('missingDocs', () => {
  const have = (...files) => (f) => files.includes(f);
  it('سواق فرد: كل المطلوب أو يتحدد الناقص', () => {
    const s = docSpecs(undefined, false);
    expect(missingDocs(s, have('idFile', 'idBackFile', 'licenseFile', 'vehiclePhotoFile'))).toEqual([]);
    expect(missingDocs(s, have('idFile', 'licenseFile', 'vehiclePhotoFile'))).toEqual(['idBack']);
    expect(missingDocs(s, have())).toEqual(['idFront', 'idBack', 'license', 'vehiclePhoto']);
  });
  it('شركة: أي إثبات واحد يكفي، ولو ولا واحد = proof ناقص', () => {
    const s = docSpecs(undefined, true);
    expect(missingDocs(s, have('otherProofFile'))).toEqual([]); expect(missingDocs(s, have('idFile'))).toEqual([]);
    expect(missingDocs(s, have('selfieFile', 'vehicleRegFile'))).toEqual(['proof']);
  });
  it('إثبات الشركة اختياري: مفيش حاجة ناقصة', () => {
    expect(missingDocs(docSpecs({ company: { proof: 'optional' } }, true), have())).toEqual([]);
  });
});
