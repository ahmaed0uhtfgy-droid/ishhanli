// مفاتيح ترجمة بتتبني وقت التشغيل: كل كود في سجل الأدمن وكل تبويب لازم يكون ليه اسم (ما يظهرش الكود الخام للمستخدم)
import { describe, it, expect } from 'vitest';
import { apiSource } from '../helpers/harness.mjs';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const dict = read('public/js/i18n.js') + read('public/js/i18n-admin.js');
const has = (k) => dict.includes(`['${k}',`);
describe('ترجمة المفاتيح الديناميكية', () => {
  it('كل عملية في سجل الأدمن ليها اسم', () => {
    const api = apiSource();
    const fixed = [...api.matchAll(/auditLog\(\w+, (?:[^,'`]*\? )?'([\w.]+)'(?: : '([\w.]+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
    const dynamic = ['driver.doc.approve', 'driver.doc.reject', 'driver.doc.request', 'fine.waive', 'fine.reject', 'fine.settle'];
    expect(fixed.length).toBeGreaterThan(30);
    expect([...fixed, ...dynamic].filter((a) => !has('audit.' + a))).toEqual([]);
  });
  it('كل تبويب أدمن ونوع مستخدم ليه اسم', () => {
    const tabs = [...read('public/js/pages/admin.js').match(/const TABS = \[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(tabs.filter((t) => !has('admin.tab.' + t))).toEqual([]);
  });
});
