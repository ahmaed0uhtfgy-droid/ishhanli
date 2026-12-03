// تكلفة جرس الإشعارات لجهاز ساكت ساعة كاملة (وقت وهمي، POLL_SCALE=2): بنعدّ استدعاءات sync و inbox/count.
// قبل التغيير: inbox/count كل 45 ثانية ثابتة = 80 استدعاء/ساعة (160 قراءة Firestore). بعده: الاستدعاء بيحصل بس لو العدّاد اتغيّر أو كل دورتين.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeSync } from '../../public/js/gate.js';
import { inboxFetch, INBOX_KINDS } from '../../public/js/inbox-sync.js';

beforeEach(() => { vi.useFakeTimers(); globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} }; globalThis.POLL_SCALE = 2; });
afterEach(() => { vi.useRealTimers(); delete globalThis.document; delete globalThis.POLL_SCALE; });

const run = async (stampOf, minutes = 60) => {
  const calls = { sync: 0, count: 0, list: 0 };
  const { gpoll } = makeSync(async () => { calls.sync++; return stampOf(Date.now()); });
  const inbox = { seen: null, unread: 0, total: null };
  const api = async () => { calls.count++; return { unread: inbox.unread, total: inbox.total }; };
  const load = async () => { calls.list++; inbox.seen = true; inbox.unread = 0; inbox.total = 0; };
  const stop = gpoll(INBOX_KINDS, () => inboxFetch(api, inbox, load), 45000, () => {}, { every: 2 });
  await vi.advanceTimersByTimeAsync(minutes * 60000); stop();
  return calls;
};

describe('تكلفة الجرس لجهاز ساكت (ساعة)', () => {
  it('مفيش تغيير: inbox/count ≤ 21 (بدل 80)، وsync ≤ 41، والقايمة مرة واحدة بس', async () => {
    const c = await run(() => ({ orders: 5, users: 2 }));
    expect(c.count).toBeLessThanOrEqual(21); expect(c.sync).toBeLessThanOrEqual(41); expect(c.list).toBe(1);
  });
  it('عدّاد orders اتغيّر: inbox/count بيتنادى في الدورة اللي بعدها', async () => {
    let n = 0; const c = await run(() => ({ orders: Math.floor(Date.now() / 600000) + (n++ * 0) }), 60);
    expect(c.count).toBeGreaterThan(21);
  });
});
