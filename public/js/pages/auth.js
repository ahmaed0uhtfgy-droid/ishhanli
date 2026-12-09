import { vehicleSelect, wireVehicleSelect } from '../vpicker.js';
import { attachDocCheck } from '../docCheck.js';
import { docSpecs, missingDocs, DOC_DEFAULTS, driverDocRows } from '../docs-ui.js';
import { auth, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, deleteUser, RecaptchaVerifier, linkWithPhoneNumber, GoogleAuthProvider, signInWithPopup, signInWithRedirect, popupResolver, markRedirect } from '../firebase.js';
import { api, poll } from '../api.js';
import { gpoll } from '../sync.js';
import { APP } from '../config.js';
import { state } from '../state.js';
import { t, getLang, registerRows } from '../i18n.js';
import { $, html, raw, render, toast, errMsg, busy, promptDialog } from '../ui.js';
import { uploadImage, hydrate, imgTag } from '../storage.js';

// تسجيل الدخول بجوجل: نافذة منبثقة، ولو المتصفح منعها (غالباً موبايل) بنحوّل لإعادة توجيه. الحساب الجديد بيروح لصفحة «أكمل بياناتك».
const GOOGLE_BTN = () => html`<button class="btn ghost block" type="button" id="gbtn"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style="vertical-align:middle;margin-inline-end:.5rem"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>${t('auth.google')}</button>`;
async function googleSignIn(btn, errEl) {
  errEl.textContent = '';
  await busy(btn, async () => {
    const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider, popupResolver);
      api('me').then((r) => r.profile && api('auth/login')).catch(() => {}); // حساب جوجل الجديد ملوش ملف لسه: مفيش تسجيل دخول
    } catch (er) {
      if (er?.code === 'auth/popup-blocked') { markRedirect(); await signInWithRedirect(auth, provider, popupResolver); return; }
      if (er?.code === 'auth/popup-closed-by-user' || er?.code === 'auth/cancelled-popup-request') return; // المستخدم قفل النافذة: مش خطأ
      console.error('google sign-in failed', er?.code, er?.message);
      errEl.textContent = errMsg(er) + ' (' + String(er?.code || er?.message || 'unknown').slice(0, 60) + ')';
    }
  });
}

const VEHICLES = ['pickup', 'half_ton', 'jumbo', 'truck', 'van', 'car', 'microbus', 'minibus'];

export function renderLogin(el) {
  render(el, html`<div class="auth card stack">
    <h1>${t('auth.loginTitle')}</h1>
    <form id="f" class="stack" novalidate>
      <label class="f">${t('auth.email')}<input type="email" name="email" autocomplete="email" required></label>
      <label class="f">${t('auth.password')}<input type="password" name="password" autocomplete="current-password" required></label>
      <p class="err" id="err" role="alert"></p>
      <button class="btn primary block" type="submit">${t('nav.login')}</button>
      <p class="hint" style="text-align:center">${t('auth.or')}</p>
      ${GOOGLE_BTN()}
    </form>
    <div class="row"><a href="#/forgot">${t('auth.forgot')}</a><span class="grow"></span><a href="#/register">${t('auth.noAccount')}</a></div>
  </div>`);
  $('#gbtn', el).addEventListener('click', () => googleSignIn($('#gbtn', el), $('#err', el)));
  $('#f', el).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target;
    busy($('button[type=submit]', f), async () => {
      try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); api('auth/login').catch(() => {}); } catch (er) { $('#err', el).textContent = errMsg(er); }
    });
  });
  return () => {};
}

export function renderForgot(el) {
  render(el, html`<div class="auth card stack">
    <h1>${t('auth.forgotTitle')}</h1>
    <form id="f" class="stack"><label class="f">${t('auth.email')}<input type="email" name="email" required></label>
    <p class="err" id="err" role="alert"></p><button class="btn primary block" type="submit">${t('auth.sendReset')}</button></form>
    <a href="#/login">${t('auth.back')}</a></div>`);
  $('#f', el).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try { await sendPasswordResetEmail(auth, e.target.email.value.trim()); toast(t('auth.resetSent')); } catch (er) { $('#err', el).textContent = errMsg(er); }
    });
  });
  return () => {};
}

async function verifyPhone(phone) {
  const verifier = new RecaptchaVerifier(auth, 'recaptcha', { size: 'invisible' });
  const conf = await linkWithPhoneNumber(auth.currentUser, '+2' + phone, verifier); // 01xxxxxxxxx -> +201xxxxxxxxx
  const code = await promptDialog(t('auth.otpPrompt'), { required: true });
  if (!code) throw Object.assign(new Error('otp_cancelled'), { code: 'otp_cancelled' });
  await conf.confirm(code);
  await auth.currentUser.getIdToken(true); // عشان التوكن يشيل phone_number
}

export function renderRegister(el, query) {
  let role = ['driver', 'company'].includes(query.get('role')) ? 'driver' : 'customer';
  const needsAccount = !auth.currentUser;
  const refPre = (query.get('ref') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); // كود إحالة من رابط المشاركة
  const file = (name, key, req = true) => html`<label class="f">${t(key)}<input type="file" name="${name}" accept="image/*" ${req ? 'required' : ''}></label>`;
  render(el, html`<div class="auth card stack">
    <h1>${t('auth.registerTitle')}</h1>
    ${needsAccount ? html`${GOOGLE_BTN()}<p class="hint" style="text-align:center">${t('auth.orEmail')}</p>` : html`<div class="action info">${t('auth.completeProfile')}</div>`}
    <div class="role-pick" role="group" aria-label="${t('auth.iAm')}">
      <button type="button" data-role="customer"><b>${t('auth.roleCustomer')}</b><span class="hint">${t('auth.roleCustomerHint')}</span></button>
      <button type="button" data-role="driver"><b>${t('auth.roleDriver')}</b><span class="hint">${t('auth.roleDriverHint')}</span></button>
      <button type="button" data-role="company"><b>${t('auth.roleCompany')}</b><span class="hint">${t('auth.roleCompanyHint')}</span></button>
    </div>
    <form id="f" class="stack" novalidate>
      <label class="f">${t('auth.name')}<input name="name" autocomplete="name" required minlength="2"></label>
      <div class="grid-2">
        <label class="f">${t('auth.phone')}<input name="phone" inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx" required></label>
        <label class="f" id="nidBox" hidden>${t('auth.nationalId')}<input name="nationalId" inputmode="numeric" maxlength="14" placeholder="14 ${t('auth.digits')}"></label>
      </div>
      <label class="f">${t('auth.area')}<input name="area" placeholder="${t('auth.areaHint')}"></label>
      <label class="f">${t('auth.referral')}<input name="referral" value="${refPre}" dir="ltr" maxlength="12" placeholder="${t('auth.referralHint')}"></label>
      ${needsAccount ? html`<div class="grid-2">
        <label class="f">${t('auth.email')}<input type="email" name="email" autocomplete="email" required></label>
        <label class="f">${t('auth.password')}<input type="password" name="password" autocomplete="new-password" minlength="6" required></label></div>` : ''}
      <div id="driverOnly" class="stack" hidden>
        ${vehicleSelect('vehicleType', VEHICLES)}
        <label class="row" hidden><input type="checkbox" name="isCompany"> <span>${t('auth.asCompany')}</span></label>
        <div id="companyOnly" class="stack" hidden>
          <label class="f">${t('auth.companyName')}<input name="companyName" maxlength="80"></label>
          <label class="f">${t('auth.fleetSize')}<input name="fleetSize" type="number" inputmode="numeric" min="1" max="500" step="1"></label>
          <p class="hint">${t('auth.companyHint')}</p>
        </div>
        <div id="docsBox" class="stack"></div>
        <p class="hint">${t('auth.driverReview')}</p>
      </div>
      <label class="row"><input type="checkbox" name="terms" required> <span>${t('auth.terms')}</span></label>
      <p class="err" id="err" role="alert"></p>
      <button class="btn primary block" type="submit" id="submit">${t('auth.submit')}</button>
      <p class="hint" id="progress"></p>
    </form>
    ${needsAccount ? html`<a href="#/login">${t('auth.haveAccount')}</a>` : ''}
  </div>`);

  const f = $('#f', el), err = $('#err', el);
  if (needsAccount) $('#gbtn', el).addEventListener('click', () => googleSignIn($('#gbtn', el), err));
  const isCo = () => role === 'driver' && f.isCompany.checked;
  // المستندات المطلوبة بتجي من إعدادات الأدمن (/api/about). لحد ما توصل بنعرض الافتراضي، ولو فشل الطلب بنكمّل بيه (السيرفر هو اللي بيفرض)
  let docsCfg = DOC_DEFAULTS;
  const paintDocs = () => {
    const specs = docSpecs(docsCfg, isCo()), hasProof = specs.some((d) => d.group === 'proof');
    render($('#docsBox', el), html`${hasProof ? html`<p class="hint">${t('auth.proofHint')}</p>` : ''}${specs.map((d) => html`<label class="f">${t(d.label)}${d.group ? '' : d.state === 'required' ? ' *' : ` (${t('auth.optional')})`}<input type="file" name="${d.file}" accept="image/*"></label>`)}`);
  };
  fetch('/api/about').then((r) => r.json()).then((j) => { if (j?.docs) { docsCfg = j.docs; paintDocs(); } }).catch(() => {});
  const paint = () => { el.querySelectorAll('[data-role]').forEach((b) => b.classList.toggle('on', b.dataset.role === 'company' ? isCo() : b.dataset.role === role && !isCo())); $('#driverOnly', el).hidden = role !== 'driver'; $('#nidBox', el).hidden = role !== 'driver'; $('#companyOnly', el).hidden = !isCo(); paintDocs(); };
  f.isCompany.addEventListener('change', paint);
  attachDocCheck(f, { idFile: 'id', idBackFile: 'id', licenseFile: 'license', vehicleRegFile: 'vehicle', commercialRegFile: 'company' }); // السيلفي مش بيتفحص (فحص المستندات بيرفض صور الوش)
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-role]'); if (b) { const co = b.dataset.role === 'company'; role = co ? 'driver' : b.dataset.role; f.isCompany.checked = co; paint(); } });
  if (query.get('role') === 'company') f.isCompany.checked = true; // رابط «سجّل كشركة شحن» من صفحة الشركات
  paint();

  wireVehicleSelect(f);
  f.addEventListener('submit', (e) => {
    e.preventDefault(); err.textContent = '';
    if (!f.terms.checked) { err.textContent = t('err.terms'); return; }
    if (isCo()) { const fs = Math.floor(+f.fleetSize.value); if (f.companyName.value.trim().length < 2 || !(fs >= 1 && fs <= 500)) { err.textContent = t('err.companyInfo'); return; } }
    if (role === 'driver' && missingDocs(docSpecs(docsCfg, isCo()), (n) => !!f.elements[n]?.files?.[0]).length) { err.textContent = t('err.missing_docs'); return; }
    busy($('#submit', el), async () => {
      const say = (k) => { $('#progress', el).textContent = t(k); };
      state.registering = true; let created = false;
      try {
        if (!auth.currentUser) { await createUserWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); created = true; }
        say('auth.uploading');
        const body = { role, name: f.name.value, phone: f.phone.value, area: f.area.value, lang: getLang() };
        const ref = String(f.referral.value || '').trim(); if (ref) body.referral = ref; // كود إحالة (اختياري)
        if (role === 'driver') {
          body.nationalId = f.nationalId.value; body.vehicleType = f.vehicleType.value;
          for (const d of docSpecs(docsCfg, isCo())) { const inp = f.elements[d.file]; if (inp?.files?.[0]) body[d.body] = await uploadImage(inp.files[0], d.kind); } // مستندات حسب إعدادات الأدمن
          if (isCo()) { body.accountType = 'company'; body.companyName = f.companyName.value.trim(); body.fleetSize = Math.floor(+f.fleetSize.value); } // شركة شحن: بتتعامل كسواق بمستندات الشركة
        }
        if (APP.phoneOTP && !auth.currentUser.phoneNumber) await verifyPhone(String(f.phone.value).replace(/\D/g, ''));
        say('auth.saving');
        await api('register', body);
        toast(t('auth.registered'));
        state.profile = (await api('me')).profile;
        api('auth/login').catch(() => {});
        state.registering = false; window.dispatchEvent(new Event('app:refresh'));
      } catch (er) {
        state.registering = false; $('#progress', el).textContent = '';
        if (created && ['blacklisted', 'duplicate', 'bad_phone', 'bad_national_id'].includes(er.code)) { try { await deleteUser(auth.currentUser); } catch { /* ignore */ } }
        console.error('register failed', er?.code, er?.message, er);
        const msg = errMsg(er) + ' (' + String(er?.code || er?.message || 'unknown').slice(0, 60) + ')'; // الكود بيساعد في تشخيص السبب
        err.textContent = msg; toast(msg, true); // toast كمان: الفورم ممكن يتعاد رسمه ويمسح رسالة الخطأ
      }
    });
  });
  return () => {};
}

registerRows([
  ['dd.title', 'حالة مستنداتك', 'Your documents'], ['dd.hint', 'الإدارة بتراجع كل مستند. لو مستند اترفض أو مطلوب، ارفع بديل من هنا.', 'Our team reviews each document. If one is rejected or requested, upload a replacement here.'],
  ['dd.req', 'مطلوب', 'Required'], ['dd.opt', 'اختياري', 'Optional'], ['dd.reason', 'السبب', 'Reason'], ['dd.upload', 'رفع بديل', 'Upload replacement'], ['dd.uploadNew', 'رفع المستند', 'Upload document'],
  ['dd.proof', 'إثبات (بطاقة أو سجل تجاري أو أي إثبات)', 'Proof (ID, commercial register or any proof)'], ['dd.sent', 'اتبعت للمراجعة', 'Sent for review'],
  ['dd.st.approved', 'مقبول', 'Approved'], ['dd.st.pending', 'قيد المراجعة', 'Under review'], ['dd.st.rejected', 'مرفوض', 'Rejected'], ['dd.st.requested', 'مطلوب منك', 'Requested from you'], ['dd.st.missing', 'ناقص', 'Missing'], ['dd.st.unreviewed', 'قيد المراجعة', 'Under review'],
  ['err.doc_not_allowed', 'المستند ده مش متاح لنوع الحساب ده أو مقفول من الإعدادات.', 'This document is not available for this account type or is turned off.'],
  ['err.doc_approved', 'المستند ده اتقبل ومينفعش يتغيّر.', 'This document is approved and cannot be replaced.'], ['err.doc_under_review', 'المستند ده تحت المراجعة. استنى قرار الإدارة.', 'This document is under review. Wait for the decision.'],
  ['err.bad_doc', 'المستند ده مش معروف.', 'Unknown document.'],
]);

// مستندات السواق المعلّق: الحالة + السبب + رفع بديل للمرفوض/الناقص/المطلوب (السيرفر بيفرض: driver/doc-upload)
function driverDocsCard(p) {
  const rows = driverDocRows(p, state.settings);
  if (!rows.length) return '';
  return html`<div class="stack" id="ddbox"><h3>${t('dd.title')}</h3><p class="hint">${t('dd.hint')}</p>
    ${rows.map((r) => html`<div class="card stack"><div class="row" style="flex-wrap:wrap;gap:.5rem"><b class="grow">${r.key === 'proof' ? t('dd.proof') : t(r.label)}</b>
      <span class="muted small">${t(r.state === 'required' ? 'dd.req' : 'dd.opt')}</span><span class="stamp s-${r.status === 'approved' ? 'active' : r.status === 'rejected' ? 'banned' : 'pending'}">${t('dd.st.' + r.status)}</span></div>
      ${r.ref ? html`<div class="photos">${raw(imgTag(r.ref))}</div>` : ''}${r.reason ? html`<p class="small"><b>${t('dd.reason')}:</b> ${r.reason}</p>` : ''}
      ${r.canUpload ? html`<div><button type="button" class="btn ghost sm" data-pick="${r.uploadKey}">${t(r.ref ? 'dd.upload' : 'dd.uploadNew')}</button>
        <input type="file" accept="image/*" hidden data-up="${r.uploadKey}" data-kind="${r.kind}"></div>` : ''}</div>`)}
    <p class="err" id="dderr" role="alert"></p></div>`;
}
function wireDriverDocs(el) {
  const box = $('#ddbox', el); if (!box) return;
  hydrate(box);
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) $(`input[data-up="${b.dataset.pick}"]`, box).click(); });
  box.addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-up]'); const f = inp?.files?.[0]; if (!f) return;
    const btn = $(`[data-pick="${inp.dataset.up}"]`, box);
    busy(btn, async () => {
      try {
        const ref = await uploadImage(f, inp.dataset.kind);
        await api('driver/doc-upload', { doc: inp.dataset.up, ref });
        toast(t('dd.sent')); state.profile = (await api('me')).profile; window.dispatchEvent(new Event('app:refresh'));
      } catch (er) { $('#dderr', box).textContent = errMsg(er); } finally { inp.value = ''; }
    });
  });
}

export function renderStatus(el, p) {
  const s = p.status, drv = p.role === 'driver' && s === 'pending'; // السواق المعلّق: رسالة أوضح بتقوله مستنيين إيه
  render(el, html`<div class="auth card stack">
    <div class="row"><h1 class="grow">${t(drv ? 'status.title_pending_driver' : 'status.title_' + s)}</h1><span class="stamp s-${s}">${t('status.' + s)}</span></div>
    <p>${t(drv ? 'status.msg_pending_driver' : 'status.msg_' + s)}</p>
    ${p.statusReason ? html`<div class="action bad"><b>${t('status.reason')}:</b> ${p.statusReason}</div>` : ''}
    ${drv ? driverDocsCard(p) : ''}
    <p class="hint">${t('status.contact')}</p>
  </div>`);
  if (drv) wireDriverDocs(el);
  // الحساب المعلّق بيتحدّث تلقائياً أول ما الأدمن يفعّله
  return gpoll(['users'], () => api('me'), 20000, (r) => {
    if (r.profile && r.profile.status !== p.status) { state.profile = r.profile; window.dispatchEvent(new Event('app:refresh')); }
  });
}
