// تحميل الخريطة (public/js/leaflet-loader.js): نجاح، إعادة محاولة بعنوان جديد، ملف تالف (اتحمّل بس مش Leaflet)، مهلة، تشخيص السبب، وعدم تكرار التحميل.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let scripts, behave, win;
// بديل بسيط للـDOM: كل <script> بيتضاف بيتنفّذ عليه السلوك المتوقّع (ok / err / html = اتحمّل من غير Leaflet / hang = مابيرجعش)
const install = () => {
  scripts = []; win = {};
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', {
    createElement: (tag) => ({ tag, dataset: {}, remove() { this.removed = true; } }),
    head: { appendChild(el) {
      if (el.tag === 'link') return;
      scripts.push(el);
      const b = behave(el.src, scripts.length);
      queueMicrotask(() => { if (b === 'ok') { win.L = { map() {} }; el.onload(); } else if (b === 'html') el.onload(); else if (b === 'err') el.onerror(); });
    } },
  });
};
const load = async () => { vi.resetModules(); return import('../../public/js/leaflet-loader.js'); };

beforeEach(() => { install(); vi.stubGlobal('fetch', async () => ({ ok: false, status: 404, headers: { get: () => 'text/html' } })); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('loadLeaflet', () => {
  it('نجاح من أول مرة: سكريبت واحد بنسخة ثابتة (?v=)', async () => {
    behave = () => 'ok'; const m = await load();
    await expect(m.loadLeaflet()).resolves.toBeUndefined();
    expect(scripts).toHaveLength(1); expect(scripts[0].src).toMatch(/\/vendor\/leaflet-1\.9\.4\/leaflet\.js\?v=/);
  });
  it('لو Leaflet جاهز أصلاً مابيحمّلش حاجة', async () => {
    behave = () => 'ok'; const m = await load(); win.L = { map() {} };
    await m.loadLeaflet(); expect(scripts).toHaveLength(0);
  });
  it('lenis بيسرّب L كدالة من غير map: ماينفعش يتحسب «جاهز»', async () => {
    behave = () => 'ok'; const m = await load(); win.L = function lenis() {};
    expect(m.leafletReady()).toBe(false); await m.loadLeaflet(); expect(scripts).toHaveLength(1);
  });
  it('فشل أول مرة (404/كاش تالف) ونجاح التانية بعنوان جديد (?r=)', async () => {
    behave = (_s, n) => (n === 1 ? 'err' : 'ok'); const m = await load();
    await expect(m.loadLeaflet()).resolves.toBeUndefined();
    expect(scripts).toHaveLength(2); expect(scripts[0].src).toMatch(/\?v=/); expect(scripts[1].src).toMatch(/\?r=\d+/); expect(scripts[0].removed).toBe(true);
  });
  it('ملف اتحمّل بس مش Leaflet (صفحة خطأ) مرتين: بيفشل، والسبب بيتسجّل (http-404)، وبعدها المحاولة اليدوية بتشتغل', async () => {
    behave = () => 'html'; const m = await load();
    await expect(m.loadLeaflet()).rejects.toThrow('leaflet');
    expect(scripts).toHaveLength(2); expect(win.__leafletWhy).toBe('http-404');
    behave = () => 'ok'; await expect(m.loadLeaflet()).resolves.toBeUndefined(); // مش محبوس على الفشل القديم
  });
  it('مهلة: لو الملف مابيرجعش بعد 20 ثانية بيفشل (ومش بيعلّق الصفحة)', async () => {
    vi.useFakeTimers(); behave = () => 'hang'; const m = await load();
    const p = m.loadLeaflet().then(() => 'ok', (e) => e.message);
    await vi.advanceTimersByTimeAsync(20000); await vi.advanceTimersByTimeAsync(20000);
    expect(await p).toBe('leaflet'); expect(scripts).toHaveLength(2);
  });
  it('نداءين في نفس الوقت بيشاركوا تحميل واحد', async () => {
    behave = () => 'ok'; const m = await load();
    await Promise.all([m.loadLeaflet(), m.loadLeaflet()]); expect(scripts).toHaveLength(1);
  });
});

describe('leafletWhy: سبب الفشل بكود قصير', () => {
  const res = (ok, status, ct) => async () => ({ ok, status, headers: { get: () => ct } });
  it('404', async () => { const m = await load(); expect(await m.leafletWhy(res(false, 404, 'text/html'))).toBe('http-404'); });
  it('السيرفر رجّع HTML بدل JS', async () => { const m = await load(); expect(await m.leafletWhy(res(true, 200, 'text/html; charset=utf-8'))).toBe('type-text/html'); });
  it('الملف سليم لكن الصفحة ماشغّلتوش = blocked', async () => { const m = await load(); expect(await m.leafletWhy(res(true, 200, 'text/javascript'))).toBe('blocked'); });
  it('شبكة واقعة', async () => { const m = await load(); expect(await m.leafletWhy(async () => { throw new TypeError('x'); })).toBe('net'); });
});
