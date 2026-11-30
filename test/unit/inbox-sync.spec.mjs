// inboxTick: القايمة مابتتجابش غير لما العدّادين يتغيّروا.
import { describe, it, expect, vi } from 'vitest';
import { inboxTick } from '../../public/js/inbox-sync.js';

describe('inboxTick', () => {
  const mk = (c) => ({ api: vi.fn(async () => c), load: vi.fn(async () => {}) });
  it('أول مرة (seen فاضي) بيجيب القايمة', async () => {
    const { api, load } = mk({ unread: 0, total: 0 });
    expect(await inboxTick(api, { seen: null, unread: 0, total: null }, load)).toBe(true); expect(load).toHaveBeenCalledTimes(1);
  });
  it('نفس العدّادين = مفيش جلب للقايمة', async () => {
    const { api, load } = mk({ unread: 2, total: 10 });
    expect(await inboxTick(api, { seen: true, unread: 2, total: 10 }, load)).toBe(false); expect(load).not.toHaveBeenCalled(); expect(api).toHaveBeenCalledWith('inbox/count', {});
  });
  it('إشعار جديد (unread زاد) أو اتقرأ على جهاز تاني (unread قل) أو total اتغيّر = بيجيب القايمة', async () => {
    for (const c of [{ unread: 3, total: 10 }, { unread: 1, total: 10 }, { unread: 2, total: 11 }]) {
      const { api, load } = mk(c); expect(await inboxTick(api, { seen: true, unread: 2, total: 10 }, load)).toBe(true); expect(load).toHaveBeenCalledTimes(1);
    }
  });
  it('فشل inbox/count بيطلع للمنادي (الجرس مش حرج، app.js بيسكت)', async () => {
    const api = vi.fn(async () => { throw new Error('network'); }); const load = vi.fn();
    await expect(inboxTick(api, { seen: true, unread: 0, total: 0 }, load)).rejects.toThrow('network'); expect(load).not.toHaveBeenCalled();
  });
});
