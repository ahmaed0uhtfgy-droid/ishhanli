// تحميل Leaflet (الخريطة) وقت الحاجة بس. بيتحقق إن الملف اشتغل فعلاً (window.L.map)، وبيعيد المحاولة مرة بعنوان جديد (بيتخطّى نسخة تالفة/404 اتخزّنت في متصفح الموبايل بسبب كاش /vendor الطويل)،
// ولو فشل بيسجّل السبب الحقيقي في window.__leafletWhy (http-404 / type-text/html / blocked / net) عشان الرسالة تقول إيه اللي حصل بدل «مفيش اتصال».
const BASE = '/vendor/leaflet-1.9.4/', VER = '1.9.4-2', TIMEOUT_MS = 20000;
let pending = null;

export const leafletReady = () => !!window.L?.map; // window.L?.map مش window.L بس: lenis.min.js بيسرّب متغيّر عالمي اسمه L

const addCss = (q) => {
  const lk = document.createElement('link'); lk.rel = 'stylesheet'; lk.href = `${BASE}leaflet.css${q}`; lk.dataset.leaflet = '1';
  document.head.appendChild(lk);
};
const addScript = (q) => new Promise((ok, no) => {
  const sc = document.createElement('script'); sc.src = `${BASE}leaflet.js${q}`; sc.dataset.leafletJs = '1';
  const fail = () => { clearTimeout(tm); sc.remove(); no(new Error('leaflet')); };
  const tm = setTimeout(fail, TIMEOUT_MS);
  sc.onload = () => { clearTimeout(tm); if (leafletReady()) ok(); else fail(); }; // الملف اتحمّل بس مش Leaflet (صفحة خطأ/ملف تالف)
  sc.onerror = fail;
  document.head.appendChild(sc);
});

// سبب الفشل بكود قصير (من غير كاش)
export async function leafletWhy(fetchFn = globalThis.fetch) {
  try {
    const r = await fetchFn(`${BASE}leaflet.js?d=${Date.now()}`, { cache: 'no-store' });
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (!r.ok) return `http-${r.status}`;
    if (!/javascript|ecmascript/.test(ct)) return `type-${ct.split(';')[0] || 'none'}`;
    return 'blocked'; // الملف سليم من السيرفر بس الصفحة ماقدرتش تشغّله (إضافة/حماية في المتصفح)
  } catch { return 'net'; }
}

export const loadLeaflet = () => leafletReady() ? Promise.resolve() : (pending ||= (async () => {
  try { addCss(`?v=${VER}`); await addScript(`?v=${VER}`); }
  catch { const r = `?r=${Date.now()}`; addCss(r); await addScript(r); } // محاولة تانية بعنوان جديد
})().catch(async (e) => { pending = null; window.__leafletWhy = await leafletWhy(); throw e; }));
