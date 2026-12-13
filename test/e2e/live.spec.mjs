// اختبارات متصفح للميزات الجديدة: تنبيه السواق وهو ماشي (من أي صفحة) + موافقة الأدمن بالنيابة عن السواق + قفل الطلب.
// Firebase Auth بديل اختباري (test/e2e/fake-firebase) والـAPI على Firestore وهمي، فمفيش لمس لبيانات حقيقية.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const run = Date.now().toString(36);
const JPEG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400, 7)]).toString('base64');
const CAIRO = { lat: 30.0444, lng: 31.2357, address: 'وسط البلد' }, GIZA = { lat: 30.0131, lng: 31.2089, address: 'الجيزة' };
const fakeDir = new URL('./fake-firebase/', import.meta.url);
const phoneFor = (email) => '010' + String([...email].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 1e8).padStart(8, '0');

test.beforeEach(async ({ page, baseURL }) => {
  await page.route((u) => !u.href.startsWith(baseURL) && !u.href.startsWith('data:') && !u.href.startsWith('blob:'), (route) => route.abort());
  await page.route('https://www.gstatic.com/firebasejs/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    await route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: await readFile(new URL(name, fakeDir)) });
  });
  page.on('pageerror', (e) => { throw new Error('uncaught page error: ' + e.message); });
  page.on('console', (m) => { if (/Content Security Policy|Refused to (load|connect|execute|apply)/i.test(m.text())) throw new Error('CSP violation: ' + m.text().slice(0, 200)); });
});

async function login(page, email, password) {
  await page.goto('/#/login');
  await page.fill('input[name=email]', email); await page.fill('input[name=password]', password); await page.click('button[type=submit]');
  await expect(page.locator('[data-logout], #userBtn').first()).toBeVisible({ timeout: 15000 });
}
const tokenOf = async (request, uid, email) => (await (await request.get(`/__e2e/token?uid=${uid}${email ? '&email=' + email : ''}`)).json()).token;
const apiOf = (request) => async (route, data, t) => { const r = await request.post('/api/' + route, { headers: { Authorization: 'Bearer ' + t }, data }); return { ...(await r.json().catch(() => ({}))), http: r.status() }; };

async function makeActiveDriver(request, tag) {
  const email = `drv-${tag}-${run}@e2e.test`, password = 'Passw0rd!', api = apiOf(request);
  const nid = '29' + String([...email].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5)).padStart(12, '0').slice(-12);
  const { uid } = await (await request.post('/__e2e/auth', { data: { op: 'signup', email, password } })).json();
  const t = await tokenOf(request, uid, email), up = async (kind) => (await api('files/upload', { kind, data: JPEG }, t)).ref;
  const reg = await api('register', { role: 'driver', name: 'سواق واجهة', phone: phoneFor(email), nationalId: nid, vehicleType: 'pickup', idRef: await up('id'), idBackRef: await up('idBack'), licenseRef: await up('license'), vehicleRegRef: await up('vehicle'), vehiclePhotoRef: await up('vehiclePhoto') }, t);
  expect(reg.http, 'register: ' + JSON.stringify(reg)).toBe(200);
  const at = await tokenOf(request, 'uid-admin', 'admin@e2e.test');
  for (const doc of ['idFront', 'idBack', 'license', 'vehiclePhoto']) expect((await api('admin/driver-doc', { uid, doc, action: 'approve' }, at)).http).toBe(200);
  expect((await api('admin/user', { uid, status: 'active' }, at)).http).toBe(200);
  return { email, password, uid };
}
async function makeOrder(request, tag) {
  const email = `cust-${tag}-${run}@e2e.test`, api = apiOf(request);
  const { uid } = await (await request.post('/__e2e/auth', { data: { op: 'signup', email, password: 'Passw0rd!' } })).json();
  const t = await tokenOf(request, uid, email);
  const idr = (await api('files/upload', { kind: 'id', data: JPEG }, t)).ref;
  expect((await api('register', { role: 'customer', name: 'عميل واجهة', phone: phoneFor(email), idRef: idr }, t)).http).toBe(200);
  const cargo = (await api('files/upload', { kind: 'cargo', data: JPEG }, t)).ref;
  const o = await api('orders/create', { pickup: CAIRO, dropoff: GIZA, category: 'goods', size: 'small', weightKg: 200, description: 'كراتين أدوات منزلية 4 قطع', photos: [cargo], scheduledAt: new Date(Date.now() + 3600e3).toISOString() }, t);
  expect(o.http, JSON.stringify(o)).toBe(200);
  return { id: o.id, token: t, api };
}

test.describe('السواق وهو ماشي', () => {
  test.use({ geolocation: { latitude: 30.0444, longitude: 31.2357 }, permissions: ['geolocation'] });
  test('سواق «متاح» على صفحة تانية (مش المتاح): طلب جديد في نطاقه يتعرض عليه كنافذة، ويتقفل بـ«تخطي»', async ({ page, request }) => {
    const d = await makeActiveDriver(request, 'live');
    await login(page, d.email, d.password);
    await page.goto('/#/driver'); await page.waitForTimeout(800);
    await page.locator('button.switch[role=switch]').click();
    await expect(page.locator('button.switch[role=switch]')).toHaveAttribute('aria-checked', 'true', { timeout: 10000 });
    await page.goto('/#/driver/wallet'); await page.waitForTimeout(1500); // مش على تاب المتاح
    await expect(page.locator('.alert-order')).toHaveCount(0);
    const o = await makeOrder(request, 'live');
    const alert = page.locator('.alert-order');
    await expect(alert).toBeVisible({ timeout: 30000 }); // أقصى انتظار 30 ثانية (الفحص كل 10 ثواني) والسواق على صفحة المحفظة مش المتاح
    await expect(alert.locator('a[data-a="view"]').first()).toHaveAttribute('href', `#/order/${o.id}`); // رابط لتفاصيل نفس الطلب (طلبات الشحن بتتفتح قبل القبول)
    await alert.locator('[data-a="skip"]').click();
    await expect(alert).toHaveCount(0, { timeout: 5000 });
  });
});

test.describe('الأدمن', () => {
  test('زرار «موافقة السواق على الطلب» في صفحة الطلب المفتوح: يختار سواق ويكتب السبب فالطلب يتقبل بهويته', async ({ page, request }) => {
    const d = await makeActiveDriver(request, 'asg'), o = await makeOrder(request, 'asg');
    await login(page, 'admin@e2e.test', 'Admin#12345');
    await page.goto(`/#/order/${o.id}`);
    const btn = page.locator('[data-act="admAsg"]'); await expect(btn).toBeVisible({ timeout: 15000 });
    await btn.click();
    await expect(page.locator('#asgDrv')).toBeVisible({ timeout: 10000 });
    await page.selectOption('#asgDrv', d.uid);
    await page.locator('[data-x="ok"]').click(); // من غير سبب: لازم يتمنع
    await expect(page.locator('#asgDrv')).toBeVisible();
    await page.fill('#asgNote', 'السواق وافق بالتليفون');
    await page.locator('[data-x="ok"]').click();
    await expect(page.locator('#asgDrv')).toHaveCount(0, { timeout: 10000 });
    const at = await tokenOf(request, 'uid-admin', 'admin@e2e.test');
    const got = await o.api('orders/get', { orderId: o.id }, at);
    expect(got.order?.status).toBe('accepted'); expect(got.order?.driverId).toBe(d.uid);
    await expect(page.locator('[data-act="admAsg"]')).toHaveCount(0, { timeout: 10000 }); // الزرار راح
  });

  test('بعد الدفع: «استلام الشحنة» ثم «تسليم الشحنة» بالنيابة عن السواق (سبب إجباري + تأكيد) ومن غير تحرير فلوس تلقائي', async ({ page, request }) => {
    const d = await makeActiveDriver(request, 'adv'), o = await makeOrder(request, 'adv');
    const at = await tokenOf(request, 'uid-admin', 'admin@e2e.test');
    expect((await o.api('admin/order-assign', { orderId: o.id, driverId: d.uid, note: 'اتفقنا بالتليفون' }, at)).http).toBe(200);
    const proof = (await o.api('files/upload', { kind: 'payment', data: JPEG }, o.token)).ref;
    expect((await o.api('orders/pay', { orderId: o.id, proofRef: proof, reference: `ADV${run}` }, o.token)).http).toBe(200);
    expect((await o.api('admin/payment', { orderId: o.id, action: 'confirm' }, at)).http).toBe(200);
    await login(page, 'admin@e2e.test', 'Admin#12345');
    await page.goto(`/#/order/${o.id}`);
    const pick = page.locator('[data-act="admAdv"][data-to="picked_up"]'); await expect(pick).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-act="admAdv"][data-to="delivered"]')).toHaveCount(0); // مفيش قفز للتسليم قبل الاستلام
    await pick.click(); // من غير سبب: مايحصلش حاجة
    await expect(page.locator('[data-v="1"]')).toHaveCount(0);
    await page.fill('#advNote', 'السواق مكلمني والتطبيق واقف');
    await pick.click(); await page.locator('[data-v="0"]').click(); // إلغاء التأكيد: مايتغيّرش
    expect((await o.api('orders/get', { orderId: o.id }, at)).order.status).toBe('paid');
    await pick.click(); await page.locator('[data-v="1"]').click();
    const del = page.locator('[data-act="admAdv"][data-to="delivered"]'); await expect(del).toBeVisible({ timeout: 15000 });
    expect((await o.api('orders/get', { orderId: o.id }, at)).order.status).toBe('picked_up');
    await page.fill('#advNote', 'العميل أكد الاستلام بالتليفون');
    await del.click(); await page.locator('[data-v="1"]').click();
    await expect.poll(async () => (await o.api('orders/get', { orderId: o.id }, at)).order.status, { timeout: 15000 }).toBe('delivered');
    expect((await o.api('orders/get', { orderId: o.id }, at)).order.escrowStatus).toBe('held'); // الفلوس لسه محجوزة (مفيش تحرير تلقائي)
  });
});
