// وصول إشعار = تحديث فوري للصفحات المفتوحة.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let poll, refreshLive;
beforeAll(async () => {
  globalThis.document = globalThis.document || { hidden: false, addEventListener() {}, removeEventListener() {} };
  ({ poll, refreshLive } = await import('../../public/js/poll.js'));
});
afterEach(() => vi.useRealTimers());

describe('refreshLive', () => {
  it('بيحدّث المحدّثات الشغالة فوراً (حتى لو gate قافل) ومرة تانية بعد المهلة، وما يلمسش الموقوفة', async () => {
    vi.useFakeTimers();
    let a = 0, b = 0; const seen = [];
    const pa = poll(async () => ++a, 600000, (v) => seen.push(v), { gate: async () => false });
    const pb = poll(async () => ++b, 600000, () => {});
    await vi.advanceTimersByTimeAsync(0); pb();
    refreshLive(5000); await vi.advanceTimersByTimeAsync(0);
    expect(a).toBe(2); expect(b).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(a).toBe(3); expect(seen).toEqual([1, 2, 3]);
    pa();
  });
  it('dedupe: نفس البيانات ما تعيدش الرسم', async () => {
    vi.useFakeTimers();
    let draws = 0;
    const p = poll(async () => ({ x: 1 }), 600000, () => draws++, { dedupe: true });
    await vi.advanceTimersByTimeAsync(0); refreshLive(10); await vi.advanceTimersByTimeAsync(20);
    expect(draws).toBe(1); p();
  });
});

describe('sw.js', () => {
  it('push: بيعرض الإشعار وبيبلّغ كل الصفحات المفتوحة', async () => {
    const handlers = {}, posted = [], shown = [];
    const self = {
      addEventListener: (n, f) => { handlers[n] = f; }, location: { origin: 'https://x.test' }, skipWaiting() {},
      registration: { showNotification: async (title) => { shown.push(title); } },
      clients: { matchAll: async () => [{ postMessage: (m) => posted.push(m) }, { postMessage: (m) => posted.push(m) }] },
    };
    vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, URL, Response, fetch, Promise });
    let done; handlers.push({ data: { json: () => ({ data: { title: 'ت' } }) }, waitUntil: (p) => { done = p; } });
    await done;
    expect(shown).toEqual(['ت']); expect(posted.map((m) => m.type)).toEqual(['ishhanli:push', 'ishhanli:push']);
  });
});
