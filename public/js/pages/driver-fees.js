// صفحة «رسوم المنصة» للسواق: كام كسبت، فاضل قد إيه للحد، ولو اتوقف: حوّل على الرقم اللي حدده الأدمن وابعت صورة التحويل (الإدارة بتراجع وتفعّل الحساب)
import { api } from '../api.js';
import { t } from '../i18n.js';
import { html, render, skeleton, errMsg, fmtMoney, fmtNum, fmtDate, orderNo, toast, busy, loadFail, loadedOk } from '../ui.js';
import { uploadImage } from '../storage.js';
import { state } from '../state.js';

const byAmt = (d) => (d.limit > 0 ? Math.max(0, Math.min(100, Math.round((d.gross / d.limit) * 100))) : 0);
const byCnt = (d) => (d.limitOrders > 0 ? Math.max(0, Math.min(100, Math.round(((d.orders || 0) / d.limitOrders) * 100))) : 0);
const pctOf = (d) => Math.max(byAmt(d), byCnt(d)); // الأقرب للحد (مبلغ أو عدد)

/** بانر صغير للصفحات التانية: أحمر لو متوقف، أصفر لو قرّب (80%+) */
export const dcBanner = (d) => {
  if (!d || !d.enabled) return '';
  if (d.blocked) return html`<div class="action bad"><b>${t('dc.blockedTitle')}</b><p>${t('fees.blockedShort', { due: fmtMoney(d.due) })}</p><a class="btn primary" href="#/driver/fees">${t('fees.payNow')}</a></div>`;
  if (pctOf(d) >= 80) return html`<div class="action info"><p>${byCnt(d) > byAmt(d) ? t('fees.nearLimitOrders', { left: Math.max(0, d.limitOrders - (d.orders || 0)) }) : t('fees.nearLimit', { left: fmtMoney(Math.max(0, d.limit - d.gross)) })} <a href="#/driver/fees">${t('fees.open')}</a></p></div>`;
  return '';
};

const payBox = (d) => {
  const w = d.pay.wallet, ip = d.pay.instapay;
  const hasW = !!w?.wallet, hasI = !!ip?.handle;
  return html`<div class="pay-box stack"><div class="muted small">${t('dc.payAmount')}</div><b>${fmtMoney(d.due)}</b>
    ${hasW ? html`<div class="row"><span class="grow">${t('fees.cashNumber')}: <b dir="ltr" id="feesNum">${w.wallet}</b>${w.walletName ? ' — ' + w.walletName : ''}</span><button class="btn sm" type="button" data-copy="${w.wallet}">${t('fees.copy')}</button></div>` : ''}
    ${hasI ? html`<div class="small">${t('dc.method.instapay')}: <b dir="ltr">${ip.handle}</b>${ip.name ? ' — ' + ip.name : ''}</div>` : ''}
    ${!hasW && !hasI ? html`<p class="no-t small">${t('fees.noNumber')}</p>` : ''}</div>`;
};

// قسم رسوم الشركة (للشركات بس): عدّادين + السداد بإثبات تحويل
const cfSection = (c) => {
  if (!c || !c.enabled) return '';
  const w = c.pay.wallet, ip = c.pay.instapay, methods = [...(w?.wallet ? ['wallet'] : []), ...(ip?.handle ? ['instapay'] : [])];
  const pct = c.limit > 0 ? Math.max(0, Math.min(100, Math.round((c.cycle / c.limit) * 100))) : 0;
  return html`<section class="card stack"><h3>${t('cf.title')}</h3>
    ${c.blocked ? html`<div class="action bad"><b>${t('dc.blockedTitle')}</b><p>${t('cf.blockedMsg')}</p></div>` : html`<div class="action good"><p>${t('cf.active')}</p></div>`}
    <div class="grid-4"><div class="card kpi"><div class="muted small">${t('cf.cycle')}</div><div class="kpi-v num">${fmtMoney(c.cycle)}</div><div class="muted small">${t('cf.limit')}: ${fmtMoney(c.limit)}</div></div>
      <div class="card kpi"><div class="muted small">${t('cf.total')}</div><div class="kpi-v num">${fmtMoney(c.total)}</div></div>
      <div class="card kpi"><div class="muted small">${t('cf.due')}</div><div class="kpi-v num">${fmtMoney(c.due)}</div><div class="muted small">${c.type === 'percent' ? c.value + '%' : ''}</div></div></div>
    <div class="pbar ${c.blocked ? 'bad' : ''}" role="img" aria-label="${pct}%"><i class="pbar-fill" data-w="${pct}"></i></div>
    ${c.credit > 0 ? html`<div class="action good"><p>${t('cf.credit', { v: fmtMoney(c.credit) })}</p></div>` : ''}
    <p class="muted small">${t('cf.hint')}</p>
    ${c.pending ? html`<div class="action info"><p>${t('dc.pendingMsg', { amount: fmtMoney(c.pending.amount) })}</p></div>`
      : c.due > 0 ? html`${payBox({ due: c.due, pay: c.pay })}
        ${methods.length ? html`<label class="f">${t('dc.method')}<select id="cfMethod">${methods.map((m) => html`<option value="${m}">${t('dc.method.' + m)}</option>`)}</select></label>
        <label class="f">${t('dc.proof')}<input type="file" id="cfProof" accept="image/*"></label>
        <label class="f">${t('dc.ref')}<input id="cfRef" maxlength="40" dir="ltr" autocomplete="off"></label>
        <button class="btn primary block" id="cfSend">${t('dc.send')}</button>` : ''}` : ''}
    ${c.history.length ? html`<ul class="plain">${c.history.map((x) => html`<li class="row"><span class="grow">${fmtDate(x.decidedAt || x.createdAt)} · <b>${fmtMoney(x.amount)}</b>${x.status === 'rejected' && x.note ? html` · <span class="no-t">${x.note}</span>` : ''}</span><span class="${x.status === 'paid' ? 'ok-t' : 'no-t'}"><b>${t('dc.st.' + x.status)}</b></span></li>`)}</ul>` : ''}</section>`;
};

// المتاجر المرتبطة (للشركات): طلبات ربط من متاجر على مواقع شريكة — موافقة/رفض/إلغاء
const partnerSection = (p) => (!p?.links?.length ? '' : html`<section class="card stack"><h3>${t('pt.title')}</h3><p class="muted small">${t('pt.hint')}</p>
  ${p.links.map((l) => html`<div class="row" style="padding:.4rem 0;border-bottom:1px solid var(--rule)"><span class="grow"><b>${l.merchant}</b><br><span class="muted small">${l.site} · ${fmtDate(l.createdAt)}</span></span>
    ${l.status === 'pending' ? html`<button class="btn sm ok" data-pl="accept" data-id="${l.id}">${t('pt.accept')}</button><button class="btn sm danger" data-pl="reject" data-id="${l.id}">${t('pt.reject')}</button>`
      : l.status === 'active' ? html`<span class="ok-t"><b>${t('pt.active')}</b></span><button class="btn sm" data-pl="revoke" data-id="${l.id}">${t('pt.revoke')}</button>` : html`<span class="no-t"><b>${t('pt.' + l.status)}</b></span>`}</div>`)}</section>`);

export function renderDriverFees(view) {
  render(view, html`<div class="page-head"><h1>${t('fees.title')}</h1></div><div id="fees">${skeleton(3)}</div>`);
  const box = view.querySelector('#fees'); let dead = false, timer = null;
  async function load() {
    const isCo = state.profile?.accountType === 'company';
    let d, cf = null, pl = null; try { [d, cf, pl] = await Promise.all([api('dc/summary', {}), isCo ? api('cf/summary', {}).catch(() => null) : null, isCo ? api('partner/links', {}).catch(() => null) : null]); } catch (e) { if (!dead) loadFail(box, e, (m) => html`<div class="action bad"><p>${m}</p></div>`); return; } // فشل تحديث: المحتوى السليم يفضل وبس تنبيه
    if (dead) return; loadedOk(box);
    if (!d.enabled && !cf?.enabled && !pl?.links?.length) { render(box, html`<p class="muted">${t('fees.off')}</p>`); return; }
    const methods = [...(d.pay.wallet?.wallet ? ['wallet'] : []), ...(d.pay.instapay?.handle ? ['instapay'] : [])];
    render(box, html`
      ${cfSection(cf)}
      ${partnerSection(pl)}
      ${!d.enabled ? '' : html`${d.blocked ? html`<div class="action bad"><b>${t('dc.blockedTitle')}</b><p>${t('dc.blockedMsg')}</p></div>` : html`<div class="action good"><p>${t('fees.active')}</p></div>`}
      <section class="card stack">
        <div class="grid-4"><div class="card kpi"><div class="muted small">${t('dc.gross')}</div><div class="kpi-v num">${fmtMoney(d.gross)}</div><div class="muted small">${t('dc.limit')}: ${fmtMoney(d.limit)}</div>${d.limitOrders > 0 ? html`<div class="muted small">${t('dc.ordersLimit', { n: d.orders || 0, limit: d.limitOrders })}</div>` : ''}</div>
          <div class="card kpi"><div class="muted small">${t('fine.payable')}</div><div class="kpi-v num">${fmtMoney(d.due)}</div><div class="muted small">${d.pct}%</div></div></div>
        <div class="pbar ${d.blocked ? 'bad' : ''}" role="img" aria-label="${pctOf(d)}%"><i class="pbar-fill" data-w="${pctOf(d)}"></i></div>
        <p class="muted small">${t('dc.hint', { pct: d.pct, limit: fmtNum(d.limit, 0) })}</p>
        ${d.perOrder > 0 ? html`<p class="muted small">${t('dc.perOrderHint', { fee: fmtMoney(d.perOrder) })}</p>` : ''}
      </section>
      <section class="card stack"><h3>${t('dc.payTitle')}</h3>
        ${d.pending ? html`<div class="action info"><p>${t('dc.pendingMsg', { amount: fmtMoney(d.pending.amount) })}</p></div>`
          : d.due > 0 ? html`<ol class="howto small"><li>${t('fees.s1')}</li><li>${t('fees.s2')}</li><li>${t('fees.s3')}</li></ol>${payBox(d)}
            ${methods.length ? html`<label class="f">${t('dc.method')}<select id="dcMethod">${methods.map((m) => html`<option value="${m}">${t('dc.method.' + m)}</option>`)}</select></label>
            <label class="f">${t('dc.proof')}<input type="file" id="dcProof" accept="image/*"></label>
            <label class="f">${t('dc.ref')}<input id="dcRef" maxlength="40" dir="ltr" autocomplete="off"></label>
            <button class="btn primary block" id="dcSend">${t('dc.send')}</button>` : ''}`
          : d.gross > 0 ? html`<button class="btn primary block" id="dcCover">${t('dc.cover')}</button>` : html`<p class="muted small">${t('dc.noDue')}</p>`}
      </section>
      ${d.history.length ? html`<section class="card stack"><h3>${t('dc.history')}</h3><ul class="plain">${d.history.map((x) => html`<li class="row"><span class="grow">${fmtDate(x.decidedAt || x.createdAt)} · <b>${fmtMoney(x.amount)}</b>${x.status === 'rejected' && x.note ? html` · <span class="no-t">${x.note}</span>` : ''}</span><span class="${x.status === 'paid' ? 'ok-t' : 'no-t'}"><b>${t('dc.st.' + x.status)}</b></span></li>`)}</ul></section>` : ''}
      ${d.entries.length ? html`<section class="card stack"><h3>${t('dc.entries')}</h3><ul class="plain">${d.entries.map((x) => html`<li class="row small"><a class="grow" href="#/order/${x.orderId}">${orderNo(x.orderId)}</a><span>${fmtDate(x.at)}</span><b>${fmtMoney(x.gross)}</b></li>`)}</ul></section>` : ''}`}`);
    box.querySelectorAll('.pbar-fill').forEach((el) => { el.style.width = el.dataset.w + '%'; });
  }
  view.addEventListener('click', async (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copy); toast(t('fees.copied')); } catch { /* المتصفح مانع النسخ */ } return; }
    const cv = e.target.closest('#dcCover');
    if (cv) { busy(cv, async () => { try { await api('dc/pay', {}); toast(t('fine.done')); load(); } catch (err) { toast(errMsg(err), true); } }); return; }
    const pb = e.target.closest('[data-pl]');
    if (pb) {
      busy(pb, async () => { try { await api('partner/respond', { id: pb.dataset.id, action: pb.dataset.pl }); toast(t('pt.done')); load(); } catch (err) { toast(errMsg(err), true); } });
      return;
    }
    const cs = e.target.closest('#cfSend');
    if (cs) {
      const file = view.querySelector('#cfProof')?.files?.[0], reference = view.querySelector('#cfRef')?.value.trim();
      if (!file || !reference) { toast(t('dc.needProof'), true); return; }
      busy(cs, async () => {
        try { const proofRef = await uploadImage(file, 'payment'); await api('cf/pay', { method: view.querySelector('#cfMethod').value, proofRef, reference }); toast(t('dc.sent')); load(); }
        catch (err) { toast(errMsg(err), true); }
      });
      return;
    }
    const sb = e.target.closest('#dcSend'); if (!sb) return;
    const file = view.querySelector('#dcProof')?.files?.[0], reference = view.querySelector('#dcRef')?.value.trim();
    if (!file || !reference) { toast(t('dc.needProof'), true); return; }
    busy(sb, async () => {
      try { const proofRef = await uploadImage(file, 'payment'); await api('dc/pay', { method: view.querySelector('#dcMethod').value, proofRef, reference }); toast(t('dc.sent')); load(); }
      catch (err) { toast(errMsg(err), true); }
    });
  });
  const typing = () => !!(view.querySelector('#dcProof')?.files?.length || view.querySelector('#dcRef')?.value || view.querySelector('#cfProof')?.files?.length || view.querySelector('#cfRef')?.value);
  load(); timer = setInterval(() => { if (!document.hidden && !typing()) load(); }, 30000);
  return () => { dead = true; clearInterval(timer); };
}
