// عميل Firestore عبر REST (بدون SDK) يشتغل على Cloudflare Workers. الدخول بحساب خدمة (FIREBASE_SERVICE_ACCOUNT).
// قواعد التصميم:
//  - كل مستند بنخزنه بنفس أسماء الأعمدة القديمة (snake_case) عشان باقي الكود يفضل زي ما هو.
//  - التزامن: كل كتابة متعددة بتتنفذ في commit واحد ذرّي (كلها أو ولا واحدة) مع شروط على updateTime (= "حراسة النسخة").
//  - بنتجنّب الفهارس المركّبة (composite) تماماً: استعلام إما مساواة فقط أو ترتيب/نطاق على حقل واحد فقط.
import { HttpError } from './core.js';
import { googleToken } from './gauth.js';

const SCOPE = 'https://www.googleapis.com/auth/datastore';
const HOST = 'https://firestore.googleapis.com/v1';
const dbName = (env) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)`;
const docsUrl = (env) => `${HOST}/${dbName(env)}/documents`;
export const docName = (env, path) => `${dbName(env)}/documents/${path}`;
const urlPath = (path) => path.split('/').map(encodeURIComponent).join('/');

// ---------- عدّاد الاستخدام (تقدير الكوتا) ----------
// بيتجمّع جوه الـ isolate (مشترك بين الطلبات) وبيتفضّى كتابةً في metrics/{day} عن طريق _lib/metrics.js.
// تقديري: مستند قراءة = 1، استعلام = عدد المستندات الراجعة، تجميع = 1، commit = عدد الكتابات.
let stat = { reads: 0, writes: 0 };
const bump = (k, n = 1) => { stat[k] += n; };
/** يرجّع العدّاد المتجمّع ويصفّره (بيتنادى من مهام الخلفية بعد رد الطلب). */
export const takeStats = () => { const s = stat; stat = { reads: 0, writes: 0 }; return s; };

// ---------- ترميز القيم ----------
const encV = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('bad_number'); return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; }
  if (typeof v === 'string') return { stringValue: v };
  throw new Error('unsupported_value_type'); // الكائنات والمصفوفات بتتخزن كـ JSON نصي
};
const decV = (v) => {
  if (!v) return null;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
};
const fieldsOf = (obj) => { const f = {}; for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && !k.startsWith('_')) f[k] = encV(v); return f; };
const rowOf = (doc) => { const r = {}; for (const [k, v] of Object.entries(doc.fields || {})) r[k] = decV(v); r._id = String(doc.name).split('/').pop(); r._ut = doc.updateTime; return r; };

// ---------- أخطاء ----------
const CONFLICT = new Set(['ABORTED', 'ALREADY_EXISTS', 'FAILED_PRECONDITION', 'NOT_FOUND']);
async function failure(res, what) {
  const j = await res.json().catch(() => ({}));
  const status = Array.isArray(j) ? j[0]?.error?.status : j?.error?.status;
  if (CONFLICT.has(status)) {
    const e = new HttpError(409, 'conflict'); e.fsStatus = status;
    const msg = String((Array.isArray(j) ? j[0]?.error?.message : j?.error?.message) || '');
    // أخطاء القراءة/التجميع (مش الكتابة): نحتفظ بحالة ونص خطأ Firestore (فيه رابط إنشاء الفهرس لو ناقص) بدل ما يضيع ورا «conflict»
    if (what !== 'commit') { e.detail = `${status} [${what}] ${msg}`.slice(0, 700); console.error('firestore_read_conflict', what, e.detail); }
    return e;
  }
  console.error('firestore_error', what, res.status, status, JSON.stringify(j).slice(0, 300));
  if (status === 'RESOURCE_EXHAUSTED' || res.status === 429) { const e = new HttpError(503, 'quota_exceeded'); e.retryAfter = 120; return e; } // الحصة/الحدّ خلص: 503 + Retry-After (الواجهة بتهدّي الاستطلاع وتعرض رسالة واضحة)
  return new HttpError(500, 'db_error');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (a, b) => a + Math.floor(Math.random() * (b - a));
const TRANSIENT = new Set([500, 502, 503, 504]);
async function call(env, method, url, body, what) {
  const token = await googleToken(env, SCOPE);
  // القراءات (idempotent) بتتعاد مرة لو الشبكة وقعت أو Firestore رجّع 5xx عابر. الكتابة (commit) ما بتتعادش هنا: ممكن تكون اتنفّذت.
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(what === 'commit' ? 20000 : 12000) }); } // مهلة: بدونها طلب Firestore المعلّق بيفضل مستني للأبد
    catch (e) { if (what !== 'commit' && attempt < 1) { await sleep(jitter(80, 250)); continue; } throw e; }
    if (!res.ok) { if (what !== 'commit' && attempt < 1 && TRANSIENT.has(res.status)) { await sleep(jitter(80, 250)); continue; } throw await failure(res, what); }
    return res.json();
  }
}

// ---------- قراءة ----------
/** مستند واحد (مسار مثل users/abc أو orders/ID/messages/ID2). بيرجّع صف أو null. */
export async function get(env, path) {
  const token = await googleToken(env, SCOPE);
  let res;
  for (let attempt = 0; ; attempt++) {
    try { res = await fetch(`${docsUrl(env)}/${urlPath(path)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000) }); }
    catch (e) { if (attempt < 1) { await sleep(jitter(80, 250)); continue; } throw e; }
    if (!res.ok && res.status !== 404 && attempt < 1 && TRANSIENT.has(res.status)) { await sleep(jitter(80, 250)); continue; }
    break;
  }
  bump('reads');
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res, 'get');
  return rowOf(await res.json());
}
/** عدة مستندات في طلب واحد (أرخص في الـ subrequests). بيرجّع مصفوفة بنفس الترتيب (null للي مش موجود). */
export async function getMany(env, col, ids, fields = null) { // fields = مصفوفة حقول للقراءة فقط (توفير حجم النقل؛ مثلاً من غير الصور)
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return ids.map(() => null);
  bump('reads', uniq.length);
  const found = new Map();
  for (let i = 0; i < uniq.length; i += 100) {
    const chunk = uniq.slice(i, i + 100);
    const out = await call(env, 'POST', `${docsUrl(env)}:batchGet`, { documents: chunk.map((id) => docName(env, `${col}/${id}`)), ...(fields ? { mask: { fieldPaths: fields } } : {}) }, 'batchGet');
    for (const e of out) if (e.found) { const r = rowOf(e.found); found.set(r._id, r); }
  }
  return ids.map((id) => found.get(id) || null);
}

const OPS = { '>': 'GREATER_THAN', '>=': 'GREATER_THAN_OR_EQUAL', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL' };
function structured(col, { eq = {}, inn = {}, range = [], order = null, limit = null, cursor = null, select = null } = {}) {
  const parts = col.split('/'), collectionId = parts.pop(), parent = parts.join('/');
  const filters = [
    ...Object.entries(eq).map(([f, v]) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: encV(v) } })),
    ...Object.entries(inn).map(([f, vs]) => ({ fieldFilter: { field: { fieldPath: f }, op: 'IN', value: { arrayValue: { values: vs.map(encV) } } } })),
    ...range.map(([f, op, v]) => ({ fieldFilter: { field: { fieldPath: f }, op: OPS[op], value: encV(v) } })),
  ];
  const q = { from: [{ collectionId }] };
  if (filters.length === 1) q.where = filters[0]; else if (filters.length > 1) q.where = { compositeFilter: { op: 'AND', filters } };
  if (order) q.orderBy = [{ field: { fieldPath: order[0] }, direction: order[1] === 'desc' ? 'DESCENDING' : 'ASCENDING' }];
  if (select) q.select = { fields: select.map((f) => ({ fieldPath: f })) }; // نقرا حقول معيّنة بس (من غير ما نسحب data الصور)
  if (cursor) q.startAt = { values: [{ referenceValue: cursor }], before: false }; // بعد مستند (بالترتيب الافتراضي = بالمعرّف): للترقيم من غير فهرس
  if (limit) q.limit = limit;
  return { parent, q };
}
/**
 * استعلام. eq: مساواة (ممكن أكتر من حقل). inn: { حقل: [قيم] } (حتى 30 قيمة، بيتقسم تلقائياً).
 * order: ['حقل','desc'|'asc'] — لو معاه مساواة على حقل تاني بيرفضه (ده بيحتاج فهرس مركّب). range: [[حقل, '>', قيمة]].
 */
export async function query(env, col, opts = {}) {
  const inn = opts.inn || {}, keys = Object.keys(inn);
  if (keys.length > 1) throw new Error('one_in_only');
  if (keys.length === 1 && inn[keys[0]].length > 30) { // IN محدود بـ 30 قيمة
    const vals = inn[keys[0]], out = [];
    for (let i = 0; i < vals.length; i += 30) out.push(...await query(env, col, { ...opts, inn: { [keys[0]]: vals.slice(i, i + 30) } }));
    return out;
  }
  if (keys.length === 1 && !inn[keys[0]].length) return [];
  if (opts.after && opts.order) throw new Error('after_with_order'); // المؤشر بالمعرّف بس (ترتيب افتراضي)
  const { parent, q } = structured(col, { ...opts, cursor: opts.after ? docName(env, `${col}/${opts.after}`) : null });
  const url = `${docsUrl(env)}${parent ? '/' + urlPath(parent) : ''}:runQuery`;
  const out = await call(env, 'POST', url, { structuredQuery: q }, 'runQuery');
  const rows = out.filter((e) => e.document).map((e) => rowOf(e.document));
  bump('reads', rows.length);
  return rows;
}
/**
 * كل الصفوف المطابقة (مع مساواة/IN بس) على صفحات، بحد أقصى max صف. query بحد limit من غير ترتيب بيرجّع عينة بالمعرّف (مش الأحدث) فالقيود اللي بتعدّ بتغلط بعد limit مستند؛ ده بيكمّل لحد ما الصفحة ما تتملاش.
 * الصفحة التانية بتتقرا بس لو الأولى امتلت، فالتكلفة العادية = قراءة واحدة زي الأول. بيرجّع { rows, truncated }.
 */
export async function queryAll(env, col, opts = {}, { page = 100, max = 1000 } = {}) {
  const rows = []; let after = null;
  for (;;) {
    const got = await query(env, col, { ...opts, limit: page, ...(after ? { after } : {}) });
    rows.push(...got);
    if (got.length < page) return { rows, truncated: false };
    if (rows.length >= max) return { rows, truncated: true };
    after = got[got.length - 1]._id;
  }
}
/** تجميع (count / sum) بدون قراءة كل المستندات. aggs: { alias: ['count'] | ['sum','حقل'] } */
export async function aggregate(env, col, filt = {}, aggs = { n: ['count'] }) {
  const { parent, q } = structured(col, filt);
  const aggregations = Object.entries(aggs).map(([alias, [kind, field]]) => (kind === 'count' ? { alias, count: {} } : { alias, sum: { field: { fieldPath: field } } }));
  const url = `${docsUrl(env)}${parent ? '/' + urlPath(parent) : ''}:runAggregationQuery`;
  const out = await call(env, 'POST', url, { structuredAggregationQuery: { structuredQuery: q, aggregations } }, 'aggregate');
  bump('reads');
  const f = out[0]?.result?.aggregateFields || {}, res = {};
  for (const alias of Object.keys(aggs)) res[alias] = Number(f[alias]?.integerValue ?? f[alias]?.doubleValue ?? 0);
  return res;
}
export async function count(env, col, filt = {}) { return (await aggregate(env, col, filt)).n; }

// ---------- كتابة (كل run = commit ذرّي) ----------
/** create: لازم المستند يكون مش موجود (وإلا conflict). ده اللي بيمنع التكرار (UNIQUE). */
export const create = (path, data) => ({ k: 'update', path, data, mask: null, pre: { exists: false } });
/** set: استبدال كامل. ut = شرط إن المستند ما اتغيّرش من وقت ما قريته. */
export const set = (path, data, ut) => ({ k: 'update', path, data, mask: null, pre: ut ? { updateTime: ut } : null });
/** patch: تعديل الحقول المذكورة بس (وبينشئ المستند لو مش موجود، إلا لو ut/exists اتحدد). */
export const patch = (path, data, ut) => ({ k: 'update', path, data, mask: Object.keys(data).filter((k) => data[k] !== undefined), pre: ut ? { updateTime: ut } : null });
/** inc: زيادة أرقام ذرّياً (بتنشئ المستند لو مش موجود) + اختيارياً تعديل حقول. */
export const inc = (path, incs, data = {}, ut) => ({ k: 'update', path, data, mask: Object.keys(data).filter((k) => data[k] !== undefined), incs, pre: ut ? { updateTime: ut } : null });
export const del = (path) => ({ k: 'delete', path });
/** guard: شرط إن مستند ما اتغيّرش (من غير تعديله) — لو اتغيّر الـ commit كله بيفشل. */
export const guard = (row, path) => ({ k: 'update', path, data: {}, mask: [], pre: { updateTime: row._ut } });

const toWrite = (env, w) => {
  if (w.k === 'delete') return { delete: docName(env, w.path) };
  const out = { update: { name: docName(env, w.path), fields: fieldsOf(w.data) } };
  if (w.mask) out.updateMask = { fieldPaths: w.mask };
  if (w.incs) out.updateTransforms = Object.entries(w.incs).map(([fieldPath, n]) => ({ fieldPath, increment: encV(n) }));
  if (w.pre) out.currentDocument = w.pre;
  return out;
};
// ختم التغيير: لكل مجموعة بيانات "بتتحدّث" بنزوّد عدّاد في مستند meta/stamp ضمن نفس الـ commit.
// الواجهة بتسأل `sync` (قراءة واحدة) وما بتجيبش القوائم الكبيرة غير لما العدّاد يتغيّر — ده بيوفّر معظم قراءات Firestore (الكوتا المجانية).
// الربط بالمسار بيتم تلقائياً هنا، فمفيش كتابة جديدة ممكن تنسى تزوّد العدّاد.
const STAMP_OF = { orders: 'orders', offers: 'orders', users: 'users', wallets: 'wallet', withdrawals: 'withdrawals', refunds: 'refunds', disputes: 'disputes', reports: 'reports', sos_events: 'reports', blacklist: 'blacklist', audit: 'audit', dc_pay: 'dc', fines: 'dc' };
export const STAMP_KINDS = [...new Set(Object.values(STAMP_OF))];
export const STAMP_PATH = 'meta/stamp';
const stampsOf = (list) => {
  const kinds = new Set();
  for (const w of list) {
    if (w.k !== 'delete' && w.mask && w.mask.length === 0 && !w.incs) continue; // guard: مجرد شرط من غير تعديل
    const kind = STAMP_OF[w.path.split('/')[0]];
    if (kind) kinds.add(kind);
  }
  return kinds;
};

// كاش قراءة مستند الـstamp داخل الـisolate (افتراضي STAMP_TTL_MS=4000): مئات طلبات `sync` بتتحوّل لقراءة Firestore واحدة كل بضع ثواني.
// بيتصفّر فوراً لما نفس الـisolate يكتب (run)، فإجراءات المستخدم نفسه ظاهرة في لحظتها؛ وفي باقي الـisolates التأخير ≤ STAMP_TTL_MS (أقل بكتير من فاصل الـpolling).
const stampMemo = new Map(); // project -> { at, v, p }
let stampGen = 0;
export async function stampGet(env) {
  const ttl = Number(env.STAMP_TTL_MS ?? 4000), key = env.FIREBASE_PROJECT_ID || '';
  if (!(ttl > 0)) return get(env, STAMP_PATH);
  const m = stampMemo.get(key);
  if (m?.p) return m.p; // نفس الطلب شغّال دلوقتي: بنشاركه
  if (m && Date.now() - m.at < ttl) return m.v;
  const gen = stampGen;
  const p = get(env, STAMP_PATH).then((v) => { if (gen === stampGen) stampMemo.set(key, { at: Date.now(), v, p: null }); else stampMemo.delete(key); return v; }, (e) => { stampMemo.delete(key); throw e; });
  stampMemo.set(key, { at: m?.at || 0, v: m?.v ?? null, p });
  return p;
}

/** دمج زيادات (inc) متطابقة المسار من غير شروط ولا بيانات في كتابة واحدة (مثلاً cf_total + dc_gross على نفس مستند السواق): commit بكتابة واحدة لكل مستند أضمن من كتابتين على نفس المستند، والنتيجة نفسها لأن الزيادات تبادلية. */
export function mergeIncs(list) {
  const seen = new Map(), out = [];
  for (const w of list) {
    if (w.k === 'update' && w.incs && !w.pre && w.mask?.length === 0) {
      const prev = seen.get(w.path);
      if (prev) { for (const [k, n] of Object.entries(w.incs)) prev.incs[k] = (prev.incs[k] || 0) + n; continue; }
      const c = { ...w, incs: { ...w.incs } };
      seen.set(w.path, c); out.push(c); continue;
    }
    out.push(w);
  }
  return out;
}

/** ينفّذ مجموعة كتابات كمعاملة واحدة. أي شرط فاشل => HttpError(409,'conflict') ومفيش أي حاجة اتكتبت. */
export async function run(env, writes) {
  const list = mergeIncs(writes.flat().filter(Boolean));
  if (!list.length) return;
  const kinds = stampsOf(list);
  if (kinds.size) list.push(inc(STAMP_PATH, Object.fromEntries([...kinds].map((k) => [k, 1])), { k: 'stamp', updated_at: Date.now() }));
  if (list.length > 400) throw new HttpError(500, 'too_many_writes');
  const payload = { writes: list.map((w) => toWrite(env, w)) };
  for (let attempt = 0; ; attempt++) {
    try { await call(env, 'POST', `${docsUrl(env)}:commit`, payload, 'commit'); break; }
    catch (e) { // ABORTED = تزاحم على مستند ساخن (مثلاً عدّاد stamp) والـcommit ما اتنفّذش أبداً، فإعادته آمنة. باقي الأخطاء (precondition/already exists) دلالتها حقيقية فبتطلع للمستدعي.
      if (e?.fsStatus === 'ABORTED' && attempt < 3) { await sleep(jitter(40 * (attempt + 1), 140 * (attempt + 1))); continue; }
      throw e;
    }
  }
  bump('writes', list.length);
  if (kinds.size) { stampGen++; stampMemo.clear(); } // الكتابة دي غيّرت الـstamp: الكاش القديم يتشال فوراً
}
