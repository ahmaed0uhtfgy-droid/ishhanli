import { describe, it, expect } from 'vitest';
import { sanitizeSettings, DEFAULTS } from '../../functions/_lib/logic.js';

const base = (mut) => { const b = JSON.parse(JSON.stringify(DEFAULTS)); mut?.(b); return b; };

describe('نظام دفع واحد بس (مرحلة 1)', () => {
  it('الدفع المباشر شغّال: COD بيتقفل تلقائياً حتى لو اتبعت true', () => {
    expect(sanitizeSettings(base((b) => { b.dcEnabled = true; b.codEnabled = true; })).codEnabled).toBe(false);
  });
  it('نظام الضمان شغّال: COD بيفضل زي ما الأدمن اختار', () => {
    expect(sanitizeSettings(base((b) => { b.dcEnabled = false; b.codEnabled = true; })).codEnabled).toBe(true);
    expect(sanitizeSettings(base((b) => { b.dcEnabled = false; b.codEnabled = false; })).codEnabled).toBe(false);
  });
  it('القيم المخبّية بتفضل محفوظة لما النظام يتبدّل', () => {
    const a = sanitizeSettings(base((b) => { b.dcEnabled = true; b.dcPct = 7; b.commissionPct = 9; }));
    expect(a.dcPct).toBe(7); expect(a.commissionPct).toBe(9);
  });
});
