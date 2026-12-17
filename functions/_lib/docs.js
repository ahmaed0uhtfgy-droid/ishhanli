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

// ---------- مراجعة المستندات (الأدمن) وإعادة الرفع (السواق) ----------
export const DOC_LABELS = { idFront: ['وش البطاقة', 'ID front'], idBack: ['ضهر البطاقة', 'ID back'], license: ['الرخصة', 'License'], vehiclePhoto: ['صورة السيارة', 'Vehicle photo'], vehicleReg: ['استمارة السيارة', 'Vehicle registration'], selfie: ['السيلفي', 'Selfie'], commercialReg: ['السجل التجاري', 'Commercial register'], taxCard: ['البطاقة الضريبية', 'Tax card'], otherProof: ['إثبات آخر', 'Other proof'] };
export const ALL_DOC_KEYS = Object.keys(BODY_FIELD);

/** حالة المستند (required|optional|off) لنوع الحساب، أو null لو المستند مش مسموح لنوع الحساب ده أصلاً */
export function docState(settings, accountType, doc) {
  if (accountType === 'company') {
    const st = normDocs(settings?.companyDocs, DEFAULT_COMPANY_DOCS, CO_DOCS);
    if (PROOF_KEYS.includes(doc)) return st.proof;
    if (doc === 'license') return 'optional';
    return ['selfie', 'vehicleReg', 'vehiclePhoto'].includes(doc) ? st[doc] : null;
  }
  const st = normDocs(settings?.driverDocs, DEFAULT_DRIVER_DOCS, IND_DOCS);
  return IND_DOCS.includes(doc) ? st[doc] : null;
}

/** المستند سليم للتفعيل؟ لو ليه سجل مراجعة لازم يكون approved؛ لو ملوش سجل (سواق قديم) يكفي إن المرجع موجود. من غير مرجع = ناقص دايماً. */
function docOk(row, review, k) {
  if (!row?.[REF_FIELD[k]]) return false;
  const e = review?.[k];
  return !e || e.status === 'approved';
}
function docWhy(row, review, k) { return !row?.[REF_FIELD[k]] ? (review?.[k]?.status === 'requested' ? 'requested' : 'missing') : (review?.[k]?.status || 'pending'); }

/**
 * هل رفض/طلب المستند ده يوقف سواق متفعّل ولسه ما اتراجعش؟ المطلوب (required) بس. للشركة: «الإثبات» يوقف لو مفيش إثبات تاني مرفوع وغير مرفوض.
 */
export function blocksActive(row, settings, review, doc) {
  const company = row?.account_type === 'company';
  if (docState(settings, company ? 'company' : 'individual', doc) !== 'required') return false;
  if (company && PROOF_KEYS.includes(doc)) return !PROOF_KEYS.some((k) => row[REF_FIELD[k]] && !['rejected', 'requested'].includes(review?.[k]?.status));
  return true;
}

/**
 * المطلوب اللي لسه ناقص قبل تفعيل حساب سواق: [{doc, why}] (why = missing | pending | rejected | requested). فاضية = جاهز.
 * row = مستند المستخدم الخام، review = docs_review بعد parse (أو null).
 */
export function missingForActivation(row, settings, review) {
  const company = row?.account_type === 'company';
  const out = [];
  if (company) {
    const st = normDocs(settings?.companyDocs, DEFAULT_COMPANY_DOCS, CO_DOCS);
    if (st.proof === 'required' && !PROOF_KEYS.some((k) => docOk(row, review, k))) {
      const k = PROOF_KEYS.find((x) => row?.[REF_FIELD[x]]) || 'idFront';
      out.push({ doc: 'proof', why: docWhy(row, review, k) });
    }
    for (const k of ['selfie', 'vehicleReg', 'vehiclePhoto']) if (st[k] === 'required' && !docOk(row, review, k)) out.push({ doc: k, why: docWhy(row, review, k) });
  } else {
    const st = normDocs(settings?.driverDocs, DEFAULT_DRIVER_DOCS, IND_DOCS);
    for (const k of IND_DOCS) if (st[k] === 'required' && !docOk(row, review, k)) out.push({ doc: k, why: docWhy(row, review, k) });
  }
  return out;
}

/** نوع الصورة في files/upload ← المستندات اللي بتتخزن بيه */
const UPLOAD_KIND_DOCS = { id: ['idFront'], idBack: ['idBack'], license: ['license'], vehicle: ['vehicleReg'], vehiclePhoto: ['vehiclePhoto'], selfie: ['selfie'] };
/**
 * رفع صورة مستند السواق (فرد) بعد التسجيل مقفول: المستند اتقدّم (قيد المراجعة أو مقبول) فمفيش تغيير.
 * بيتفتح بس لو المستند مرفوض أو مطلوب من الأدمن أو لسه ما اترفعش. الشركة مستثناة (بترفع بنفس الأنواع صور سواقينها في fleet/add،
 * ومستنداتها هي محمية في driver/doc-upload).
 */
export function uploadClosed(row, kind) {
  const docs = UPLOAD_KIND_DOCS[kind];
  if (!row || row.role !== 'driver' || row.account_type === 'company' || !docs) return false;
  let review = null; try { review = JSON.parse(row.docs_review || 'null'); } catch { /* تالف */ }
  return docs.every((k) => row[REF_FIELD[k]] && !['rejected', 'requested'].includes(review?.[k]?.status));
}
