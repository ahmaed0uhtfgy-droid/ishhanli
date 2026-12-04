// زمن orders/accept مع تأخير شبكة وهمي لكل رحلة Firestore (LAT_MS، افتراضي 100) — بيقارن تعديلات تقليل الرحلات.
// Firestore وهمي: الأرقام بتعكس عدد/ترتيب الرحلات مش سرعة الإنتاج. التشغيل: LAT_MS=100 N=12 node --no-warnings test/perf/accept-latency.mjs
import { boot } from '../helpers/harness.mjs';
const LAT = Number(process.env.LAT_MS || 100), N = Number(process.env.N || 12);
const h = await boot({ STAMP_TTL_MS: '4000', SETTINGS_TTL_MS: '15000' });
h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: true, jobsRadiusKm: 20, autoApproveCustomers: true }) });
const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'a' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'b' };
h.user('c1', { role: 'customer', phone: '01011111111' });
for (let i = 0; i < N; i++) h.user('d' + i, { role: 'driver', phone: '0102222' + String(1000 + i), vehicle_type: 'pickup', status: 'active' });
const inner = globalThis.fetch; let lat = 0, calls = 0;
globalThis.fetch = async (u, i) => { if (String(u).startsWith('https://firestore.googleapis.com/')) { calls++; if (lat) await new Promise((r) => setTimeout(r, lat)); } return inner(u, i); };
const times = [], rts = [];
for (let i = 0; i < N; i++) {
  const photo = (await h.call('c1', 'files/upload', { kind: 'cargo', data: JPEG })).ref;
  const cr = await h.call('c1', 'orders/create', { pickup: { lat: 30.0444 + i * 0.01, lng: 31.2357, address: 'a' + i }, dropoff: { lat: 30.0131, lng: 31.2089 + i * 0.01, address: 'b' + i }, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', scheduledAt: new Date(Date.now() + 3600e3).toISOString(), photos: [photo], key: 'k'.repeat(10) + String(i).padStart(10, '0') });
  if (!cr.id) { console.log('create failed', i, JSON.stringify(cr)); process.exit(1); }
  lat = LAT; calls = 0; const t0 = performance.now();
  const r = await h.call('d' + i, 'orders/accept', { orderId: cr.id, agree: true, loc: { lat: 30.04, lng: 31.23 } });
  times.push(performance.now() - t0); rts.push(calls); lat = 0;
  if (r.status !== 200) { console.log('accept failed', JSON.stringify(r)); process.exit(1); }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, sd = (a) => Math.sqrt(a.reduce((s, x) => s + (x - mean(a)) ** 2, 0) / (a.length - 1));
const ci = (a) => 2.201 * sd(a) / Math.sqrt(a.length); // t(0.975, df=11)
console.log(`LAT=${LAT}ms n=${N} accept: ${mean(times).toFixed(0)} ± ${ci(times).toFixed(0)} ms (CI95) | رحلات Firestore: ${mean(rts).toFixed(1)}`);
globalThis.fetch = inner; h.restore();
