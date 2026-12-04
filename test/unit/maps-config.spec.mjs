// الخرائط: رابط البلاطات وخدمة الطرق بيتفحصوا، والمسافة بتتكاش وبتتحمي من وقوع الخدمة (قاطع 30 ثانية)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanTileUrl, cleanRoutingUrl, distanceKm, sanitizeSettings, DEFAULTS, _routeCacheReset } from '../../functions/_lib/logic.js';

const A = { lat: 30.0444, lng: 31.2357 }, B = { lat: 30.0131, lng: 31.2089 }, S = { roadFactor: 1.3, routingUrl: 'https://routing.example.com' };
const okRes = (m) => ({ json: async () => ({ code: 'Ok', routes: [{ distance: m }] }) });
let fetchMock; const real = globalThis.fetch;
beforeEach(() => { _routeCacheReset(); vi.useFakeTimers(); fetchMock = vi.fn(); globalThis.fetch = fetchMock; });
afterEach(() => { vi.useRealTimers(); globalThis.fetch = real; });

describe('cleanTileUrl / cleanRoutingUrl', () => {
  it('البلاطات: https ولازم {z}{x}{y}، وغير كده الافتراضي', () => {
    expect(cleanTileUrl('https://t.example.com/{z}/{x}/{y}.png?key=abc')).toBe('https://t.example.com/{z}/{x}/{y}.png?key=abc');
    expect(cleanTileUrl('http://t.example.com/{z}/{x}/{y}.png')).toBe(DEFAULTS.mapTileUrl);
    expect(cleanTileUrl('https://t.example.com/tiles.png')).toBe(DEFAULTS.mapTileUrl);
    expect(cleanTileUrl('javascript:alert(1)//{z}{x}{y}')).toBe(DEFAULTS.mapTileUrl);
    expect(cleanTileUrl('https://t.example.com/"><script>{z}{x}{y}')).toBe(DEFAULTS.mapTileUrl);
  });
  it('الطرق: https بس ومن غير / في الآخر', () => {
    expect(cleanRoutingUrl('https://routing.example.com/')).toBe('https://routing.example.com');
    expect(cleanRoutingUrl('https://r.example.com:8443/osrm')).toBe('https://r.example.com:8443/osrm');
    expect(cleanRoutingUrl('http://r.example.com')).toBe(DEFAULTS.routingUrl);
    expect(cleanRoutingUrl('https://r.example.com/x?y=1')).toBe(DEFAULTS.routingUrl);
    expect(cleanRoutingUrl('')).toBe(DEFAULTS.routingUrl);
  });
  it('الحفظ بيرفض قيمة غلط (مش بيستبدلها بصمت)، وبيقبل الصح', () => {
    const b = () => JSON.parse(JSON.stringify(DEFAULTS));
    const x = b(); x.mapTileUrl = 'ftp://bad'; expect(() => sanitizeSettings(x)).toThrow();
    const y = b(); y.routingUrl = 'http://bad.com'; expect(() => sanitizeSettings(y)).toThrow();
    const z = b(); z.mapTileUrl = 'https://t.example.com/{z}/{x}/{y}.png'; z.routingUrl = 'https://r.example.com/'; const out = sanitizeSettings(z);
    expect(out.mapTileUrl).toBe('https://t.example.com/{z}/{x}/{y}.png'); expect(out.routingUrl).toBe('https://r.example.com');
  });
});

describe('distanceKm: كاش + قاطع', () => {
  it('نفس الرحلة المتكررة بتتكاش: استدعاء واحد بس', async () => {
    fetchMock.mockResolvedValue(okRes(5700));
    const r1 = await distanceKm(A, B, S), r2 = await distanceKm(A, B, S), r3 = await distanceKm({ lat: A.lat + 0.00001, lng: A.lng }, B, S);
    expect(r1).toEqual({ km: 5.7, source: 'osrm' }); expect(r2).toEqual(r1); expect(r3).toEqual(r1);
    expect(fetchMock).toHaveBeenCalledTimes(1); expect(fetchMock.mock.calls[0][0]).toContain('https://routing.example.com/route/v1/driving/');
  });
  it('الكاش بينتهي بعد 6 ساعات', async () => {
    fetchMock.mockResolvedValue(okRes(5700)); await distanceKm(A, B, S);
    vi.advanceTimersByTime(6 * 3600e3 + 1000); await distanceKm(A, B, S);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('لو الخدمة وقعت: تقدير فوراً، ومابنحاولش تاني 30 ثانية، وبعدها بنجرّب', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    const r1 = await distanceKm(A, B, S); expect(r1.source).toBe('estimate'); expect(fetchMock).toHaveBeenCalledTimes(1);
    await distanceKm({ lat: 31, lng: 31 }, B, S); await distanceKm({ lat: 29.9, lng: 31 }, B, S);
    expect(fetchMock).toHaveBeenCalledTimes(1); // القاطع شغّال
    vi.advanceTimersByTime(30001); fetchMock.mockResolvedValue(okRes(8000));
    const r2 = await distanceKm({ lat: 29.8, lng: 31 }, B, S); expect(r2).toEqual({ km: 8, source: 'osrm' }); expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('رد غير سليم (مثلاً 429) بيفعّل القاطع برضه', async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ code: 'TooManyRequests' }) });
    expect((await distanceKm(A, B, S)).source).toBe('estimate'); await distanceKm({ lat: 31, lng: 31 }, B, S);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
