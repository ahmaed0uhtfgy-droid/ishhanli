// exporter اشحنلي: بيقرا عدّادات المراقبة اللي التطبيق بيسجّلها أصلاً في Firestore (metrics/{اليوم}) ويعرضها بصيغة Prometheus،
// وبيحوّل أخطاء التطبيق (collection errors) لسطور JSON لـ Alloy → Loki.
// - من غير أي dependency (Node 22 فقط). الوصول لـ Firestore بحساب خدمة بصلاحية قراءة فقط (roles/datastore.viewer).
// - بيحمي حصة Firestore المجانية: القراءة كل REFRESH_SECONDS (افتراضي 300 = ~288 قراءة/يوم للعدّادات)، و/metrics بيرد من الكاش (Prometheus ممكن يسحب كل 15 ثانية من غير تكلفة).
// - بيسمع على الشبكة الداخلية بس (compose مابينشرش البورت خارجها).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';

export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

/** Firestore REST value → قيمة JS (بنقرا الأرقام والنصوص بس) */
export const decodeValue = (v) => {
  if (!v) return null;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  return null;
};
export const decodeDoc = (doc) => Object.fromEntries(Object.entries(doc?.fields || {}).map(([k, v]) => [k, decodeValue(v)]));

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** state → نص Prometheus (exposition format). دالة نقية عشان تتختبر. */
export function renderMetrics(st) {
  const m = st.metrics || {}, out = [];
  const g = (name, help, value, type = 'gauge', labels = '') => { out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, `${name}${labels} ${value}`); };
  g('ishhanli_firestore_reads_today', 'عدد قراءات Firestore اللي التطبيق سجّلها النهارده (تقدير من عدّاد التطبيق)', num(m.reads));
  g('ishhanli_firestore_writes_today', 'عدد كتابات Firestore اللي التطبيق سجّلها النهارده (تقدير)', num(m.writes));
  g('ishhanli_app_errors_today', 'عدد أخطاء التطبيق (سيرفر + واجهة) النهارده', num(m.errors));
  out.push('# HELP ishhanli_denied_requests_today طلبات اترفضت النهارده حسب الكود', '# TYPE ishhanli_denied_requests_today gauge');
  for (const c of ['401', '403', '429']) out.push(`ishhanli_denied_requests_today{code="${c}"} ${num(m['d' + c])}`);
  g('ishhanli_firestore_read_quota', 'الحصة اليومية المجانية للقراءات (من الإعدادات)', num(st.readQuota));
  g('ishhanli_firestore_write_quota', 'الحصة اليومية المجانية للكتابات (من الإعدادات)', num(st.writeQuota));
  g('ishhanli_metrics_updated_timestamp_seconds', 'آخر وقت التطبيق كتب فيه عدّادات اليوم', Math.floor(num(m.updated_at) / 1000));
  g('ishhanli_metrics_day_info', 'اليوم (UTC) اللي العدّادات بتخصه', 1, 'gauge', `{day="${esc(st.day || '')}"}`);
  g('ishhanli_exporter_scrape_success', '1 لو آخر قراءة من Firestore نجحت', st.ok ? 1 : 0);
  g('ishhanli_exporter_last_success_timestamp_seconds', 'وقت آخر قراءة ناجحة', Math.floor(num(st.lastSuccessAt) / 1000));
  g('ishhanli_exporter_errors_total', 'عدد مرات فشل القراءة من Firestore', num(st.failures), 'counter');
  g('ishhanli_exporter_firestore_reads_total', 'عدد قراءات Firestore اللي الـexporter نفسه استهلكها (بتتحسب من الحصة)', num(st.ownReads), 'counter');
  g('ishhanli_exporter_error_lines_total', 'عدد أسطر أخطاء التطبيق اللي اتبعتت للوجات', num(st.errorLines), 'counter');
  return out.join('\n') + '\n';
}

export function createExporter(env = process.env, fetchImpl = fetch) {
  const readJson = (v, file) => { if (v) return JSON.parse(v); if (file) return JSON.parse(fs.readFileSync(file, 'utf8')); return null; };
  const sa = readJson(env.FIREBASE_SERVICE_ACCOUNT, env.FIREBASE_SERVICE_ACCOUNT_FILE);
  const project = env.FIREBASE_PROJECT_ID || sa?.project_id;
  const base = env.FIRESTORE_BASE_URL || 'https://firestore.googleapis.com';
  const tokenUrl = env.TOKEN_URL || sa?.token_uri || 'https://oauth2.googleapis.com/token';
  const st = { metrics: null, day: dayKey(), ok: false, lastSuccessAt: 0, failures: 0, ownReads: 0, errorLines: 0,
    readQuota: Number(env.FIRESTORE_READ_QUOTA) || 50000, writeQuota: Number(env.FIRESTORE_WRITE_QUOTA) || 20000 };
  let cursor = Number(env.ERRORS_SINCE_MS) || Date.now() - 10 * 60e3; // أخطاء أحدث من ده بس (بنبدأ من 10 دقايق فاتت)
  let cached = null;

  async function accessToken() {
    if (cached && cached.exp > Date.now() + 60e3) return cached.token;
    if (!sa?.private_key || !sa?.client_email) throw new Error('missing_service_account');
    const now = Math.floor(Date.now() / 1000), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: tokenUrl, iat: now, exp: now + 3600 })}`;
    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
    const r = await fetchImpl(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }) });
    if (!r.ok) throw new Error(`token_http_${r.status}`);
    const j = await r.json(); cached = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    return cached.token;
  }
  const authed = async (url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' } });
  const docs = `${base}/v1/projects/${project}/databases/(default)/documents`;

  /** يقرا metrics/{النهارده}: مستند واحد (قراءة واحدة). لو لسه مفيش مستند (يوم من غير نشاط) = أصفار. */
  async function refreshMetrics() {
    const day = dayKey(); st.day = day; st.ownReads += 1;
    const r = await authed(`${docs}/metrics/${day}`);
    if (r.status === 404) { st.metrics = { updated_at: 0 }; return; }
    if (!r.ok) throw new Error(`firestore_http_${r.status}`);
    st.metrics = decodeDoc(await r.json());
  }

  /** أخطاء التطبيق الجديدة (at > cursor) → سطور JSON. القراءات = عدد الأخطاء الجديدة (+0 لو مفيش: runQuery بيحاسب قراءة واحدة على الأقل). */
  async function pullErrors(write) {
    const body = { structuredQuery: { from: [{ collectionId: 'errors' }], where: { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN', value: { integerValue: String(cursor) } } }, orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }], limit: 200 } };
    const r = await authed(`${docs}:runQuery`, { method: 'POST', body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`errors_http_${r.status}`);
    const rows = (await r.json()).filter((x) => x.document);
    st.ownReads += Math.max(1, rows.length);
    for (const x of rows) {
      const e = decodeDoc(x.document), at = Number(e.at) || Date.now();
      cursor = Math.max(cursor, at);
      write(JSON.stringify({ ts: new Date(at).toISOString(), level: 'error', source: e.source || 'server', route: e.route || '', status: e.status || 500, message: e.message || '', stack: e.stack || '', url: e.url || '', uid: e.uid || '' }));
      st.errorLines += 1;
    }
  }

  async function tick(write = () => {}) {
    try { await refreshMetrics(); st.ok = true; st.lastSuccessAt = Date.now(); }
    catch (e) { st.ok = false; st.failures += 1; console.error('refresh_failed', e.message); }
    try { await pullErrors(write); } catch (e) { st.failures += 1; console.error('errors_pull_failed', e.message); }
  }
  return { st, tick, render: () => renderMetrics(st) };
}

export function serve(ex, { host = '0.0.0.0', port = 9120 } = {}) {
  const srv = http.createServer((req, res) => {
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (req.url === '/metrics') { res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' }).end(ex.render()); return; }
    if (req.url === '/healthz') { res.writeHead(ex.st.lastSuccessAt ? 200 : 503, { 'Content-Type': 'text/plain' }).end(ex.st.lastSuccessAt ? 'ok\n' : 'starting\n'); return; }
    res.writeHead(404).end();
  });
  return new Promise((ok) => srv.listen(port, host, () => ok(srv)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = process.env, every = Math.max(60, Number(env.REFRESH_SECONDS) || 300) * 1000;
  const logFile = env.ERRORS_LOG_FILE || '/logs/app-errors.jsonl';
  const ex = createExporter(env), write = (line) => fs.appendFileSync(logFile, line + '\n');
  const loop = async () => { await ex.tick(write); };
  await serve(ex, { host: env.LISTEN_ADDR || '0.0.0.0', port: Number(env.PORT) || 9120 });
  await loop(); const t = setInterval(loop, every);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { clearInterval(t); process.exit(0); });
  console.log(`exporter up: refresh every ${every / 1000}s, errors log -> ${logFile}`);
}
