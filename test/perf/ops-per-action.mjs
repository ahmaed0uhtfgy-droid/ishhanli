// يقيس تكلفة Firestore (قراءات / كتابات / كتابات على مستند stamp) لكل إجراء متكرر — على Firestore وهمي: العدد دقيق، مفيش تأخير شبكة ولا حدود حقيقية.
// التشغيل: node --no-warnings test/perf/ops-per-action.mjs
import { boot } from '../helpers/harness.mjs';
const h = await boot({ STAMP_TTL_MS: '4000', SETTINGS_TTL_MS: '15000', API_RATE_DISABLED: process.env.RL_ON ? '0' : '1' }); // RL_ON=1: الحد المركزي شغّال زي الإنتاج (بيكتب rl مع كل استدعاء غير مستثنى)
h.FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: true, jobsRadiusKm: 20, autoApproveCustomers: true }) });
h.user('c1', { role: 'customer', phone: '01011111111' }); h.user('d1', { role: 'driver', phone: '01022222222' });
const inner = globalThis.fetch; let ops = { reads: 0, commits: 0, writes: 0, stampWrites: 0, rt: 0 };
const reset = () => { ops = { reads: 0, commits: 0, writes: 0, stampWrites: 0, rt: 0 }; };
globalThis.fetch = async (url, init) => {
  const u = String(url), res = await inner(url, init);
  if (u.startsWith('https://firestore.googleapis.com/')) {
    ops.rt++; // عدد رحلات الشبكة لـFirestore (حد أقصى لو كلها تتابعية)
    if (u.includes(':commit')) { const b = JSON.parse(init.body); ops.commits++; ops.writes += b.writes.length; ops.stampWrites += b.writes.filter((w) => String(w.update?.name || '').endsWith('/meta/stamp')).length; }
    else if (u.includes(':runAggregationQuery')) ops.reads++;
    else if (u.includes(':runQuery')) { const j = await res.clone().json().catch(() => []); ops.reads += Math.max(1, (Array.isArray(j) ? j : []).filter((x) => x.document).length); }
    else if (u.includes(':batchGet')) { const j = await res.clone().json().catch(() => []); ops.reads += (Array.isArray(j) ? j : []).length; }
    else ops.reads++;
  }
  return res;
};
const NEAR = { lat: 30.04, lng: 31.23 };
const rows = [];
const m = async (label, who, route, body = {}, warm = 1) => { for (let i = 0; i < warm; i++) await h.call(who, route, body); reset(); const r = await h.call(who, route, body); rows.push([label, r.status, ops.reads, ops.commits, ops.stampWrites, ops.rt]); return r; };
await m('sync (مستخدم)', 'c1', 'sync');
await m('me', 'c1', 'me');
await m('inbox/count', 'c1', 'inbox/count');
await m('orders/list عميل (من غير etag)', 'c1', 'orders/list', {});
await m('driver/presence (متاح + موقع)', 'd1', 'driver/presence', { online: true, ...NEAR });
await m('orders/list سواق available', 'd1', 'orders/list', { scope: 'available', loc: NEAR });

const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'وسط البلد' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'الجيزة' };
h.user('d1', { role: 'driver', phone: '01022222222', vehicle_type: 'pickup', vehicles: [{ type: 'pickup', plate: '123' }], status: 'active' });
await m('driver/presence (متاح + موقع)', 'd1', 'driver/presence', { online: true, ...NEAR }, 0);
const photo = (await h.call('c1', 'files/upload', { kind: 'cargo', data: JPEG })).ref;
const cr = await m('orders/create', 'c1', 'orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', scheduledAt: new Date(Date.now() + 3600e3).toISOString(), photos: [photo] }, 0);
const oid = cr.orderId || cr.id || cr.order?.id; console.log('create ->', JSON.stringify(cr).slice(0, 160));
if (oid) {
  await m('orders/accept (سواق)', 'd1', 'orders/accept', { orderId: oid, agree: true, loc: NEAR }, 0);
  await m('orders/get (متابعة)', 'c1', 'orders/get', { orderId: oid });
  await m('chat/list', 'c1', 'chat/list', { orderId: oid });
  await m('orders/status heading_pickup', 'd1', 'orders/status', { orderId: oid, next: 'heading_pickup' }, 0);
  await m('orders/location (ping كل 15ث)', 'd1', 'orders/location', { orderId: oid, lat: 30.04, lng: 31.23, acc: 10 }, 0);
  await m('orders/status picked_up', 'd1', 'orders/status', { orderId: oid, next: 'picked_up', photoRef: (await h.call('d1', 'files/upload', { kind: 'handover', data: JPEG })).ref, loc: CAIRO }, 0);
  await m('orders/status in_transit', 'd1', 'orders/status', { orderId: oid, next: 'in_transit' }, 0);
  await m('orders/status delivered', 'd1', 'orders/status', { orderId: oid, next: 'delivered', photoRef: (await h.call('d1', 'files/upload', { kind: 'handover', data: JPEG })).ref, loc: GIZA }, 0);
}
console.log('\nالإجراء | status | قراءات | commits | كتابات على meta/stamp | رحلات شبكة لـFirestore');
for (const r of rows) console.log(r.join(' | '));
globalThis.fetch = inner; h.restore();
