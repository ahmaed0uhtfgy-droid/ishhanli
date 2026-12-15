// الأدمن: المستخدمين ومستنداتهم والقائمة السوداء
import { HttpError } from '../core.js';
import { F, now, userOut, fleetOut, hydrateOrder, auditLog } from '../db.js';
import { docState, missingForActivation, blocksActive, ALL_DOC_KEYS, REF_FIELD, DOC_LABELS } from '../docs.js';
import { loadSettings } from '../logic.js';
import { notify } from '../push.js';
import { trustOf } from '../trust.js';
import { str, int, uidOf, parseObjJson, need, ADMIN_CANCELLABLE, activeJobsOf, bg, collectedOf, alertStuck } from './helpers.js';

export default {
  async 'admin/fleet'(c) { // الأدمن يشوف سواقين أي شركة (حتى الموقوفين) ببياناتهم ومستنداتهم
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'fleet_drivers', { eq: { company_uid: uidOf(c.body.uid) }, limit: 100 });
    return { drivers: rows.sort((a, b) => b.created_at - a.created_at).map(fleetOut) };
  },

  // ---------- سجل الدخول (عرض للأدمن) ----------
  async 'admin/logins'(c) {
    await need(c, ['admin']);
    const rows = await F.query(c.env, 'login_log', { order: ['at', 'desc'], limit: 200 });
    const uids = [...new Set(rows.map((r) => r.uid))];
    const us = await F.getMany(c.env, 'users', uids, ['uid', 'name', 'role', 'email']);
    const byId = Object.fromEntries(us.filter(Boolean).map((u) => [u.uid, u]));
    return { entries: rows.map((r) => ({ id: r.id, uid: r.uid, name: byId[r.uid]?.name || null, role: byId[r.uid]?.role || null, email: byId[r.uid]?.email || null, ua: r.ua || '', at: r.at })) };
  },

  async 'admin/users'(c) {
    await need(c, ['admin']);
    // kind = صفحات الأدمن المنفصلة: customer (عملاء) / driver (سواقين أفراد) / company (شركات شحن). role لسه شغّال زي ما كان.
    const kind = ['customer', 'driver', 'company'].includes(c.body.kind) ? c.body.kind : null;
    const role = kind ? (kind === 'customer' ? 'customer' : 'driver') : (['customer', 'driver'].includes(c.body.role) ? c.body.role : null), status = c.body.status ? String(c.body.status) : null;
    const base = role ? { role } : {};
    // بنجيب المعلّقين الأول (عشان ما يضيعوش وسط القائمة) + الأحدث، وبنفلتر البحث في الذاكرة (Firestore مفيهوش LIKE)
    const lists = status ? [await F.query(c.env, 'users', { eq: { ...base, status }, limit: 300 })]
      : [await F.query(c.env, 'users', { eq: { ...base, status: 'pending' }, limit: 300 }),
        await F.query(c.env, 'users', { eq: { ...base, unreviewed: true }, limit: 300 }),
        role ? await F.query(c.env, 'users', { eq: base, limit: 300 }) : await F.query(c.env, 'users', { order: ['created_at', 'desc'], limit: 300 })];
    const seen = new Map(); for (const r of lists.flat()) seen.set(r.uid, r);
    const q = String(c.body.q ?? '').trim().slice(0, 40).toLowerCase();
    const has = (v) => String(v ?? '').toLowerCase().includes(q);
    const kindOk = (r) => !kind || kind === 'customer' || (kind === 'company') === (r.account_type === 'company'); // الشركة = سواق بحساب شركة؛ السواق الفرد = أي سواق غير كده
    const rows = [...seen.values()].filter((r) => r.role !== 'admin' && kindOk(r) && (!q || has(r.name) || has(r.phone) || has(r.email) || has(r.company_name)))
      .sort((a, b) => (a.status === 'pending' || a.unreviewed ? 0 : 1) - (b.status === 'pending' || b.unreviewed ? 0 : 1) || b.created_at - a.created_at).slice(0, 300);
    const ts = await loadSettings(c.env);
    return { users: rows.map((r) => { const u = userOut(r); if (r.role === 'driver') u.trust = trustOf(r, ts); return u; }) };
  },

  async 'admin/user'(c) {
    const admin = await need(c, ['admin']);
    const target = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!target) throw new HttpError(404, 'user_not_found');
    if (target.role === 'admin') throw new HttpError(403, 'forbidden');
    const status = c.body.status;
    if (!['active', 'rejected', 'banned', 'pending'].includes(status)) throw new HttpError(400, 'bad_status');
    const reason = str(c.body.reason ?? '', 0, 200);
    // بوابة التوثيق: أي سواق/شركة شحن مايتفعّلش وفيه مستند مطلوب ناقص أو مش مقبول (الأدمن يتخطاها بـforce:true وبتتسجّل في الـaudit).
    // المستند اللي ليه سجل مراجعة لازم يكون approved. السواق القديم (من غير سجل مراجعة) يكفي إن المرجع موجود، لكن ناقص = ممنوع.
    let forced = false;
    if (status === 'active' && (target.status !== 'active' || target.unreviewed) && target.role === 'driver') {
      const miss = missingForActivation(target, await loadSettings(c.env), parseObjJson(target.docs_review));
      if (miss.length) {
        if (c.body.force !== true) { const e = new HttpError(409, 'docs_not_approved'); e.detail = miss.map((m) => `${m.doc}:${m.why}`).join(','); throw e; }
        forced = true;
      }
    }
    const writes = [F.patch(`users/${target.uid}`, { status, status_reason: reason, reviewed_by: admin.uid, reviewed_at: now(), ...(status === 'active' && target.unreviewed ? { unreviewed: false } : {}) }, target._ut)];
    if (status === 'banned' && c.body.blacklist) {
      for (const [type, value] of [['phone', target.phone], ['nid', target.national_id]]) {
        if (value) writes.push(F.set(`blacklist/${type}_${value}`, { k: `${type}_${value}`, type, value, reason, at: now() }));
      }
    }
    writes.push(auditLog(admin, 'user.status', { targetType: 'user', targetId: target.uid, note: reason, meta: { from: target.status, to: status, blacklist: !!c.body.blacklist, ...(forced ? { force: true } : {}) } }));
    try { await F.run(c.env, writes); } catch (e) { if (e.code === 'conflict') throw new HttpError(409, 'conflict'); throw e; }
    if (status === 'active' && target.status !== 'active') bg(c, notify(c.env, [target.uid], 'account_active', {}, { url: '/' }));
    if (['rejected', 'banned'].includes(status)) bg(c, notify(c.env, [target.uid], 'account_rejected', {}, { url: '/' }));
    if (target.role === 'driver' && target.status === 'active' && status !== 'active') {
      if (status === 'pending') bg(c, notify(c.env, [target.uid], 'account_paused', {}, { url: '/' }));
      await alertStuck(c, target);
    }
    return { ok: true };
  },

  // مراجعة مستند سواق: قبول / رفض (بسبب) / طلب مستند ناقص. بنقرا السجل ونعدّل مفتاح المستند بس، وبنعيد المحاولة لو الأدمن أو السواق عدّلوا نفس المستند في نفس اللحظة.
  async 'admin/driver-doc'(c) {
    const admin = await need(c, ['admin']);
    const action = c.body.action, doc = String(c.body.doc ?? '');
    if (!['approve', 'reject', 'request'].includes(action)) throw new HttpError(400, 'bad_action');
    if (!ALL_DOC_KEYS.includes(doc)) throw new HttpError(400, 'bad_doc');
    const reason = action === 'reject' ? str(c.body.reason, 3, 200, 'reason_required') : str(c.body.reason ?? '', 0, 200);
    const s = await loadSettings(c.env);
    let target, review, paused;
    for (let i = 0; i < 4; i++) {
      target = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
      if (!target || target.role !== 'driver') throw new HttpError(404, 'user_not_found');
      const company = target.account_type === 'company', st = docState(s, company ? 'company' : 'individual', doc);
      const has = !!target[REF_FIELD[doc]];
      if (action === 'request') { if (!st || st === 'off') throw new HttpError(400, 'doc_not_allowed'); if (has) throw new HttpError(409, 'doc_exists'); }
      else if (!has) throw new HttpError(404, 'doc_not_found');
      review = parseObjJson(target.docs_review) || {};
      review[doc] = action === 'approve' ? { status: 'approved', by: admin.uid, at: now() } : action === 'reject' ? { status: 'rejected', reason, by: admin.uid, at: now() } : { status: 'requested', ...(reason ? { reason } : {}), by: admin.uid, at: now() };
      // لسه ما اتراجعش: رفض/طلب مستند مطلوب = يقف فوراً (pending، وما يرجعش غير بتفعيل الأدمن). قبول كل المطلوب = المراجعة خلصت
      const live = target.unreviewed && target.status === 'active';
      paused = !!live && action !== 'approve' && blocksActive(target, s, review, doc);
      const flags = paused ? { status: 'pending', status_reason: reason || DOC_LABELS[doc][0] } : live && action === 'approve' && !missingForActivation(target, s, review).length ? { unreviewed: false, reviewed_by: admin.uid, reviewed_at: now() } : {};
      try { await F.run(c.env, [F.patch(`users/${target.uid}`, { docs_review: JSON.stringify(review), ...flags }, target._ut), auditLog(admin, `driver.doc.${action}`, { targetType: 'user', targetId: target.uid, note: reason, meta: { doc } })]); break; }
      catch (e) { if (e.code !== 'conflict') throw e; if (i === 3) throw new HttpError(409, 'conflict'); }
    }
    const [ar, en] = DOC_LABELS[doc];
    if (action === 'reject') bg(c, notify(c.env, [target.uid], 'doc_rejected', { doc: ar, docEn: en, reason }, { url: '/' }));
    if (action === 'request') bg(c, notify(c.env, [target.uid], 'doc_requested', { doc: ar, docEn: en }, { url: '/' }));
    if (paused) await alertStuck(c, target);
    return { ok: true, review, ...(paused ? { paused: true } : {}) }; // الحالة الفعلية بعد الحفظ (الواجهة بتعرضها من غير ما تخمّن)
  },

  // طلبات سواق الشغّالة (بتظهر للأدمن لما السواق يتوقف)
  async 'admin/driver-orders'(c) {
    await need(c, ['admin']);
    const u = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!u || u.role !== 'driver') throw new HttpError(404, 'user_not_found');
    const rows = (await activeJobsOf(c.env, u.uid)).map(hydrateOrder);
    return { orders: rows.map((o) => ({ id: o.id, status: o.status, customerName: o.customerName, customerPhone: o.customerPhone, amount: collectedOf(o), canCancel: u.status !== 'active' && ADMIN_CANCELLABLE.includes(o.status) })) };
  },

  // M5: تحرير حجز الموبايل/الرقم القومي (uniq/*) لحساب مرفوض/محظور/معلّق (مثلاً حساب انتحل رقم حد تاني) عشان صاحب الرقم الحقيقي يقدر يسجّل. الحجز بتاع الحساب نفسه بس، والحساب النشط ممنوع.
  async 'admin/user/free-ids'(c) {
    const admin = await need(c, ['admin']);
    const u = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!u) throw new HttpError(404, 'user_not_found');
    if (u.status === 'active' || u.role === 'admin') throw new HttpError(409, 'bad_state');
    const mine = [];
    for (const path of [u.phone ? `uniq/phone_${u.phone}` : null, u.national_id ? `uniq/nid_${u.national_id}` : null].filter(Boolean)) { const r = await F.get(c.env, path); if (r && r.uid === u.uid) mine.push(path); }
    if (!mine.length) return { ok: true, freed: 0 };
    await F.run(c.env, [...mine.map((p) => F.del(p)), auditLog(admin, 'user.free_ids', { targetType: 'user', targetId: u.uid, note: str(c.body.reason ?? '', 0, 200), meta: { freed: mine.length } })]);
    return { ok: true, freed: mine.length };
  },

  // الأدمن يمسح نقاط تأخير السواق (النقاط القديمة بتفضل في السجل بس مابتتحسبش). الحظر بيتم من admin/user زي ما هو.
  async 'admin/late_clear'(c) {
    const admin = await need(c, ['admin']);
    const target = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!target || target.role !== 'driver') throw new HttpError(404, 'user_not_found');
    await F.run(c.env, [F.patch(`users/${target.uid}`, { late_points: 0, late_cleared_at: now() }, target._ut), auditLog(admin, 'user.late_clear', { targetType: 'user', targetId: target.uid, note: str(c.body.note ?? '', 0, 200), meta: { cleared: target.late_points || 0 } })]);
    return { ok: true };
  },

  // تحكم الأدمن في قفل تعديل بيانات الحساب لمستخدم: فتح فوري أو مدة مخصّصة له (null = يرجعه للمدة العامة)
  async 'admin/profile-edit'(c) {
    const admin = await need(c, ['admin']);
    const target = await F.get(c.env, `users/${uidOf(c.body.uid)}`);
    if (!target) throw new HttpError(404, 'user_not_found');
    if (target.role === 'admin') throw new HttpError(403, 'forbidden');
    const patch = {};
    if (c.body.unlock === true) patch.profile_edited_at = 0;
    if (c.body.days !== undefined) patch.profile_edit_days = c.body.days === null || c.body.days === '' ? null : Math.floor(int(c.body.days, 0, 365));
    if (!Object.keys(patch).length) throw new HttpError(400, 'nothing_to_update');
    await F.run(c.env, [F.patch(`users/${target.uid}`, patch), auditLog(admin, 'user.profile_edit', { targetType: 'user', targetId: target.uid, meta: { unlock: c.body.unlock === true, days: patch.profile_edit_days } })]);
    return { ok: true };
  },

  async 'admin/blacklist'(c) {
    await need(c, ['admin']);
    return { items: (await F.query(c.env, 'blacklist', { order: ['at', 'desc'], limit: 500 })).map((r) => ({ id: r.k, type: r.type, value: r.value, reason: r.reason, at: r.at })) };
  },
  async 'admin/blacklist/add'(c) {
    const admin = await need(c, ['admin']);
    const type = c.body.type, value = String(c.body.value ?? '').replace(/\D/g, '');
    if (!['phone', 'nid'].includes(type) || (type === 'phone' && !/^01[0125]\d{8}$/.test(value)) || (type === 'nid' && !/^\d{14}$/.test(value))) throw new HttpError(400, 'bad_input');
    await F.run(c.env, [F.set(`blacklist/${type}_${value}`, { k: `${type}_${value}`, type, value, reason: str(c.body.reason ?? '', 0, 200), at: now() }), auditLog(admin, 'blacklist.add', { targetType: type, targetId: value, note: str(c.body.reason ?? '', 0, 200) })]);
    return { ok: true };
  },
  async 'admin/blacklist/remove'(c) {
    const admin = await need(c, ['admin']);
    const k = str(c.body.id, 3, 40);
    if (!/^(phone|nid)_\d+$/.test(k)) throw new HttpError(400, 'bad_input');
    await F.run(c.env, [F.del(`blacklist/${k}`), auditLog(admin, 'blacklist.remove', { targetType: k.split('_')[0], targetId: k.split('_').slice(1).join('_') })]);
    return { ok: true };
  },
};
