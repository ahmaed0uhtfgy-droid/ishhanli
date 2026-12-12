// اختبار exporter المراقبة (monitoring/exporter/exporter.mjs) على Firestore وهمي + endpoint توكن وهمي (من غير أي شبكة خارجية).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import { createExporter, renderMetrics, decodeDoc, dayKey, serve } from '../../monitoring/exporter/exporter.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'viewer@x.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), project_id: 'proj-test' });
const I = (n) => ({ integerValue: String(n) }), S = (s) => ({ stringValue: s });

let srv, base, state;
const reset = () => { state = { tokenCalls: 0, jwtOk: false, authSeen: [], metricsDoc: { reads: I(1200), writes: I(300), errors: I(4), d401: I(7), d429: I(2), updated_at: I(1_700_000_000_000) }, errors: [], failMetrics: false, queryBodies: [] }; };
beforeAll(async () => {
  srv = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks).toString();
    if (req.url === '/token') {
      state.tokenCalls++; const jwt = new URLSearchParams(body).get('assertion') || '', [h, p, s] = jwt.split('.');
      state.jwtOk = crypto.createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url')) && JSON.parse(Buffer.from(p, 'base64url').toString()).scope.endsWith('/datastore');
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }));
    }
    state.authSeen.push(req.headers.authorization);
    if (req.url.includes(`/documents/metrics/${dayKey()}`)) {
      if (state.failMetrics) return res.writeHead(503).end('{}');
      if (!state.metricsDoc) return res.writeHead(404).end('{}');
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ fields: state.metricsDoc }));
    }
    if (req.url.endsWith('/documents:runQuery')) {
      const q = JSON.parse(body); state.queryBodies.push(q);
      const since = Number(q.structuredQuery.where.fieldFilter.value.integerValue);
      const rows = state.errors.filter((e) => Number(e.at.integerValue) > since).map((fields) => ({ document: { fields } }));
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(rows.length ? rows : [{ readTime: 'x' }]));
    }
    res.writeHead(404).end();
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${srv.address().port}`;
});
afterAll(() => new Promise((ok) => srv.close(ok)));
const mk = (extra = {}) => createExporter({ FIREBASE_SERVICE_ACCOUNT: SA, FIRESTORE_BASE_URL: base, TOKEN_URL: `${base}/token`, ERRORS_SINCE_MS: '1000', ...extra });

describe('exporter المراقبة', () => {
  it('decodeDoc بيفك أنواع Firestore', () => { expect(decodeDoc({ fields: { a: I(5), b: S('x'), c: { doubleValue: 1.5 }, d: { nullValue: null } } })).toEqual({ a: 5, b: 'x', c: 1.5, d: null }); });

  it('بيقرا عدّادات النهارده ويطلّعها بصيغة Prometheus صح (ومعاها الحصة)', async () => {
    reset(); const ex = mk({ FIRESTORE_READ_QUOTA: '50000' }); await ex.tick();
    const t = ex.render();
    expect(t).toContain('ishhanli_firestore_reads_today 1200\n'); expect(t).toContain('ishhanli_firestore_writes_today 300\n');
    expect(t).toContain('ishhanli_app_errors_today 4\n'); expect(t).toContain('ishhanli_denied_requests_today{code="401"} 7\n');
    expect(t).toContain('ishhanli_denied_requests_today{code="403"} 0\n'); expect(t).toContain('ishhanli_denied_requests_today{code="429"} 2\n');
    expect(t).toContain('ishhanli_firestore_read_quota 50000\n'); expect(t).toContain('ishhanli_firestore_write_quota 20000\n');
    expect(t).toContain('ishhanli_metrics_updated_timestamp_seconds 1700000000\n'); expect(t).toContain('ishhanli_exporter_scrape_success 1\n');
    expect(t).toContain(`ishhanli_metrics_day_info{day="${dayKey()}"} 1`);
    // كل سطر قيمة: اسم ورقم (أو labels) — صيغة سليمة
    for (const l of t.trim().split('\n').filter((x) => !x.startsWith('#'))) expect(l).toMatch(/^[a-z_]+(\{[^}]*\})? -?\d+(\.\d+)?$/);
  });

  it('حساب الخدمة: JWT متوقّع بمفتاحه والـscope datastore، والتوكن بيتخزّن (طلب توكن واحد لعدة قراءات)', async () => {
    reset(); const ex = mk(); await ex.tick(); await ex.tick();
    expect(state.jwtOk).toBe(true); expect(state.tokenCalls).toBe(1); expect(state.authSeen.every((a) => a === 'Bearer tok-1')).toBe(true);
  });

  it('يوم من غير نشاط (مفيش مستند) = أصفار مش فشل', async () => {
    reset(); state.metricsDoc = null; const ex = mk(); await ex.tick();
    expect(ex.st.ok).toBe(true); expect(ex.render()).toContain('ishhanli_firestore_reads_today 0\n');
  });

  it('فشل Firestore: scrape_success=0 والفشل بيتعد وآخر قيم ناجحة تفضل', async () => {
    reset(); const ex = mk(); await ex.tick(); state.failMetrics = true; await ex.tick();
    const t = ex.render(); expect(t).toContain('ishhanli_exporter_scrape_success 0\n'); expect(t).toContain('ishhanli_firestore_reads_today 1200\n'); expect(ex.st.failures).toBe(1);
  });

  it('أخطاء التطبيق: سطور JSON مرة واحدة بس (cursor)، ومفيش تكرار في الدورة التانية', async () => {
    reset(); state.errors = [{ at: I(2000), source: S('server'), route: S('orders/create'), status: I(500), message: S('boom'), stack: S('at x'), url: S('/api/orders/create'), uid: S('u1') }, { at: I(3000), source: S('client'), route: S(''), status: I(0), message: S('ui'), stack: S(''), url: S('/'), uid: S('') }];
    const lines = []; const ex = mk(); await ex.tick((l) => lines.push(l));
    expect(lines.length).toBe(2); expect(JSON.parse(lines[0])).toMatchObject({ level: 'error', route: 'orders/create', status: 500, message: 'boom', ts: new Date(2000).toISOString() });
    await ex.tick((l) => lines.push(l)); expect(lines.length).toBe(2);
    state.errors.push({ at: I(4000), source: S('server'), route: S('x'), status: I(500), message: S('later'), stack: S(''), url: S(''), uid: S('') });
    await ex.tick((l) => lines.push(l)); expect(lines.length).toBe(3); expect(JSON.parse(lines[2]).message).toBe('later');
    expect(state.queryBodies.at(-1).structuredQuery.where.fieldFilter.value.integerValue).toBe('3000'); // cursor اتقدّم
    expect(ex.st.errorLines).toBe(3);
  });

  it('بيحسب قراءاته هو (عشان تتخصم من الحصة)', async () => {
    reset(); const ex = mk(); await ex.tick(); // 1 للعدّاد + 1 للأخطاء (مفيش أخطاء = قراءة واحدة)
    expect(ex.st.ownReads).toBe(2); expect(ex.render()).toContain('ishhanli_exporter_firestore_reads_total 2\n');
  });

  it('HTTP: /metrics و/healthz بس، وأي حاجة تانية 404 وغير GET 405', async () => {
    reset(); const ex = mk(); const s = await serve(ex, { host: '127.0.0.1', port: 0 }); const u = `http://127.0.0.1:${s.address().port}`;
    expect((await fetch(`${u}/healthz`)).status).toBe(503); await ex.tick();
    expect((await fetch(`${u}/healthz`)).status).toBe(200);
    const m = await fetch(`${u}/metrics`); expect(m.status).toBe(200); expect(m.headers.get('content-type')).toContain('text/plain'); expect(await m.text()).toContain('ishhanli_app_errors_today 4');
    expect((await fetch(`${u}/admin`)).status).toBe(404); expect((await fetch(`${u}/metrics`, { method: 'POST' })).status).toBe(405);
    await new Promise((ok) => s.close(ok));
  });

  it('renderMetrics مايتكسرش على state فاضي', () => { expect(() => renderMetrics({})).not.toThrow(); expect(renderMetrics({})).toContain('ishhanli_exporter_scrape_success 0'); });
});
