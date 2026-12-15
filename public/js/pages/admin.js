import { api } from '../api.js';
import { gpoll } from '../sync.js';
import { state } from '../state.js';
import { t, getLang } from '../i18n.js';
import '../i18n-admin.js'; // نصوص الأدمن بتتحمّل مع صفحة الأدمن بس
import { cleanSite, lpFacts, lpSlots, lpText, LP_FIELDS, LP_GROUPS, LP_SECTIONS } from '../landing-content.js';
import { $, $$, html, raw, render, toast, errMsg, busy, spinner, stamp, orderNo, fmtMoney, fmtNum, fmtDate, fmtDay, ratingText, trustBadge, confirmDialog, promptDialog, openModal, label, loadFail, loadedOk } from '../ui.js';
import { hydrate, imgTag } from '../storage.js';
import { docRows, docsGate, normCfg } from '../docs-ui.js';
import { toCsv, downloadCsv, downloadJson } from '../csv.js';

const TABS = ['overview', 'activity', 'analytics', 'customers', 'drivers', 'companies', 'joins', 'users', 'orders', 'reports', 'disputes', 'refunds', 'payments', 'withdrawals', 'cod', 'finance', 'dc', 'cf', 'partners', 'fines', 'coupons', 'referrals', 'settings', 'blog', 'blacklist', 'audit', 'monitoring'];
const LEGACY_TABS = ['payments', 'withdrawals', 'disputes', 'refunds', 'cod', 'coupons']; // تبويبات نظام الضمان فقط: بتختفي لما الدفع المباشر شغّال
const DIRECT_TABS = ['dc', 'fines']; // تبويبات الدفع المباشر فقط: بتختفي لما نظام الضمان شغّال // تبويبات نظام الضمان القديم: مخفية لما الدفع المباشر شغّال (إلا لو الأدمن فعّل إظهارها)
// التبويبات متجمّعة في 5 أقسام بدل صف واحد طويل: القسم فوق، وتبويباته تحته
const GROUPS = [
  { id: 'home', icon: 'home', tabs: ['overview', 'activity', 'analytics'] },
  { id: 'people', icon: 'users', tabs: ['customers', 'drivers', 'companies', 'joins', 'users'] },
  { id: 'ops', icon: 'box', tabs: ['orders', 'reports', 'disputes', 'refunds', 'payments', 'withdrawals', 'cod'] },
  { id: 'money', icon: 'coins', tabs: ['finance', 'dc', 'plan', 'cf', 'partners', 'fines', 'coupons', 'referrals'] },
  { id: 'system', icon: 'gear', tabs: ['settings', 'blog', 'blacklist', 'audit', 'monitoring'] },
];
const TAB_BADGE = { joins: 'users', payments: 'payments', withdrawals: 'withdrawals', disputes: 'disputes', refunds: 'refunds', reports: 'reports' }; // التبويب ← مفتاح الشارة
const legacyHidden = () => state.settings?.dcEnabled !== false; // نظام واحد بس ظاهر: مفيش خيار إظهار القديم
const onError = (e) => toast(errMsg(e), true);
const imgs = (refs) => html`<div class="photos">${(refs || []).filter(Boolean).map((r) => raw(imgTag(r)))}</div>`;
const roleKey = (u) => (u.accountType === 'company' ? 'auth.roleCompany' : 'auth.role' + (u.role === 'driver' ? 'Driver' : 'Customer'));

const ICON = {
  home: '<path d="M3 11l9-8 9 8M5 10v10h14V10"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.6 3-6 7-6s7 2.4 7 6M16 4.5a3.5 3.5 0 010 7M18 14.5c2.4.7 4 2.5 4 5.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  truck: '<path d="M2 6h12v10H2zM14 10h4l4 3v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  building: '<path d="M4 21V4h10v17M14 9h6v12M8 8h2M8 12h2M8 16h2M3 21h18"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',
  alert: '<path d="M12 3l10 18H2zM12 10v5M12 18v.5"/>',
  chart: '<path d="M4 20V4M4 20h16M8 16v-5M13 16V8M18 16v-9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  coins: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.8 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5"/>',
};
const ico = (k) => raw(`<svg class="ic" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`);

// أرقام الشارات (طلبات معلّقة): بتتحط على التبويبات والأقسام وكروت الوصول السريع
let lastBadges = {}, badgesReady = false, shownTabs = TABS;
const setDot = (d, n) => { if (d) { d.textContent = n; d.hidden = !n; } };
function applyBadges(root) {
  const b = lastBadges;
  $$('[data-badge]', root).forEach((d) => setDot(d, b[d.dataset.badge] || 0));
  $$('[data-att]', root).forEach((a) => { a.hidden = !(b[a.dataset.att] || 0); }); // كروت «محتاج انتباهك»: بتظهر بس لو في معلّق
  const ok = $('#att-ok', root); if (ok) ok.hidden = !badgesReady || !!$$('[data-att]:not([hidden])', root).length;
  $$('[data-tab]', root).forEach((a) => setDot($('.dot', a), b[TAB_BADGE[a.dataset.tab]] || 0));
  $$('[data-grp]', root).forEach((a) => { const g = GROUPS.find((x) => x.id === a.dataset.grp); setDot($('.dot', a), g.tabs.filter((k) => shownTabs.includes(k)).reduce((n, k) => n + (b[TAB_BADGE[k]] || 0), 0)); });
}

export function renderAdmin(el, tab) {
  const shown = shownTabs = TABS.filter((k) => !(legacyHidden() ? LEGACY_TABS : DIRECT_TABS).includes(k));
  if (!shown.includes(tab)) tab = 'overview';
  const grp = GROUPS.find((g) => g.tabs.includes(tab)), sub = grp.tabs.filter((k) => shown.includes(k));
  render(el, html`<div class="page-head"><h1>${t('admin.title')}</h1></div>
    <nav class="gnav" aria-label="${t('admin.title')}">${GROUPS.map((g) => html`<a href="#/admin/${g.tabs.filter((k) => shown.includes(k))[0]}" data-grp="${g.id}" class="${g === grp ? 'on' : ''}" ${g === grp ? raw('aria-current="page"') : ''}>${ico(g.icon)}<span>${t('admin.grp.' + g.id)}</span><span class="dot" hidden></span></a>`)}</nav>
    ${sub.length > 1 ? html`<nav class="tabs" aria-label="${t('admin.grp.' + grp.id)}">${sub.map((k) => html`<a href="#/admin/${k}" data-tab="${k}" class="${k === tab ? 'on' : ''}">${t('admin.tab.' + k)}<span class="dot" hidden></span></a>`)}</nav>` : ''}<div id="body">${spinner()}</div>`);
  applyBadges(el);
  // شارات الأعداد المعلّقة (استعلامات خفيفة على index الحالة) — كل 20 ثانية
  const badges = gpoll(['orders', 'users', 'withdrawals', 'disputes', 'refunds', 'reports'], () => api('admin/badges'), 20000, ({ badges: b }) => { lastBadges = b; badgesReady = true; applyBadges(el); }, { dedupe: true });
  const body = $('#body', el);
  const stop = { overview, activity, analytics, finance, payments, users, customers, drivers, companies, joins, orders, withdrawals, disputes, refunds, reports, coupons, referrals, cod, dc, plan, cf, partners, fines, settings, blog, blacklist, audit, monitoring }[tab](body, badges);
  return () => { badges(); stop?.(); };
}

// =====================================================================  نظرة عامة (إحصائيات SQL على كل الطلبات)
function overview(body) {
  return gpoll(['orders', 'users', 'refunds'], () => api('admin/stats'), 120000, (s) => {
    const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - (13 - i)); return d.toLocaleDateString('en-CA'); }); // YYYY-MM-DD
    const per = Object.fromEntries(s.perDay.map((x) => [x.d, x.n]));
    const perDay = days.map((d) => per[d] || 0), T = s.totals, money = (n) => (n == null ? '—' : fmtMoney(n)), sum14 = perDay.reduce((a, b) => a + b, 0);
    const today = perDay[13], diff = today - perDay[12], legacy = !legacyHidden();
    const name = String(state.profile?.name || '').split(' ')[0], dateTxt = new Date().toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });

    // مؤشرات رئيسية
    const spark = (() => { const mx = Math.max(1, ...perDay), pts = perDay.map((n, i) => `${(i * 100) / 13},${26 - (n / mx) * 22}`).join(' '); return raw(`<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`); })();
    const kpis = [
      { ic: 'box', tone: 'blue', label: t('admin.ordersTotal'), val: T.total, sub: t('admin.dash.activeNow', { n: T.active }), extra: spark },
      { ic: 'chart', tone: 'gold', label: t('admin.dash.today'), val: today, sub: diff ? t('admin.dash.vsYest', { n: (diff > 0 ? '+' : '−') + Math.abs(diff) }) : t('admin.dash.sameYest'), trend: diff > 0 ? 'up' : diff < 0 ? 'down' : '' },
      { ic: 'coins', tone: 'green', label: t('admin.revenue'), val: money(T.revenue) },
      { ic: 'coins', tone: 'gold', label: t('admin.commissions'), val: money(T.commission) },
      { ic: 'truck', tone: 'teal', label: t('admin.activeDrivers'), val: s.activeDrivers, href: 'drivers' },
      { ic: 'user', tone: 'blue', label: t('admin.activeCustomers'), val: s.activeCustomers, href: 'customers' },
      ...(legacy ? [{ ic: 'coins', tone: 'gold', label: t('admin.escrowHeld'), val: money(T.held) }, { ic: 'alert', tone: 'red', label: t('admin.refundsDue'), val: money(s.refundsDue) }] : []),
    ];
    const kpi = (k) => { const inner = html`<span class="kpi-ic">${ico(k.ic)}</span><span class="kpi-l">${k.label}</span><b class="kpi-v">${k.val}</b>${k.sub ? html`<small class="kpi-s ${k.trend || ''}">${k.sub}</small>` : ''}${k.extra || ''}`;
      return k.href ? html`<a class="kpi k-${k.tone}" href="#/admin/${k.href}">${inner}</a>` : html`<div class="kpi k-${k.tone}">${inner}</div>`; };

    // رسم الطلبات (أعمدة SVG بخطوط شبكة ومحاور)
    const step = Math.max(1, Math.ceil(Math.max(...perDay) / 4)), ymax = step * 4, W = 560, H = 200, L = 30, B = 24, bw = (W - L) / 14;
    const bars = perDay.map((n, i) => { const h = (n / ymax) * (H - B - 8), x = L + i * bw + bw * 0.2, y = H - B - h; return `<g><title>${days[i].slice(5)} · ${n}</title><rect class="ch-hit" x="${L + i * bw}" y="0" width="${bw}" height="${H - B}"/><rect class="ch-bar${i === 13 ? ' now' : ''}" x="${x}" y="${n ? y : H - B - 2}" width="${bw * 0.6}" height="${n ? h : 2}" rx="4"/>${n ? `<text class="ch-v" x="${x + bw * 0.3}" y="${y - 5}" text-anchor="middle">${n}</text>` : ''}<text class="ch-x" x="${x + bw * 0.3}" y="${H - 7}" text-anchor="middle">${days[i].slice(8)}</text></g>`; }).join('');
    const grid = [0, 1, 2, 3, 4].map((i) => { const y = H - B - (i / 4) * (H - B - 8); return `<line class="ch-g" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><text class="ch-y" x="${L - 6}" y="${y + 4}" text-anchor="end">${i * step}</text>`; }).join('');
    const chart = raw(`<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('admin.last14')}" style="direction:ltr">${grid}${bars}</svg>`);

    // دونات حالات الطلبات
    const bs = s.byStatus || { open: 0, progress: 0, completed: 0, cancelled: 0 }, tot = bs.open + bs.progress + bs.completed + bs.cancelled, R = 52, C = 2 * Math.PI * R;
    const segs = [['open', 'var(--line)', t('admin.dash.s.open')], ['progress', 'var(--blue)', t('admin.dash.s.progress')], ['completed', 'var(--nile)', t('status.completed')], ['cancelled', 'var(--brick)', t('status.cancelled')]];
    let acc = 0;
    const arcs = tot ? segs.map(([k, col]) => { const len = (bs[k] / tot) * C, o = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 70 70)"/>`; acc += len; return len ? o : ''; }).join('') : '';
    const donut = raw(`<svg class="dn" viewBox="0 0 140 140" role="img" aria-label="${t('admin.dash.byStatus')}"><circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--rule)" stroke-width="16"/>${arcs}<text x="70" y="68" text-anchor="middle" class="dn-n">${tot}</text><text x="70" y="86" text-anchor="middle" class="dn-l">${t('admin.ordersTotal')}</text></svg>`);

    // أكتر السواقين نشاطاً
    const topMax = Math.max(1, ...s.topDrivers.map((d) => d.n));
    const QA = [['customers', 'user'], ['drivers', 'truck'], ['companies', 'building'], ['joins', 'inbox', 'users'], ['orders', 'box'], ['reports', 'alert', 'reports'], ['finance', 'chart'], ['settings', 'gear']];
    const ATT = [['joins', 'users'], ['reports', 'reports'], ...(legacy ? [['disputes', 'disputes'], ['refunds', 'refunds'], ['withdrawals', 'withdrawals'], ['payments', 'payments']] : [])];

    render(body, html`<div class="stack dash">
      ${(s.warnings || []).length ? html`<div class="action warn"><b>${t('admin.indexMissing')}</b><p class="hint">${t('admin.indexMissingHint')}</p>${s.warnings.map((w) => { const url = (w.detail.match(/https?:\/\/\S+/) || [])[0]; return html`<p class="small" dir="ltr" style="word-break:break-all">${w.what}: ${url ? html`<a href="${url}" target="_blank" rel="noopener">${url}</a>` : w.detail}</p>`; })}</div>` : ''}
      <header class="dh"><div><h2>${t('admin.dash.hello', { name })}</h2><p>${dateTxt}</p></div></header>
      <section class="att" aria-label="${t('admin.dash.attention')}"><b>${t('admin.dash.attention')}</b>
        <div class="att-list">${ATT.map(([tab, key]) => html`<a class="att-i" href="#/admin/${tab}" data-att="${key}" hidden>${t('admin.tab.' + tab)}<span class="att-n" data-badge="${key}">0</span></a>`)}<span class="att-ok" id="att-ok">${ico('home')}${t('admin.dash.allGood')}</span></div></section>
      <div class="kpis" style="--c:${kpis.length > 6 ? 4 : 3}">${kpis.map(kpi)}</div>
      <div class="dg">
        <div class="card"><div class="card-h"><h3>${t('admin.last14')}</h3><small>${t('admin.dash.last14Total', { n: sum14 })}</small></div>${sum14 || T.total ? chart : html`<p class="muted">${t('admin.dash.noOrders')}</p>`}</div>
        <div class="card"><div class="card-h"><h3>${t('admin.dash.byStatus')}</h3></div>${tot ? html`<div class="dn-wrap">${donut}<ul class="dn-lg">${segs.map(([k, col, lb]) => html`<li><i style="background:${col}"></i><span>${lb}</span><b>${bs[k]}</b></li>`)}</ul></div>` : html`<p class="muted">${t('admin.dash.noOrders')}</p>`}</div>
      </div>
      <div class="dg2">
        <div class="card"><div class="card-h"><h3>${t('admin.topDrivers')}</h3></div>${s.topDrivers.length ? html`<ol class="top">${s.topDrivers.map((d, i) => html`<li><span class="top-r">${i + 1}</span><div class="top-m"><div class="top-t"><b>${d.name}</b><span>${d.n} ${t('admin.trips')} · ${fmtMoney(d.earned)}</span></div><div class="top-b"><i style="width:${Math.max(6, (d.n / topMax) * 100)}%"></i></div></div></li>`)}</ol>` : html`<p class="muted">${t('admin.dash.noTrips')}</p>`}</div>
        <div class="card"><div class="card-h"><h3>${t('admin.qa.title')}</h3></div><nav class="qa2">${QA.map(([k, ic, badge]) => html`<a href="#/admin/${k}">${ico(ic)}<span>${t('admin.tab.' + k)}</span>${badge ? html`<span class="dot" data-badge="${badge}" hidden></span>` : ''}</a>`)}</nav></div>
      </div><p class="hint">${t('admin.statsNote')}</p></div>`);
    applyBadges(body);
  }, { dedupe: true, onError });
}

// =====================================================================  تقرير مالي لفترة (بتجميع Firestore، من غير Polling)
function finance(body) {
  const ymd = (d) => d.toLocaleDateString('en-CA'), today = new Date(), start = new Date(); start.setDate(start.getDate() - 29);
  let last = null;
  render(body, html`<div class="stack"><form class="row" id="ff" style="align-items:end;gap:.75rem"><label>${t('admin.fin.from')}<input type="date" name="from" value="${ymd(start)}" required></label><label>${t('admin.fin.to')}<input type="date" name="to" value="${ymd(today)}" required></label>
    <button class="btn" type="submit">${t('admin.fin.show')}</button><button class="btn ghost sm" type="button" id="csv" hidden>${t('admin.exportCsv')}</button></form><div id="fres"></div><p class="hint">${t('admin.fin.note')}</p></div>`);
  const f = $('#ff', body), csvBtn = $('#csv', body);
  f.addEventListener('submit', (e) => { e.preventDefault(); busy($('button[type=submit]', f), async () => {
    const from = new Date(f.from.value + 'T00:00:00').getTime(), end = new Date(f.to.value + 'T00:00:00'); end.setDate(end.getDate() + 1); // اليوم الأخير شامل
    if (!(from < end.getTime())) return toast(t('admin.fin.badRange'), true);
    const r = last = await api('admin/finance', { from, to: end.getTime() });
    csvBtn.hidden = false;
    render($('#fres', body), html`<div class="tiles">
      <div class="tile"><b>${r.orders}</b><span>${t('admin.fin.orders')}</span></div><div class="tile"><b>${fmtMoney(r.settledGross)}</b><span>${t('admin.fin.gross')}</span></div>
      <div class="tile"><b>${fmtMoney(r.commission)}</b><span>${t('admin.fin.commission')}</span></div><div class="tile"><b>${fmtMoney(r.driverNet)}</b><span>${t('admin.fin.driverNet')}</span></div>
      <div class="tile"><b>${fmtMoney(r.customerRefund)}</b><span>${t('admin.fin.refund')}</span></div><div class="tile"><b>${r.refunds.n} · ${fmtMoney(r.refunds.amount)}</b><span>${t('admin.fin.refReq')}</span></div>
      <div class="tile"><b>${r.withdrawals.n} · ${fmtMoney(r.withdrawals.amount)}</b><span>${t('admin.fin.wdReq')}</span></div></div>`);
  }); });
  csvBtn.addEventListener('click', () => { if (!last) return; const r = last, d = (ms) => new Date(ms).toISOString().slice(0, 10);
    downloadCsv(`finance-${d(r.from)}_${d(r.to - 1)}.csv`, toCsv([{ h: t('admin.fin.metric'), v: (x) => x[0] }, { h: t('admin.fin.value'), v: (x) => x[1] }], [
      [t('admin.fin.from'), d(r.from)], [t('admin.fin.to'), d(r.to - 1)], [t('admin.fin.orders'), r.orders], [t('admin.fin.gross'), r.settledGross], [t('admin.fin.commission'), r.commission], [t('admin.fin.driverNet'), r.driverNet],
      [t('admin.fin.refund'), r.customerRefund], [t('admin.fin.refReq') + ' (#)', r.refunds.n], [t('admin.fin.refReq'), r.refunds.amount], [t('admin.fin.wdReq') + ' (#)', r.withdrawals.n], [t('admin.fin.wdReq'), r.withdrawals.amount]])); });
}

// =====================================================================  المدفوعات (مراجعة إثبات التحويل)
function payments(body) {
  const p = gpoll(['orders'], () => api('orders/list', { status: 'payment_review' }), 12000, ({ orders: rows }) => {
    render(body, rows.length ? html`<div class="stack">${rows.map((o) => html`<div class="card"><div class="row"><b>${orderNo(o.id)}</b><span>${o.customerName}</span><span class="grow"></span><b style="font:700 1.4rem var(--font-display)">${fmtMoney(o.price)}</b></div>
      <p class="muted small">${t('order.payRef')}: <b>${o.paymentRef || '—'}</b> — ${fmtDate(o.paymentSubmittedAt)}</p>${imgs([o.paymentProof])}
      <div class="row" style="margin-top:.8rem"><button class="btn ok" data-act="confirm" data-id="${o.id}">${t('admin.confirmPay')}</button><button class="btn danger" data-act="reject" data-id="${o.id}">${t('admin.rejectPay')}</button><a class="btn ghost" href="#/order/${o.id}">${t('admin.open')}</a></div></div>`)}</div>` : html`<div class="empty">${t('admin.nonePayments')}</div>`);
    hydrate(body);
  }, { dedupe: true, onError });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    busy(b, async () => {
      let note = '';
      if (b.dataset.act === 'reject') { note = await promptDialog(t('admin.rejectReason'), { required: true }); if (note === null) return; }
      await api('admin/payment', { orderId: b.dataset.id, action: b.dataset.act, note }); toast(t('common.done')); await p.now();
    });
  });
  return p;
}

// =====================================================================  العملاء / السواقين / شركات الشحن / الكل — نفس الصفحة بفلتر النوع
const kindOf = (u) => (u.role === 'customer' ? 'customer' : u.accountType === 'company' ? 'company' : 'driver');
const waLink = (p) => { const d = String(p || '').replace(/\D/g, ''); return d ? 'https://wa.me/' + (d.startsWith('0') ? '2' + d : d) : ''; }; // 010... → 2010...
const PEOPLE_STATUS = ['pending', 'active', 'suspended', 'banned', 'rejected'];

function people(kind) {
  return (body, badges) => {
    let all = [], status = '', type = '', timer = null;
    render(body, html`<div class="stack">
      ${kind ? '' : html`<div class="pchips" id="types"></div>`}
      <div class="pchips" id="chips"></div>
      <div class="pl-tools"><input id="fq" type="search" class="pl-search" placeholder="${t('admin.p.search')}" aria-label="${t('admin.p.search')}" autocomplete="off">
        <button class="btn ghost sm" type="button" id="dtog" aria-expanded="false">${t('admin.p.dates')}</button><button class="btn ghost sm" type="button" id="csv">${t('admin.exportCsv')}</button></div>
      <div class="row" id="drow" hidden><label class="f">${t('admin.fin.from')}<input id="fd" type="date"></label><label class="f">${t('admin.fin.to')}<input id="fto" type="date"></label></div>
      <div id="list">${spinner()}</div></div>`);
    const inRange = () => { const f = $('#fd', body).value, tt = $('#fto', body).value; const fms = f ? new Date(f + 'T00:00:00').getTime() : 0, tms = tt ? new Date(tt + 'T23:59:59.999').getTime() : 0; return (ms) => (!fms || (ms || 0) >= fms) && (!tms || (ms || 0) <= tms); };
    const visible = () => { const ok = inRange(); return all.filter((u) => ok(u.createdAt) && (!type || kindOf(u) === type) && (!unrev || u.unreviewed)); };
    let unrev = false; // فلتر «لسه ما اتراجعش» (سواقين التفعيل الفوري)
    const chip = (attr, val, on, text, n, warn) => html`<button type="button" class="pchip${on ? ' on' : ''}${warn ? ' warn' : ''}" ${raw(`data-${attr}="${val}"`)} aria-pressed="${on}">${text}<b>${n}</b></button>`;
    const facts = (u) => {
      const k = kindOf(u), rate = ratingText(u), f = [];
      if (k === 'customer') f.push(html`<span>${t('admin.p.orders')}: <b>${u.completedOrders || 0}</b></span>`, html`<span>${t('admin.cancels')}: <b>${u.cancelCount || 0}</b></span>`);
      else {
        if (k === 'company' && u.fleetSize) f.push(html`<span>${t('admin.p.fleet')}: <b>${u.fleetSize}</b></span>`);
        if (k === 'driver' && u.vehicleType) f.push(html`<span>${t('vehicle.' + u.vehicleType)}</span>`);
        f.push(html`<span>${t('admin.trips')}: <b>${u.completedOrders || 0}</b></span>`);
        if (u.latePoints > 0) f.push(html`<span class="stamp s-pending">${t('late.pts', { n: u.latePoints })}</span>`);
        if (u.trust) f.push(trustBadge(u.trust));
      }
      f.push(html`<span>${rate}</span>`, html`<span>${fmtDate(u.createdAt)}</span>`);
      return f;
    };
    const row = (u) => {
      const k = kindOf(u), title = k === 'company' ? (u.companyName || u.name) : u.name, wa = waLink(u.phone), pend = u.status === 'pending';
      return html`<article class="pl-row" data-status="${u.status}">
        <div class="pl-av k-${k}" aria-hidden="true">${String(title || '?').trim().charAt(0)}</div>
        <div class="pl-main"><div class="pl-name"><b>${title}</b>${stamp(u.status)}${u.unreviewed ? html`<span class="stamp s-pending">${t('admin.unreviewed')}</span>` : ''}${kind ? '' : html`<span class="pl-kind k-${k}">${t(roleKey(u))}</span>`}</div>
          <div class="pl-sub"><span dir="ltr">${u.phone}</span>${k === 'company' && u.companyName ? html` · ${u.name}` : ''}${u.area ? html` · ${u.area}` : ''}</div>
          <div class="pl-facts">${facts(u)}</div></div>
        <div class="pl-acts">${u.phone ? html`<a class="btn ghost sm" href="tel:${u.phone}">${t('admin.p.call')}</a>` : ''}${wa ? html`<a class="btn ghost sm" href="${wa}" target="_blank" rel="noopener">${t('admin.p.wa')}</a>` : ''}
          ${pend ? html`<button class="btn ok sm" data-q="active" data-uid="${u.id}">${t('admin.approve')}</button><button class="btn danger sm" data-q="rejected" data-uid="${u.id}">${t('admin.reject')}</button>` : ''}
          <button class="btn sm ${pend ? 'primary' : 'ghost'}" data-id="${u.id}">${t('admin.review')}</button></div></article>`;
    };
    const paint = () => {
      const base = visible(), cnt = (s) => base.filter((u) => u.status === s).length, rows = base.filter((u) => !status || u.status === status);
      render($('#chips', body), html`${chip('status', '', !status, t('admin.p.all'), base.length)}${PEOPLE_STATUS.filter((st) => st === 'pending' || st === 'active' || cnt(st) || status === st).map((st) => chip('status', st, status === st, t('status.' + st), cnt(st), st === 'pending' && cnt(st) > 0))}${unrev || all.some((u) => u.unreviewed) ? chip('unrev', '1', unrev, t('admin.unreviewed'), all.filter((u) => u.unreviewed).length, true) : ''}`);
      if (!kind) { const ok = inRange(), pool = all.filter((u) => ok(u.createdAt)), tk = (k) => pool.filter((u) => kindOf(u) === k).length;
        render($('#types', body), html`${chip('type', '', !type, t('admin.p.all'), pool.length)}${['customer', 'driver', 'company'].map((k) => chip('type', k, type === k, t('admin.tab.' + (k === 'company' ? 'companies' : k + 's')), tk(k)))}`); }
      render($('#list', body), rows.length ? html`<div class="pl-list">${rows.map(row)}</div>${all.length >= 300 ? html`<p class="hint">${t('admin.p.cap')}</p>` : ''}`
        : html`<div class="empty">${all.length && (status || type || $('#fq', body).value) ? t('admin.noneUsers') : t('admin.p.empty.' + (kind || 'all'))}</div>`);
    };
    async function load() {
      try { all = (await api('admin/users', { kind: kind || '', status: '', q: $('#fq', body).value })).users; loadedOk($('#list', body)); paint(); }
      catch (e) { loadFail($('#list', body), e, (m) => html`<div class="empty">${m}</div>`); }
    }
    $('#fq', body).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 350); });
    ['#fd', '#fto'].forEach((sel) => $(sel, body).addEventListener('change', paint)); // فلتر التاريخ في الذاكرة (من غير فهارس مركّبة)
    $('#dtog', body).addEventListener('click', (e) => { const r = $('#drow', body); r.hidden = !r.hidden; e.currentTarget.setAttribute('aria-expanded', String(!r.hidden)); });
    $('#csv', body).addEventListener('click', () => { const rows = visible().filter((u) => !status || u.status === status);
      downloadCsv(`${kind || 'users'}-${new Date().toLocaleDateString('en-CA')}.csv`, toCsv([{ h: t('auth.name'), v: (u) => u.name }, { h: t('admin.role'), v: (u) => t(roleKey(u)) }, { h: t('auth.phone'), v: (u) => u.phone }, { h: t('admin.status'), v: (u) => t('status.' + u.status) },
        { h: t('admin.trips'), v: (u) => u.completedOrders || 0 }, { h: t('admin.rating'), v: (u) => (u.ratingCount ? (u.ratingSum / u.ratingCount).toFixed(1) : '') }, { h: t('admin.joined'), v: (u) => new Date(u.createdAt || 0).toISOString().slice(0, 10) }], rows)); });
    body.addEventListener('click', (e) => {
      if (e.target.closest('[data-unrev]')) { unrev = !unrev; return paint(); }
      const c = e.target.closest('[data-status]:not(article)'); if (c) { status = c.dataset.status; return paint(); }
      const ty = e.target.closest('[data-type]'); if (ty) { type = ty.dataset.type; return paint(); }
      const q = e.target.closest('[data-q]');
      if (q) return void busy(q, async () => { // قبول/رفض سريع من القائمة (المستندات بتتشاف من «مراجعة»)
        try {
          let reason = '';
          if (q.dataset.q === 'rejected') { reason = await promptDialog(t('admin.rejectReason'), { required: true }); if (reason === null) return; }
          await api('admin/user', { uid: q.dataset.uid, status: q.dataset.q, reason, blacklist: false });
          toast(t('common.done')); await load(); badges.now();
        } catch (er) { onError(er); }
      });
      const b = e.target.closest('button[data-id]'); if (b) userModal(all.find((u) => u.id === b.dataset.id), async () => { await load(); badges.now(); });
    });
    load();
    return () => clearTimeout(timer);
  };
}
const users = people(null), customers = people('customer'), drivers = people('driver'), companies = people('company');

// =====================================================================  طلبات الانضمام (سواقين وشركات شحن معلّقين) — مستنداتهم ظاهرة مباشرة للمراجعة
function joins(body, badges) {
  let cur = [];
  const p = gpoll(['users'], () => api('admin/users', { status: 'pending' }), 20000, ({ users: rows }) => {
    cur = rows.filter((u) => u.status === 'pending');
    render(body, cur.length ? html`<div class="stack">${cur.map((u) => html`<div class="card stack">
      <div class="row"><h3 class="grow">${u.accountType === 'company' ? (u.companyName || u.name) : u.name}</h3><span class="stamp s-pending">${t(roleKey(u))}</span></div>
      <dl class="kv"><dt>${t('auth.name')}</dt><dd>${u.name}</dd><dt>${t('auth.phone')}</dt><dd dir="ltr">${u.phone}</dd><dt>${t('auth.nationalId')}</dt><dd dir="ltr">${u.nationalId}</dd>
        ${u.role === 'driver' && u.vehicleType ? html`<dt>${t('auth.vehicleType')}</dt><dd>${t('vehicle.' + u.vehicleType)}</dd>` : ''}<dt>${t('admin.joinedAt')}</dt><dd>${fmtDate(u.createdAt)}</dd></dl>
      ${imgs([u.idRef, u.licenseRef, u.vehicleRegRef, u.vehiclePhotoRef, u.selfieRef, u.commercialRegRef, u.taxCardRef].filter(Boolean))}
      <div class="row"><button class="btn ok" data-d="active" data-id="${u.id}">${t('admin.approve')}</button><button class="btn danger" data-d="rejected" data-id="${u.id}">${t('admin.reject')}</button><button class="btn ghost sm" data-open="${u.id}">${t('admin.review')}</button></div></div>`)}</div>` : html`<div class="empty">${t('admin.noJoins')}</div>`);
    hydrate(body);
  }, { dedupe: true, onError });
  body.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) return void userModal(cur.find((u) => u.id === o.dataset.open), async () => { await p.now?.(); badges.now(); });
    const b = e.target.closest('[data-d]'); if (!b) return;
    busy(b, async () => {
      try {
        let reason = '';
        if (b.dataset.d === 'rejected') { reason = await promptDialog(t('admin.rejectReason'), { required: true }); if (reason === null) return; }
        await api('admin/user', { uid: b.dataset.id, status: b.dataset.d, reason, blacklist: false });
        toast(t('common.done')); await p.now?.(); badges.now();
      } catch (er) { onError(er); }
    });
  });
  return p;
}

// لوحة مراجعة مستندات السواق/الشركة (الأدمن بيقبل/يرفض/يطلب، والسيرفر هو اللي بيفرض البوابة)
const docStatusKey = (st) => 'admin.docs.st.' + st;
function docsPanel(u) {
  const rows = docRows(u, state.settings);
  if (!rows.length) return html`<div class="empty">${t('admin.docs.none')}</div>`;
  return html`<div class="stack">${rows.map((r) => html`<div class="card stack" data-docrow="${r.key}">
    <div class="row" style="flex-wrap:wrap;gap:.5rem"><b class="grow">${t(r.label)}</b>
      ${r.state ? html`<span class="muted small">${t('admin.docs.s.' + r.state)}</span>` : ''}<span class="stamp s-${r.status === 'approved' ? 'active' : r.status === 'rejected' ? 'banned' : 'pending'}">${t(docStatusKey(r.status))}</span></div>
    ${r.ref ? imgs([r.ref]) : ''}${r.reason ? html`<p class="small">${t('admin.docs.reason')}: ${r.reason}</p>` : ''}
    ${r.actions.length || r.requestKey ? html`<div class="row" style="gap:.5rem;flex-wrap:wrap">
      ${r.actions.includes('approve') ? html`<button type="button" class="btn ok sm" data-dd="approve" data-doc="${r.key}">${t('admin.docs.approve')}</button>` : ''}
      ${r.actions.includes('reject') ? html`<button type="button" class="btn danger sm" data-dd="reject" data-doc="${r.key}">${t('admin.docs.reject')}</button>` : ''}
      ${r.actions.includes('request') ? html`<button type="button" class="btn ghost sm" data-dd="request" data-doc="${r.key}">${t('admin.docs.request')}</button>` : ''}
      ${r.requestKey ? html`<button type="button" class="btn ghost sm" data-dd="request" data-doc="${r.requestKey}">${t('admin.docs.request')}</button>` : ''}</div>` : ''}</div>`)}</div>`;
}
// حالة البوابة + زرار التفعيل (بيتعطّل لحد ما كل المطلوب يتقبل، وفيه تجاوز صريح)
function activateBox(u) {
  const live = u.status === 'active';
  if (live && u.role !== 'driver') return html``;
  const pause = live ? html`<span class="hint">${t('admin.pauseHint')}</span><button class="btn danger" data-s="pending">${t('admin.pauseDriver')}</button>` : '';
  if (live && !u.unreviewed) return html`${pause}`;
  const miss = u.role === 'driver' ? docsGate(u, state.settings) : [];
  const names = miss.map((m) => `${m.doc === 'proof' ? t('admin.docs.proof') : t({ idFront: 'auth.idFront', idBack: 'auth.idBack', license: 'auth.license', vehiclePhoto: 'auth.vehiclePhoto', vehicleReg: 'auth.vehicleReg', selfie: 'auth.selfieId' }[m.doc] || 'admin.documents')} (${t(docStatusKey(m.why))})`).join('، ');
  return html`${u.role === 'driver' ? html`<p class="${miss.length ? 'err' : 'hint'}" id="gateMsg">${miss.length ? t('admin.docs.gateMissing', { list: names }) : t('admin.docs.gateOk')}</p>` : ''}
    <button class="btn ok" data-s="active" ${miss.length ? 'disabled' : ''}>${t(live ? 'admin.confirmReview' : 'admin.approve')}</button>
    ${miss.length ? html`<button class="btn danger" data-s="active" data-force="1">${t('admin.docs.force')}</button>` : ''}
    ${pause}`;
}

function userModal(u, reload) {
  if (!u) return;
  const docsRefs = [['auth.idPhoto', u.idRef], ['auth.license', u.licenseRef], ['auth.vehicleReg', u.vehicleRegRef], ['auth.vehiclePhoto', u.vehiclePhotoRef], ['auth.selfieId', u.selfieRef], ['auth.officialDoc', u.commercialRegRef], ['auth.taxCard', u.taxCardRef]].filter(([, r]) => r);
  const { el, close } = openModal(html`<div class="row"><h3 class="grow">${u.name}</h3>${stamp(u.status)}</div>
    <dl class="kv"><dt>${t('admin.role')}</dt><dd>${t(roleKey(u))}</dd><dt>${t('auth.phone')}</dt><dd dir="ltr">${u.phone} ${u.phoneVerified ? '✓' : ''}</dd>
      <dt>${t('auth.nationalId')}</dt><dd dir="ltr">${u.nationalId}</dd><dt>${t('auth.email')}</dt><dd dir="ltr">${u.email}</dd><dt>${t('auth.area')}</dt><dd>${u.area || '—'}</dd>
      ${u.vehicleType ? html`<dt>${t('auth.vehicleType')}</dt><dd>${t('vehicle.' + u.vehicleType)}</dd>` : ''}${u.companyName ? html`<dt>${t('auth.companyName')}</dt><dd>${u.companyName}</dd>` : ''}
      ${u.trust ? html`<dt>${t('trust.title')}</dt><dd>${trustBadge(u.trust)}</dd>` : ''}<dt>${t('admin.trips')}</dt><dd>${u.completedOrders || 0}</dd><dt>${t('admin.cancels')}</dt><dd>${u.cancelCount || 0}</dd>${u.role === 'driver' ? html`<dt>${t('late.points')}</dt><dd>${u.latePoints || 0}</dd>` : ''}<dt>${t('admin.rating')}</dt><dd>${ratingText(u)}</dd>
      ${u.statusReason ? html`<dt>${t('status.reason')}</dt><dd>${u.statusReason}</dd>` : ''}</dl>
    <h3 style="margin-top:1rem">${t('admin.documents')}</h3>
    ${u.role === 'driver' ? html`<div id="docsBox">${docsPanel(u)}</div>` : html`<div class="stack">${docsRefs.map(([k, r]) => html`<div><div class="muted small">${t(k)}</div>${imgs([r])}</div>`)}</div>`}
    ${u.role === 'driver' && u.status !== 'active' ? html`<div id="ordersBox"></div>` : ''}
    ${u.accountType === 'company' ? html`<h3 style="margin-top:1rem">${t('fleet.listTitle')}</h3><div id="fleetBox">${spinner()}</div>` : ''}
    ${u.role === 'driver' ? html`<h3 style="margin-top:1rem">${t('late.adminTitle')}</h3><div id="lateBox">${spinner()}</div>` : ''}
    <label class="f" style="margin-top:1rem">${t('admin.reason')}<input id="reason"></label>
    <label class="row" style="margin-top:.5rem"><input type="checkbox" id="bl"> <span class="small">${t('admin.addBlacklist')}</span></label>
    <div class="action" style="margin-top:1rem"><h3>${t('admin.profileEdit')}</h3>
      <p class="hint">${t('admin.profileEditLast')}: ${u.profileEditedAt ? fmtDate(u.profileEditedAt) : '—'}</p>
      <label class="f" style="max-width:260px">${t('admin.profileEditCustom')}<input id="peDays" type="number" min="0" max="365" value="${u.profileEditDays ?? ''}" placeholder="—"></label>
      <div class="row" style="margin-top:.5rem"><button class="btn ghost sm" type="button" data-pe="save">${t('common.save')}</button><button class="btn ok sm" type="button" data-pe="unlock">${t('admin.profileEditUnlock')}</button></div>
      <p class="err" id="peerr" role="alert"></p></div>
    <div class="row end"><button class="btn ghost" data-s="close">${t('common.close')}</button>
      <span id="actBox" class="row" style="gap:.5rem;flex-wrap:wrap">${activateBox(u)}</span>
      ${u.status === 'pending' ? html`<button class="btn danger" data-s="rejected">${t('admin.reject')}</button>` : ''}
      ${u.status !== 'banned' ? html`<button class="btn danger" data-s="banned">${t('admin.ban')}</button>` : ''}</div>`, { wide: true });
  hydrate(el);
  if (u.role === 'driver') api('late/list', { uid: u.id }).then((r) => { // نقاط التأخير اللي العميل سجّلها (الحظر من الزرار اللي تحت، والمسح من هنا)
    render($('#lateBox', el), html`<p>${t('late.points')}: <b>${r.points}</b> ${state.settings?.latePointsLimit > 0 && r.points >= state.settings.latePointsLimit ? html`<span class="stamp s-banned">${t('late.reviewNeeded')}</span>` : ''}</p>
      ${r.items.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('order.title')}</th><th>${t('late.kind')}</th><th>${t('late.due')}</th><th>${t('late.graceShort')}</th><th>${t('late.when')}</th></tr></thead>
        <tbody>${r.items.map((i) => html`<tr><td><a href="#/order/${i.orderId}">${orderNo(i.orderId)}</a></td><td>${t('late.' + i.kind)}</td><td class="small">${fmtDate(i.dueAt)}</td><td>${fmtNum(i.graceMin, 0)} ${t('late.min')}</td><td class="small">${fmtDate(i.at)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted small">${t('late.none')}</p>`}
      ${r.points ? html`<button class="btn ghost sm" type="button" data-late="clear">${t('late.clear')}</button>` : ''}`);
  }).catch(() => {});
  const loadOrders = () => { const box = $('#ordersBox', el); if (box) api('admin/driver-orders', { uid: u.id }).then(({ orders }) => {
    render(box, orders.length ? html`<h3 style="margin-top:1rem">${t('admin.stuckTitle')}</h3><p class="hint">${t('admin.stuckHint')}</p><div class="stack">${orders.map((o) => html`<div class="card row" style="flex-wrap:wrap;gap:.5rem">
      <span class="grow"><a href="#/order/${o.id}">${orderNo(o.id)}</a> · ${t('status.' + o.status)} · ${fmtMoney(o.amount)}<br><span class="small muted">${o.customerName} <a dir="ltr" href="tel:${o.customerPhone}">${o.customerPhone}</a></span></span>
      ${o.canCancel ? html`<button type="button" class="btn danger sm" data-oc="${o.id}">${t('admin.cancelOrder')}</button>` : ''}</div>`)}</div>` : '');
  }).catch((er) => { box.textContent = errMsg(er); }); };
  loadOrders();
  if (u.accountType === 'company') api('admin/fleet', { uid: u.id }).then(({ drivers }) => { // سواقين الشركة ببياناتهم ومستنداتهم (حتى الموقوفين: السجل بيفضل)
    render($('#fleetBox', el), drivers.length ? html`<div class="stack">${drivers.map((d) => html`<div class="card stack"><div class="row"><b class="grow">${d.name}</b>${d.active ? '' : html`<span class="stamp s-banned">${t('fleet.removed')}</span>`}</div>
      <div class="muted small" dir="ltr">${d.phone} · ${d.nationalId} · ${d.plate}</div>${imgs([d.idRef, d.licenseRef, d.vehiclePhotoRef])}</div>`)}</div>` : html`<div class="empty">${t('fleet.empty')}</div>`);
    hydrate($('#fleetBox', el));
  }).catch((er) => { const b = $('#fleetBox', el); if (b) b.textContent = errMsg(er); });
  el.addEventListener('click', (e) => {
    const dd = e.target.closest('[data-dd]');
    if (dd) return void busy(dd, async () => {
      const doc = dd.dataset.doc, action = dd.dataset.dd; let reason = '';
      if (action === 'reject') { reason = await promptDialog(t('admin.docs.rejectReason'), { required: true }); if (reason === null) return; }
      try {
        const r = await api('admin/driver-doc', { uid: u.id, doc, action, ...(reason ? { reason } : {}) });
        u.docsReview = r.review || u.docsReview; // الحالة الفعلية من السيرفر
        if (r.paused) { toast(t('admin.pausedNow')); close(); return void reload(); }
        render($('#docsBox', el), docsPanel(u)); hydrate($('#docsBox', el)); render($('#actBox', el), activateBox(u));
        toast(t('common.done'));
      } catch (er) { toast(errMsg(er), true); }
    });
    const pe = e.target.closest('[data-pe]');
    if (pe) return void busy(pe, async () => {
      try {
        if (pe.dataset.pe === 'unlock') await api('admin/profile-edit', { uid: u.id, unlock: true });
        else { const raw = $('#peDays', el).value.trim(); await api('admin/profile-edit', { uid: u.id, days: raw === '' ? null : Number(raw) }); }
        toast(t('common.done')); close(); reload();
      } catch (er) { $('#peerr', el).textContent = errMsg(er); }
    });
    const lc = e.target.closest('[data-late]');
    if (lc) return void busy(lc, async () => {
      if (!(await confirmDialog(t('late.clearConfirm'), { ok: t('late.clear') }))) return;
      try { await api('admin/late_clear', { uid: u.id, note: $('#reason', el).value.trim() }); toast(t('common.done')); close(); reload(); } catch (er) { toast(errMsg(er), true); }
    });
    const oc = e.target.closest('[data-oc]');
    if (oc) return void busy(oc, async () => {
      const note = await promptDialog(t('admin.cancelOrderReason'), { required: true }); if (note === null) return;
      try { await api('admin/order-cancel', { orderId: oc.dataset.oc, note }); toast(t('common.done')); loadOrders(); } catch (er) { toast(errMsg(er), true); }
    });
    const b = e.target.closest('[data-s]'); if (!b) return; if (b.dataset.s === 'close') return close();
    busy(b, async () => {
      const force = b.dataset.force === '1';
      if (force && !(await confirmDialog(t('admin.docs.forceConfirm'), { danger: true, ok: t('admin.docs.force') }))) return;
      await api('admin/user', { uid: u.id, status: b.dataset.s, reason: $('#reason', el).value, blacklist: $('#bl', el).checked, ...(force ? { force: true } : {}) });
      toast(t('common.done')); close(); reload();
    });
  });
}

// =====================================================================  كل الطلبات (بحث + عرض المزيد + تصدير)
function orders(body) {
  let limit = 100, q = '', last = [], tm;
  render(body, html`<div class="row" style="margin-bottom:1rem"><select id="fs" style="max-width:220px"><option value="">${t('admin.allStatus')}</option>${['awaiting_payment', 'open', 'accepted', 'payment_review', 'paid', 'heading_pickup', 'picked_up', 'in_transit', 'delivered', 'completed', 'disputed', 'resolved', 'cancelled'].map((s) => html`<option value="${s}">${t('status.' + s)}</option>`)}</select>
    <input id="qs" type="search" placeholder="${t('admin.searchOrders')}" style="max-width:240px"><input id="od" type="date" style="max-width:150px" aria-label="${t('admin.fin.from')}" title="${t('admin.fin.from')}"><input id="ot" type="date" style="max-width:150px" aria-label="${t('admin.fin.to')}" title="${t('admin.fin.to')}"><button class="btn ghost sm" id="csv">${t('admin.exportCsv')}</button></div><div id="tbl">${spinner()}</div><div class="row" id="more" hidden style="justify-content:center;margin-top:1rem"><button class="btn ghost" id="moreb">${t('admin.loadMore')}</button></div>`);
  const sel = $('#fs', body), qs = $('#qs', body), more = $('#more', body);
  const inRange = () => { const f = $('#od', body).value, tt = $('#ot', body).value; const fms = f ? new Date(f + 'T00:00:00').getTime() : 0, tms = tt ? new Date(tt + 'T23:59:59.999').getTime() : 0; return (ms) => (!fms || (ms || 0) >= fms) && (!tms || (ms || 0) <= tms); };
  const lookup = () => /^[A-Za-z0-9]{15,40}$/.test(q) || q.replace(/\D/g, '').length >= 8; // رقم طلب كامل أو موبايل: بحث مباشر بدل آخر 300 طلب
  const p = gpoll(['orders'], () => (lookup() ? api('admin/find', { q }) : api('orders/list', { status: sel.value, q, limit, from: $('#od', body).value, to: $('#ot', body).value })), 15000, ({ orders: rows }) => {
    const ok = inRange(), shown = rows.filter((o) => ok(o.createdAt));
    last = shown; // التصدير بيطلع النتائج المعروضة (بعد فلتر التاريخ)
    more.hidden = !(rows.length >= limit && limit < 300 && !q);
    render($('#tbl', body), shown.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>${t('admin.status')}</th><th>${t('order.customer')}</th><th>${t('order.driver')}</th><th>${t('order.price')}</th><th>${t('admin.date')}</th><th></th></tr></thead>
      <tbody>${shown.map((o) => html`<tr><td>${orderNo(o.id)}</td><td>${stamp(o.status, o.service, o.direct)}</td><td>${o.customerName}</td><td>${o.driverName || '—'}</td><td class="num">${fmtMoney(o.price)}</td><td class="small">${fmtDate(o.createdAt)}</td><td><a class="btn sm ghost" href="#/order/${o.id}">${t('admin.open')}</a></td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.noneOrders')}</div>`);
  }, { dedupe: true, onError });
  ['#od', '#ot'].forEach((s) => $(s, body).addEventListener('change', () => p.now()));
  sel.addEventListener('change', () => { limit = 100; p.now(); });
  qs.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { q = qs.value.trim(); limit = 100; p.now(); }, 350); }); // بحث بعد ما تبطّل تكتب
  $('#moreb', body).addEventListener('click', () => { limit = Math.min(300, limit + 100); p.now(); });
  $('#csv', body).addEventListener('click', () => downloadCsv('orders.csv', toCsv([
    { h: '#', v: (o) => orderNo(o.id) }, { h: t('admin.status'), v: (o) => t('status.' + o.status) }, { h: t('order.customer'), v: (o) => o.customerName }, { h: t('auth.phone'), v: (o) => o.customerPhone },
    { h: t('order.driver'), v: (o) => o.driverName }, { h: t('order.price'), v: (o) => o.price }, { h: t('admin.date'), v: (o) => new Date(o.createdAt).toISOString() },
  ], last)));
  return p;
}

// =====================================================================  طلبات السحب (تحديد عدّة طلبات وتأكيدها مرة واحدة + تصدير)
function withdrawals(body) {
  const sel = new Set(); let last = [];
  const upd = () => { const b = $('#batch', body); if (b) { b.disabled = !sel.size; b.textContent = t('admin.payBatch', { n: sel.size }); } };
  const p = gpoll(['withdrawals'], () => api('admin/withdrawals'), 15000, ({ withdrawals: rows }) => {
    last = rows;
    for (const id of [...sel]) if (!rows.some((w) => w.id === id && w.status === 'pending')) sel.delete(id); // اللي اتعالج مبقاش متحدد
    render(body, rows.length ? html`<div class="row" style="margin-bottom:1rem"><button class="btn ok" id="batch" disabled>${t('admin.payBatch', { n: sel.size })}</button><button class="btn ghost sm" id="csv">${t('admin.exportCsv')}</button></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>${t('admin.date')}</th><th>${t('order.driver')}</th><th>${t('wallet.amount')}</th><th>${t('wallet.method')}</th><th>${t('wallet.account')}</th><th>${t('admin.status')}</th><th></th></tr></thead>
      <tbody>${rows.map((w) => html`<tr><td>${w.status === 'pending' ? html`<input type="checkbox" data-sel="${w.id}" ${sel.has(w.id) ? 'checked' : ''} aria-label="${t('admin.selectPending')}">` : ''}</td><td class="small">${fmtDate(w.createdAt)}</td><td>${w.name}<div class="small muted" dir="ltr">${w.phone}</div></td><td class="num"><b>${fmtMoney(w.amount)}</b></td><td>${t('method.' + w.method)}</td><td dir="ltr">${w.account}</td><td>${stamp(w.status)}</td>
      <td>${w.status === 'pending' ? html`<div class="row"><button class="btn sm ok" data-a="paid" data-id="${w.id}">${t('admin.markPaid')}</button><button class="btn sm danger" data-a="reject" data-id="${w.id}">${t('admin.reject')}</button></div>` : w.note || ''}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.noneWithdrawals')}</div>`);
    upd();
  }, { dedupe: true, onError });
  body.addEventListener('change', (e) => { const c = e.target.closest('[data-sel]'); if (!c) return; if (c.checked) sel.add(c.dataset.sel); else sel.delete(c.dataset.sel); upd(); });
  body.addEventListener('click', (e) => {
    if (e.target.closest('#csv')) return downloadCsv('withdrawals.csv', toCsv([
      { h: t('admin.date'), v: (w) => new Date(w.createdAt).toISOString() }, { h: t('order.driver'), v: (w) => w.name }, { h: t('auth.phone'), v: (w) => w.phone }, { h: t('wallet.amount'), v: (w) => w.amount },
      { h: t('wallet.method'), v: (w) => t('method.' + w.method) }, { h: t('wallet.account'), v: (w) => w.account }, { h: t('admin.status'), v: (w) => w.status },
    ], last));
    const bb = e.target.closest('#batch');
    if (bb) return busy(bb, async () => { // تأكيد تحويل عدّة طلبات مرة واحدة (بنكلّم السيرفر طلب طلب، وبنعرض كام نجح وكام فشل)
      const ids = [...sel], total = last.filter((w) => sel.has(w.id)).reduce((a, w) => a + w.amount, 0);
      if (!ids.length || !(await confirmDialog(t('admin.confirmBatch', { n: ids.length, total: fmtMoney(total) })))) return;
      let ok = 0, fail = 0;
      for (const id of ids) { try { await api('admin/withdrawal', { id, action: 'paid', note: '' }); ok++; sel.delete(id); } catch { fail++; } }
      toast(t('admin.batchDone', { ok, fail }), fail > 0); await p.now();
    });
    const b = e.target.closest('[data-a]'); if (!b) return;
    busy(b, async () => {
      let note = '';
      if (b.dataset.a === 'reject') { note = await promptDialog(t('admin.rejectReason'), { required: true }); if (note === null) return; }
      else if (!(await confirmDialog(t('admin.confirmTransfer')))) return;
      await api('admin/withdrawal', { id: b.dataset.id, action: b.dataset.a, note }); toast(t('common.done')); await p.now();
    });
  });
  return p;
}

// =====================================================================  الاسترجاع (تحويل يدوي على InstaPay)
function refunds(body) {
  let last = [];
  const p = gpoll(['refunds'], () => api('admin/refunds'), 15000, ({ refunds: rows }) => {
    last = rows;
    render(body, rows.length ? html`<div class="row" style="margin-bottom:1rem"><button class="btn ghost sm" id="csv">${t('admin.exportCsv')}</button></div><div class="table-wrap"><table><thead><tr><th>${t('admin.date')}</th><th>${t('order.customer')}</th><th>#</th><th>${t('wallet.amount')}</th><th>${t('admin.reason')}</th><th>${t('admin.status')}</th><th></th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><td class="small">${fmtDate(r.createdAt)}</td><td>${r.customerName}<div class="small muted" dir="ltr">${r.customerPhone}</div></td><td><a href="#/order/${r.orderId}">${orderNo(r.orderId)}</a></td><td class="num"><b>${fmtMoney(r.amount)}</b></td><td>${t('refund.reason.' + r.reason)}</td>
      <td><span class="stamp s-${r.status === 'paid' ? 'active' : 'pending'}">${t(r.status === 'paid' ? 'refund.done' : 'refund.wait')}</span></td>
      <td>${r.status === 'pending' ? html`<button class="btn sm ok" data-id="${r.id}" data-amount="${r.amount}">${t('admin.markRefunded')}</button>` : r.note || ''}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.noneRefunds')}</div>`);
  }, { dedupe: true, onError });
  body.addEventListener('click', (e) => {
    if (e.target.closest('#csv')) return downloadCsv('refunds.csv', toCsv([
      { h: t('admin.date'), v: (r) => new Date(r.createdAt).toISOString() }, { h: t('order.customer'), v: (r) => r.customerName }, { h: t('auth.phone'), v: (r) => r.customerPhone }, { h: '#', v: (r) => orderNo(r.orderId) },
      { h: t('wallet.amount'), v: (r) => r.amount }, { h: t('admin.reason'), v: (r) => r.reason }, { h: t('admin.status'), v: (r) => r.status },
    ], last));
    const b = e.target.closest('[data-id]'); if (!b) return;
    busy(b, async () => {
      const note = await promptDialog(t('admin.confirmRefund', { amount: fmtMoney(b.dataset.amount) }) + ' — ' + t('order.payRef'));
      if (note === null) return;
      await api('admin/refund', { id: b.dataset.id, note }); toast(t('common.done')); await p.now();
    });
  });
  return p;
}

// =====================================================================  البلاغات والطوارئ
function reports(body, badges) {
  const tel = (p) => (p ? html`<a href="tel:${String(p).replace(/[^0-9+]/g, '')}" dir="ltr">${p}</a>` : '—');
  const who = (x) => html`${x?.name || '—'} ${tel(x?.phone)}`;
  const p = gpoll(['reports'], () => api('admin/reports'), 10000, ({ reports: rs, sos }) => {
    render(body, html`<div class="stack">
      <h3>${t('admin.sosTitle')}</h3>
      ${sos.length ? sos.map((e) => html`<div class="card ${e.status === 'open' ? 'sos-card' : 'flat'}"><div class="row"><b>${orderNo(e.orderId)}</b><a class="small" href="#/order/${e.orderId}">${t('admin.open')}</a><span class="grow"></span>
        <span class="stamp s-${e.status === 'open' ? 'disputed' : 'completed'}">${e.status === 'open' ? t('admin.sosTitle') : t('admin.handled')}</span></div>
        <dl class="kv"><dt>${t('admin.sosBy')}</dt><dd>${who(e.by)}</dd><dt>${t('order.customer')}</dt><dd>${who(e.customer)}</dd><dt>${t('order.driver')}</dt><dd>${who(e.driver)}</dd>
        <dt>${t('admin.location')}</dt><dd>${e.lat != null ? html`<a href="https://www.openstreetmap.org/?mlat=${e.lat}&mlon=${e.lng}#map=17/${e.lat}/${e.lng}" target="_blank" rel="noopener">${fmtNum(e.lat, 4)}, ${fmtNum(e.lng, 4)}</a>` : '—'} · ${fmtDate(e.updatedAt)}</dd>
        ${e.pickup?.address ? html`<dt>${t('order.pickup')}</dt><dd>${e.pickup.address}</dd>` : ''}${e.note ? html`<dt>${t('admin.reason')}</dt><dd>${e.note}</dd>` : ''}</dl>
        ${e.status === 'open' ? html`<button class="btn ok sm" data-sos="${e.id}">${t('admin.handled')}</button>` : ''}</div>`) : html`<p class="muted">—</p>`}
      <h3 style="margin-top:1rem">${t('admin.reportsTitle')}</h3>
      ${rs.length ? rs.map((r) => html`<div class="card"><div class="row"><b>${orderNo(r.orderId)}</b><a class="small" href="#/order/${r.orderId}">${t('admin.open')}</a><span class="grow"></span>${stamp(r.status === 'open' ? 'pending' : r.status === 'resolved' ? 'active' : 'rejected')}</div>
        <p><b>${t('report.reason.' + r.reason)}</b> <span class="muted small">· ${fmtDate(r.createdAt)}</span></p>${r.details ? html`<p>${r.details}</p>` : ''}
        <dl class="kv"><dt>${t('admin.reporter')}</dt><dd>${who(r.reporter)}</dd><dt>${t('admin.reportedUser')}</dt><dd>${who(r.target)}</dd></dl>
        ${r.context?.chat?.length ? html`<details class="muted small"><summary>${t('chat.title')} (${r.context.chat.length})</summary><ul class="log">${r.context.chat.map((m) => html`<li><span><b>${t('chat.' + m.from)}:</b> ${m.body}</span><span>${fmtDate(m.at)}</span></li>`)}</ul></details>` : ''}
        ${r.adminNote ? html`<p class="small"><b>${t('admin.reason')}:</b> ${r.adminNote}</p>` : ''}
        ${r.status === 'open' ? html`<div class="row" style="margin-top:.6rem"><button class="btn ok sm" data-rep="${r.id}" data-a="resolve">${t('admin.resolve')}</button><button class="btn ghost sm" data-rep="${r.id}" data-a="dismiss">${t('admin.dismiss')}</button>
          <button class="btn ghost sm" data-user="${r.target.uid}" data-s="pending">${t('admin.suspendUser')}</button><button class="btn danger sm" data-user="${r.target.uid}" data-s="banned">${t('admin.banUser')}</button></div>` : ''}</div>`) : html`<div class="empty">${t('admin.noneReports')}</div>`}</div>`);
  }, { dedupe: true, onError });
  body.addEventListener('click', (e) => {
    const sos = e.target.closest('[data-sos]'), rep = e.target.closest('[data-rep]'), usr = e.target.closest('[data-user]');
    const done = async () => { toast(t('common.done')); await p.now(); badges?.now?.(); };
    if (sos) busy(sos, async () => { const note = await promptDialog(t('admin.noteHint')); if (note === null) return; await api('admin/sos-handle', { id: sos.dataset.sos, note }); await done(); });
    if (rep) busy(rep, async () => { const note = await promptDialog(t('admin.noteHint')); if (note === null) return; await api('admin/report', { id: rep.dataset.rep, action: rep.dataset.a, note }); await done(); });
    if (usr) busy(usr, async () => { const note = await promptDialog(t('admin.reason'), { required: true }); if (note === null) return; await api('admin/user', { uid: usr.dataset.user, status: usr.dataset.s, reason: note }); await done(); });
  });
  return p;
}

// =====================================================================  النزاعات
function disputes(body) {
  const p = gpoll(['disputes', 'orders'], () => api('admin/disputes'), 15000, ({ disputes: rows }) => {
    if (!rows.length) { render(body, html`<div class="empty">${t('admin.noneDisputes')}</div>`); return; }
    render(body, html`<div class="stack">${rows.map((d) => html`<div class="card"><div class="row"><b>${orderNo(d.orderId)}</b><a href="#/order/${d.orderId}" class="small">${t('admin.open')}</a><span class="grow"></span>${stamp(d.status)}</div>
      <p><b>${t('dispute.reason.' + d.reason)}</b> — <span class="muted small">${t('dispute.openedBy')}: ${t('auth.role' + (d.openedByRole === 'driver' ? 'Driver' : 'Customer'))} · ${fmtDate(d.createdAt)}</span></p>
      ${d.details ? html`<p>${d.details}</p>` : ''}${d.evidence?.length ? imgs(d.evidence) : ''}
      ${d.chat?.length ? html`<details class="muted small"><summary>${t('chat.title')} (${d.chat.length})</summary><ul class="log">${d.chat.map((m) => html`<li><span><b>${t('chat.' + m.from)}:</b> ${m.body}</span><span>${fmtDate(m.at)}</span></li>`)}</ul></details>` : ''}
      ${d.order ? html`<details class="muted small"><summary>${t('dispute.orderContext')}</summary><dl class="kv" style="margin:.6rem 0"><dt>${t('order.price')}</dt><dd>${fmtMoney(d.order.price)}</dd><dt>${t('order.customer')}</dt><dd>${d.order.customerName} <span dir="ltr">${d.order.customerPhone}</span></dd><dt>${t('order.driver')}</dt><dd>${d.order.driverName} <span dir="ltr">${d.order.driverPhone}</span></dd></dl>
        ${imgs([...(d.order.photos || []), d.order.pickupPhoto, d.order.deliveryPhoto])}<ul class="log">${(d.order.log || []).map((l) => html`<li><span>${t('status.' + l.status)}${l.lat ? html` <a href="https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lng}#map=17/${l.lat}/${l.lng}" target="_blank" rel="noopener">📍</a>` : ''}</span><span>${fmtDate(l.at)}</span></li>`)}</ul></details>` : ''}
      ${d.status === 'open' ? html`<div class="action" style="margin-top:1rem"><div class="grid-2"><label class="f">${t('dispute.decision')}<select data-f="dec"><option value="refund">${t('dispute.decision.refund')}</option><option value="release">${t('dispute.decision.release')}</option><option value="split">${t('dispute.decision.split')}</option></select></label>
        <label class="f" data-f="pctw" hidden>${t('dispute.customerPct')}<input type="number" data-f="pct" min="1" max="99" value="50"></label></div>
        <label class="f" style="margin-top:.6rem">${t('dispute.note')}<textarea data-f="note" maxlength="500"></textarea></label><button class="btn primary" style="margin-top:.6rem" data-resolve="${d.id}">${t('dispute.resolve')}</button></div>`
        : html`<div class="action good" style="margin-top:1rem"><b>${t('dispute.decision.' + d.decision)}</b>${d.decision === 'split' ? ` (${d.customerPct}% ${t('dispute.toCustomer')})` : ''} — ${t('dispute.refundDue')}: <b>${fmtMoney(d.customerRefund)}</b> · ${t('order.driverNet')}: <b>${fmtMoney(d.driverNet)}</b>
        ${d.note ? html`<p class="small">${d.note}</p>` : ''}${d.customerRefund > 0 ? (d.refundPaid ? html`<p class="small">✓ ${t('dispute.refundDone')}</p>` : html`<button class="btn sm ok" data-refund="${d.id}">${t('dispute.markRefunded')}</button>`) : ''}</div>`}</div>`)}</div>`);
    hydrate(body);
  }, { dedupe: true, onError });
  body.addEventListener('change', (e) => { if (e.target.matches('[data-f=dec]')) e.target.closest('.action').querySelector('[data-f=pctw]').hidden = e.target.value !== 'split'; });
  body.addEventListener('click', (e) => {
    const r = e.target.closest('[data-resolve]'), f = e.target.closest('[data-refund]');
    if (r) { const c = r.closest('.action'); busy(r, async () => {
      if (!(await confirmDialog(t('dispute.confirmResolve'), { danger: true }))) return;
      await api('admin/dispute', { id: r.dataset.resolve, decision: $('[data-f=dec]', c).value, customerPct: $('[data-f=pct]', c).value, note: $('[data-f=note]', c).value }); toast(t('common.done')); await p.now();
    }); }
    if (f) busy(f, async () => { await api('admin/dispute-refund', { id: f.dataset.refund }); toast(t('common.done')); await p.now(); });
  });
  return p;
}

// =====================================================================  الإعدادات (تسعير + عمولة) — الفحص النهائي على السيرفر
// =====================================================================  الدفع عند الاستلام (كشوف السواقين + التحويل للمرسلين)
// =====================================================================  غرامات العملاء وتعويض السواقين: اعتراضات + قرارات + تصحيح
function fines(body) {
  let dead = false;
  const claimRow = (x, actions) => html`<div class="card stack"><div class="row"><b class="grow">${orderNo(x.orderId)} · ${t('fine.kind.' + x.kind)}</b><b>${fmtMoney(x.amount)}</b><span class="${['applied', 'open', 'customer_paid'].includes(x.status) ? 'no-t' : 'ok-t'}"><b>${t('fine.claim.' + x.status)}</b></span></div>
    <p class="muted small">${t('admin.dc.title')}: <b>${x.driverName || x.driverId}</b> → <b>${x.customerName || x.customerId}</b> · ${fmtDate(x.createdAt)}${x.status === 'applied' ? html` · ${t('fine.driverCredit')}: ${fmtMoney(x.credit)} · ${fmtMoney(x.remaining)}` : ''}</p>${x.objectNote ? html`<p class="small"><b>${t('fine.objectBtn')}:</b> ${x.objectNote}</p>` : ''}
    ${actions ? html`<div class="row">${actions}</div>` : ''}</div>`;
  const btns = (x) => html`${x.status === 'applied' ? html`<button class="btn ok sm" data-fn="waive" data-id="${x.id}">${t('admin.fines.waive')}</button><button class="btn ghost sm" data-fn="settle" data-id="${x.id}">${t('admin.fines.settle')}</button>` : ''}${['open', 'customer_paid', 'applied'].includes(x.status) ? html`<button class="btn danger sm" data-fn="reject" data-id="${x.id}">${t('admin.fines.reject')}</button>` : ''}`;
  async function load() {
    let d; try { d = await api('admin/fines/list', {}); } catch (e) { if (!dead) loadFail(body, e); return; }
    if (dead) return; loadedOk(body);
    render(body, html`<div class="card stack"><h3>${t('admin.fines.title')}</h3><p class="hint">${t('admin.fines.hint')}</p></div>
      <div class="card stack"><h3>${t('admin.fines.objected')}</h3>${d.objected.length ? d.objected.map((x) => claimRow(x, btns(x))) : html`<div class="empty">${t('admin.fines.noObjected')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.fines.customers')}</h3>${d.customers.length ? d.customers.map((u) => html`<div class="row" style="padding:.4rem 0;border-bottom:1px solid var(--rule)"><b class="grow">${u.name || u.id}<br><span class="muted small" dir="ltr">${u.phone || ''}</span></b><b>${fmtMoney(u.due)}</b><button class="btn sm ghost" data-fn="adjust" data-uid="${u.id}" data-due="${u.due}">${t('admin.fines.adjust')}</button></div>`) : html`<div class="empty">${t('admin.fines.noCustomers')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.fines.recent')}</h3>${d.recent.length ? d.recent.map((x) => claimRow(x, btns(x))) : html`<div class="empty">${t('fine.none')}</div>`}</div>`);
    hydrate(body);
  }
  const onClick = async (e) => {
    const b = e.target.closest('[data-fn]'); if (!b) return;
    try {
      if (b.dataset.fn === 'adjust') {
        const v = await promptDialog(t('admin.fines.adjustAsk') + ` (${b.dataset.due})`, { required: true }); if (v === null) return;
        const due = Number(v); if (!Number.isInteger(due) || due < 0) { toast(t('err.bad_input'), true); return; }
        const note = await promptDialog(t('admin.fines.adjustNote'), { required: true }); if (!note) return;
        await api('admin/fines/adjust', { uid: b.dataset.uid, due, note });
      } else {
        const note = await promptDialog(t('admin.fines.reasonAsk'), { required: b.dataset.fn === 'reject' }); if (note === null || (b.dataset.fn === 'reject' && !note)) return;
        await api('admin/fines/decide', { id: b.dataset.id, action: b.dataset.fn, note: note || '' });
      }
      toast(t('admin.dc.done')); load();
    } catch (err) { onError(err); }
  };
  body.addEventListener('click', onClick); load();
  return () => { dead = true; body.removeEventListener('click', onClick); };
}

// =====================================================================  عمولات السواقين (الدفع المباشر): مراجعة صور التحويل + أرصدة السواقين + تصحيح يدوي
function dc(body) {
  let dead = false;
  async function load() {
    let d; try { d = await api('admin/dc/list', {}); } catch (e) { if (!dead) loadFail(body, e); return; }
    if (dead) return; loadedOk(body);
    render(body, html`<div class="card stack"><h3>${t('admin.dc.title')}</h3>
      ${d.enabled ? '' : html`<div class="action info">${t('admin.dc.off')}</div>`}
      <p class="muted small">${t('admin.dc.rate', { pct: d.pct, limit: fmtNum(d.limit, 0) })}</p></div>
      <div class="card stack"><h3>${t('admin.dc.pending')}</h3>
      ${d.pending.length ? d.pending.map((p) => html`<div class="card stack"><div class="row"><b class="grow">${p.name || p.driverId}</b><b>${fmtMoney(p.amount)}</b></div>
        <p class="muted small">${t('dc.method.' + p.method)} · ${t('dc.ref')}: <b dir="ltr">${p.reference}</b> · ${t('admin.dc.gross')}: ${fmtMoney(p.gross)} (${p.pct}%) · ${fmtDate(p.createdAt)}</p>${imgs([p.proof])}
        <div class="row"><button class="btn ok" data-dc="confirm" data-id="${p.id}" data-amount="${p.amount}" data-gross="${p.gross}">${t('admin.dc.confirm')}</button><button class="btn danger" data-dc="reject" data-id="${p.id}">${t('admin.dc.reject')}</button></div></div>`) : html`<div class="empty">${t('admin.dc.none')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.dc.drivers')}</h3>
      ${d.drivers.length ? d.drivers.map((x) => html`<div class="row" style="padding:.4rem 0;border-bottom:1px solid var(--rule)"><b class="grow">${x.name || x.id}${x.blocked ? html` <span class="no-t"><b>${t('admin.dc.blocked')}</b></span>` : ''}<br><span class="muted small" dir="ltr">${x.phone || ''}</span></b>
        <span class="small">${t('admin.dc.earned')}: <b>${fmtMoney(x.gross)}</b> · ${t('admin.dc.due')}: <b>${fmtMoney(x.due)}</b>${x.km > 0 ? html` · ${t('admin.dc.km')}: <b>${fmtNum(x.km)}</b>${x.kmFee > 0 ? html` (${fmtMoney(x.kmFee)})` : ''}` : ''}${x.kmTotal > 0 ? html` · ${t('admin.dc.kmTotal')}: <b>${fmtNum(x.kmTotal)}</b>` : ''}${x.credit > 0 ? html` · ${t('admin.dc.credit')}: <b>${fmtMoney(x.credit)}</b>` : ''}${x.finesHeld > 0 ? html` · ${t('admin.dc.held')}: <b>${fmtMoney(x.finesHeld)}</b>` : ''}</span><button class="btn sm ghost" data-dc="adjust" data-uid="${x.id}" data-gross="${x.gross}">${t('admin.dc.adjust')}</button></div>`) : html`<div class="empty">${t('admin.dc.noDrivers')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.dc.recent')}</h3>
      ${d.recent.length ? d.recent.map((p) => html`<div class="row small"><span class="grow"><b>${p.name || p.driverId}</b> · ${fmtMoney(p.amount)} · ${t('dc.method.' + p.method)} · <bdi>${p.reference}</bdi> · ${fmtDate(p.decidedAt || p.createdAt)}${p.note ? ' · ' + p.note : ''}</span><span class="${p.status === 'paid' ? 'ok-t' : 'no-t'}"><b>${t('dc.st.' + p.status)}</b></span></div>`) : html`<div class="empty">${t('admin.dc.none')}</div>`}</div>`);
    hydrate(body);
  }
  const onClick = async (e) => {
    const b = e.target.closest('[data-dc]'); if (!b) return;
    try {
      if (b.dataset.dc === 'confirm') {
        if (!(await confirmDialog(t('admin.dc.confirmAsk', { amount: fmtMoney(+b.dataset.amount), gross: fmtMoney(+b.dataset.gross) }), { ok: t('admin.dc.confirm') }))) return;
        const note = await promptDialog(t('admin.dc.note')); if (note === null) return;
        await api('admin/dc/confirm', { id: b.dataset.id, action: 'confirm', note: note || '' });
      } else if (b.dataset.dc === 'reject') {
        const note = await promptDialog(t('admin.dc.rejectReason'), { required: true }); if (!note) return;
        await api('admin/dc/confirm', { id: b.dataset.id, action: 'reject', note });
      } else if (b.dataset.dc === 'adjust') {
        const v = await promptDialog(t('admin.dc.adjustAsk') + ` (${b.dataset.gross})`, { required: true }); if (v === null) return;
        const gross = Number(v); if (!Number.isInteger(gross) || gross < 0) { toast(t('err.bad_input'), true); return; }
        const note = await promptDialog(t('admin.dc.adjustNote'), { required: true }); if (!note) return;
        await api('admin/dc/adjust', { uid: b.dataset.uid, gross, note });
      }
      toast(t('admin.dc.done')); load();
    } catch (err) { onError(err); }
  };
  body.addEventListener('click', onClick); load();
  return () => { dead = true; body.removeEventListener('click', onClick); };
}

// =====================================================================  باقة العميل: مراجعة تحويلات العملاء + العملاء القريبين من الحد + تصفير عدّاد يدوي
function plan(body) {
  let dead = false;
  async function load() {
    let d; try { d = await api('admin/cp/list', {}); } catch (e) { if (!dead) loadFail(body, e); return; }
    if (dead) return; loadedOk(body);
    render(body, html`<div class="card stack"><h3>${t('admin.plan.title')}</h3>
      ${d.enabled ? '' : html`<div class="action info">${t('admin.plan.off')}</div>`}
      <p class="muted small">${t('admin.plan.rate', { limit: fmtNum(d.limit, 0), fee: fmtMoney(d.fee) })}</p></div>
      <div class="card stack"><h3>${t('admin.plan.pending')}</h3>
      ${d.pending.length ? d.pending.map((p) => html`<div class="card stack"><div class="row"><b class="grow">${p.name || p.customerId}</b><b>${fmtMoney(p.amount)}</b></div>
        <p class="muted small">${t('dc.method.' + p.method)} · ${t('dc.ref')}: <b dir="ltr">${p.reference}</b> · ${t('admin.plan.orders')}: ${fmtNum(p.orders, 0)} · ${fmtDate(p.createdAt)}</p>${imgs([p.proof])}
        <div class="row"><button class="btn ok" data-cp="confirm" data-id="${p.id}" data-amount="${p.amount}">${t('admin.dc.confirm')}</button><button class="btn danger" data-cp="reject" data-id="${p.id}">${t('admin.dc.reject')}</button></div></div>`) : html`<div class="empty">${t('admin.plan.none')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.plan.customers')}</h3>
      ${d.customers.length ? d.customers.map((x) => html`<div class="row" style="padding:.4rem 0;border-bottom:1px solid var(--rule)"><b class="grow">${x.name || x.id}${x.blocked ? html` <span class="no-t"><b>${t('admin.dc.blocked')}</b></span>` : ''}<br><span class="muted small" dir="ltr">${x.phone || ''}</span></b>
        <span class="small">${t('admin.plan.orders')}: <b>${fmtNum(x.orders, 0)}</b> / ${fmtNum(d.limit, 0)}</span><button class="btn sm" data-cp="reset" data-uid="${x.id}">${t('admin.plan.reset')}</button></div>`) : html`<div class="empty">${t('admin.plan.noCustomers')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.dc.recent')}</h3>
      ${d.recent.length ? d.recent.map((p) => html`<div class="row small"><span class="grow"><b>${p.name || p.customerId}</b> · ${fmtMoney(p.amount)} · ${t('dc.method.' + p.method)} · <bdi>${p.reference}</bdi> · ${fmtDate(p.decidedAt || p.createdAt)}${p.note ? ' · ' + p.note : ''}</span><span class="${p.status === 'paid' ? 'ok-t' : 'no-t'}"><b>${t('dc.st.' + p.status)}</b></span></div>`) : html`<div class="empty">${t('admin.plan.none')}</div>`}</div>`);
    hydrate(body);
  }
  const onClick = async (e) => {
    const b = e.target.closest('[data-cp]'); if (!b) return;
    try {
      if (b.dataset.cp === 'confirm') {
        if (!(await confirmDialog(t('admin.plan.confirmAsk', { amount: fmtMoney(+b.dataset.amount) }), { ok: t('admin.dc.confirm') }))) return;
        const note = await promptDialog(t('admin.dc.note')); if (note === null) return;
        await api('admin/cp/confirm', { id: b.dataset.id, action: 'confirm', note: note || '' });
      } else if (b.dataset.cp === 'reject') {
        const note = await promptDialog(t('admin.dc.rejectReason'), { required: true }); if (!note) return;
        await api('admin/cp/confirm', { id: b.dataset.id, action: 'reject', note });
      } else if (b.dataset.cp === 'reset') {
        const note = await promptDialog(t('admin.plan.resetAsk'), { required: true }); if (!note) return;
        await api('admin/cp/reset', { uid: b.dataset.uid, note });
      }
      toast(t('admin.plan.done')); load();
    } catch (err) { onError(err); }
  };
  body.addEventListener('click', onClick); load();
  return () => { dead = true; body.removeEventListener('click', onClick); };
}

function cod(body) {
  let dead = false;
  const stCls = (x) => (x === 'overdue' ? 'no-t' : x === 'paid' ? 'ok-t' : 'muted');
  async function load() {
    let d; try { d = await api('admin/cod/list', {}); } catch (e) { if (!dead) loadFail(body, e); return; }
    if (dead) return; loadedOk(body);
    render(body, html`<div class="card stack"><h3>${t('admin.cod.title')}</h3>
      ${d.enabled ? '' : html`<div class="action info">${t('admin.cod.off')}</div>`}
      <p class="muted small">${t('cod.driverHint', { days: d.periodDays, grace: d.graceDays })} · ${t('cod.commission')}: <bdi>${d.pct}%</bdi></p>
      ${d.truncated ? html`<p class="muted small">${t('admin.cod.truncated')}</p>` : ''}</div>
      <div class="card stack"><h3>${t('admin.cod.drivers')}</h3>
      ${d.drivers.length ? html`<div class="tbl-wrap">${d.drivers.map((dr) => html`<div class="stack" style="gap:.3rem;padding:.5rem 0;border-bottom:1px solid var(--rule)">
        <div class="row"><b class="grow">${dr.name || dr.driverId}</b>${dr.blocked ? html`<span class="no-t"><b>${t('admin.cod.blocked')}</b></span>` : ''}<span class="muted small">${t('cod.collectedLbl')}: <b>${fmtMoney(dr.collected)}</b></span></div>
        ${dr.statements.map((x) => html`<div class="row small"><span class="grow">${fmtDay(x.start)} → ${fmtDay(x.end - 1)} · ${t('cod.collectedLbl')}: <b>${fmtMoney(x.collected)}</b> (${fmtNum(x.count, 0)})${x.commission > 0 ? html` · ${t('cod.commission')}: ${fmtMoney(x.commission)}` : ''}${x.ref ? html` · <bdi>${x.ref}</bdi>` : ''}</span><span class="${stCls(x.status)}"><b>${t('cod.st.' + x.status)}</b></span>${x.status !== 'paid' ? html`<button class="btn sm primary" data-cod-confirm="${dr.driverId}|${x.period}|${x.collected}">${t('admin.cod.confirm')}</button>` : ''}</div>`)}</div>`)}</div>` : html`<p class="muted">${t('admin.cod.empty')}</p>`}</div>
      <div class="card stack"><h3>${t('admin.cod.payouts')}</h3>
      ${d.payouts.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('admin.cod.col.order')}</th><th>${t('admin.cod.col.customer')}</th><th>${t('admin.cod.col.amount')}</th><th>${t('admin.cod.col.commission')}</th><th>${t('admin.cod.col.net')}</th><th>${t('admin.cod.col.status')}</th><th></th></tr></thead><tbody>
        ${d.payouts.map((p) => html`<tr><td><a href="#/order/${p.orderId}">${p.no}</a></td><td>${p.customerName || p.customerId}</td><td>${fmtMoney(p.amount)}</td><td>${fmtMoney(p.commission)}</td><td><b>${fmtMoney(p.net)}</b></td><td class="${p.status === 'paid' ? 'ok-t' : ''}">${t('admin.cod.st.' + p.status)}${p.ref ? html` <bdi class="muted small">${p.ref}</bdi>` : ''}</td><td>${p.status === 'due' ? html`<button class="btn sm primary" data-cod-payout="${p.orderId}">${t('admin.cod.payout')}</button>` : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">${t('admin.cod.empty')}</p>`}</div>`);
  }
  const onClick = async (e) => {
    const c = e.target.closest('[data-cod-confirm]'), p = e.target.closest('[data-cod-payout]');
    try {
      if (c) {
        const [driverId, period, amount] = c.dataset.codConfirm.split('|');
        if (!(await confirmDialog(t('admin.cod.confirmAsk', { amount: fmtMoney(+amount) }), { ok: t('admin.cod.confirm') }))) return;
        const note = await promptDialog(t('admin.cod.note')); if (note === null) return;
        await api('admin/cod/confirm', { driverId, period, note: note || '' }); toast(t('admin.cod.done')); load();
      } else if (p) {
        const ref = await promptDialog(t('admin.cod.payoutRef'), { required: true }); if (!ref) return;
        await api('admin/cod/payout', { orderId: p.dataset.codPayout, ref }); toast(t('admin.cod.done')); load();
      }
    } catch (err) { onError(err); }
  };
  body.addEventListener('click', onClick); load();
  return () => { dead = true; body.removeEventListener('click', onClick); };
}

// =====================================================================  الإحالة والحوافز
function referrals(body) {
  return gpoll(['referrals'], () => api('admin/referrals'), 30000, ({ config, pending, rewarded, paid, rows }) => {
    const roleName = (rl) => t('auth.role' + (rl === 'driver' ? 'Driver' : 'Customer'));
    render(body, html`<div class="stack">
      <div class="tiles">
        <div class="tile"><b>${fmtNum(pending)}</b><span>${t('admin.ref.pending')}</span></div>
        <div class="tile"><b>${fmtNum(rewarded)}</b><span>${t('admin.ref.rewarded')}</span></div>
        <div class="tile"><b>${fmtMoney(paid.referrer)}</b><span>${t('admin.ref.paidReferrer')}</span></div>
        <div class="tile"><b>${fmtMoney(paid.referred)}</b><span>${t('admin.ref.paidReferred')}</span></div>
        <div class="tile"><b>${fmtMoney(paid.waiver || 0)}</b><span>${t('admin.ref.waived')}</span></div>
      </div>
      ${config.enabled ? '' : html`<p class="action info">${t('admin.refOff')}</p>`}
      <div class="card"><p class="hint">${t('admin.ref.hint', { r: fmtMoney(config.bonusReferrer), d: fmtMoney(config.bonusReferred) })} <a href="#/admin/settings">${t('admin.tab.settings')}</a></p></div>
      ${rows.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.ref.when')}</th><th>${t('admin.ref.user')}</th><th>${t('admin.ref.by')}</th><th>${t('admin.ref.status')}</th><th>${t('admin.ref.bonus')}</th></tr></thead>
        <tbody>${rows.map((r) => html`<tr><td class="small">${fmtDate(r.createdAt)}</td><td>${r.userName} <span class="mut small">(${roleName(r.role)})</span></td><td>${r.referrerName} <span class="mut small">(${roleName(r.referrerRole)})</span></td><td>${r.status === 'rewarded' ? html`<span class="stamp s-active">${t('admin.ref.rewarded')}</span>` : html`<span class="stamp s-pending">${t('admin.ref.pending')}</span>`}</td><td class="small">${r.status === 'rewarded' ? html`${fmtMoney(r.bonusReferrer)} / ${fmtMoney(r.bonusReferred)}` : '—'}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.ref.none')}</div>`}
    </div>`);
  }, { dedupe: true, onError });
}

// ---- واجهة الموقع (الصفحة الرئيسية): التصميم الفعّال، الوضع الافتراضي، الأقسام، النصوص، السيو ----
const SITE_SEC = { about: ['من نحن', 'About'], estimate: ['حاسبة السعر', 'Price estimator'], services: ['الخدمات', 'Services'], trust: ['الثقة', 'Trust'], join: ['السواقين والشركات', 'Drivers and companies'], faq: ['الأسئلة الشائعة', 'FAQ'], contact: ['التواصل (بيظهر لو فيه بيانات)', 'Contact (shown when data exists)'] };
export function siteCard(S) {
  const en = getLang() === 'en', site = cleanSite(S.site), L = (ar, e) => (en ? e : ar);
  const slots = lpSlots(lpFacts(S, { DELIVERY_CODE_SECRET: S.deliveryCodeAvailable }));
  const dflt = (id) => (slots[id] ? lpText(slots[id].key, slots[id].vars, 'ar').replace(/\*/g, '') : '');
  return html`<div class="card stack" id="siteCard"><h3>${L('واجهة الموقع (الصفحة الرئيسية)', 'Website front page')}</h3>
    <p class="hint">${L('اختار التصميم الفعّال ووضعه الافتراضي، واظهر/اخفي الأقسام، وعدّل النصوص. الحقل الفاضي = النص التلقائي من النظام (وبيتغيّر لوحده لو غيّرت إعدادات الدفع أو الخدمات). التعديل بيظهر خلال دقيقة تقريباً.', 'Choose the active design and its default mode, show or hide sections and edit texts. An empty field uses the automatic text from the system (it follows your payment and service settings). Changes show within about a minute.')}</p>
    <div class="grid-3"><label class="f">${L('التصميم الفعّال', 'Active design')}<select name="site.design"><option value="a" ${site.design === 'a' ? 'selected' : ''}>${L('التصميم 1 (فاتح)', 'Design 1 (light)')}</option><option value="b" ${site.design === 'b' ? 'selected' : ''}>${L('التصميم 2 (ليلي)', 'Design 2 (dark)')}</option></select></label>
      <label class="f">${L('الوضع الافتراضي للزائر', 'Default visitor mode')}<select name="site.mode"><option value="auto" ${site.mode === 'auto' ? 'selected' : ''}>${L('تلقائي (وضع التصميم الأصلي)', 'Auto (the design’s own mode)')}</option><option value="light" ${site.mode === 'light' ? 'selected' : ''}>${L('نهاري', 'Light')}</option><option value="dark" ${site.mode === 'dark' ? 'selected' : ''}>${L('ليلي', 'Dark')}</option></select></label>
      <label class="f">${L('رابط اللوجو (https، اختياري)', 'Logo URL (https, optional)')}<input name="site.logoUrl" dir="ltr" maxlength="300" value="${site.logoUrl}" placeholder="/img/logo.png"></label></div>
    <p class="hint"><a href="/?preview=a" target="_blank" rel="noopener">${L('معاينة التصميم 1', 'Preview design 1')}</a> · <a href="/?preview=b" target="_blank" rel="noopener">${L('معاينة التصميم 2', 'Preview design 2')}</a> ${L('(من غير تفعيل، وبدون فهرسة)', '(without activating; not indexed)')}</p>
    <div class="row" style="flex-wrap:wrap;gap:1rem">${LP_SECTIONS.map((id) => html`<label class="row"><input type="checkbox" name="site.show.${id}" ${site.hide.includes(id) ? '' : 'checked'}> <span>${L(...(SITE_SEC[id] || [id, id]))}</span></label>`)}</div>
    <div class="grid-2"><label class="f">${L('عنوان الصفحة في جوجل (حتى 70 حرف)', 'Google title (up to 70 chars)')}<input name="site.seo.title" maxlength="70" value="${site.seo.title}"></label>
      <label class="f">${L('وصف الصفحة في جوجل (حتى 200 حرف)', 'Google description (up to 200 chars)')}<input name="site.seo.description" maxlength="200" value="${site.seo.description}"></label></div>
    <div class="grid-2"><label class="f">${L('رمز توثيق Google Search Console (قيمة content فقط)', 'Google Search Console verification token (the content value only)')}<input name="site.seo.google" dir="ltr" maxlength="100" value="${site.seo.google}"></label>
      <label class="f">${L('رمز توثيق Bing Webmaster (قيمة content فقط)', 'Bing Webmaster verification token (the content value only)')}<input name="site.seo.bing" dir="ltr" maxlength="100" value="${site.seo.bing}"></label></div>
    ${LP_GROUPS.map(([g, ar, e]) => html`<details><summary>${L(ar, e)}</summary><div class="stack" style="margin-top:.6rem">${LP_FIELDS.filter((x) => x.group === g).map((x) => html`<label class="f">${L(x.ar, x.en)}${x.long ? html`<textarea name="site.t.${x.id}" rows="3" maxlength="600" placeholder="${dflt(x.id)}">${site.texts[x.id] || ''}</textarea>` : html`<input name="site.t.${x.id}" maxlength="160" placeholder="${dflt(x.id)}" value="${site.texts[x.id] || ''}">`}</label>`)}</div></details>`)}
    <p class="hint">${L('نصيحة: حط *كلمة* بين نجمتين لإبرازها. النص المعدّل بيظهر بنفس الشكل في العربي والإنجليزي.', 'Tip: wrap *a word* in stars to highlight it. An edited text is shown as typed in both languages.')}</p></div>`;
}
export const readSite = (f) => ({ design: f.elements['site.design'].value, mode: f.elements['site.mode'].value, logoUrl: f.elements['site.logoUrl'].value.trim(), hide: LP_SECTIONS.filter((id) => !f.elements['site.show.' + id].checked),
  seo: { title: f.elements['site.seo.title'].value.trim(), description: f.elements['site.seo.description'].value.trim(), google: f.elements['site.seo.google'].value.trim(), bing: f.elements['site.seo.bing'].value.trim() }, texts: Object.fromEntries(LP_FIELDS.map((x) => [x.id, f.elements['site.t.' + x.id].value.trim()])) });

function cf(body) { // رسوم الشركات: الوحدة بتتحمّل عند فتح التبويب بس
  let dead = false, stop = null;
  import('./admin-cf.js').then((m) => { if (!dead) stop = m.renderAdminCf(body) || stop; }).catch(onError);
  return () => { dead = true; stop?.(); };
}
function partners(body) { // المواقع المربوطة: الوحدة بتتحمّل عند فتح التبويب بس
  let dead = false, stop = null;
  import('./admin-partners.js').then((m) => { if (!dead) stop = m.renderAdminPartners(body) || stop; }).catch(onError);
  return () => { dead = true; stop?.(); };
}
function activity(body) { // نشاط الموقع (يوم + رسم بياني + بحث): الوحدة بتتحمّل عند فتح التبويب بس
  render(body, spinner()); let stop = () => {}, dead = false;
  import('./admin-activity.js').then((m) => { if (!dead) stop = m.renderActivity(body) || stop; }).catch(onError);
  return () => { dead = true; stop(); };
}
function analytics(body) { // لوحة البيانات (رسم متعدد المفاتيح + تحليلات): الوحدة بتتحمّل عند فتح التبويب بس
  render(body, spinner()); let stop = () => {}, dead = false;
  import('./admin-analytics.js').then((m) => { if (!dead) stop = m.renderAnalytics(body) || stop; }).catch(onError);
  return () => { dead = true; stop(); };
}
function blog(body) { // المقالات (SEO): الوحدة بتتحمّل عند فتح التبويب بس
  render(body, spinner()); let stop = () => {}, dead = false;
  import('./admin-blog.js').then((m) => { if (!dead) stop = m.renderBlog(body) || stop; }).catch(onError);
  return () => { dead = true; stop(); };
}

// إعدادات مستندات التوثيق: لكل مستند «مطلوب / اختياري / مقفول»، منفصلة لسواق الفرد وشركة الشحن
const DOC_ROWS = { driver: ['idFront', 'idBack', 'license', 'vehiclePhoto', 'vehicleReg', 'selfie'], company: ['proof', 'selfie', 'vehicleReg', 'vehiclePhoto'] };
const DOC_LABEL = { idFront: 'auth.idFront', idBack: 'auth.idBack', license: 'auth.license', vehiclePhoto: 'auth.vehiclePhoto', vehicleReg: 'auth.vehicleReg', selfie: 'auth.selfieId', proof: 'admin.docs.proofAny' };
function docsCard(S) {
  const cfg = normCfg({ driver: S.driverDocs, company: S.companyDocs });
  const tbl = (who) => html`<div class="table-wrap"><table><thead><tr><th>${t('admin.docs.doc')}</th><th>${t('admin.docs.state')}</th></tr></thead><tbody>${DOC_ROWS[who].map((k) => html`<tr><td>${t(DOC_LABEL[k])}</td><td><select name="dd.${who}.${k}" aria-label="${t(DOC_LABEL[k])}">${['required', 'optional', 'off'].map((v) => html`<option value="${v}" ${cfg[who][k] === v ? 'selected' : ''}>${t('admin.docs.s.' + v)}</option>`)}</select></td></tr>`)}</tbody></table></div>`;
  return html`<div class="card stack"><h3>${t('admin.docs.title')}</h3><p class="hint">${t('admin.docs.hint')}</p>
    <h4>${t('admin.docs.whoDriver')}</h4>${tbl('driver')}<h4>${t('admin.docs.whoCompany')}</h4>${tbl('company')}</div>`;
}
const readDocs = (f, who) => Object.fromEntries(DOC_ROWS[who].map((k) => [k, f.elements[`dd.${who}.${k}`].value]));

function settings(body) {
  const S = state.settings;
  const kvRow = (k, v = {}, seats = false) => html`<tr><td><input data-k aria-label="${t('admin.key')}" value="${k}" ${k ? 'readonly' : ''} placeholder="key" style="min-width:110px"></td><td><input data-ar aria-label="${t('admin.nameAr')}" value="${v.ar || ''}"></td><td><input data-en aria-label="${t('admin.nameEn')}" value="${v.en || ''}" dir="ltr"></td><td><input data-m aria-label="${t('admin.mult')}" type="number" step="0.05" min="0.1" value="${v.mult ?? 1}" style="width:90px"></td>${seats ? html`<td><input data-seats aria-label="${t('admin.seats')}" type="number" min="1" max="100" value="${v.seats ?? 4}" style="width:80px"></td>` : ''}<td><button type="button" class="btn ghost sm" data-del aria-label="${t('admin.delRow')}">✕</button></td></tr>`;
  const kvRows = (name, obj, seats = false) => html`<div class="table-wrap"><table data-kv="${name}" data-seats="${seats ? 1 : 0}"><thead><tr><th>${t('admin.key')}</th><th>عربي</th><th>English</th><th>${t('admin.mult')}</th>${seats ? html`<th>${t('admin.seats')}</th>` : ''}<th></th></tr></thead><tbody>
    ${Object.entries(obj || {}).map(([k, v]) => kvRow(k, v, seats))}</tbody></table></div><button type="button" class="btn ghost sm" data-add="${name}" style="margin-top:.5rem">+ ${t('admin.addRow')}</button>`;
  const num = (n, k, step = 'any', min = 0) => html`<label class="f">${t('admin.s.' + k)}<input type="number" name="${n}" step="${step}" min="${min}" value="${n.split('.').reduce((o, p) => o?.[p], S) ?? ''}" required></label>`;
  const VK = ['pickup', 'half_ton', 'jumbo', 'truck'];
  // مرجع تقديري (19 نوفمبر 2026): جدول أسعار شركة شحن واحدة (n=1) + تجربة شخصية واحدة. المسافات تقريبية (مش مقاسة). مش متوسط إحصائي.
  const REF = [['القاهرة ← الإسكندرية', 220, 1900, 3450], ['القاهرة ← أسيوط', 375, 3100, 4600], ['القاهرة ← أسوان', 880, 6950, 10000], ['تجربة شخصية (أثاث، شفروليه دبابة)', 50, 1100, null]];
  const REF_KG = { pickup: 850, half_ton: 1500, jumbo: 5000, truck: 45000 }; // أقصى حمولة مرجعية (من كلامك: ربع نقل 500–850 كجم، دبابة 1–1.5 طن، جامبو 3–5 طن، تريلا 25–45 طن)
  const simpleCard = html`<div class="card stack"><h3>${t('admin.simple.title')}</h3><p class="hint">${t('admin.simple.hint')}</p>
    <div class="table-wrap"><table><thead><tr><th>${t('admin.simple.vehicle')}</th><th>${t('admin.vguide.maxKg')}</th><th>${t('admin.vp.base')}</th><th>${t('admin.vp.perKm')}</th><th>${t('admin.vp.minPrice')}</th><th>${t('admin.simple.ex', { km: 50 })}</th><th>${t('admin.simple.ex', { km: 200 })}</th></tr></thead><tbody>
    ${VK.map((k) => { const cur = S.vehiclePricing?.[k] || {}; return html`<tr><td><b>${t('vehicle.' + k)}</b></td>
      <td><input type="number" name="vg.${k}.maxKg" aria-label="${t('vehicle.' + k)} — ${t('admin.vguide.maxKg')}" min="0" max="100000" step="1" inputmode="numeric" value="${S.vehicleGuide?.[k]?.maxKg ?? 0}" required style="width:100px"></td>
      ${['base', 'perKm', 'minPrice'].map((fld) => html`<td><input type="number" name="vp.${k}.${fld}" aria-label="${t('vehicle.' + k)} — ${t('admin.vp.' + fld)}" min="0" max="${fld === 'perKm' ? 10000 : 1000000}" step="0.1" inputmode="decimal" value="${cur[fld] ?? 0}" required style="width:90px"></td>`)}
      <td class="num"><b data-ex="${k}:50"></b></td><td class="num"><b data-ex="${k}:200"></b></td></tr>`; })}</tbody></table></div>
    <div class="grid-3">${num('roadFactor', 'roadFactor', 0.05, 1)}${num('ordersListLimit', 'ordersListLimit', 1, 20)}</div>
    <div class="row"><button type="button" class="btn ghost sm" id="applyKg">${t('admin.simple.applyKg')}</button></div>
    <p class="hint">${t('admin.simple.fallbackNote')}</p>
    <p class="hint">${t('admin.simple.kgNote')}</p>
    <h4>${t('admin.simple.refTitle')}</h4>
    <div class="table-wrap"><table><thead><tr><th>${t('admin.simple.refRoute')}</th><th>${t('admin.simple.refKm')}</th><th>${t('admin.simple.refHalf')}</th><th>${t('admin.simple.perKmRef')}</th><th>${t('admin.simple.sysHalf')}</th><th>${t('admin.simple.refJumbo')}</th><th>${t('admin.simple.sysJumbo')}</th></tr></thead><tbody>
    ${REF.map(([nm, km, half, jumbo]) => html`<tr><td>${nm}</td><td class="num">≈${fmtNum(km, 0)}</td><td class="num">${fmtNum(half, 0)}</td><td class="num">${fmtNum(half / km, 1)}</td><td class="num"><b data-ex="half_ton:${km}"></b></td><td class="num">${jumbo ? fmtNum(jumbo, 0) : '—'}</td><td class="num">${jumbo ? html`<b data-ex="jumbo:${km}"></b>` : '—'}</td></tr>`)}</tbody></table></div>
    <p class="hint">${t('admin.simple.refNote')}</p></div>
    <details class="card stack"><summary><b>${t('admin.simple.adv')}</b></summary>`;
  const paySysCard = html`<div class="card stack"><h3>${t('admin.s.paySystem')}</h3><p class="hint">${t('admin.s.paySystemHint')}</p>
     <label class="row"><input type="radio" name="paySys" value="direct" ${S.dcEnabled === true ? 'checked' : ''}> <span>${t('admin.s.paySys.direct')}</span></label>
     <label class="row"><input type="radio" name="paySys" value="escrow" ${S.dcEnabled === true ? '' : 'checked'}> <span>${t('admin.s.paySys.escrow')}</span></label></div>`;
  const cpCard = html`<div class="card stack"><h3>${t('admin.s.cpTitle')}</h3>
     <label class="row"><input type="checkbox" name="cpEnabled" ${S.cpEnabled === true ? 'checked' : ''}> <span>${t('admin.s.cpEnabled')}</span></label>
     <div class="grid-3"><label class="f">${t('admin.s.cpOrders')}<input type="number" name="cpOrders" min="1" max="100000" step="1" inputmode="numeric" value="${S.cpOrders ?? 10}" required></label>
     <label class="f">${t('admin.s.cpFee')}<input type="number" name="cpFee" min="0" max="100000" step="1" inputmode="numeric" value="${S.cpFee ?? 50}" required></label></div></div>`;
  const mapCard = html`<div class="card stack"><h3>${t('admin.s.mapTitle')}</h3><p class="hint">${t('admin.s.mapHint')}</p>
     <label class="f">${t('admin.s.mapTileUrl')}<input name="mapTileUrl" dir="ltr" maxlength="290" value="${S.mapTileUrl ?? ''}" required></label>
     <label class="f">${t('admin.s.mapAttribution')}<input name="mapAttribution" maxlength="120" value="${S.mapAttribution ?? ''}"></label>
     <label class="f">${t('admin.s.routingUrl')}<input name="routingUrl" dir="ltr" maxlength="200" value="${S.routingUrl ?? ''}" required></label></div>`;
  render(body, html`<form id="sf" class="stack">${paySysCard}${cpCard}${mapCard}${simpleCard}<div class="card stack"><h3>${t('admin.pricing')}</h3><div class="formula" style="margin:0">${t('landing.formula')}</div>
    <div class="grid-3">${num('perKm', 'perKm')}${num('minPrice', 'minPrice')}${num('commissionPct', 'commissionPct')}</div>
    <div class="grid-3">${num('newDriver.orders', 'newDriverOrders', 1)}${num('newDriver.commissionPct', 'newDriverPct')}</div></div>
    <div class="card stack"><h3>${t('admin.categories')}</h3>${kvRows('categories', S.categories)}</div>
    <div class="card stack"><h3>${t('admin.sizes')}</h3>${kvRows('sizes', S.sizes)}</div>
    <div class="card stack"><h3>${t('admin.vguide.title')}</h3><p class="hint">${t('admin.vguide.hint')}</p>
      <label class="row"><input type="checkbox" name="companionAsk" ${S.companionAsk !== false ? 'checked' : ''}> <span>${t('admin.s.companionAsk')}</span></label>
      <label class="row"><input type="checkbox" name="vehicleGuideOn" ${S.vehicleGuideOn !== false ? 'checked' : ''}> <span>${t('admin.s.vehicleGuideOn')}</span></label>
      <div class="grid-2">${['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => html`<div class="stack"><b>${t('vehicle.' + k)}</b>
        <label class="f">${t('admin.vguide.size')}<select name="vg.${k}.size">${Object.entries(S.sizes || {}).map(([sk, sv]) => html`<option value="${sk}" ${S.vehicleGuide?.[k]?.size === sk ? 'selected' : ''}>${label(sv, sk)}</option>`)}</select></label></div>`)}</div></div>
    </details>
    <div class="card stack"><h3>${t('admin.cod.settingsTitle')}</h3><p class="hint">${t('admin.cod.settingsHint')}</p>
      <label class="row"><input type="checkbox" name="codEnabled" ${S.codEnabled === true ? 'checked' : ''}> <span>${t('admin.s.codEnabled')}</span></label>
      <div class="grid-2"><label class="f">${t('admin.s.codPct')}<input type="number" name="codCommissionPct" min="0" max="30" step="0.1" inputmode="decimal" value="${S.codCommissionPct ?? 0}" required></label>
        <label class="f">${t('admin.s.codMax')}<input type="number" name="codMaxAmount" min="100" max="1000000" step="1" inputmode="numeric" value="${S.codMaxAmount ?? 5000}" required></label>
        <label class="f">${t('admin.s.codPeriod')}<input type="number" name="codPeriodDays" min="1" max="31" step="1" inputmode="numeric" value="${S.codPeriodDays ?? 7}" required></label>
        <label class="f">${t('admin.s.codGrace')}<input type="number" name="codGraceDays" min="0" max="30" step="1" inputmode="numeric" value="${S.codGraceDays ?? 3}" required></label></div>
      <label class="f">${t('admin.s.codScope')}<select name="codBlockScope"><option value="cod" ${S.codBlockScope !== 'all' ? 'selected' : ''}>${t('admin.s.codScope.cod')}</option><option value="all" ${S.codBlockScope === 'all' ? 'selected' : ''}>${t('admin.s.codScope.all')}</option></select></label></div>
    <div class="card stack"><h3>${t('admin.vp.title2')}</h3><p class="hint">${t('admin.vp.hint2')}</p>
      ${['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => { const cur = S.vehiclePricing?.[k] || {}; return html`<div class="stack" style="gap:.3rem;border-top:1px solid var(--rule);padding-top:.5rem"><b>${t('vehicle.' + k)}</b>
        <div class="grid-2">${[['kmFee', cur.kmFee]].map(([f, v]) => html`<label class="f">${t('admin.vp.' + f)}<input type="number" name="vp.${k}.${f}" min="0" max="${f === 'perKm' || f === 'kmFee' ? 10000 : 1000000}" step="0.1" inputmode="decimal" value="${v ?? 0}" required></label>`)}</div></div>`; })}
      <label class="f">${t('admin.s.dcPerKm')}<input type="number" name="dcPerKm" min="0" max="10000" step="0.1" inputmode="decimal" value="${S.dcPerKm ?? 0}" required></label>
      <label class="row"><input type="checkbox" name="fineCreditToWallet" ${S.fineCreditToWallet === true ? 'checked' : ''}> <span>${t('admin.s.fineCreditToWallet')}</span></label></div>
    <div class="card stack"><h3>${t('admin.fines.settingsTitle')}</h3><p class="hint">${t('admin.fines.settingsHint')}</p>
      <label class="row"><input type="checkbox" name="finesEnabled" ${S.finesEnabled === true ? 'checked' : ''}> <span>${t('admin.s.finesEnabled')}</span></label>
      <div class="grid-2">${[['fineFreeCancelMin', 1440, 1], ['fineWaitMin', 1440, 1], ['fineEnRouteAmount', 100000, 1], ['fineArrivedAmount', 100000, 1], ['fineClaimHours', 720, 1], ['fineObjectHours', 720, 1], ['fineDriverSharePct', 99, 0.5], ['fineCollectorPct', 50, 0.5], ['fineMonthlyCap', 1000000, 1], ['fineMaxClaimsPerDay', 1000, 1], ['fineBlockLimit', 1000000, 1], ['samePickupMeters', 5000, 1], ['samePickupMax', 50, 1]].map(([k, max, step]) => html`<label class="f">${t('admin.s.' + k)}<input type="number" name="${k}" min="0" max="${max}" step="${step}" inputmode="decimal" value="${S[k] ?? 0}" required></label>`)}</div></div>
    <div class="card stack"><h3>${t('admin.radius.title')}</h3><p class="hint">${t('admin.radius.hint')}</p>
      <label class="f">${t('admin.s.jobsRadiusKm')}<input type="number" name="jobsRadiusKm" min="0" max="500" step="0.5" inputmode="decimal" value="${S.jobsRadiusKm ?? 15}" required></label></div>
    <div class="card stack"><h3>${t('admin.dc.settingsTitle')}</h3><p class="hint">${t('admin.dc.settingsHint')}</p>
      <div class="grid-2"><label class="f">${t('admin.s.dcPct')}<input type="number" name="dcPct" min="0" max="50" step="0.1" inputmode="decimal" value="${S.dcPct ?? 2}" required></label>
        <label class="f">${t('admin.s.dcLimit')}<input type="number" name="dcLimit" min="1" max="100000000" step="1" inputmode="numeric" value="${S.dcLimit ?? 1000}" required></label>
        <label class="f">${t('admin.s.dcLimitOrders')}<input type="number" name="dcLimitOrders" min="0" max="100000" step="1" inputmode="numeric" value="${S.dcLimitOrders ?? 0}" required></label>
        <label class="f">${t('admin.s.dcPerOrder')}<input type="number" name="dcPerOrder" min="0" max="10000" step="1" inputmode="numeric" value="${S.dcPerOrder ?? 0}" required></label>
        <label class="f">${t('admin.s.dcAutoHours')}<input type="number" name="dcAutoCompleteHours" min="0" max="720" step="1" inputmode="numeric" value="${S.dcAutoCompleteHours ?? 24}" required></label>
        <label class="f">${t('admin.s.dcWallet')}<input name="dcPay.wallet" maxlength="40" dir="ltr" value="${S.dcPay?.wallet || ''}"></label>
        <label class="f">${t('admin.s.dcWalletName')}<input name="dcPay.walletName" maxlength="80" value="${S.dcPay?.walletName || ''}"></label></div></div>
    <div class="card stack"><h3>${t('admin.s.cfTitle')}</h3><p class="hint">${t('admin.s.cfHint')}</p>
      <label class="row"><input type="checkbox" name="cfEnabled" ${S.cfEnabled === true ? 'checked' : ''}> <span>${t('admin.s.cfEnabled')}</span></label>
      <div class="grid-2"><label class="f">${t('admin.s.cfType')}<select name="cfType"><option value="fixed" ${S.cfType !== 'percent' ? 'selected' : ''}>${t('admin.s.cfFixed')}</option><option value="percent" ${S.cfType === 'percent' ? 'selected' : ''}>${t('admin.s.cfPercent')}</option></select></label>
        <label class="f">${t('admin.s.cfValue')}<input type="number" name="cfValue" min="0" max="100000000" step="0.01" inputmode="decimal" value="${S.cfValue ?? 0}" required></label>
        <label class="f">${t('admin.s.cfLimit')}<input type="number" name="cfLimit" min="0" max="100000000" step="1" inputmode="numeric" value="${S.cfLimit ?? 0}" required></label></div></div>
    <div class="card stack"><h3>${t('admin.passengers')}</h3>
      <label class="row"><input type="checkbox" name="passengersEnabled" ${S.passengersEnabled ? 'checked' : ''}> <span>${t('admin.s.passengersEnabled')}</span></label><p class="hint">${t('admin.paxLegal')}</p>
      ${kvRows('passengerClasses', S.passengerClasses, true)}</div>
    <div class="card stack"><h3>${t('admin.levelDiscount')}</h3><p class="hint">${t('admin.levelDiscountHint')}</p>
      <div class="grid-3">${num('levelDiscountPct.trusted', 'disc.trusted', 0.5, 0)}${num('levelDiscountPct.pro', 'disc.pro', 0.5, 0)}${num('levelDiscountPct.elite', 'disc.elite', 0.5, 0)}</div></div>
      <div class="card stack"><h3>${t('admin.trustRules')}</h3><p class="hint">${t('admin.trustRulesHint')}</p>
        <div class="grid-3">${['trusted', 'pro', 'elite'].map((k) => html`<div class="stack"><b>${t('trust.level.' + k)}</b>${num(`trustRules.${k}.avg`, 'trustAvg', 0.1, 1)}${num(`trustRules.${k}.ratings`, 'trustRatings', 1, 1)}</div>`)}</div></div>
    <div class="card stack"><h3>${t('admin.cancelFees')}</h3><p class="hint">${t('admin.cancelFeesHint')}</p>
      <div class="grid-2">${num('cancelPaidDriverPct', 'cancelPaidDriver', 1, 0)}${num('cancelPaidPlatformPct', 'cancelPaidPlatform', 1, 0)}</div>
      <div class="grid-2">${num('cancelHeadingDriverPct', 'cancelHeadingDriver', 1, 0)}${num('cancelHeadingPlatformPct', 'cancelHeadingPlatform', 1, 0)}</div></div>
    <div class="card stack"><h3>${t('admin.rules')}</h3><div class="grid-3">${num('geofenceMeters', 'geofence', 10)}${num('maxCancellations', 'maxCancel', 1, 1)}${num('minWithdraw', 'minWithdraw', 1, 1)}${num('latePointsLimit', 'latePoints', 1, 0)}</div>
      <div class="grid-3">${num('offerMinPct', 'offerMin', 1, 10)}${num('offerMaxPct', 'offerMax', 1, 100)}${num('dispatchRadiusKm', 'dispatchRadius', 1, 1)}</div>
      <div class="grid-3">${num('dispatchMaxDrivers', 'dispatchMax', 1, 1)}${num('prepaidGraceMin', 'prepaidGrace', 1, 0)}${num('autoReleaseHours', 'autoRelease', 1, 0)}</div>
      <h4>${t('admin.s.guardTitle')}</h4><div class="grid-3">${num('mismatchCompensation', 'mismatchComp', 1, 0)}${num('mismatchMaxPer30d', 'mismatchMax', 1, 1)}${num('maxActiveJobs', 'maxActive', 1, 1)}${num('avgSpeedKmh', 'avgSpeed', 1, 10)}${num('deliveryBufferMin', 'deliveryBuffer', 1, 0)}${num('stallMinutes', 'stallMin', 1, 0)}</div>
      <label class="row"><input type="checkbox" name="startCode" ${S.startCode ? 'checked' : ''}> <span>${t('admin.s.startCode')}</span></label>
      <p class="hint">${t('admin.s.autoReleaseHint')}</p>
      <label class="row"><input type="checkbox" name="deliveryCode" ${S.deliveryCode ? 'checked' : ''}> <span>${t('admin.s.deliveryCode')}</span></label>${S.deliveryCodeAvailable ? '' : html`<p class="hint">${t('admin.s.deliveryCodeNeedsEnv')}</p>`}
      <label class="row"><input type="checkbox" name="valueGuardOn" ${S.valueGuardOn ? 'checked' : ''}> <span>${t('admin.s.valueGuard')}</span></label>
      <div class="grid-3">${num('valueGuardFrom', 'valueGuardFrom', 1, 1)}</div><p class="hint">${t('admin.s.valueGuardHint')}</p>
      <label class="row"><input type="checkbox" name="offersEnabled" ${S.offersEnabled !== false ? 'checked' : ''}> <span>${t('admin.s.offersEnabled')}</span></label>
      <label class="row"><input type="checkbox" name="autoApproveCustomers" ${S.autoApproveCustomers ? 'checked' : ''}> <span>${t('admin.s.autoApprove')}</span></label>
      <label class="row"><input type="checkbox" name="instantDriverActivation" ${S.instantDriverActivation ? 'checked' : ''}> <span>${t('admin.s.instantDriver')}</span></label><p class="hint">${t('admin.s.instantDriverHint')}</p></div>
    <div class="card stack"><h3>${t('admin.company.title')}</h3><p class="hint">${t('admin.company.hint')}</p>
      ${['name', 'phone', 'whatsapp', 'email', 'address', 'hours', 'facebook', 'instagram', 'tiktok', 'youtube'].map((k) => html`<label class="f">${t('admin.company.' + k)}<input name="company.${k}" maxlength="160" ${['phone', 'whatsapp', 'email', 'facebook', 'instagram', 'tiktok', 'youtube'].includes(k) ? 'dir="ltr"' : ''} value="${S.company?.[k] || ''}"></label>`)}
      <label class="f">${t('admin.company.about')}<textarea name="company.about" rows="4" maxlength="800">${S.company?.about || ''}</textarea></label></div>
    ${docsCard(S)}
    ${siteCard(S)}
    <div class="card stack"><h3>${t('admin.instapay')}</h3><div class="grid-2"><label class="f">${t('admin.s.handle')}<input name="instapay.handle" dir="ltr" value="${S.instapay?.handle || ''}"></label><label class="f">${t('admin.s.holder')}<input name="instapay.name" value="${S.instapay?.name || ''}"></label></div></div>
    <div class="card stack"><h3>${t('admin.profileEdit')}</h3><p class="hint">${t('admin.profileEditHint')}</p>
      <label class="row"><input type="checkbox" name="profileEditEnabled" ${S.profileEditEnabled !== false ? 'checked' : ''}> <span>${t('admin.s.profileEditEnabled')}</span></label>
      <label class="f" style="max-width:240px">${t('admin.s.profileEditCooldown')}<input type="number" name="profileEditCooldownDays" min="0" max="365" value="${S.profileEditCooldownDays ?? 15}" required></label></div>
    <div class="card stack"><h3>${t('admin.publicProfiles')}</h3><p class="hint">${t('admin.publicProfilesHint')}</p>
      <label class="row"><input type="checkbox" name="publicProfiles" ${S.publicProfiles ? 'checked' : ''}> <span>${t('admin.s.publicProfiles')}</span></label></div>
    <div class="card stack"><h3>${t('admin.referral')}</h3><p class="hint">${t('admin.referralHint')}</p>
      <label class="row"><input type="checkbox" name="referralEnabled" ${S.referralEnabled ? 'checked' : ''}> <span>${t('admin.s.referralEnabled')}</span></label>
      <div class="grid-2">
        <label class="f">${t('admin.s.referralBonusReferrer')}<input type="number" name="referralBonusReferrer" min="0" max="1000000" value="${S.referralBonusReferrer ?? 0}" required></label>
        <label class="f">${t('admin.s.referralBonusReferred')}<input type="number" name="referralBonusReferred" min="0" max="1000000" value="${S.referralBonusReferred ?? 0}" required></label>
        <label class="f">${t('admin.s.referralWaiver')}<input type="number" name="referralWaiver" min="0" max="1000000" value="${S.referralWaiver ?? 0}" required></label>
        <label class="f">${t('admin.s.referralWaiverCap')}<input type="number" name="referralWaiverCap" min="0" max="10000000" value="${S.referralWaiverCap ?? 0}" required></label>
      </div>
      <p class="hint">${t('admin.referralGo')} <a href="#/admin/referrals">${t('admin.tab.referrals')}</a></p></div>
    <p class="err" id="serr" role="alert"></p><div><button class="btn primary" type="submit">${t('common.save')}</button></div></form>`);
  const f = $('#sf', body);
  // نظام دفع واحد بس ظاهر: الحقول بتتخبّى (مش بتتمسح) فالقيم بتفضل محفوظة ولو رجّعت النظام التاني
  const sysEls = (names, scope) => names.map((n) => f.elements[n]?.closest(scope)).filter(Boolean);
  const ESC_ONLY = [...sysEls(['codEnabled', 'cancelPaidDriverPct', 'instapay.handle'], '.card'), ...sysEls(['commissionPct', 'newDriver.orders', 'newDriver.commissionPct', 'autoReleaseHours', 'prepaidGraceMin', 'minWithdraw', 'mismatchCompensation', 'mismatchMaxPer30d'], 'label')];
  const DIR_ONLY = sysEls(['dcPct', 'finesEnabled', 'dcPerKm'], '.card');
  const applySys = () => { const direct = f.elements.paySys.value === 'direct'; ESC_ONLY.forEach((e) => { e.hidden = direct; }); DIR_ONLY.forEach((e) => { e.hidden = !direct; }); };
  $$('input[name=paySys]', f).forEach((r) => r.addEventListener('change', applySys)); applySys();
  // أمثلة حيّة: نفس معادلة السيرفر لفئة بمعامل 1 — (سعر الفتح + سعر الكيلو × المسافة) وبحد أدنى (حد العربية أو الحد العام)
  // نفس calcPrice في السيرفر: لو سعر كيلو العربية > 0 بنحسب (فتح + كيلو×مسافة) بحد أدنى العربية؛ لو 0 بنرجع للسعر العام (متقدّم) × المسافة بالحد الأدنى العام (من غير سعر فتح). بمعامل فئة/حجم = 1.
  const sysPrice = (k, km) => {
    const g = (x) => Number(f.elements[`vp.${k}.${x}`]?.value) || 0, gen = Number(f.elements.perKm?.value) || 0, genMin = Number(f.elements.minPrice?.value) || 0;
    if (g('perKm') > 0) return { v: Math.max(Math.ceil(g('minPrice') > 0 ? g('minPrice') : genMin), Math.ceil(g('base') + g('perKm') * km)), general: false };
    return gen > 0 ? { v: Math.max(Math.ceil(genMin), Math.ceil(gen * km)), general: true } : null;
  };
  const refreshEx = () => $$('[data-ex]', body).forEach((c) => { const [k, km] = c.dataset.ex.split(':'), r = sysPrice(k, +km); c.textContent = r == null ? '—' : fmtNum(r.v, 0) + (r.general ? ' *' : ''); });
  f.addEventListener('input', refreshEx); refreshEx();
  $('#applyKg', body)?.addEventListener('click', () => { for (const k of VK) f.elements[`vg.${k}.maxKg`].value = REF_KG[k]; refreshEx(); toast(t('admin.simple.applied')); });
  body.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]'), del = e.target.closest('[data-del]');
    if (add) { const tb = $(`table[data-kv=${add.dataset.add}]`, body); $('tbody', tb).insertAdjacentHTML('beforeend', kvRow('', {}, tb.dataset.seats === '1').s); }
    if (del) del.closest('tr').remove();
  });
  const readKv = (name) => Object.fromEntries($$(`table[data-kv=${name}] tbody tr`, body).map((tr) => {
    const k = $('[data-k]', tr).value.trim();
    return [k, { ar: $('[data-ar]', tr).value.trim() || k, en: $('[data-en]', tr).value.trim() || k, mult: Number($('[data-m]', tr).value), ...($('[data-seats]', tr) ? { seats: Number($('[data-seats]', tr).value) } : {}) }];
  }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button[type=submit]', f), async () => {
      try {
        const n = (k) => Number(f.elements[k].value);
        const r = await api('admin/settings/save', {
          perKm: n('perKm'), minPrice: n('minPrice'), commissionPct: n('commissionPct'), roadFactor: n('roadFactor'), ordersListLimit: n('ordersListLimit'), geofenceMeters: n('geofenceMeters'),
          maxCancellations: n('maxCancellations'), latePointsLimit: n('latePointsLimit'), minWithdraw: n('minWithdraw'), autoApproveCustomers: f.elements.autoApproveCustomers.checked, instantDriverActivation: f.elements.instantDriverActivation.checked,
          deliveryCode: f.elements.deliveryCode.checked, valueGuardOn: f.elements.valueGuardOn.checked, valueGuardFrom: n('valueGuardFrom'), autoReleaseHours: n('autoReleaseHours'),
          startCode: f.elements.startCode.checked, mismatchCompensation: n('mismatchCompensation'), mismatchMaxPer30d: n('mismatchMaxPer30d'), maxActiveJobs: n('maxActiveJobs'),
          avgSpeedKmh: n('avgSpeedKmh'), deliveryBufferMin: n('deliveryBufferMin'), stallMinutes: n('stallMinutes'),
          offersEnabled: f.elements.offersEnabled.checked, offerMinPct: n('offerMinPct'), offerMaxPct: n('offerMaxPct'), dispatchRadiusKm: n('dispatchRadiusKm'), dispatchMaxDrivers: n('dispatchMaxDrivers'), prepaidGraceMin: n('prepaidGraceMin'),
          cancelPaidDriverPct: n('cancelPaidDriverPct'), cancelPaidPlatformPct: n('cancelPaidPlatformPct'), cancelHeadingDriverPct: n('cancelHeadingDriverPct'), cancelHeadingPlatformPct: n('cancelHeadingPlatformPct'),
          newDriver: { orders: n('newDriver.orders'), commissionPct: n('newDriver.commissionPct') },
          instapay: { handle: f.elements['instapay.handle'].value.trim(), name: f.elements['instapay.name'].value.trim() },
          site: readSite(f),
          company: Object.fromEntries(['name', 'about', 'phone', 'whatsapp', 'email', 'address', 'hours', 'facebook', 'instagram', 'tiktok', 'youtube'].map((k) => [k, f.elements['company.' + k].value.trim()])),
          categories: readKv('categories'), sizes: readKv('sizes'),
          companionAsk: f.elements.companionAsk.checked, vehicleGuideOn: f.elements.vehicleGuideOn.checked,
          codEnabled: f.elements.codEnabled.checked, codCommissionPct: n('codCommissionPct'), codMaxAmount: n('codMaxAmount'), codPeriodDays: n('codPeriodDays'), codGraceDays: n('codGraceDays'), codBlockScope: f.elements.codBlockScope.value,
          dcPerKm: n('dcPerKm'), fineCreditToWallet: f.elements.fineCreditToWallet.checked, vehiclePricing: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, Object.fromEntries(['base', 'perKm', 'minPrice', 'kmFee'].map((f) => [f, n(`vp.${k}.${f}`)]))])),
          finesEnabled: f.elements.finesEnabled.checked, ...Object.fromEntries(['fineFreeCancelMin', 'fineWaitMin', 'fineEnRouteAmount', 'fineArrivedAmount', 'fineClaimHours', 'fineObjectHours', 'fineDriverSharePct', 'fineCollectorPct', 'fineMonthlyCap', 'fineMaxClaimsPerDay', 'fineBlockLimit', 'samePickupMeters', 'samePickupMax'].map((k) => [k, n(k)])),
          cfEnabled: f.elements.cfEnabled.checked, cfType: f.elements.cfType.value, cfValue: n('cfValue'), cfLimit: n('cfLimit'),
          dcEnabled: f.elements.paySys.value === 'direct', cpEnabled: f.elements.cpEnabled.checked, cpOrders: n('cpOrders'), cpFee: n('cpFee'), mapTileUrl: f.elements.mapTileUrl.value.trim(), mapAttribution: f.elements.mapAttribution.value.trim(), routingUrl: f.elements.routingUrl.value.trim(), dcPct: n('dcPct'), dcLimit: n('dcLimit'), dcLimitOrders: n('dcLimitOrders'), dcPerOrder: n('dcPerOrder'), dcAutoCompleteHours: n('dcAutoCompleteHours'), jobsRadiusKm: n('jobsRadiusKm'), dcPay: { wallet: f.elements['dcPay.wallet'].value.trim(), walletName: f.elements['dcPay.walletName'].value.trim() },
          vehicleGuide: Object.fromEntries(['pickup', 'half_ton', 'jumbo', 'truck'].map((k) => [k, { maxKg: n(`vg.${k}.maxKg`), size: f.elements[`vg.${k}.size`].value }])),
          passengersEnabled: f.elements.passengersEnabled.checked, passengerClasses: readKv('passengerClasses'),
          levelDiscountPct: { trusted: n('levelDiscountPct.trusted'), pro: n('levelDiscountPct.pro'), elite: n('levelDiscountPct.elite') },
    trustRules: Object.fromEntries(['trusted', 'pro', 'elite'].map((k) => [k, { avg: n(`trustRules.${k}.avg`), ratings: n(`trustRules.${k}.ratings`) }])),
          profileEditEnabled: f.elements.profileEditEnabled.checked, profileEditCooldownDays: n('profileEditCooldownDays'),
          driverDocs: readDocs(f, 'driver'), companyDocs: readDocs(f, 'company'),
          publicProfiles: f.elements.publicProfiles.checked,
          referralEnabled: f.elements.referralEnabled.checked, referralBonusReferrer: n('referralBonusReferrer'), referralBonusReferred: n('referralBonusReferred'), referralWaiver: n('referralWaiver'), referralWaiverCap: n('referralWaiverCap'),
        });
        state.settings = r.settings; $('#serr', body).textContent = ''; toast(t('admin.saved'));
      } catch (er) { $('#serr', body).textContent = errMsg(er); }
    });
  });
}

// =====================================================================  القائمة السوداء
function blacklist(body) {
  render(body, html`<form id="bf" class="card row" style="margin-bottom:1rem"><select name="type" style="max-width:150px"><option value="phone">${t('auth.phone')}</option><option value="nid">${t('auth.nationalId')}</option></select>
    <input name="value" class="grow" required placeholder="${t('admin.blValue')}" dir="ltr"><input name="reason" placeholder="${t('admin.reason')}" class="grow"><button class="btn primary" type="submit">${t('admin.add')}</button></form><p class="err" id="berr"></p><div id="tbl"></div>`);
  const p = gpoll(['blacklist'], () => api('admin/blacklist'), 30000, ({ items: rows }) => {
    render($('#tbl', body), rows.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.type')}</th><th>${t('admin.blValue')}</th><th>${t('admin.reason')}</th><th>${t('admin.date')}</th><th></th></tr></thead><tbody>${rows.map((r) => html`<tr><td>${t(r.type === 'phone' ? 'auth.phone' : 'auth.nationalId')}</td><td dir="ltr">${r.value}</td><td>${r.reason || '—'}</td><td class="small">${fmtDate(r.at)}</td><td><button class="btn sm ghost" data-del="${r.id}">✕</button></td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.noneBlacklist')}</div>`);
  }, { dedupe: true, onError });
  $('#bf', body).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target;
    busy($('button', f), async () => {
      try { await api('admin/blacklist/add', { type: f.type.value, value: f.value.value, reason: f.reason.value }); f.reset(); $('#berr', body).textContent = ''; toast(t('common.done')); await p.now(); }
      catch (er) { $('#berr', body).textContent = errMsg(er); }
    });
  });
  body.addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (b) busy(b, async () => { if (await confirmDialog(t('common.sure'), { danger: true })) { await api('admin/blacklist/remove', { id: b.dataset.del }); await p.now(); } }); });
  return p;
}

// =====================================================================  كوبونات الخصم (يتحكم فيها الأدمن)
function coupons(body) {
  let cur = null, rows = []; // الكوبون اللي بيتعدّل حالياً (null = إنشاء جديد) + آخر قائمة
  render(body, html`<div class="stack">
    <form id="cf" class="card">
      <h3 id="ctitle">${t('admin.coupon.new')}</h3>
      <div class="grid-2">
        <label class="f">${t('admin.coupon.code')}<input name="code" required maxlength="20" dir="ltr" placeholder="SAVE10" style="text-transform:uppercase"></label>
        <label class="f">${t('admin.coupon.type')}<select name="type"><option value="percent">${t('admin.coupon.percent')}</option><option value="amount">${t('admin.coupon.amount')}</option></select></label>
        <label class="f">${t('admin.coupon.value')}<input name="value" type="number" min="1" required></label>
        <label class="f">${t('admin.coupon.maxDiscount')}<input name="maxDiscount" type="number" min="0" value="0"><span class="hint">${t('admin.coupon.maxDiscountHint')}</span></label>
        <label class="f">${t('admin.coupon.minPrice')}<input name="minPrice" type="number" min="0" value="0"><span class="hint">${t('admin.coupon.minPriceHint')}</span></label>
        <label class="f">${t('admin.coupon.maxUses')}<input name="maxUses" type="number" min="0" value="0"><span class="hint">${t('admin.coupon.zeroUnlimited')}</span></label>
        <label class="f">${t('admin.coupon.perUser')}<input name="perUser" type="number" min="0" value="0"><span class="hint">${t('admin.coupon.zeroUnlimited')}</span></label>
        <label class="f">${t('admin.coupon.expires')}<input name="expires" type="date"><span class="hint">${t('admin.coupon.expiresHint')}</span></label>
      </div>
      <label class="row" style="gap:.5rem;margin:.5rem 0"><input type="checkbox" name="active" checked style="width:auto"> ${t('admin.coupon.active')}</label>
      <p class="err" id="cerr"></p>
      <div class="row"><button class="btn primary" type="submit">${t('common.save')}</button><button class="btn ghost" type="button" id="ccancel" hidden>${t('common.cancel')}</button></div>
    </form>
    <div id="ctbl"></div></div>`);
  const f = $('#cf', body), err = $('#cerr', body), title = $('#ctitle', body), cancel = $('#ccancel', body);
  const fill = (c) => { // تعبئة النموذج للتعديل أو تصفيره
    cur = c;
    f.code.value = c?.code ?? ''; f.type.value = c?.type ?? 'percent'; f.value.value = c?.value ?? '';
    f.maxDiscount.value = c?.maxDiscount ?? 0; f.minPrice.value = c?.minPrice ?? 0;
    f.maxUses.value = c?.maxUses ?? 0; f.perUser.value = c?.perUser ?? 0;
    f.expires.value = c?.expiresAt ? new Date(c.expiresAt).toISOString().slice(0, 10) : '';
    f.active.checked = c ? c.active : true;
    f.code.disabled = !!c; // الكود ثابت بعد الإنشاء
    title.textContent = c ? t('admin.coupon.edit') : t('admin.coupon.new');
    cancel.hidden = !c;
  };
  const p = gpoll(['coupons'], () => api('admin/coupons'), 60000, ({ coupons: list }) => {
    rows = list;
    render($('#ctbl', body), rows.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.coupon.code')}</th><th>${t('admin.coupon.type')}</th><th>${t('admin.coupon.value')}</th><th>${t('admin.coupon.used')}</th><th>${t('admin.coupon.perUserShort')}</th><th>${t('admin.coupon.status')}</th><th></th></tr></thead>
      <tbody>${rows.map((c) => html`<tr><td dir="ltr"><b>${c.code}</b></td><td>${t(c.type === 'percent' ? 'admin.coupon.percent' : 'admin.coupon.amount')}</td><td class="num">${c.type === 'percent' ? `${c.value}%` : fmtMoney(c.value)}${c.maxDiscount ? html` <span class="muted small">≤ ${fmtMoney(c.maxDiscount)}</span>` : ''}${c.minPrice ? html` <div class="muted small">≥ ${fmtMoney(c.minPrice)}</div>` : ''}</td>
        <td class="num">${c.usedCount}${c.maxUses ? ` / ${c.maxUses}` : ''}</td><td class="num">${c.perUser || '∞'}</td>
        <td>${c.active ? html`<span class="stamp s-active">${t('admin.coupon.on')}</span>` : html`<span class="stamp s-banned">${t('admin.coupon.off')}</span>`}${c.expiresAt ? html` <div class="muted small">${fmtDate(c.expiresAt)}</div>` : ''}</td>
        <td><button class="btn sm ghost" data-edit="${c.code}">${t('common.edit')}</button> <button class="btn sm ghost" data-del="${c.code}">✕</button></td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.coupon.none')}</div>`);
  }, { dedupe: true, onError });
  f.addEventListener('submit', (e) => {
    e.preventDefault(); busy($('button[type=submit]', f), async () => {
      err.textContent = '';
      try {
        await api('admin/coupon', {
          ...(cur ? { id: cur.code } : { code: f.code.value }),
          type: f.type.value, value: f.value.value,
          maxDiscount: f.maxDiscount.value || 0, minPrice: f.minPrice.value || 0,
          maxUses: f.maxUses.value || 0, perUser: f.perUser.value || 0,
          active: f.active.checked,
          expiresAt: f.expires.value ? new Date(f.expires.value + 'T23:59:59').getTime() : 0,
        });
        fill(null); toast(t('common.done')); await p.now();
      } catch (er) { err.textContent = errMsg(er); }
    });
  });
  cancel.addEventListener('click', () => fill(null));
  body.addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
    if (ed) { const c = rows.find((x) => x.code === ed.dataset.edit); if (c) { fill(c); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); } return; }
    if (dl) busy(dl, async () => { if (await confirmDialog(t('admin.coupon.deleteAsk', { code: dl.dataset.del }), { danger: true, ok: t('common.delete') })) { await api('admin/coupon', { action: 'delete', id: dl.dataset.del }); await p.now(); } });
  });
  return p;
}


// =====================================================================  سجل عمليات الأدمن (أمن ومساءلة)
function audit(body) {
  const tgt = (e) => { const id = e.targetId; if (!id) return '—'; if (e.targetType === 'order') return orderNo(id); if (e.targetType === 'user') return id; return `${e.targetType || ''} ${id}`.trim(); };
  const label = (a) => { const k = 'audit.' + a; return t(k) === k ? a : t(k); }; // لو مفتاح الترجمة مش موجود نعرض الكود الخام
  return gpoll(['audit'], () => api('admin/audit'), 20000, ({ entries }) => {
    render(body, entries.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.a.when')}</th><th>${t('admin.a.who')}</th><th>${t('admin.a.what')}</th><th>${t('admin.a.target')}</th><th>${t('admin.a.note')}</th></tr></thead>
      <tbody>${entries.map((e) => html`<tr><td class="small">${fmtDate(e.at)}</td><td>${e.adminName || e.adminUid || '—'}</td><td>${label(e.action)}</td><td class="small">${tgt(e)}</td><td class="small">${e.note || '—'}</td></tr>`)}</tbody></table></div>
      <p class="hint">${t('admin.a.hint')}</p>` : html`<div class="empty">${t('admin.a.none')}</div>`);
  }, { dedupe: true, onError });
}

// =====================================================================  المراقبة (استهلاك Firestore + الأخطاء)
function monitoring(body) {
  const load = () => Promise.all([api('admin/metrics'), api('admin/errors'), api('admin/logins')]).then(([m, e, l]) => ({ ...m, ...e, ...l }));
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act="backup"]'); if (!b) return;
    await busy(b, async () => {
      const data = await api('admin/export', {});
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJson(`ashhanli-backup-${stamp}.json`, JSON.stringify(data, null, 1));
      toast(t('admin.bk.done', { n: fmtNum(Object.values(data.counts || {}).reduce((a, n) => a + n, 0)) }));
    });
  });
  return gpoll([], load, 30000, ({ limit, days, errors, entries }) => {
    const today = days.find((d) => d.day === new Date().toISOString().slice(0, 10)) || { reads: 0, writes: 0, errors: 0 };
    const over = today.reads >= limit;
    render(body, html`<div class="stack">
      <div class="tiles">
        <div class="tile"><b>${fmtNum(today.reads)}</b><span>${t('admin.mon.reads')}</span></div>
        <div class="tile"><b>${fmtNum(today.writes)}</b><span>${t('admin.mon.writes')}</span></div>
        <div class="tile"><b>${fmtNum(today.errors)}</b><span>${t('admin.mon.errors')}</span></div>
        <div class="tile"><b>${fmtNum(limit)}</b><span>${t('admin.mon.limit')}</span></div>
      </div>
      ${over ? html`<p class="err">${t('admin.mon.alarm')}</p>` : ''}
      <div class="card"><h3>${t('admin.mon.today')}</h3><p class="hint">${t('admin.mon.note')}</p></div>
      <div class="card"><h3>${t('admin.mon.last30')}</h3>${days.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.mon.day')}</th><th>${t('admin.mon.reads')}</th><th>${t('admin.mon.writes')}</th><th>${t('admin.mon.errors')}</th><th title="401 / 403 / 429">${t('admin.mon.denied')}</th></tr></thead>
        <tbody>${days.map((d) => html`<tr><td dir="ltr">${d.day}</td><td class="num ${d.reads >= limit ? 'err' : ''}">${fmtNum(d.reads)}</td><td class="num">${fmtNum(d.writes)}</td><td class="num">${fmtNum(d.errors)}</td><td class="num" dir="ltr">${fmtNum(d.d401)} / ${fmtNum(d.d403)} / ${fmtNum(d.d429)}</td></tr>`)}</tbody></table></div><p class="hint">${t('admin.mon.deniedHint')}</p>` : html`<div class="empty">${t('admin.mon.daysNone')}</div>`}</div>
      <div class="card"><h3>${t('admin.mon.errTitle')}</h3>${errors.length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.mon.when')}</th><th>${t('admin.mon.source')}</th><th>${t('admin.mon.route')}</th><th>${t('admin.mon.user')}</th><th>${t('admin.mon.message')}</th></tr></thead>
        <tbody>${errors.map((e) => html`<tr><td class="small">${fmtDate(e.at)}</td><td>${t(e.source === 'client' ? 'admin.mon.srcClient' : 'admin.mon.srcServer')}</td><td class="small" dir="ltr">${e.route || '—'}</td><td class="small" dir="ltr">${e.uid || '—'}</td><td class="small">${e.message || '—'}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.mon.errNone')}</div>`}</div>
      <div class="card stack"><h3>${t('admin.bk.title')}</h3><p class="hint">${t('admin.bk.hint')}</p>
        <div><button class="btn ghost" type="button" data-act="backup">${t('admin.bk.btn')}</button></div></div>
      <div class="card"><h3>${t('admin.lg.title')}</h3><p class="hint">${t('admin.lg.hint')}</p>${(entries || []).length ? html`<div class="table-wrap"><table><thead><tr><th>${t('admin.lg.when')}</th><th>${t('admin.lg.who')}</th><th>${t('admin.lg.role')}</th><th>${t('admin.lg.device')}</th></tr></thead>
        <tbody>${entries.map((e) => html`<tr><td class="small">${fmtDate(e.at)}</td><td class="small">${e.name || e.email || e.uid}</td><td class="small">${e.role ? t('auth.role' + (e.role === 'driver' ? 'Driver' : e.role === 'admin' ? 'Admin' : 'Customer')) : '—'}</td><td class="small" dir="ltr">${(e.ua || '—').slice(0, 60)}</td></tr>`)}</tbody></table></div>` : html`<div class="empty">${t('admin.lg.none')}</div>`}</div>
    </div>`);
  }, { every: 1, dedupe: true, onError });
}
