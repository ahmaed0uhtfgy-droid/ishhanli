import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
import { api, etagApi } from '../api.js';
import { gpoll } from '../sync.js';
import { state } from '../state.js';
import { t, registerRows } from '../i18n.js';
import { $, html, render, toast, errMsg, busy, spinner, skeleton, waybill, stamp, orderNo, fmtMoney, fmtNum, fmtDate, ratingText, label, openModal, trustBadge, printNode, confirmDialog, loadFail, loadedOk } from '../ui.js';
import { uploadImage } from '../storage.js';
import { reauthenticate } from '../reauth.js';
import { attachDocCheck } from '../docCheck.js';
import { getPos, cachedPos, watchPos } from '../geo.js';
import { chime, unlockAudio } from '../sound.js';
import { pushSupport, enablePush } from '../push.js';
import { dcBanner } from './driver-fees.js';

registerRows([
  ['alert.confirmTake', 'تأكيد: هتاخد الطلب ده؟ بعد التأكيد مش هيظهر لأي سواق تاني.', 'Confirm: take this order? Once confirmed no other driver can take it.'],
  ['reauth.prompt', 'للأمان: اكتب الباسورد بتاعك عشان تكمّل السحب', 'For your security, enter your password to continue the withdrawal'], ['reauth.wrong', 'الباسورد غلط. جرّب تاني.', 'Wrong password. Try again.'],
  ['err.recent_login_required', 'للأمان لازم تسجّل دخول من جديد قبل السحب: اخرج وادخل تاني وجرّب.', 'For your security, please sign in again before withdrawing: sign out, sign back in and retry.'],
]);
const TABS_ALL = [['available', 'driver.tabAvail'], ['jobs', 'driver.tabJobs'], ['wallet', 'driver.tabWallet']];
const tabsFor = () => (state.settings?.dcEnabled === false ? TABS_ALL : TABS_ALL.filter(([k]) => k !== 'wallet')); // المحفظة (سحب أرباح الضمان) مش موجودة في الدفع المباشر
const onError = (e) => toast(errMsg(e), true);
let driverOnline = false; // حالة "متاح" (بتتشارك بين شريط الحضور وتنبيه الطلب الجديد)

// نفس منطق السيرفر: العربية تخدم إيه؟ (بضاعة حسب الحجم، أو ركاب حسب فئة العربية)
const CARGO_CAP = { car: ['small'], van: ['small'], microbus: ['small'], minibus: [], pickup: ['small'], half_ton: ['small', 'medium'], jumbo: ['small', 'medium', 'large'], truck: ['small', 'medium', 'large', 'xlarge'] };
const PAX_CAP = { car: ['car'], van: ['car', 'van'], microbus: ['car', 'van', 'microbus'], minibus: ['car', 'van', 'microbus', 'minibus'] };
const canServe = (v, o) => {
  if (o.service === 'passengers') { const cap = PAX_CAP[v]; return !!cap && (!['car', 'van', 'microbus', 'minibus'].includes(o.vehicleClass) || cap.includes(o.vehicleClass)); }
  const cap = CARGO_CAP[v]; return !cap || !['small', 'medium', 'large', 'xlarge'].includes(o.size) || cap.includes(o.size);
};

export function renderDriver(el, tab) {
  const company = state.profile.accountType === 'company', tabs = company ? [...tabsFor(), ['fleet', 'fleet.tab']] : tabsFor(); // شركة الشحن عندها تاب لسواقينها
  render(el, html`<div class="page-head"><h1>${t('driver.title')}</h1><span class="muted">${ratingText(state.profile)}</span></div>
    <div id="trust"></div>
    <div id="presence"></div>
    <div id="dcBanner"></div>
    <nav class="tabs" aria-label="driver">${tabs.map(([k, l]) => html`<a href="#/driver${k === 'available' ? '' : '/' + k}" class="${tab === k ? 'on' : ''}">${t(l)}</a>`)}</nav><div id="body">${skeleton(3)}</div>`);
  const body = $('#body', el), stopPresence = presenceBar($('#presence', el));
  if (state.settings?.dcEnabled !== false) api('dc/summary', {}).then((d) => { if ($('#dcBanner', el)) render($('#dcBanner', el), dcBanner(d)); }).catch(() => {});
  const paintTrust = (tr) => render($('#trust', el), tr ? trustCard(tr) : '');
  paintTrust(state.profile.trust);
  api('me').then((r) => { if (r.profile?.trust) { Object.assign(state.profile, { trust: r.profile.trust, ratingSum: r.profile.ratingSum, ratingCount: r.profile.ratingCount, completedOrders: r.profile.completedOrders }); paintTrust(r.profile.trust); } }).catch(() => {});
  const stopTab = tab === 'jobs' ? jobs(body) : tab === 'wallet' ? wallet(body) : tab === 'fleet' && company ? fleet(body) : available(body);
  return () => { stopPresence(); stopTab?.(); };
}

// ---------- مستوى الثقة وتقدّم السواق ----------
function trustCard(tr) {
  const s = tr.stats, n = tr.next;
  const req = (name, value, ok) => html`<div class="req ${ok ? 'ok' : ''}"><span>${name}</span><b><bdi>${value}</bdi></b></div>`; // bdi: بيمنع قلب الأرقام والرموز في العربي
  return html`<details class="card flat" style="margin-bottom:1rem" ${tr.level === 'new' ? 'open' : ''}>
    <summary class="row"><b>${t('trust.title')}</b> ${trustBadge(tr)}<span class="muted small">${s.trips} ${t('admin.trips')} · ${s.ratingCount ? '★ ' + s.ratingAvg : '—'} · ${t('trust.cancelRate')} ${s.cancelPct}%</span></summary>
    <div style="margin-top:.6rem">${tr.commissionPct != null ? html`<p style="margin:0 0 .5rem">${t('trust.commission')}: <b>${tr.commissionPct}%</b></p><p class="hint">${t('trust.perks')}</p>` : ''}${n ? html`<p class="hint">${t('trust.next')}: <b>${t('trust.level.' + n.level)}</b></p>
      ${req(t('trust.req.ratings'), t('trust.of', { cur: fmtNum(s.ratingCount, 0), target: fmtNum(n.ratings, 0) }), s.ratingCount >= n.ratings)}
      ${req(t('trust.req.avg'), s.ratingCount ? t('trust.avgNeed', { cur: s.ratingAvg, target: n.avg }) : t('trust.noRatingNeed', { target: n.avg }), s.ratingCount > 0 && s.ratingAvg >= n.avg)}` : html`<p>${t('trust.top')}</p>`}</div></details>`;
}

// ---------- متاح لاستقبال الطلبات (زي أوبر) ----------
function presenceBar(box) {
  let online = false, timer = null;
  const hintKey = () => {
    if (!online) return null;
    const s = pushSupport();
    return s === 'granted' ? null : s === 'denied' ? 'push.denied' : s === 'unsupported' ? 'push.unsupported' : s === 'not_configured' ? 'push.notConfigured' : 'presence.needPush';
  };
  const paint = () => { const h = hintKey(); render(box, html`<div class="presence ${online ? 'on' : ''}"><div class="grow"><b>${t(online ? 'presence.on' : 'presence.off')}</b>
    <div class="small muted">${t(online ? 'presence.onHint' : 'presence.offHint')}</div></div><button class="switch" type="button" role="switch" aria-checked="${online}" aria-label="${t('presence.toggle')}"></button></div>
    ${h ? html`<p class="hint" style="margin:-.5rem 0 1rem">${t(h)}</p>` : ''}`); };
  const send = async (on) => { const loc = await getPos().catch(() => null); return api('driver/presence', { online: on, ts: Date.now(), ...(loc || {}) }); };
  // بنجدّد الموقع كل دقيقتين والصفحة مفتوحة (المتصفح مابيسمحش بتتبع الخلفية)؛ الإشعارات بتفضل توصل حتى لو الصفحة اتقفلت
  const sync = () => { clearInterval(timer); if (online) timer = setInterval(() => { if (!document.hidden) send(true).catch(() => {}); }, 120000); };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.switch'); if (!b) return;
    busy(b, async () => {
      const next = !online; unlockAudio();
      if (next) await enablePush({ ask: true }).catch(() => {}); // بيطلب إذن الإشعارات أول ما السواق يبقى متاح
      await send(next); online = driverOnline = next; paint(); sync(); next ? startRouteWatch() : stopRouteWatch();
    });
  });
  paint();
  api('driver/presence', {}).then((r) => { online = driverOnline = r.online; paint(); sync(); if (online) startRouteWatch(); }).catch(() => {});
  return () => clearInterval(timer);
}

// ---------- متابعة الطريق: السواق «متاح» وماشي => موقعه بيتحدّث، وأي طلب يدخل نطاقه (حتى لو مش على تاب «المتاح») يتعرض عليه ----------
let routeStop = null;
const distM = (a, b) => { const R = 6371000, r = (d) => (d * Math.PI) / 180, h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
function startRouteWatch() {
  if (routeStop) return;
  let lastSent = null, lastSentAt = 0, fetching = false, prevIds = null, stopWatch = () => {}, timer = null;
  const feed = etagApi('orders/list', () => { const loc = cachedPos(); return { scope: 'available', ...(loc ? { loc } : {}) }; });
  const stop = () => { stopWatch(); clearInterval(timer); routeStop = null; };
  const sendPresence = (loc) => { lastSent = loc; lastSentAt = Date.now(); return api('driver/presence', { online: true, ts: Date.now(), ...loc }).catch(() => {}); };
  const check = async () => {
    if (!state.profile || state.profile.role !== 'driver' || !driverOnline) return stop();
    if (fetching || document.hidden || !cachedPos()) return;
    fetching = true;
    try {
      const orders = (await feed()).orders || [], ids = new Set(orders.map((o) => o.id));
      if (prevIds) { // أول قراءة = خط الأساس (الطلبات الموجودة أصلاً مش بتنبّه)؛ بعدها أي طلب دخل النطاق ينبّه
        const fresh = orders.filter((o) => !prevIds.has(o.id) && canServe(state.profile.vehicleType, o));
        if (fresh.length) newOrderAlert(fresh[0]);
      }
      prevIds = ids;
    } catch { /* الشبكة وقعت: المحاولة الجاية */ } finally { fetching = false; }
  };
  // الموقع بيتبعت للسيرفر لما السواق يتحرك 400 متر (حدّ أدنى 45 ثانية بين رسالتين = توفير كتابات Firestore المجانية)؛ وهو واقف النبض العادي كل دقيقتين بيكفي
  stopWatch = watchPos((loc) => {
    if ((!lastSent || distM(lastSent, loc) > 400) && Date.now() - lastSentAt > 45000) { sendPresence(loc); check(); }
  });
  timer = setInterval(check, 10000);
  routeStop = stop;
}
const stopRouteWatch = () => routeStop?.();

// ---------- تنبيه طلب جديد (نافذة + صوت + عدّاد 30 ثانية) ----------
let alertOpen = false;
function newOrderAlert(o) {
  if (alertOpen) return; alertOpen = true; chime();
  const S = state.settings, prepaid = o.payMode === 'before', canInstant = o.instant !== false, canOffer = S.offersEnabled !== false && !prepaid; // المدفوع مقدماً: سعر ثابت
  let left = 30;
  const { el, close } = openModal(html`<div class="alert-order"><div class="row"><h3 class="grow">${t('alert.title')}</h3>${prepaid ? html`<span class="stamp s-active">${t('order.prepaid')}</span>` : ''}<span class="stamp s-open" id="cd">${left}</span></div>
    <div class="route"><div class="stop a"><span>${o.pickup?.address || t('order.pickup')}</span></div><i class="road"></i><div class="stop b"><span>${o.dropoff?.address || t('order.dropoff')}</span></div></div>
    <div class="row"><b style="font:700 1.7rem var(--font-display)">${fmtMoney(o.price)}</b><span class="muted grow">${fmtNum(o.distanceKm)} ${t('common.km')} · ${o.service === 'passengers' ? `${label(S.passengerClasses?.[o.vehicleClass], o.vehicleClass)} · ${o.passengers} ${t('order.passengersUnit')}` : `${label(S.sizes?.[o.size], o.size)} · ${fmtNum(o.weightKg, 0)} ${t('common.kg')}`}</span></div>
    <div class="row" style="margin-top:1rem"><button class="btn ghost" data-a="skip">${t('alert.skip')}</button><a class="btn ghost" href="#/order/${o.id}" data-a="view">${t('admin.open')}</a>
    ${canInstant && o.service !== 'passengers' ? html`<a class="btn primary grow" href="#/order/${o.id}" data-a="view">${t('manifest.reviewAgree')}</a>` : canInstant ? html`<button class="btn primary grow" data-a="accept">${t('order.accept')}</button>` : canOffer ? html`<a class="btn primary grow" href="#/order/${o.id}" data-a="view">${t('offer.propose')}</a>` : ''}</div></div>`);
  const done = () => { clearInterval(tick); alertOpen = false; };
  const tick = setInterval(() => {
    if (!el.isConnected) return done(); // اتقفلت بـ Esc أو بالضغط برا
    left--; const cd = el.querySelector('#cd'); if (cd) cd.textContent = left;
    if (left <= 0) { close(); done(); }
  }, 1000);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'accept') busy(b, async () => {
      if (!(await confirmDialog(t('alert.confirmTake'), { ok: t('order.accept') }))) return;
      try { await api('orders/accept', { orderId: o.id, loc: cachedPos() }); } catch (e) { if (e?.code === 'order_not_open') { close(); done(); } throw e; } // اتاخد من سواق تاني: نقفل الإشعار (الزرار يروح)
      close(); done(); toast(t('order.acceptedToast')); location.hash = `#/order/${o.id}`;
    });
    else { close(); done(); } // تخطي، أو "فتح" (الرابط بيودّي لصفحة الطلب)
  });
}

// ---------- الطلبات المتاحة (تحديث كل 10 ثواني) ----------
function available(body) {
  const sizes = Object.entries(state.settings.sizes || {});
  render(body, html`<div class="row" style="margin-bottom:1rem"><label class="f" style="min-width:220px">${t('driver.filterSize')}<select id="size"><option value="">${t('common.all')}</option>${sizes.map(([k, s]) => html`<option value="${k}">${label(s, k)}</option>`)}</select></label></div><div id="list" class="stack"></div>`);
  let all = [], seen = null, meta = {};
  const list = $('#list', body), sel = $('#size', body);
  const paint = () => {
    const rows = all.filter((o) => !sel.value || o.size === sel.value);
    // نطاق الطلبات: بنعرض الطلبات اللي في دايرة من موقع السواق (الإعدادات)؛ من غير موقع مفيش طلبات بتظهر
    render(list, html`${meta.radiusKm ? html`<p class="hint">${t('driver.radiusNote', { km: fmtNum(meta.radiusKm) })}</p>` : ''}${rows.length ? html`${rows.map((o) => waybill(o))}` : html`<div class="empty">${t(meta.needLocation ? 'driver.needLocation' : 'driver.noneAvail')}</div>`}`);
  };
  sel.addEventListener('change', paint);
  const feedApi = etagApi('orders/list', () => { const loc = cachedPos(); return { scope: 'available', ...(loc ? { loc } : {}) }; }); // etag: الطلبات المتاحة ما بتتقرأش لو ماتغيّرتش (والموقع جزء من الـetag)
  const fetchList = async () => { if (!cachedPos()) await getPos().catch(() => null); return feedApi(); };
  return gpoll(['orders'], fetchList, () => (driverOnline ? 10000 : 30000), ({ orders, needLocation, radiusKm }) => { // غير متاح = أبطأ (مش مستني طلب)
    meta = { needLocation: needLocation === true, radiusKm: radiusKm || 0 };
    if (seen) {
      const fresh = orders.filter((o) => !seen.has(o.id));
      const fits = fresh.filter((o) => canServe(state.profile.vehicleType, o));
      if (driverOnline && fits.length) { /* التنبيه بتعمله متابعة الطريق (startRouteWatch) عشان مايتكررش */ }
      else fresh.forEach((o) => toast(`${t('driver.newOrder')} ${orderNo(o.id)} — ${fmtMoney(o.price)}`));
    }
    seen = new Set(orders.map((o) => o.id)); all = orders; paint();
  }, { dedupe: true, onError });
}

// ---------- شغلي ----------
function jobs(body) {
  const prev = new Map(); let first = true, hasActive = true; // من غير شغل شغّال = تحديث أبطأ
  return gpoll(['orders'], etagApi('orders/list', { scope: 'mine' }), () => (hasActive ? 15000 : 45000), ({ orders: rows }) => {
    for (const o of rows) { const p = prev.get(o.id); if (!first && p && p !== o.status) toast(`${orderNo(o.id)} — ${t('status.' + o.status)}`); prev.set(o.id, o.status); }
    first = false;
    const done = ['completed', 'cancelled', 'resolved'], act = rows.filter((o) => !done.includes(o.status)), old = rows.filter((o) => done.includes(o.status)); hasActive = act.length > 0;
    render(body, rows.length ? html`<div class="stack">${act.length ? html`<h3>${t('driver.active')}</h3>${act.map((o) => waybill(o))}` : ''}${old.length ? html`<h3>${t('driver.history')}</h3>${old.map((o) => waybill(o))}` : ''}</div>` : html`<div class="empty">${t('driver.noJobs')}</div>`);
  }, { dedupe: true, onError });
}

// ---------- سواقين الشركة: بيانات كاملة لكل سواق (بطاقة/رخصة/لوحة) — عشان لو الشحنة اتلفت أو اتسرقت يبقى معروف مين استلمها ----------
const FLEET_VEHICLES = ['pickup', 'half_ton', 'jumbo', 'truck', 'van', 'car', 'microbus', 'minibus'];
function fleet(body) {
  const file = (name, key, req = true) => html`<label class="f">${t(key)}<input type="file" name="${name}" accept="image/*" ${req ? 'required' : ''}></label>`;
  render(body, html`<div class="stack"><div class="card stack"><h3>${t('fleet.addTitle')}</h3><p class="hint">${t('fleet.addHint')}</p>
    <form id="ff" class="stack" novalidate>
      <label class="f">${t('fleet.name')}<input name="name" required minlength="2" maxlength="80"></label>
      <div class="grid-2"><label class="f">${t('auth.phone')}<input name="phone" inputmode="tel" placeholder="01xxxxxxxxx" required></label>
        <label class="f">${t('auth.nationalId')}<input name="nationalId" inputmode="numeric" maxlength="14" required></label></div>
      <div class="grid-2"><label class="f">${t('fleet.plate')}<input name="plate" maxlength="20" required></label>
        ${vehicleSelect('vehicleType', FLEET_VEHICLES)}</div>
      ${file('idFile', 'auth.idPhoto')}${file('licenseFile', 'auth.license')}${file('vehiclePhotoFile', 'auth.vehiclePhoto', false)}
      <p class="err" id="ferr" role="alert"></p>
      <button class="btn primary block" type="submit" id="fsub">${t('fleet.add')}</button></form></div>
    <h3>${t('fleet.listTitle')}</h3><div id="flist">${spinner()}</div></div>`);
  const load = async () => {
    try {
      const { drivers } = await api('fleet/list');
      loadedOk($('#flist', body));
      render($('#flist', body), drivers.length ? html`<div class="stack">${drivers.map((d) => html`<div class="card"><div class="row"><div class="grow"><b>${d.name}</b><div class="muted small" dir="ltr">${d.phone} · ${d.plate}</div><div class="muted small">${t('vehicle.' + d.vehicleType)}</div></div><button class="btn ghost sm" data-rm="${d.id}">${t('fleet.remove')}</button></div></div>`)}</div>` : html`<div class="empty">${t('fleet.empty')}</div>`);
    } catch (e) { loadFail($('#flist', body), e, (m) => html`<div class="empty">${m}</div>`); }
  };
  const f = $('#ff', body), err = $('#ferr', body);
  attachDocCheck(f, { idFile: 'id', licenseFile: 'license' });
  wireVehicleSelect(f);
  f.addEventListener('submit', (e) => {
    e.preventDefault(); err.textContent = '';
    if (!(f.idFile.files[0] && f.licenseFile.files[0])) { err.textContent = t('err.bad_file'); return; }
    busy($('#fsub', body), async () => {
      try {
        const b = { name: f.name.value, phone: f.phone.value, nationalId: f.nationalId.value, plate: f.plate.value, vehicleType: f.vehicleType.value };
        b.idRef = await uploadImage(f.idFile.files[0], 'id'); b.licenseRef = await uploadImage(f.licenseFile.files[0], 'license');
        if (f.vehiclePhotoFile.files[0]) b.vehiclePhotoRef = await uploadImage(f.vehiclePhotoFile.files[0], 'vehiclePhoto');
        await api('fleet/add', b); toast(t('fleet.added')); f.reset(); await load();
      } catch (er) { console.error('fleet add failed', er?.code, er?.message); err.textContent = errMsg(er) + ' (' + String(er?.code || er?.message || 'unknown').slice(0, 60) + ')'; }
    });
  });
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    if (!(await confirmDialog(t('fleet.removeAsk'), { danger: true, ok: t('fleet.remove') }))) return;
    busy(b, async () => { try { await api('fleet/remove', { id: b.dataset.rm }); toast(t('common.done')); await load(); } catch (er) { onError(er); } });
  });
  load();
}

// ---------- المحفظة ----------
function wallet(body) {
  const S = state.settings;
  render(body, html`<div class="grid-2"><div class="stack"><div id="bal">${spinner()}</div>
    <form id="wf" class="card stack"><h3>${t('wallet.withdraw')}</h3>
      <label class="f">${t('wallet.amount')} (${t('common.egp')})<input type="number" name="amount" min="${S.minWithdraw || 100}" step="1" required></label>
      <label class="f">${t('wallet.method')}<select name="method"><option value="instapay">${t('method.instapay')}</option><option value="vodafone">${t('method.vodafone')}</option><option value="bank">${t('method.bank')}</option></select></label>
      <label class="f">${t('wallet.account')}<input name="account" required minlength="5" maxlength="60" placeholder="${t('wallet.accountHint')}"></label>
      <p class="hint">${t('wallet.minNote')} ${fmtMoney(S.minWithdraw || 100)} — ${t('wallet.reviewNote')}</p><p class="err" id="werr" role="alert"></p>
      <button class="btn primary" type="submit">${t('wallet.request')}</button></form></div>
    <div class="stack"><div id="wds"></div><div id="txs"></div><div id="wk"></div></div></div>`);
  const p = gpoll(['wallet', 'withdrawals'], () => api('wallet'), 20000, ({ wallet: w, tx, withdrawals: rows }) => {
    render($('#bal', body), html`<div class="tiles"><div class="tile"><b>${fmtMoney(w.balance)}</b><span>${t('wallet.balance')}</span></div><div class="tile"><b>${fmtMoney(w.totalEarned)}</b><span>${t('wallet.earned')}</span></div></div>`);
    render($('#wds', body), html`<h3>${t('wallet.requests')}</h3>${rows.length ? html`<div class="table-wrap"><table><tbody>${rows.map((x) => html`<tr><td>${fmtDate(x.createdAt)}</td><td>${t('method.' + x.method)}</td><td class="num">${fmtMoney(x.amount)}</td><td>${stamp(x.status)}</td><td class="small">${x.note || ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">—</p>`}`);
    render($('#txs', body), html`<h3>${t('wallet.history')}</h3>${tx.length ? html`<div class="table-wrap"><table><tbody>${tx.map((x) => html`<tr><td>${fmtDate(x.at)}</td><td>${t('tx.' + x.type)}${x.orderId ? html` <a href="#/order/${x.orderId}">${orderNo(x.orderId)}</a>` : ''}</td><td class="num" style="color:${x.amount < 0 ? 'var(--brick)' : 'var(--nile)'}">${x.amount > 0 ? '+' : ''}${fmtMoney(x.amount)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">—</p>`}`);
  }, { dedupe: true, onError });
  let weeks = [];
  const pw = gpoll(['wallet'], () => api('wallet/weekly'), 60000, ({ weeks: ws }) => {
    weeks = ws || [];
    render($('#wk', body), html`<div class="row"><h3 class="grow" style="margin:0">${t('wallet.weekly')}</h3>${weeks.length ? html`<button class="btn ghost sm" id="wkprint">${t('wallet.weeklyPrint')}</button>` : ''}</div>
      ${weeks.length ? weeklyTable(weeks) : html`<p class="muted">${t('wallet.weeklyEmpty')}</p>`}<p class="hint">${t('wallet.weeklyNote')}</p>`);
  }, { dedupe: true, onError });
  body.addEventListener('click', (e) => {
    if (!e.target.closest('#wkprint')) return;
    printNode(t('wallet.weekly'), html`<h1>${t('wallet.weekly')}</h1><div class="muted small">${state.profile.name}</div>${weeklyTable(weeks)}<p class="rc-foot">${t('wallet.weeklyNote')}</p>`);
  });
  $('#wf', body).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target;
    busy($('button', f), async () => {
      const send = () => api('withdrawals/create', { amount: f.amount.value, method: f.method.value, account: f.account.value });
      try {
        try { await send(); }
        catch (er) { // السحب بيحتاج دخول حديث: نطلب الباسورد مرة وبعدين نعيد المحاولة
          if (er.code !== 'recent_login_required') throw er;
          const r = await reauthenticate(); if (r === 'cancel') return; if (r === 'unsupported') throw er;
          await send();
        }
        toast(t('wallet.sent')); f.reset(); $('#werr', body).textContent = ''; await p.now();
      } catch (er) { $('#werr', body).textContent = er.code?.startsWith('auth/') ? t('reauth.wrong') : errMsg(er); }
    });
  });
  return () => { p(); pw(); };
}

// تقرير المحفظة الأسبوعي (جدول مشترك بين العرض والطباعة)
function weekLabel(ms) {
  const f = (d) => d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
  return `${f(new Date(ms))} – ${f(new Date(ms + 6 * 864e5))}`;
}
function weeklyTable(weeks) {
  return html`<div class="table-wrap"><table><thead><tr><th>${t('wallet.week')}</th><th>${t('wallet.weeklyTrips')}</th><th>${t('wallet.weeklyGross')}</th><th>${t('wallet.weeklyEarned')}</th><th>${t('wallet.weeklyWithdrawn')}</th><th>${t('wallet.weeklyNet')}</th></tr></thead>
    <tbody>${weeks.map((w) => html`<tr><td class="small">${weekLabel(w.start)}</td><td class="num">${w.trips}</td><td class="num">${fmtMoney(w.gross)}</td><td class="num">${fmtMoney(w.earned)}</td><td class="num">${fmtMoney(w.withdrawn)}</td><td class="num"><b style="color:${w.net < 0 ? 'var(--brick)' : 'var(--nile)'}">${fmtMoney(w.net)}</b></td></tr>`)}</tbody></table></div>`;
}
