// العلامة المميزة من الواجهة: العميل يكتبها، وسواق الطلب يشوفها ويبلغ العميل إنه واقف عندها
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


test.use({ geolocation: { latitude: 30.0444, longitude: 31.2357 }, permissions: ['geolocation'] });
test('العميل يكتب العلامة والسواق يشوفها ويبلغ إنه واقف', async ({ page, request, browser }) => {
  test.setTimeout(120000);
  const d = await makeActiveDriver(request, 'lm'), o = await makeOrder(request, 'lm');
  await login(page, `cust-lm-${run}@e2e.test`, 'Passw0rd!');
  await page.goto(`/#/order/${o.id}`);
  await page.fill('#lmk', 'قدام صيدلية النور');
  await page.locator('[data-act="saveLandmark"]').click();
  await expect.poll(async () => (await o.api('orders/get', { orderId: o.id }, o.token)).order.landmark).toBe('قدام صيدلية النور');
  const at = await tokenOf(request, 'uid-admin', 'admin@e2e.test');
  expect((await o.api('admin/order-assign', { orderId: o.id, driverId: d.uid, note: 'وافق بالتليفون' }, at)).http).toBe(200);
  const pay = await o.api('orders/pay', { orderId: o.id, proofRef: (await o.api('files/upload', { kind: 'payment', data: JPEG }, o.token)).ref, reference: `LM${run}` }, o.token);
  expect(pay.http, JSON.stringify(pay)).toBe(200);
  expect((await o.api('admin/payment', { orderId: o.id, action: 'confirm' }, at)).http).toBe(200);
  await page.context().clearCookies();
  await page.locator('#userBtn').click().catch(() => {});
  await page.locator('[data-logout]').first().click();
  await login(page, d.email, d.password);
  await page.goto(`/#/order/${o.id}`);
  await expect(page.locator('#landmarkCard')).toContainText('قدام صيدلية النور', { timeout: 15000 });
  await page.locator('[data-act="waiting"]').click();
  await expect.poll(async () => !!(await o.api('orders/get', { orderId: o.id }, o.token)).order.waitingAt, { timeout: 15000 }).toBe(true);
});
