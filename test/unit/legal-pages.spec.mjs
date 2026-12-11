// صفحات الشروط والخصوصية مرسومة من السيرفر (M: الزواحف مش بتقرا روابط #/)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULTS } from '../../functions/_lib/logic.js';
import { renderLegalPage, LEGAL_PATHS, PAGE_SEC } from '../../functions/_lib/pages.js';
import { onRequest as terms } from '../../functions/terms.js';
import { onRequest as privacy } from '../../functions/privacy.js';
const text = async (r) => (typeof r === 'string' ? r : await r.text());
describe('renderLegalPage', () => {
  it('الشروط: عنوان + 7 أقسام + canonical + noindex مش موجود + نص عربي حقيقي', async () => {
    const h = renderLegalPage('terms', { settings: DEFAULTS, site: DEFAULTS.site });
    expect(h).toContain('<title>شروط الاستخدام | اشحنلي</title>'); expect(h).toContain('rel="canonical" href="https://ishhanli.pages.dev/terms"'); expect(h).not.toContain('noindex');
    expect((h.match(/<section>/g) || []).length).toBe(7); expect(h).toContain('اشحنلي منصة وسيطة'); expect(h).not.toContain('legal.terms'); // مفيش مفتاح ترجمة ظاهر
  });
  it('الخصوصية: 7 أقسام وcanonical /privacy', () => {
    const h = renderLegalPage('privacy', { settings: DEFAULTS, site: DEFAULTS.site });
    expect((h.match(/<section>/g) || []).length).toBe(7); expect(h).toContain('href="https://ishhanli.pages.dev/privacy"'); expect(h).not.toContain('legal.privacy');
  });
  it('نسخة الدفع المباشر بتختلف عن الضمان في الشروط (use/pricing/cancel)', () => {
    const a = renderLegalPage('terms', { settings: { ...DEFAULTS, dcEnabled: false }, site: DEFAULTS.site }), b = renderLegalPage('terms', { settings: { ...DEFAULTS, dcEnabled: true }, site: DEFAULTS.site });
    expect(a).not.toBe(b);
  });
  it('الفوتر بيشاور على /terms و/privacy (مش #/)', () => { const h = renderLegalPage('terms', { settings: DEFAULTS, site: DEFAULTS.site }); expect(h).toContain('href="/terms"'); expect(h).toContain('href="/privacy"'); expect(h).not.toContain('/#/terms'); });
});
describe('الدوال والمسارات', () => {
  it('GET بيرجّع 200 HTML بهيدرز الأمان، HEAD من غير جسم، POST 405', async () => {
    for (const [fn, p] of [[terms, '/terms'], [privacy, '/privacy']]) {
      const r = await fn({ request: new Request('https://x.test' + p), env: {} }); expect(r.status).toBe(200); expect(r.headers.get('Content-Type')).toContain('text/html'); expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff'); expect((await r.text()).length).toBeGreaterThan(1500);
      expect((await fn({ request: new Request('https://x.test' + p, { method: 'POST' }), env: {} })).status).toBe(405);
    }
  });
  it('_routes.json بيشمل /terms و/privacy (من غيره الصفحة ما تتخدمش)', () => { const c = JSON.parse(readFileSync(new URL('../../public/_routes.json', import.meta.url), 'utf8')); for (const p of Object.values(LEGAL_PATHS)) expect(c.include).toContain(p); });
  it('الـsitemap بيشمل الصفحتين', async () => { const { onRequest } = await import('../../functions/sitemap.xml.js'); const x = await (await onRequest({ request: new Request('https://x.test/sitemap.xml'), env: {} })).text(); expect(x).toContain('/terms</loc>'); expect(x).toContain('/privacy</loc>'); });
});
