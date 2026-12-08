// مستندات توثيق السواق في فورم التسجيل: منطق صافي (من غير DOM) عشان يتختبر. الإعدادات جاية من /api/about (الأدمن بيحددها).
export const DOC_DEFAULTS = {
  driver: { idFront: 'required', idBack: 'required', license: 'required', vehiclePhoto: 'required', vehicleReg: 'optional', selfie: 'optional' },
  company: { proof: 'required', selfie: 'optional', vehicleReg: 'optional', vehiclePhoto: 'optional' },
};
const STATES = ['required', 'optional', 'off'];
// key = اسم المستند عند السيرفر | file = اسم خانة الرفع | label = مفتاح الترجمة | kind = نوع الملف عند الرفع | body = حقل الجسم
const IND = [
  { key: 'idFront', file: 'idFile', label: 'auth.idFront', kind: 'id', body: 'idRef' },
  { key: 'idBack', file: 'idBackFile', label: 'auth.idBack', kind: 'idBack', body: 'idBackRef' },
  { key: 'license', file: 'licenseFile', label: 'auth.license', kind: 'license', body: 'licenseRef' },
  { key: 'vehiclePhoto', file: 'vehiclePhotoFile', label: 'auth.vehiclePhoto', kind: 'vehiclePhoto', body: 'vehiclePhotoRef' },
  { key: 'vehicleReg', file: 'vehicleRegFile', label: 'auth.vehicleReg', kind: 'vehicle', body: 'vehicleRegRef' },
  { key: 'selfie', file: 'selfieFile', label: 'auth.selfieId', kind: 'selfie', body: 'selfieRef' }, // السيلفي مع البطاقة: نوع خاص بالمالك والأدمن (مش «vehiclePhoto» المشترك) ومش بيتفحص (فحص المستندات بيرفض صور الوش)
];
const CO = [
  { key: 'idFront', file: 'idFile', label: 'auth.idPhoto', kind: 'id', body: 'idRef', group: 'proof' },
  { key: 'commercialReg', file: 'commercialRegFile', label: 'auth.officialDoc', kind: 'company', body: 'commercialRegRef', group: 'proof' },
  { key: 'otherProof', file: 'otherProofFile', label: 'auth.otherProof', kind: 'company', body: 'otherProofRef', group: 'proof' },
  { key: 'selfie', file: 'selfieFile', label: 'auth.selfieId', kind: 'selfie', body: 'selfieRef' },
  { key: 'vehicleReg', file: 'vehicleRegFile', label: 'auth.vehicleReg', kind: 'vehicle', body: 'vehicleRegRef' },
  { key: 'vehiclePhoto', file: 'vehiclePhotoFile', label: 'auth.vehiclePhoto', kind: 'vehiclePhoto', body: 'vehiclePhotoRef' },
  { key: 'license', file: 'licenseFile', label: 'auth.license', kind: 'license', body: 'licenseRef', fixed: 'optional' },
];
/** إعدادات جاية من السيرفر: أي قيمة ناقصة أو غلط بترجع للافتراضي (الواجهة ما تتكسرش لو الرد غريب) */
export function normCfg(cfg) {
  const out = { driver: { ...DOC_DEFAULTS.driver }, company: { ...DOC_DEFAULTS.company } };
  for (const who of ['driver', 'company']) for (const k of Object.keys(out[who])) if (STATES.includes(cfg?.[who]?.[k])) out[who][k] = cfg[who][k];
  return out;
}
/** المستندات اللي هتتعرض (المقفولة بتتشال) مع حالة كل واحد */
export function docSpecs(cfg, isCompany) {
  const c = normCfg(cfg), s = isCompany ? c.company : c.driver;
  return (isCompany ? CO : IND).map((d) => ({ ...d, state: d.fixed || (d.group ? s[d.group] : s[d.key]) })).filter((d) => d.state !== 'off');
}
/** أسماء المستندات المطلوبة الناقصة. «proof» = ولا واحد من مستندات الإثبات اتحدد. has(file) = هل خانة الرفع فيها ملف؟ */
export function missingDocs(specs, has) {
  const miss = [];
  const grp = specs.filter((d) => d.group === 'proof');
  if (grp.length && grp[0].state === 'required' && !grp.some((d) => has(d.file))) miss.push('proof');
  for (const d of specs) if (!d.group && d.state === 'required' && !has(d.file)) miss.push(d.key);
  return miss;
}
