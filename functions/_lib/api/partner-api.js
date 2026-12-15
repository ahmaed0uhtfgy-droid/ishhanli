// API المواقع المربوطة (بمفتاح الموقع مش بحساب مستخدم)
import { HttpError } from '../core.js';
import { F, now } from '../db.js';
import { loadSettings } from '../logic.js';
import { notify } from '../push.js';
import { str, int, uidOf, cfBlockedNow, cfCount, cfNotifyCrossed, bg, hex32, partnerCompany } from './helpers.js';

export default {
  async 'partner-api/companies'(c) { // شركات الشحن المتاحة للربط (الاسم فقط + هل متوقفة بسبب الرسوم)
    const s = await loadSettings(c.env), list = await F.query(c.env, 'users', { eq: { role: 'driver', account_type: 'company', status: 'active' }, limit: 100 });
    return { companies: await Promise.all(list.map(async (u) => ({ id: u.uid, name: u.company_name || u.name, paused: await cfBlockedNow(c.env, u.uid, u, s) }))) };
  },
  async 'partner-api/link'(c) { // التاجر اختار شركة: بنسجّل طلب ربط معلّق وبنبلّغ الشركة
    const merchantRef = str(c.body.merchantRef, 1, 80), merchantName = str(c.body.merchantName, 1, 120), co = await partnerCompany(c.env, c.body.companyId);
    const id = await hex32(`${c.site.id}|${merchantRef}|${co.uid}`), cur = await F.get(c.env, `partner_links/${id}`);
    if (cur) return { id, status: cur.status };
    await F.run(c.env, [F.create(`partner_links/${id}`, { id, site_id: c.site.id, site_name: c.site.name, merchant_ref: merchantRef, merchant_name: merchantName, company_id: co.uid, status: 'pending', created_at: now(), decided_at: null })]);
    bg(c, notify(c.env, [co.uid], 'partner_link_request', { merchant: merchantName, site: c.site.name }, { url: '/#/driver/fees' }));
    return { id, status: 'pending' };
  },
  async 'partner-api/link/status'(c) {
    const l = await F.get(c.env, `partner_links/${await hex32(`${c.site.id}|${str(c.body.merchantRef, 1, 80)}|${uidOf(c.body.companyId)}`)}`);
    return { status: l ? l.status : 'none' };
  },
  async 'partner-api/order'(c) { // طلب من تاجر مربوط: بيتسجّل على الشركة وبيتضاف على عدّاداتها
    const merchantRef = str(c.body.merchantRef, 1, 80), ext = str(c.body.externalOrderId, 1, 80), amount = int(c.body.amount, 1, 100000000), summary = str(c.body.summary ?? '', 0, 200);
    const co = await partnerCompany(c.env, c.body.companyId), key = await hex32(`${c.site.id}|${ext}`), dup = await F.get(c.env, `partner_orders/${key}`);
    if (dup) return { ok: true, id: dup.id, duplicate: true, counted: dup.cf_amount > 0 };
    const link = await F.get(c.env, `partner_links/${await hex32(`${c.site.id}|${merchantRef}|${co.uid}`)}`);
    if (!link || link.status !== 'active') throw new HttpError(403, 'not_linked');
    const s = await loadSettings(c.env);
    if (await cfBlockedNow(c.env, co.uid, co, s)) throw new HttpError(409, 'company_blocked'); // الشركة متوقفة لحد ما تسدّد رسومها
    const cf = c.site.count_fees === false ? { patch: {}, ops: [], crossed: false } : await cfCount(c.env, s, co, co.uid, amount);
    await F.run(c.env, [F.create(`partner_orders/${key}`, { id: key, site_id: c.site.id, site_name: c.site.name, link_id: link.id, merchant_ref: merchantRef, merchant_name: link.merchant_name, company_id: co.uid, external_id: ext, amount, summary, status: 'active', cf_amount: cf.patch.cfAmount || 0, cf_no: cf.patch.cfNo || 0, created_at: now() }), ...cf.ops]);
    cfNotifyCrossed(c, s, co.uid, cf);
    return { ok: true, id: key, counted: cf.ops.length > 0 };
  },
  async 'partner-api/order/cancel'(c) { // التاجر لغى الطلب: بيتشال من العدّادين
    const key = await hex32(`${c.site.id}|${str(c.body.externalOrderId, 1, 80)}`), o = await F.get(c.env, `partner_orders/${key}`);
    if (!o) throw new HttpError(404, 'not_found');
    if (o.status !== 'active') return { ok: true, already: true };
    await F.run(c.env, [F.patch(`partner_orders/${key}`, { status: 'cancelled', cf_amount: 0, cancelled_at: now() }, o._ut), ...(o.cf_amount > 0 ? [F.inc(`users/${o.company_id}`, { cf_total: -o.cf_amount }), F.inc(`cf_cycles/${o.company_id}_${o.cf_no}`, { sum: -o.cf_amount }, { uid: o.company_id, no: o.cf_no })] : [])]);
    return { ok: true };
  },
};
