// لوحة الأدمن: نشاط الموقع. اختار يوم واعرف كل اللي حصل فيه (طلبات، مستخدمين جدد، مقالات، وخط زمني)، رسم بياني بالأيام، وبحث سريع عن طلب بالرقم أو موبايل.
import { api } from '../api.js';
import { t, registerRows, getLang } from '../i18n.js';
import { $, html, raw, render, toast, errMsg, spinner, stamp, fmtMoney, fmtDate } from '../ui.js';

registerRows([
  ['act.title', 'نشاط الموقع', 'Site activity'], ['act.today', 'النهارده', 'Today'], ['act.yesterday', 'امبارح', 'Yesterday'], ['act.pick', 'اختار اليوم', 'Pick a day'],
  ['act.find', 'دوّر على طلب: رقمه الكامل أو موبايل العميل/السواق', 'Find an order: full ID or customer/driver phone'], ['act.findBtn', 'دوّر', 'Find'], ['act.noRes', 'مفيش نتايج', 'No results'],
  ['act.chart', 'الأيام الأخيرة', 'Recent days'], ['act.refresh', 'تحديث', 'Refresh'], ['act.cached', 'متخزّن من {time}', 'Cached from {time}'], ['act.truncated', 'فيه بيانات أكتر من الحد المعروض (الأرقام ناقصة)', 'There is more data than the display limit (numbers are partial)'],
  ['act.s.orders', 'طلبات اتعملت', 'Orders created'], ['act.s.completed', 'خلصت', 'Completed'], ['act.s.cancelled', 'اتلغت', 'Cancelled'], ['act.s.customers', 'عملاء جداد', 'New customers'], ['act.s.drivers', 'سواقين جداد', 'New drivers'], ['act.s.articles', 'مقالات اتنشرت', 'Articles published'],
  ['act.timeline', 'الخط الزمني لليوم', 'Day timeline'], ['act.orders', 'طلبات اليوم', "Day's orders"], ['act.users', 'مستخدمين جدد', 'New users'], ['act.none', 'مفيش حاجة في اليوم ده', 'Nothing on this day'],
  ['act.ev.user', 'مستخدم جديد', 'New user'], ['act.ev.article', 'اتنشر مقال', 'Article published'], ['act.col.time', 'الوقت', 'Time'], ['act.col.customer', 'العميل', 'Customer'], ['act.col.driver', 'السواق', 'Driver'], ['act.col.price', 'السعر', 'Price'], ['act.col.route', 'من ← إلى', 'From → To'],
  ['act.role.customer', 'عميل', 'Customer'], ['act.role.driver', 'سواق', 'Driver'], ['act.role.company', 'شركة', 'Company'], ['act.role.admin', 'أدمن', 'Admin'],
]);

const cairo = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const hhmm = (ms) => new Date(ms).toLocaleTimeString(getLang() === 'en' ? 'en-GB' : 'ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });
const st = (s) => { const v = t('status.' + s); return v === 'status.' + s ? s : v; };
const role = (r) => { const v = t('act.role.' + r); return v === 'act.role.' + r ? r : v; };
const SERIES = [['orders', '#f5b800', 'bar'], ['customers', '#2f80ed', '8 0'], ['drivers', '#27ae60', '4 3'], ['articles', '#9b51e0', '1 3']]; // اللون + شكل الخط (مش اللون لوحده)

function chartSvg(days) {
  const W = 640, H = 200, P = { l: 30, r: 8, t: 10, b: 22 }, iw = W - P.l - P.r, ih = H - P.t - P.b, n = days.length;
  const mx = Math.max(1, ...days.flatMap((d) => SERIES.map(([k]) => d[k]))), x = (i) => P.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1)), y = (v) => P.t + ih - (v / mx) * ih, bw = Math.max(2, iw / n - 3);
  const bars = days.map((d, i) => `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y(d.orders).toFixed(1)}" width="${bw.toFixed(1)}" height="${(P.t + ih - y(d.orders)).toFixed(1)}" fill="#f5b800" opacity=".55"><title>${d.day}: ${d.orders}</title></rect>`).join('');
  const lines = SERIES.filter(([, , s]) => s !== 'bar').map(([k, c, dash]) => `<polyline fill="none" stroke="${c}" stroke-width="2" stroke-dasharray="${dash}" points="${days.map((d, i) => `${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ')}"/>`).join('');
  const grid = [0, 0.5, 1].map((f) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(mx * f).toFixed(1)}" y2="${y(mx * f).toFixed(1)}" stroke="currentColor" opacity=".15"/><text x="${P.l - 4}" y="${(y(mx * f) + 3).toFixed(1)}" font-size="9" text-anchor="end" fill="currentColor" opacity=".7">${Math.round(mx * f)}</text>`).join('');
  const lab = `<text x="${P.l}" y="${H - 6}" font-size="9" fill="currentColor" opacity=".7">${days[0].day.slice(5)}</text><text x="${W - P.r}" y="${H - 6}" font-size="9" text-anchor="end" fill="currentColor" opacity=".7">${days[n - 1].day.slice(5)}</text>`;
  return raw(`<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${t('act.chart')}" style="direction:ltr;max-width:100%;color:inherit">${grid}${bars}${lines}${lab}</svg>`);
}

export function renderActivity(body) {
  let day = cairo(Date.now()), dead = false;
  render(body, html`<div class="stack">
    <div class="card stack"><div class="row" style="flex-wrap:wrap;gap:.5rem"><label class="f" style="margin:0">${t('act.pick')}<input id="ad" type="date" value="${day}" max="${cairo(Date.now() + 864e5)}"></label>
      <button class="btn sm" data-d="0">${t('act.today')}</button><button class="btn ghost sm" data-d="-1">${t('act.yesterday')}</button></div>
      <form id="af" class="row" style="flex-wrap:wrap;gap:.5rem"><input id="aq" class="grow" type="search" maxlength="60" placeholder="${t('act.find')}" style="min-width:220px"><button class="btn primary sm" type="submit">${t('act.findBtn')}</button></form><div id="fres"></div></div>
    <div id="chart" class="card stack">${spinner()}</div>
    <div id="dayv" class="stack">${spinner()}</div></div>`);
  const err = (e) => { if (!dead) toast(errMsg(e), true); };
  const ordersTable = (rows) => html`<div class="table-wrap"><table><thead><tr><th>#</th><th>${t('act.col.time')}</th><th>${t('admin.status')}</th><th>${t('act.col.customer')}</th><th>${t('act.col.driver')}</th><th>${t('act.col.price')}</th></tr></thead><tbody>${rows.map((o) => html`<tr><td><a href="#/order/${o.id}">${o.no}</a></td><td class="small">${fmtDate(o.createdAt)}</td><td>${stamp(o.status)}</td><td>${o.customerName}<br><span class="muted small" dir="ltr">${o.customerPhone || ''}</span></td><td>${o.driverName || '—'}</td><td class="num">${fmtMoney(o.price)}</td></tr>`)}</tbody></table></div>`;

  async function loadChart(refresh = false) {
    try {
      const r = await api('admin/chart', { days: 30, ...(refresh ? { refresh: true } : {}) }); if (dead) return;
      const tot = (k) => r.days.reduce((a, d) => a + d[k], 0);
      render($('#chart', body), html`<div class="row"><h3 class="grow">${t('act.chart')}</h3><button class="btn ghost sm" data-act="refresh">${t('act.refresh')}</button></div>
        ${chartSvg(r.days)}
        <div class="row" style="flex-wrap:wrap;gap:.8rem">${SERIES.map(([k, c, dash]) => html`<span class="small"><svg width="26" height="8" aria-hidden="true"><line x1="0" x2="26" y1="4" y2="4" stroke="${c}" stroke-width="${dash === 'bar' ? 7 : 2}" stroke-dasharray="${dash === 'bar' ? '0' : dash}"/></svg> ${t('act.s.' + k)}: <b>${tot(k)}</b></span>`)}</div>
        ${r.cached ? html`<p class="hint">${t('act.cached', { time: hhmm(r.cachedAt) })}</p>` : ''}${r.truncated ? html`<p class="err">${t('act.truncated')}</p>` : ''}
        <details><summary>${t('act.col.time')}</summary><div class="table-wrap"><table><thead><tr><th></th>${SERIES.map(([k]) => html`<th>${t('act.s.' + k)}</th>`)}<th>${t('act.s.completed')}</th><th>${t('act.s.cancelled')}</th></tr></thead><tbody>${[...r.days].reverse().map((d) => html`<tr><td>${d.day}</td>${SERIES.map(([k]) => html`<td class="num">${d[k]}</td>`)}<td class="num">${d.completed}</td><td class="num">${d.cancelled}</td></tr>`)}</tbody></table></div></details>`);
    } catch (e) { err(e); }
  }
  async function loadDay() {
    render($('#dayv', body), spinner());
    try {
      const r = await api('admin/day', { date: day }); if (dead) return; const T = r.totals;
      const ev = (e) => (e.type === 'order' ? html`<a href="#/order/${e.id}">${e.no}</a> — ${st(e.status)}${e.by ? ` · ${e.by}` : ''}${e.note ? ` · ${e.note}` : ''}` : e.type === 'user' ? html`${t('act.ev.user')}: <b>${e.name}</b> <span class="muted small" dir="ltr">${e.phone}</span> — ${role(e.role)}` : html`${t('act.ev.article')}: <b>${e.title}</b>`);
      render($('#dayv', body), html`${r.truncated ? html`<p class="err">${t('act.truncated')}</p>` : ''}
        <div class="card stack"><div class="row" style="flex-wrap:wrap;gap:1rem"><span><b class="num">${T.orders}</b> ${t('act.s.orders')}</span><span><b class="num">${T.newCustomers}</b> ${t('act.s.customers')}</span><span><b class="num">${T.newDrivers}</b> ${t('act.s.drivers')}</span><span><b class="num">${T.articlesPublished}</b> ${t('act.s.articles')}</span></div>
          ${Object.keys(T.byStatus).length ? html`<div class="row" style="flex-wrap:wrap;gap:.4rem">${Object.entries(T.byStatus).map(([s, n]) => html`<span>${stamp(s)} <b>${n}</b></span>`)}</div>` : ''}</div>
        <div class="card stack"><h3>${t('act.timeline')}</h3>${r.events.length ? html`<ul class="stack" style="list-style:none;padding:0;margin:0">${r.events.map((e) => html`<li><span class="muted small num">${hhmm(e.at)}</span> ${ev(e)}</li>`)}</ul>` : html`<p class="muted">${t('act.none')}</p>`}</div>
        <div class="card stack"><h3>${t('act.orders')} (${T.orders})</h3>${r.orders.length ? ordersTable(r.orders) : html`<p class="muted">${t('act.none')}</p>`}</div>
        <div class="card stack"><h3>${t('act.users')} (${r.users.length})</h3>${r.users.length ? html`<div class="table-wrap"><table><tbody>${r.users.map((u) => html`<tr><td class="small">${hhmm(u.createdAt)}</td><td>${u.name || '—'}</td><td dir="ltr">${u.phone || ''}</td><td>${role(u.role)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">${t('act.none')}</p>`}</div>`);
    } catch (e) { if (!dead) render($('#dayv', body), html`<p class="err">${errMsg(e)}</p>`); }
  }
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-d],[data-act="refresh"]'); if (!b) return;
    if (b.dataset.act === 'refresh') return loadChart(true);
    day = cairo(Date.now() + Number(b.dataset.d) * 864e5); $('#ad', body).value = day; loadDay();
  });
  $('#ad', body).addEventListener('change', (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { day = e.target.value; loadDay(); } });
  $('#af', body).addEventListener('submit', async (e) => {
    e.preventDefault(); const q = $('#aq', body).value.trim(); if (q.length < 3) return;
    try {
      const r = await api('admin/find', { q }); if (dead) return;
      render($('#fres', body), (r.orders.length || r.users.length) ? html`${r.users.length ? html`<p class="small">${r.users.map((u) => html`<b>${u.name || '—'}</b> <span dir="ltr">${u.phone}</span> (${role(u.role)}) `)}</p>` : ''}${r.orders.length ? ordersTable(r.orders) : ''}` : html`<p class="muted">${t('act.noRes')}</p>`);
    } catch (er) { err(er); }
  });
  loadChart(); loadDay();
  return () => { dead = true; };
}
