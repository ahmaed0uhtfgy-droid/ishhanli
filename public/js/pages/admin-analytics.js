// لوحة البيانات: رسم بياني متعدد المفاتيح (شغّل/طفّي أي مجموعة، خط أو أعمدة) + 4 تحليلات: اتجاه، مقارنة بالفترة السابقة، توزيع، مسار تحويل.
import { api } from '../api.js';
import { t, registerRows, getLang } from '../i18n.js';
import { $, html, raw, render, toast, errMsg, spinner, stamp, fmtMoney } from '../ui.js';
import { KEYS, chartSvgStr } from '../analytics-chart.js';

registerRows([
  ['an.title', 'لوحة البيانات', 'Analytics'], ['an.range', 'الفترة', 'Range'], ['an.days', '{n} يوم', '{n} days'], ['an.refresh', 'تحديث', 'Refresh'], ['an.cached', 'متخزّن من {time}', 'Cached from {time}'],
  ['an.keys', 'المفاتيح (اختار اللي تحلله)', 'Keys (pick what to analyse)'], ['an.type.line', 'خط', 'Line'], ['an.type.bar', 'أعمدة', 'Bars'], ['an.none', 'اختار مفتاح واحد على الأقل.', 'Pick at least one key.'],
  ['an.k.orders', 'طلبات', 'Orders'], ['an.k.completed', 'مكتملة', 'Completed'], ['an.k.cancelled', 'ملغية', 'Cancelled'], ['an.k.customers', 'عملاء جداد', 'New customers'], ['an.k.drivers', 'سواقين جداد', 'New drivers'], ['an.k.companies', 'شركات جديدة', 'New companies'], ['an.k.revenue', 'إيراد المكتمل', 'Completed revenue'], ['an.k.commission', 'العمولة', 'Commission'],
  ['an.v.trend', 'الاتجاه', 'Trend'], ['an.v.compare', 'مقارنة بالفترة السابقة', 'Vs previous period'], ['an.v.breakdown', 'التوزيع', 'Breakdown'], ['an.v.funnel', 'مسار الطلب', 'Order funnel'],
  ['an.axis.count', 'المحور الأيسر: عدد', 'Left axis: count'], ['an.axis.money', 'المحور الأيمن: فلوس', 'Right axis: money'],
  ['an.col.key', 'المفتاح', 'Key'], ['an.col.cur', 'الحالية', 'Current'], ['an.col.prev', 'السابقة', 'Previous'], ['an.col.chg', 'التغيّر', 'Change'], ['an.new', 'جديد', 'New'],
  ['an.byStatus', 'الطلبات حسب الحالة', 'Orders by status'], ['an.byService', 'الطلبات حسب الخدمة', 'Orders by service'], ['an.other', 'غير محدد', 'Unspecified'],
  ['an.f.created', 'طلبات اتعملت', 'Orders created'], ['an.f.accepted', 'اتقبلت من سواق', 'Accepted by a driver'], ['an.f.completed', 'اتكمّلت', 'Completed'], ['an.f.cancelled', 'اتلغت', 'Cancelled'], ['an.f.ofCreated', '{p}٪ من اللي اتعمل', '{p}% of created'], ['an.f.ofAccepted', '{p}٪ من المقبول', '{p}% of accepted'],
  ['an.n', 'محسوب من {o} طلب و{u} مستخدم في الفترة (والسابقة: {po} طلب، {pu} مستخدم).', 'Computed from {o} orders and {u} users in the period (previous: {po} orders, {pu} users).'],
  ['an.note', 'الإيراد والعمولة بيتحسبوا على الطلبات المكتملة حسب يوم إنشاء الطلب مش يوم الإكمال. العمولة اللي لسه ما اتحسبتش = صفر.', 'Revenue and commission count completed orders by creation day, not completion day. Commission not yet calculated counts as zero.'],
  ['an.truncated', 'فيه بيانات أكتر من الحد المقروء (2000 طلب/مستخدم، الأحدث أولاً): الفترة السابقة والمقارنة ممكن تكون ناقصة.', 'More data than the read limit (2000 orders/users, newest first): the previous period and comparison may be incomplete.'],
  ['an.empty', 'مفيش بيانات في الفترة دي.', 'No data in this period.']
]);

const hhmm = (ms) => new Date(ms).toLocaleTimeString(getLang() === 'en' ? 'en-GB' : 'ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const stLabel = (s) => { const v = t('status.' + s); return v === 'status.' + s ? s : v; };

export const chartSvg = (days, sel) => raw(chartSvgStr(days, sel, (k) => t('an.k.' + k), t('an.title')));
const bar = (label, v, max, extra = '') => html`<div class="stack" style="gap:.15rem"><div class="row" style="gap:.5rem"><span class="grow">${label}</span><b class="num">${v}</b>${extra ? html`<span class="muted small">${extra}</span>` : ''}</div><div style="background:rgba(127,127,127,.18);border-radius:4px;height:8px"><div style="width:${max > 0 ? Math.max(2, Math.round((v / max) * 100)) : 0}%;height:8px;border-radius:4px;background:#f5b800"></div></div></div>`;

export function renderAnalytics(body) {
  let range = 30, view = 'trend', data = null, dead = false;
  const sel = new Map([['orders', 'bar'], ['customers', 'line'], ['drivers', 'line']]); // الافتراضي: طلبات + عملاء جداد + سواقين جداد
  render(body, html`<div class="stack"><div class="card stack" id="an-ctl"></div><div id="an-out" class="card stack">${spinner()}</div></div>`);
  const fmtVal = (k, v) => (['revenue', 'commission'].includes(k) ? fmtMoney(v) : String(v));
  function controls() {
    render($('#an-ctl', body), html`<div class="row" style="flex-wrap:wrap;gap:.5rem"><h3 class="grow">${t('an.title')}</h3>
        ${[7, 30, 90].map((n) => html`<button class="btn ${n === range ? '' : 'ghost'} sm" data-r="${n}" aria-pressed="${n === range}">${t('an.days', { n })}</button>`)}<button class="btn ghost sm" data-act="refresh">${t('an.refresh')}</button></div>
      <fieldset class="stack" style="border:0;padding:0;margin:0"><legend class="small muted">${t('an.keys')}</legend><div class="row" style="flex-wrap:wrap;gap:.6rem">
        ${KEYS.map(([k, c, dash]) => html`<span class="row" style="gap:.3rem;align-items:center"><label class="row" style="gap:.3rem"><input type="checkbox" data-k="${k}" ${sel.has(k) ? 'checked' : ''}><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="${c}" stroke-width="3" stroke-dasharray="${dash}"/></svg>${t('an.k.' + k)}</label>
          ${sel.has(k) ? html`<select data-t="${k}" aria-label="${t('an.k.' + k)}"><option value="line" ${sel.get(k) === 'line' ? 'selected' : ''}>${t('an.type.line')}</option><option value="bar" ${sel.get(k) === 'bar' ? 'selected' : ''}>${t('an.type.bar')}</option></select>` : ''}</span>`)}</div></fieldset>
      <div class="row" style="flex-wrap:wrap;gap:.4rem">${['trend', 'compare', 'breakdown', 'funnel'].map((v) => html`<button class="btn ${v === view ? '' : 'ghost'} sm" data-v="${v}" aria-pressed="${v === view}">${t('an.v.' + v)}</button>`)}</div>`);
  }
  function draw() {
    const out = $('#an-out', body); if (!data) return;
    const D = data, total = D.cur.orders + D.prev.orders + D.n.users + D.n.usersPrev;
    const foot = html`<p class="hint">${t('an.n', { o: D.n.orders, u: D.n.users, po: D.n.ordersPrev, pu: D.n.usersPrev })}</p><p class="hint">${t('an.note')}</p>${D.truncated ? html`<p class="err">${t('an.truncated')}</p>` : ''}${D.cached ? html`<p class="hint">${t('an.cached', { time: hhmm(D.cachedAt) })}</p>` : ''}`;
    if (!total) return render(out, html`<p class="muted">${t('an.empty')}</p>${foot}`);
    let main;
    if (view === 'trend') {
      const s = [...sel].map(([key, type]) => ({ key, type }));
      main = s.length ? html`${chartSvg(D.days, s)}<p class="hint">${s.some((x) => ['revenue', 'commission'].includes(x.key)) ? `${t('an.axis.count')} · ${t('an.axis.money')}` : ''}</p>
        <details><summary>${t('an.v.trend')}</summary><div class="table-wrap"><table><thead><tr><th></th>${s.map((x) => html`<th>${t('an.k.' + x.key)}</th>`)}</tr></thead><tbody>${D.days.map((d) => html`<tr><td class="small">${d.day.slice(5)}</td>${s.map((x) => html`<td class="num">${fmtVal(x.key, d[x.key])}</td>`)}</tr>`)}
          <tr><th>Σ</th>${s.map((x) => html`<th class="num">${fmtVal(x.key, D.cur[x.key])}</th>`)}</tr></tbody></table></div></details>` : html`<p class="muted">${t('an.none')}</p>`;
    } else if (view === 'compare') {
      main = html`<div class="table-wrap"><table><thead><tr><th>${t('an.col.key')}</th><th>${t('an.col.cur')}</th><th>${t('an.col.prev')}</th><th>${t('an.col.chg')}</th></tr></thead><tbody>${KEYS.map(([k]) => { const c = D.cur[k], p = D.prev[k], ch = p > 0 ? Math.round(((c - p) / p) * 100) : null; return html`<tr><td>${t('an.k.' + k)}</td><td class="num">${fmtVal(k, c)}</td><td class="num">${fmtVal(k, p)}</td><td class="num" dir="ltr">${ch === null ? (c > 0 ? t('an.new') : '—') : (ch > 0 ? '+' : '') + ch + '%'}</td></tr>`; })}</tbody></table></div>`;
    } else if (view === 'breakdown') {
      const group = (obj, lab) => { const es = Object.entries(obj).sort((a, b) => b[1] - a[1]), mx = Math.max(1, ...es.map((e) => e[1])); return es.map(([k, v]) => bar(lab(k), v, mx, pct(v, D.funnel.created) + '%')); };
      main = html`<h4>${t('an.byStatus')}</h4><div class="stack">${group(D.breakdown.status, (k) => html`${stamp(k)}`)}</div><h4>${t('an.byService')}</h4><div class="stack">${group(D.breakdown.service, (k) => (k === 'other' ? t('an.other') : k))}</div>`;
    } else {
      const F = D.funnel, mx = Math.max(1, F.created);
      main = html`<div class="stack">${bar(t('an.f.created'), F.created, mx)}${bar(t('an.f.accepted'), F.accepted, mx, t('an.f.ofCreated', { p: pct(F.accepted, F.created) }))}${bar(t('an.f.completed'), F.completed, mx, `${t('an.f.ofCreated', { p: pct(F.completed, F.created) })} · ${t('an.f.ofAccepted', { p: pct(F.completed, F.accepted) })}`)}${bar(t('an.f.cancelled'), F.cancelled, mx, t('an.f.ofCreated', { p: pct(F.cancelled, F.created) }))}</div>`;
    }
    render(out, html`${main}${foot}`);
  }
  async function load(refresh = false) {
    render($('#an-out', body), spinner());
    try { const r = await api('admin/analytics', { days: range, ...(refresh ? { refresh: true } : {}) }); if (dead) return; data = r; draw(); } catch (e) { if (!dead) { toast(errMsg(e), true); render($('#an-out', body), html`<p class="err">${errMsg(e)}</p>`); } }
  }
  body.addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]'), v = e.target.closest('[data-v]'), a = e.target.closest('[data-act="refresh"]');
    if (r) { range = Number(r.dataset.r); controls(); load(); } else if (v) { view = v.dataset.v; controls(); draw(); } else if (a) load(true);
  });
  body.addEventListener('change', (e) => {
    const k = e.target.closest('[data-k]'), ty = e.target.closest('[data-t]');
    if (k) { k.checked ? sel.set(k.dataset.k, sel.get(k.dataset.k) || (KEYS.find((x) => x[0] === k.dataset.k)[3] === 'money' ? 'bar' : 'line')) : sel.delete(k.dataset.k); controls(); draw(); }
    else if (ty) { sel.set(ty.dataset.t, ty.value === 'bar' ? 'bar' : 'line'); draw(); }
  });
  controls(); load();
  return () => { dead = true; };
}
