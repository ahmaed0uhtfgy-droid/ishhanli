// حارس التحميل: لو التطبيق (app.js) ماحمّلش كامل خلال 7 ثواني (يعني الضغط على الأزرار مش هيفتح حاجة)، بيظهر شريط واضح بالملف اللي فشل بدل ما الصفحة تفضل «ميتة».
(() => {
  let first = '';
  window.addEventListener('error', (e) => { if (!first) first = (e.target && (e.target.src || e.target.href)) || e.message || ''; }, true);
  window.addEventListener('unhandledrejection', (e) => { if (!first) first = String((e.reason && e.reason.message) || e.reason || ''); });
  setTimeout(() => {
    if (window.__appBooted) return;
    const d = document.createElement('div'); d.setAttribute('role', 'alert');
    d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#7a1f1f;color:#fff;padding:.8rem 1rem;text-align:center;font:600 14px/1.5 system-ui,sans-serif;direction:rtl';
    d.textContent = 'التطبيق ماتحمّلش كامل، فالأزرار مش هتفتح. حدّث الصفحة، ولو فضل كده ابعت للدعم: ' + String(first || 'مفيش تفاصيل').slice(0, 120);
    document.body.appendChild(d);
  }, 7000);
})();
