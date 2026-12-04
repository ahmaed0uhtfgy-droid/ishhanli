// اختبار باقة العميل: عدّاد الطلبات (الملغي بيتشال)، التوقف عند الحد، السداد بإثبات تحويل، تأكيد/رفض الأدمن، تصفير العدّاد، والقفل لما الباقة مقفولة.
import assert from 'node:assert/strict';
import { boot } from './helpers/harness.mjs';

const h = await boot({ API_RATE_DISABLED: '1', SETTINGS_TTL_MS: '0', STAMP_TTL_MS: '0' });
const { FS } = h; let pass = 0;
const ok = async (label, p) => { const r = await p; assert.equal(r.status, 200, `${label}: ${JSON.stringify(r)}`); pass++; console.log('✓', label); return r; };
const bad = async (label, p, status, code) => { const r = await p; assert.equal(r.status, status, `${label}: ${JSON.stringify(r)}`); if (code) assert.equal(r.error, code, `${label}: ${JSON.stringify(r)}`); pass++; console.log('✓', label); return r; };
const check = (label, v) => { assert.ok(v, label); pass++; console.log('✓', label); };
const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const SET = (p) => FS.put('settings/pricing', { v: JSON.stringify({ dcEnabled: true, autoApproveCustomers: true, cpEnabled: true, cpOrders: 2, cpFee: 50, ...p }) });
const U = (id) => FS.get(`users/${id}`);
h.user('cust1', { role: 'customer', phone: '01011111111' }); h.user('cust2', { role: 'customer', phone: '01033333333' }); h.user('admin1', { role: 'admin' });
let n = 0;
const mk = async (who = 'cust1') => { const i = n++; const photo = (await h.call(who, 'files/upload', { kind: 'cargo', data: JPEG })).ref; return h.call(who, 'orders/create', { pickup: { lat: 30.0444 + i * 0.01, lng: 31.2357, address: 'a' + i }, dropoff: { lat: 30.0131, lng: 31.2089 + i * 0.01, address: 'b' + i }, category: 'goods', size: 'small', weightKg: 100, description: 'كراتين أدوات منزلية 4 قطع', scheduledAt: new Date(Date.now() + 3600e3).toISOString(), photos: [photo] }); };
const pay = async (who, ref) => h.call(who, 'cp/pay', { method: 'wallet', proofRef: (await h.call(who, 'files/upload', { kind: 'payment', data: JPEG })).ref, reference: ref });

SET({});
const o1 = await ok('طلب 1', mk()); const o2 = await ok('طلب 2', mk());
check('العدّاد 2', U('cust1').cp_orders === 2);
await bad('الحد وصل: مايعملش طلب تالت', mk(), 403, 'cp_blocked');
await ok('العميل يلغي طلب 1', h.call('cust1', 'orders/cancel', { orderId: o1.id }));
check('الإلغاء رجّع العدّاد لـ1', U('cust1').cp_orders === 1);
await ok('بعد الإلغاء يقدر يعمل طلب', mk());
check('العدّاد 2 تاني', U('cust1').cp_orders === 2);
await h.call('cust1', 'orders/cancel', { orderId: o1.id }); // إلغاء تاني للطلب نفسه (مرفوض): مايخصمش من العدّاد مرتين
check('العدّاد لسه 2 (الإلغاء المتكرر ماخصمش)', U('cust1').cp_orders === 2);

const sm = await ok('ملخص العميل', h.call('cust1', 'cp/summary', {}));
check('الملخص: متوقف 2 من 2 والرسم 50', sm.enabled && sm.blocked && sm.orders === 2 && sm.limit === 2 && sm.fee === 50);
await bad('عميل تاني مش واصل للحد مايدفعش', pay('cust2', 'REF-C2-0001'), 409, 'cp_not_due');
await bad('طريقة غلط', h.call('cust1', 'cp/pay', { method: 'bitcoin', proofRef: 'x', reference: 'REF-0001' }), 400);
const p1 = await ok('العميل يحوّل', pay('cust1', 'REF-C1-0001'));
check('المبلغ 50', p1.amount === 50);
await bad('طلب سداد تاني وفي واحد معلّق', pay('cust1', 'REF-C1-0002'), 409, 'cp_pending');
await bad('نفس المرجع مرفوض', pay('cust1', 'REF-C1-0001'), 409);
await bad('لسه متوقف لحد التأكيد', mk(), 403, 'cp_blocked');
await bad('العميل مايأكّدش بنفسه', h.call('cust1', 'admin/cp/confirm', { id: p1.id, action: 'confirm' }), 403, 'forbidden');
const l1 = await ok('الأدمن يشوف القايمة', h.call('admin1', 'admin/cp/list', {}));
check('القايمة فيها الطلب المعلّق والعميل المتوقف', l1.pending.length === 1 && l1.pending[0].id === p1.id && l1.customers.some((x) => x.id === 'cust1' && x.blocked));
await bad('الرفض من غير سبب مرفوض', h.call('admin1', 'admin/cp/confirm', { id: p1.id, action: 'reject' }), 400, 'bad_input');
await ok('الأدمن يرفض بسبب', h.call('admin1', 'admin/cp/confirm', { id: p1.id, action: 'reject', note: 'الصورة مش واضحة' }));
await bad('بعد الرفض لسه متوقف', mk(), 403, 'cp_blocked');
const p2 = await ok('نفس المرجع يتحرر بعد الرفض والعميل يبعت تاني', pay('cust1', 'REF-C1-0001'));
await ok('الأدمن يأكّد', h.call('admin1', 'admin/cp/confirm', { id: p2.id, action: 'confirm', note: 'تمام' }));
check('العدّاد اتصفّر بعد التأكيد', U('cust1').cp_orders === 0);
await ok('بعد التأكيد يعمل طلب', mk());
check('العدّاد 1', U('cust1').cp_orders === 1);
await bad('تأكيد مرتين مرفوض', h.call('admin1', 'admin/cp/confirm', { id: p2.id, action: 'confirm' }), 409, 'bad_state');

// طلب اتقبل بعد طلب السداد بيفضل محسوب: الخصم بعدد اللقطة بس
FS.patch('users/cust2', { cp_orders: 2 });
const p3 = await ok('عميل 2 يحوّل', pay('cust2', 'REF-C2-0002'));
FS.patch('users/cust2', { cp_orders: 3 });
await ok('الأدمن يأكّد', h.call('admin1', 'admin/cp/confirm', { id: p3.id, action: 'confirm' }));
check('اتخصم 2 بس من 3 → فضل 1', U('cust2').cp_orders === 1);

// تصفير يدوي
FS.patch('users/cust2', { cp_orders: 5 });
await bad('التصفير بسبب إجباري', h.call('admin1', 'admin/cp/reset', { uid: 'cust2', note: 'x' }), 400);
await ok('الأدمن يصفّر عدّاد عميل', h.call('admin1', 'admin/cp/reset', { uid: 'cust2', note: 'مجاملة للعميل' }));
check('العدّاد 0', U('cust2').cp_orders === 0);
await bad('العميل مايصفّرش', h.call('cust1', 'admin/cp/reset', { uid: 'cust1', note: 'abc' }), 403, 'forbidden');

// الباقة مقفولة: مفيش حد ولا عدّ
SET({ cpEnabled: false });
FS.patch('users/cust2', { cp_orders: 99 });
await ok('الباقة مقفولة: طلب بيتعمل رغم العدّاد الكبير', mk('cust2'));
check('ومابيتعدّش', U('cust2').cp_orders === 99);
await bad('السداد مقفول', pay('cust2', 'REF-C2-0003'), 403, 'cp_off');
const off = await ok('الملخص مقفول', h.call('cust2', 'cp/summary', {}));
check('الملخص بيقول مقفول', off.enabled === false && off.blocked === false);

console.log(`\n✅ اختبارات باقة العميل نجحت (${pass} فحص)`);
globalThis.fetch = undefined; h.restore?.();
