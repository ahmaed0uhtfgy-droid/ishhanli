// Sentry للواجهة: دوال نقية (من غير شبكة). الإرسال الفعلي مش متختبر هنا.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { scrubUrl, parseDsn, buildEnvelope } from '../../public/js/sentry.js';
import { SECURITY_HEADERS } from '../../functions/_lib/secHeaders.js';

const DSN = 'https://578165ac686e4c1e7047e4a2d9d4c628@o4512629582921728.ingest.de.sentry.io/4512629584953424';

describe('sentry (واجهة)', () => {
  it('parseDsn: بيطلّع endpoint الـenvelope والمفتاح', () => {
    const d = parseDsn(DSN);
    expect(d.key).toBe('578165ac686e4c1e7047e4a2d9d4c628');
    expect(d.url).toBe('https://o4512629582921728.ingest.de.sentry.io/api/4512629584953424/envelope/?sentry_key=578165ac686e4c1e7047e4a2d9d4c628&sentry_version=7');
  });
  it('parseDsn: فاضي أو غلط = null (يعني متوقف)', () => {
    for (const bad of ['', null, undefined, 'abc', 'https://host/123', 'https://k@host/abc']) expect(parseDsn(bad), String(bad)).toBeNull();
  });
  it('scrubUrl: بيشيل الـquery وتفاصيل الـhash (معرّفات الطلبات والرموز)', () => {
    expect(scrubUrl('https://ishhanli.pages.dev/?token=SECRET#/order/abc123')).toBe('https://ishhanli.pages.dev/#/order');
    expect(scrubUrl('https://ishhanli.pages.dev/#/track/RANDOMTOKEN?x=1')).toBe('https://ishhanli.pages.dev/#/track');
    expect(scrubUrl('https://ishhanli.pages.dev/blog/slug?utm=1')).toBe('https://ishhanli.pages.dev/blog/slug');
    expect(scrubUrl('مش رابط')).toBe('');
  });
  it('buildEnvelope: 3 أسطر JSON صحيحة، ومفيهاش أي رمز من الـURL', () => {
    const env = buildEnvelope(DSN, { message: 'boom', stack: 'at x', type: 'TypeError', href: 'https://ishhanli.pages.dev/?token=SECRET#/track/TOKEN123' });
    const [h, it_, ev] = env.split('\n').map((l) => JSON.parse(l));
    expect(h.dsn).toBe(DSN); expect(h.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(it_).toEqual({ type: 'event' });
    expect(ev.exception.values[0]).toEqual({ type: 'TypeError', value: 'boom' });
    expect(ev.request.url).toBe('https://ishhanli.pages.dev/#/track');
    expect(env).not.toMatch(/SECRET|TOKEN123/);
  });
  it('buildEnvelope: رسالة طويلة بتتقص', () => {
    const ev = JSON.parse(buildEnvelope(DSN, { message: 'x'.repeat(2000) }).split('\n')[2]);
    expect(ev.exception.values[0].value.length).toBe(500);
  });
  it('CSP: connect-src بيسمح بدومين الـingest بالظبط (مش wildcard)', () => {
    const csp = SECURITY_HEADERS['Content-Security-Policy'];
    expect(/connect-src[^;]*https:\/\/o4512629582921728\.ingest\.de\.sentry\.io/.test(csp)).toBe(true);
    expect(/connect-src[^;]*\*\.sentry\.io/.test(csp)).toBe(false);
  });
  it('الـDSN في config.js هو نفسه اللي بنختبره', () => {
    expect(readFileSync(new URL('../../public/js/config.js', import.meta.url), 'utf8')).toContain(DSN);
  });
});
