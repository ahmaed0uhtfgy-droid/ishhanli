// كود التحقق بخطوتين: الأرقام العربية/الفارسية والمسافات مقبولة، وكود غلط مرفوض.
import { describe, it, expect } from 'vitest';
import { totpCode, verifyTotp, normDigits } from '../../functions/_lib/totp.js';

const SECRET = 'JBSWY3DPEHPK3PXP';
const toArabic = (s) => s.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));

describe('totp digits', () => {
  it('normDigits بيحوّل العربي والفارسي وبيشيل الفواصل', () => {
    expect(normDigits('٤٨٢ ٩١٣')).toBe('482913');
    expect(normDigits('۴۸۲۹۱۳')).toBe('482913');
    expect(normDigits('482-913')).toBe('482913');
  });
  it('كود صحيح بأرقام عربية بيتقبل، وغلط بيترفض', async () => {
    const code = await totpCode(SECRET, Math.floor(Date.now() / 1000 / 30));
    expect(await verifyTotp(SECRET, code)).toBe(true);
    expect(await verifyTotp(SECRET, toArabic(code))).toBe(true);
    const wrong = code === '000000' ? '000001' : '000000';
    expect(await verifyTotp(SECRET, wrong)).toBe(false);
  });
});
