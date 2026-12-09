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

// ---------- مراجعة الأدمن (نفس قاعدة السيرفر في functions/_lib/docs.js؛ السيرفر هو اللي بيفرض والواجهة بتعرض بس) ----------
/** مفتاح المستند ← حقل المرجع في بيانات المستخدم (userOut) */
export const REVIEW_REF = { idFront: 'idRef', idBack: 'idBackRef', license: 'licenseRef', vehiclePhoto: 'vehiclePhotoRef', vehicleReg: 'vehicleRegRef', selfie: 'selfieRef', commercialReg: 'commercialRegRef', taxCard: 'taxCardRef', otherProof: 'otherProofRef' };
export const REVIEW_LABEL = { idFront: 'auth.idFront', idBack: 'auth.idBack', license: 'auth.license', vehiclePhoto: 'auth.vehiclePhoto', vehicleReg: 'auth.vehicleReg', selfie: 'auth.selfieId', commercialReg: 'auth.officialDoc', taxCard: 'auth.taxCard', otherProof: 'auth.otherProof' };
const PROOF = ['idFront', 'commercialReg', 'taxCard', 'otherProof'];
const IND_KEYS = ['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg', 'selfie'];
const CO_KEYS = ['idFront', 'commercialReg', 'taxCard', 'otherProof', 'selfie', 'vehicleReg', 'vehiclePhoto', 'license'];

/** إعدادات الأدمن (state.settings) ← الشكل الداخلي {driver, company} بعد التنضيف */
const cfgOf = (settings) => normCfg({ driver: settings?.driverDocs, company: settings?.companyDocs });
/** حالة المستند (required|optional|off) لنوع الحساب، أو null لو مش مسموح لنوع الحساب ده */
export function reviewState(settings, isCompany, key) {
  const c = cfgOf(settings);
  if (isCompany) return PROOF.includes(key) ? c.company.proof : key === 'license' ? 'optional' : ['selfie', 'vehicleReg', 'vehiclePhoto'].includes(key) ? c.company[key] : null;
  return IND_KEYS.includes(key) ? c.driver[key] : null;
}
const entry = (u, k) => (u?.docsReview && typeof u.docsReview === 'object' ? u.docsReview[k] : null) || null;
const okDoc = (u, k) => !!u?.[REVIEW_REF[k]] && (!entry(u, k) || entry(u, k).status === 'approved');
const whyDoc = (u, k) => (!u?.[REVIEW_REF[k]] ? (entry(u, k)?.status === 'requested' ? 'requested' : 'missing') : entry(u, k)?.status || 'pending');

/** الناقص قبل التفعيل: [{doc, why}] — فاضية = جاهز. نفس منطق missingForActivation في السيرفر. */
export function docsGate(u, settings) {
  const company = u?.accountType === 'company', out = [], c = cfgOf(settings);
  if (company) {
    if (c.company.proof === 'required' && !PROOF.some((k) => okDoc(u, k))) out.push({ doc: 'proof', why: whyDoc(u, PROOF.find((k) => u?.[REVIEW_REF[k]]) || 'idFront') });
    for (const k of ['selfie', 'vehicleReg', 'vehiclePhoto']) if (c.company[k] === 'required' && !okDoc(u, k)) out.push({ doc: k, why: whyDoc(u, k) });
  } else for (const k of IND_KEYS) if (c.driver[k] === 'required' && !okDoc(u, k)) out.push({ doc: k, why: whyDoc(u, k) });
  return out;
}

/**
 * صفوف لوحة المراجعة: المستند اللي ليه صورة، أو مطلوب وناقص، أو الأدمن طلبه.
 * status: approved | pending | rejected | requested | missing | unreviewed (سواق قديم من غير سجل مراجعة).
 * actions: أزرار متاحة (approve | reject | request).
 */
export function docRows(u, settings) {
  const company = u?.accountType === 'company', rows = [];
  for (const key of company ? CO_KEYS : IND_KEYS) {
    const state = reviewState(settings, company, key), ref = u?.[REVIEW_REF[key]] || null, e = entry(u, key);
    if (!ref && !(state === 'required' && !(company && PROOF.includes(key))) && e?.status !== 'requested') continue;
    const status = !ref ? (e?.status === 'requested' ? 'requested' : 'missing') : e?.status || 'unreviewed';
    const actions = ref ? ['approve', 'reject'].filter((a) => !(a === 'approve' && status === 'approved') && !(a === 'reject' && status === 'rejected')) : status === 'requested' || state === 'off' || state === null ? [] : ['request'];
    rows.push({ key, label: REVIEW_LABEL[key], ref, state, status, reason: e?.reason || '', actions });
  }
  // شركة: «الإثبات» مطلوب ومفيش ولا مستند إثبات اتحدد → صف تنبيه واحد بدل صف لكل نوع
  if (company && reviewState(settings, true, 'idFront') === 'required' && !PROOF.some((k) => u?.[REVIEW_REF[k]]) && !rows.some((r) => PROOF.includes(r.key))) rows.unshift({ key: 'proof', label: 'admin.docs.proof', ref: null, state: 'required', status: 'missing', reason: '', actions: [], requestKey: 'idFront' });
  return rows;
}

// ---------- شاشة السواق المعلّق: حالة كل مستند + رفع بديل ----------
/** نوع الملف عند الرفع (uploadImage / files/upload) لكل مستند */
export const DOC_KIND = { idFront: 'id', idBack: 'idBack', license: 'license', vehiclePhoto: 'vehiclePhoto', vehicleReg: 'vehicle', selfie: 'selfie', commercialReg: 'company', taxCard: 'company', otherProof: 'company' };
/**
 * الصفوف اللي السواق يشوفها: نفس صفوف الأدمن (مطلوب/مرفوض/مطلوب منه/ناقص) + canUpload.
 * الرفع متاح للناقص والمرفوض والمطلوب فقط (المقبول وقيد المراجعة مايتبدلوش: السيرفر بيرفض 409).
 */
export function driverDocRows(u, settings) {
  return docRows(u, settings).map((r) => {
    const key = r.requestKey || r.key;
    return { ...r, uploadKey: key, kind: DOC_KIND[key], canUpload: !r.ref ? r.state !== 'off' : r.status === 'rejected' };
  });
}
