// حارس تقسيم الـAPI: مفيش مسار متكرر بين ملفين (التاني كان هيغطي على الأول في صمت)، والمساعدات ما تستوردش من ملفات المسارات.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { routeFiles } from '../helpers/harness.mjs';

const load = async (f) => (await import(`../../functions/_lib/api/${f}`)).default;

describe('ملفات مسارات الـAPI', () => {
  it('كل اسم مسار موجود في ملف واحد بس، وكل ملف متوصّل بالمدخل', async () => {
    const entry = readFileSync('functions/api/[[route]].js', 'utf8'), seen = new Map(), dup = [];
    for (const f of routeFiles()) {
      expect(entry).toContain(`'../_lib/api/${f}'`);
      for (const [name, fn] of Object.entries(await load(f))) {
        expect(typeof fn, name).toBe('function');
        if (seen.has(name)) dup.push(`${name}: ${seen.get(name)} + ${f}`);
        seen.set(name, f);
      }
    }
    expect(dup).toEqual([]);
    expect(seen.size).toBeGreaterThanOrEqual(140);
  });
  it('helpers.js ما بيستوردش من ملفات المسارات (مفيش دوائر)', () => {
    const src = readFileSync('functions/_lib/api/helpers.js', 'utf8');
    expect(src).not.toMatch(/from '\.\/(?!helpers)/);
  });
});
