// استطلاع بالـETag: بنبعت آخر etag استلمناه؛ لو السيرفر رد notModified بنرجّع آخر ردّ محفوظ (قراءة أو اتنين على Firestore بدل قراءة القايمة كلها).
// كل REFRESH_EVERY استدعاء بنبعت من غير etag (تحديث كامل) عشان أي تغيير فات الـetag (أو حقل بيتحسب بالوقت) ما يستناش كتير.
// ملحوظة: بيرجّع نفس الكائن المحفوظ في حالة notModified، فـ poll({dedupe:true}) مابيعيدش رسم الصفحة.
export const REFRESH_EVERY = 8;
export function etagFetch(apiFn, route, body = {}) {
  let etag = null, last = null, calls = 0;
  return async () => {
    const b = typeof body === 'function' ? body() : body;
    const useTag = !!(etag && last) && ++calls % REFRESH_EVERY !== 0;
    const r = await apiFn(route, useTag ? { ...b, etag } : b);
    if (r?.notModified === true) return last || apiFn(route, b); // لو مفيش ردّ محفوظ (مش المفروض يحصل) نجيب كامل
    etag = r?.etag || null; last = etag ? r : null;
    return r;
  };
}
