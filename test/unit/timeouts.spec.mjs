// مهلات الشبكة: فحص على مستوى الكود (مش محاكاة انقطاع فعلي). بيتأكد إن كل طلب خارجي رئيسي ليه signal بمهلة.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const src = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

describe('مهلات الطلبات', () => {
  it('Firestore: القراءة والكتابة (commit) ليهم مهلة', () => {
    const s = src('functions/_lib/firestore.js');
    expect(s).toMatch(/AbortSignal\.timeout\(what === 'commit' \? 20000 : 12000\)/);
    expect(s).toMatch(/Authorization: `Bearer \$\{token\}` \}, signal: AbortSignal\.timeout\(12000\)/);
  });
  it('توكن جوجل وJWKS ليهم مهلة', () => {
    expect(src('functions/_lib/gauth.js')).toMatch(/signal: AbortSignal\.timeout\(10000\)/);
    expect(src('functions/_lib/core.js')).toMatch(/fetch\(JWKS_URL, \{ signal: AbortSignal\.timeout\(10000\) \}\)/);
  });
  it('الواجهة: api() ليها مهلة، والمهلة بتتحوّل لخطأ network المعروف', () => {
    const s = src('public/js/api.js');
    expect(s).toMatch(/API_TIMEOUT_MS = 45000/);
    expect(s).toMatch(/signal: AbortSignal\.timeout\(API_TIMEOUT_MS\)/);
    expect(s).toMatch(/catch \{ const e = new Error\('network'\)/);
  });
});
