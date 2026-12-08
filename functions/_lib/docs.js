// مستندات توثيق السواق: الأدمن يحدد لكل مستند (مطلوب / اختياري / مقفول). الفحص هنا في السيرفر، والواجهة بس بتعرض اللي الأدمن حدده.
import { HttpError } from './core.js';

export const DOC_STATES = ['required', 'optional', 'off'];
export const IND_DOCS = ['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg', 'selfie']; // سواق فرد
export const CO_DOCS = ['proof', 'selfie', 'vehicleReg', 'vehiclePhoto']; // شركة شحن: proof = بطاقة أو أي إثبات (واحد على الأقل يكفي)
export const DEFAULT_DRIVER_DOCS = { idFront: 'required', idBack: 'required', license: 'required', vehiclePhoto: 'required', vehicleReg: 'optional', selfie: 'optional' };
export const DEFAULT_COMPANY_DOCS = { proof: 'required', selfie: 'optional', vehicleReg: 'optional', vehiclePhoto: 'optional' };

// اسم المستند ← حقل الجسم المبعوت من الواجهة ← عمود مستند المستخدم
export const BODY_FIELD = { idFront: 'idRef', idBack: 'idBackRef', license: 'licenseRef', vehiclePhoto: 'vehiclePhotoRef', vehicleReg: 'vehicleRegRef', selfie: 'selfieRef', commercialReg: 'commercialRegRef', taxCard: 'taxCardRef', otherProof: 'otherProofRef' };
export const REF_FIELD = { idFront: 'id_ref', idBack: 'id_back_ref', license: 'license_ref', vehiclePhoto: 'vehicle_photo_ref', vehicleReg: 'vehicle_reg_ref', selfie: 'selfie_ref', commercialReg: 'commercial_reg_ref', taxCard: 'tax_card_ref', otherProof: 'other_proof_ref' };
const PROOF_KEYS = ['idFront', 'commercialReg', 'taxCard', 'otherProof']; // أي واحد منهم بيحقق شرط «إثبات» للشركة

/** من الإعدادات المخزّنة: حالة غلط أو ناقصة بترجع للافتراضي (عشان إعدادات قديمة ما تكسرش التسجيل) */
export function normDocs(input, defaults, keys) {
  const out = {};
  for (const k of keys) out[k] = DOC_STATES.includes(input?.[k]) ? input[k] : defaults[k];
  return out;
}
/** من الأدمن: أي مفتاح غريب أو حالة غلط = رفض (bad بترمي الخطأ). المفتاح الناقص بياخد الافتراضي */
export function cleanDocsInput(input, defaults, keys, bad) {
  if (input === undefined || input === null) return { ...defaults };
  if (typeof input !== 'object' || Array.isArray(input)) throw bad();
  for (const [k, v] of Object.entries(input)) if (!keys.includes(k) || !DOC_STATES.includes(v)) throw bad();
  return normDocs(input, defaults, keys);
}

/**
 * يجمع مستندات التسجيل حسب الإعدادات. fileRef = دالة التحقق من صيغة المرجع (بترمي bad_file).
 * بترجّع { refs: {اسمالمستند: مرجع}, review: {اسمالمستند: {status:'pending'}} } أو بترمي 400 missing_docs لو ناقص مطلوب.
 */
export function collectDocs(body, settings, accountType, fileRef) {
  const company = accountType === 'company';
  const states = company ? normDocs(settings?.companyDocs, DEFAULT_COMPANY_DOCS, CO_DOCS) : normDocs(settings?.driverDocs, DEFAULT_DRIVER_DOCS, IND_DOCS);
  const refs = {}, missing = [];
  const take = (key) => { const v = body?.[BODY_FIELD[key]]; if (v === undefined || v === null || v === '') return false; refs[key] = fileRef(v); return true; };
  if (company) {
    if (states.proof !== 'off') { let any = false; for (const k of PROOF_KEYS) any = take(k) || any; if (!any && states.proof === 'required') missing.push('proof'); }
    for (const k of ['selfie', 'vehicleReg', 'vehiclePhoto']) { if (states[k] === 'off') continue; if (!take(k) && states[k] === 'required') missing.push(k); }
    take('license'); // رخصة شركة/سواق: اختيارية دايماً
  } else {
    for (const k of IND_DOCS) { if (states[k] === 'off') continue; if (!take(k) && states[k] === 'required') missing.push(k); }
  }
  if (missing.length) throw new HttpError(400, 'missing_docs');
  const review = {}; for (const k of Object.keys(refs)) review[k] = { status: 'pending' };
  return { refs, review };
}
