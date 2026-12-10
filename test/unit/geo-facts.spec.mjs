// GEO: حقائق المنصة اللي بيقتبسها الـAI لازم تكون متسقة (مقال المدونة المولّد ما يناقضش صفحة الأسعار) + تمييز الاسم
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { DEFAULTS } from '../../functions/_lib/logic.js';
import { buildLanding } from '../../functions/_lib/landing.js';
const blog = fs.readFileSync(new URL('../../functions/_lib/blog.js', import.meta.url), 'utf8');
describe('prompt مولّد المقالات', () => {
  it('ما بيقولش إن السعر «قابل للتفاوض/تقديري» كحقيقة عن المنصة (بيمنعه صراحة)', () => {
    const sys = blog.slice(blog.indexOf('const SYSTEM'), blog.indexOf('export async function generateArticle'));
    expect(sys).not.toContain('ممكن يتفاوض عليه مع السواق'); expect(sys).not.toContain('إنه قابل للتفاوض');
    expect(sys).toContain('بيتحسب أوتوماتيك'); expect(sys).toContain('ماتقولش إنه «تقديري/استرشادي»');
  });
  it('بيحدد العربيات الفعلية وبيمنع خدمات مش موجودة', () => {
    const sys = blog.slice(blog.indexOf('const SYSTEM'), blog.indexOf('export async function generateArticle'));
    for (const v of ['ربع نقل', 'نص نقل', 'جامبو', 'نقل ثقيل', 'ونش', 'تبريد']) expect(sys).toContain(v);
  });
});
describe('schema المنظمة', () => {
  it('Organization فيها alternateName وdisambiguatingDescription (تمييز الاسم عن تطبيقات بنفس الاسم)', () => {
    const out = buildLanding(DEFAULTS, {}), all = typeof out === 'string' ? out : Object.values(out).filter((v) => typeof v === 'string').join('\n');
    const blocks = [...all.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const org = blocks.flatMap((b) => b['@graph'] || [b]).find((n) => n['@type'] === 'Organization');
    expect(org.alternateName).toBe('Ishhanli'); expect(org.disambiguatingDescription).toContain('نقل البضائع والأثاث داخل مصر');
  });
});
