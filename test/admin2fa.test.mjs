// REQUIRE_ADMIN_2FA=1: الأدمن من غير 2FA ممنوع من لوحة الإدارة (ومسارات الإعداد شغّالة)، ومن غير المتغيّر السلوك زي ما كان.
import assert from 'node:assert/strict';
import { boot } from './helpers/harness.mjs';
let pass = 0;
const bad = (label, r, status, code) => { assert.equal(r.status, status, `${label}: ${JSON.stringify(r)}`); if (code) assert.equal(r.error, code, label); pass++; console.log('✓', label); };
const ok = (label, r) => bad(label, r, 200);

const h = await boot({ API_RATE_DISABLED: '1' });
const ON = { ...h.env, REQUIRE_ADMIN_2FA: '1' }, OFF = h.env;
const call = async (uid, route, e, body = {}) => { const r = await h.raw(route, { token: await h.idToken(uid), body, e }); return { ...(r.json || {}), status: r.status }; };
h.user('admin1', { role: 'admin' }); h.user('cust1', { role: 'customer', phone: '01011111111' });

bad('المتغيّر شغّال: أدمن من غير 2FA مرفوض', await call('admin1', 'admin/cp/list', ON), 403, 'totp_setup_required');
const st = await call('admin1', 'admin/2fa/status', ON); ok('مسار الحالة شغّال', st); assert.equal(st.required, true); assert.equal(st.enabled, false); pass++;
ok('مسار الإعداد شغّال', await call('admin1', 'admin/2fa/setup', ON));
bad('العميل مش متأثر (ممنوع من الأدمن لسبب الدور)', await call('cust1', 'admin/cp/list', ON), 403, 'forbidden');
ok('من غير المتغيّر: الأدمن زي ما كان', await call('admin1', 'admin/cp/list', OFF));
const st2 = await call('admin1', 'admin/2fa/status', OFF); assert.equal(st2.required, false); pass++;
h.FS.patch('users/admin1', { totp_enabled: true, totp_secret: 'JBSWY3DPEHPK3PXP' });
bad('بعد التفعيل: المطلوب جلسة 2FA (مش الإعداد)', await call('admin1', 'admin/cp/list', ON), 403, 'totp_required');
h.restore();
console.log(`\n✅ اختبارات إجبار 2FA للأدمن نجحت (${pass} فحص)`);
