// صفحة «باقتي» للعميل: عدد الطلبات من الحد، ولو وصل للحد: حوّل الرسم على الرقم اللي حدده الأدمن وابعت صورة التحويل (الإدارة بتراجع وتفعّل الحساب)
import { api } from '../api.js';
import { t } from '../i18n.js';
import { html, render, skeleton, errMsg, fmtMoney, fmtDate, toast, busy, loadFail, loadedOk } from '../ui.js';
import { uploadImage } from '../storage.js';
import { state } from '../state.js';

const pctOf = (d) => (d.limit > 0 ? Math.max(0, Math.min(100, Math.round(((d.orders || 0) / d.limit) * 100))) : 0);

/** بانر صغير للصفحات التانية: أحمر لو متوقف، أصفر لو قرّب (80%+) */
export const cpBanner = (d) => {
  if (!d || !d.enabled) return '';
  if (d.blocked) return html`<div class="action bad"><b>${t('cp.blockedTitle')}</b><p>${t('cp.blockedShort', { fee: fmtMoney(d.fee) })}</p><a class="btn primary" href="#/customer/plan">${t('cp.payNow')}</a></div>`;
  if (pctOf(d) >= 80) return html`<div class="action info"><p>${t('cp.near', { left: Math.max(0, d.limit - (d.orders || 0)) })} <a href="#/customer/plan">${t('cp.open')}</a></p></div>`;
  return '';
};
/** نفس البانر من بيانات الصفحة (الإعدادات + حساب العميل) من غير استدعاء إضافي */
export const cpBannerFromState = () => {
  const S = state.settings, p = state.profile;
  if (!S?.cpEnabled || p?.role !== 'customer') return '';
  const orders = p.cpOrders || 0;
  return cpBanner({ enabled: true, orders, limit: S.cpOrders, fee: S.cpFee, blocked: orders >= S.cpOrders });
};

const payBox = (d) => {
  const w = d.pay.wallet, ip = d.pay.instapay, hasW = !!w?.wallet, hasI = !!ip?.handle;
  return html`<div class="pay-box stack"><div class="muted small">${t('dc.payAmount')}</div><b>${fmtMoney(d.fee)}</b>
    ${hasW ? html`<div class="row"><span class="grow">${t('fees.cashNumber')}: <b dir="ltr">${w.wallet}</b>${w.walletName ? ' — ' + w.walletName : ''}</span><button class="btn sm" type="button" data-copy="${w.wallet}">${t('fees.copy')}</button></div>` : ''}
    ${hasI ? html`<div class="small">${t('dc.method.instapay')}: <b dir="ltr">${ip.handle}</b>${ip.name ? ' — ' + ip.name : ''}</div>` : ''}
    ${!hasW && !hasI ? html`<p class="no-t small">${t('fees.noNumber')}</p>` : ''}</div>`;
};

export function renderCustomerPlan(view) {
  render(view, html`<div class="page-head"><h1>${t('cp.title')}</h1></div><div id="plan">${skeleton(3)}</div>`);
  const box = view.querySelector('#plan'); let dead = false, timer = null;
  async function load() {
    let d; try { d = await api('cp/summary', {}); } catch (e) { if (!dead) loadFail(box, e, (m) => html`<div class="action bad"><p>${m}</p></div>`); return; }
    if (dead) return; loadedOk(box);
    if (!d.enabled) { render(box, html`<p class="muted">${t('cp.off')}</p>`); return; }
    const methods = [...(d.pay.wallet?.wallet ? ['wallet'] : []), ...(d.pay.instapay?.handle ? ['instapay'] : [])];
    render(box, html`
      ${d.blocked ? html`<div class="action bad"><b>${t('cp.blockedTitle')}</b><p>${t('cp.blockedMsg')}</p></div>` : html`<div class="action good"><p>${t('cp.active')}</p></div>`}
      <section class="card stack">
        <div class="grid-4"><div class="card kpi"><div class="muted small">${t('cp.orders')}</div><div class="kpi-v num">${d.orders} / ${d.limit}</div></div>
          <div class="card kpi"><div class="muted small">${t('cp.fee')}</div><div class="kpi-v num">${fmtMoney(d.fee)}</div></div></div>
        <div class="pbar ${d.blocked ? 'bad' : ''}" role="img" aria-label="${pctOf(d)}%"><i class="pbar-fill" data-w="${pctOf(d)}"></i></div>
        <p class="muted small">${t('cp.hint', { limit: d.limit, fee: fmtMoney(d.fee) })}</p>
      </section>
      ${d.blocked || d.pending ? html`<section class="card stack"><h3>${t('cp.payTitle')}</h3>
        ${d.pending ? html`<div class="action info"><p>${t('cp.pendingMsg', { amount: fmtMoney(d.pending.amount) })}</p></div>`
          : html`<ol class="howto small"><li>${t('fees.s1')}</li><li>${t('fees.s2')}</li><li>${t('fees.s3')}</li></ol>${payBox(d)}
            ${methods.length ? html`<label class="f">${t('dc.method')}<select id="cpMethod">${methods.map((m) => html`<option value="${m}">${t('dc.method.' + m)}</option>`)}</select></label>
            <label class="f">${t('dc.proof')}<input type="file" id="cpProof" accept="image/*"></label>
            <label class="f">${t('dc.ref')}<input id="cpRef" maxlength="40" dir="ltr" autocomplete="off"></label>
            <button class="btn primary block" id="cpSend">${t('dc.send')}</button>` : ''}`}
      </section>` : ''}
      ${d.history.length ? html`<section class="card stack"><h3>${t('dc.history')}</h3><ul class="plain">${d.history.map((x) => html`<li class="row"><span class="grow">${fmtDate(x.decidedAt || x.createdAt)} · <b>${fmtMoney(x.amount)}</b>${x.status === 'rejected' && x.note ? html` · <span class="no-t">${x.note}</span>` : ''}</span><span class="${x.status === 'paid' ? 'ok-t' : 'no-t'}"><b>${t('dc.st.' + x.status)}</b></span></li>`)}</ul></section>` : ''}`);
    box.querySelectorAll('.pbar-fill').forEach((el) => { el.style.width = el.dataset.w + '%'; });
  }
  view.addEventListener('click', async (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copy); toast(t('fees.copied')); } catch { /* المتصفح مانع النسخ */ } return; }
    const sb = e.target.closest('#cpSend'); if (!sb) return;
    const file = view.querySelector('#cpProof')?.files?.[0], reference = view.querySelector('#cpRef')?.value.trim();
    if (!file || !reference) { toast(t('dc.needProof'), true); return; }
    busy(sb, async () => {
      try { const proofRef = await uploadImage(file, 'payment'); await api('cp/pay', { method: view.querySelector('#cpMethod').value, proofRef, reference }); toast(t('dc.sent')); load(); }
      catch (err) { toast(errMsg(err), true); }
    });
  });
  const typing = () => !!(view.querySelector('#cpProof')?.files?.length || view.querySelector('#cpRef')?.value);
  load(); timer = setInterval(() => { if (!document.hidden && !typing()) load(); }, 30000);
  return () => { dead = true; clearInterval(timer); };
}
