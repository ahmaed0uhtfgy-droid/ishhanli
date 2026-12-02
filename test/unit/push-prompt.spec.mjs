// بانر «فعّل الإشعارات»: متى يظهر ومتى يختفي
import { describe, it, expect } from 'vitest';
import { shouldShowPushBar, PUSH_DISMISS_MS } from '../../public/js/push-prompt.js';
const NOW = Date.UTC(2026, 11, 2), DAY = 864e5;
describe('shouldShowPushBar', () => {
  const base = { support: 'default', status: 'active', role: 'customer', now: NOW };
  it('إذن لسه ما اتطلبش + حساب فعّال: بيظهر', () => expect(shouldShowPushBar(base)).toBe(true));
  it('اتفعّل / اتمنع / مش مدعوم / مش مظبوط: ما يظهرش', () => { for (const support of ['granted', 'denied', 'unsupported', 'not_configured']) expect(shouldShowPushBar({ ...base, support })).toBe(false); });
  it('حساب معلّق أو موقوف: ما يظهرش، والأدمن بيظهر', () => { expect(shouldShowPushBar({ ...base, status: 'pending' })).toBe(false); expect(shouldShowPushBar({ ...base, status: 'suspended' })).toBe(false); expect(shouldShowPushBar({ ...base, status: 'x', role: 'admin' })).toBe(true); });
  it('اتقفل من يومين: ما يظهرش، ومن 4 أيام: بيظهر', () => { expect(PUSH_DISMISS_MS).toBe(3 * DAY); expect(shouldShowPushBar({ ...base, dismissedAt: NOW - 2 * DAY })).toBe(false); expect(shouldShowPushBar({ ...base, dismissedAt: NOW - 4 * DAY })).toBe(true); });
});
