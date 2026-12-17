// تخزين الصور في Firestore (مستند لكل صورة: بيانات الوصول + المحتوى base64). الصور بتتضغط في المتصفح (~60-120KB)
// فمفيش حاجة محتاجة Cloud Storage (اللي بقى محتاج وسيلة دفع). حد المستند في Firestore = 1MiB.
import { HttpError, newId } from './core.js';
import { F, now, rateTake } from './db.js';
import { QUOTA } from './quotas.js';

export const KINDS = ['id', 'idBack', 'selfie', 'license', 'vehicle', 'vehiclePhoto', 'company', 'cargo', 'handover', 'payment', 'evidence', 'blog']; // blog = صور المقالات العامة (رفع الأدمن بس)
const SHARED = ['cargo', 'handover', 'vehiclePhoto']; // باقي الأنواع (بطاقة/رخصة/استمارة/إثبات دفع/أدلة النزاع) للمالك والأدمن فقط — أدلة النزاع فيها بيانات حساسة والواجهة بتعرضها للأدمن بس
const REG_KINDS = ['id', 'idBack', 'selfie', 'license', 'vehicle', 'vehiclePhoto', 'company']; // company = سجل تجاري/بطاقة ضريبية (خاصة بالمالك والأدمن)    // المسموح رفعه قبل ما الحساب يتفعّل
const MAX_B64 = 900_000;                                           // حد مستند Firestore = 1MiB

const b64ToBytes = (b64) => { const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };

export async function saveFile(env, uid, profile, kind, dataUrl) {
  if (!KINDS.includes(kind)) throw new HttpError(400, 'bad_file');
  if (kind === 'blog' && profile?.role !== 'admin') throw new HttpError(403, 'forbidden'); // صور المقالات بتتخدم للعامة: الأدمن بس يرفعها
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m || m[1].length < 200 || m[1].length > MAX_B64 || !m[1].startsWith('/9j/')) throw new HttpError(400, 'bad_image'); // '/9j/' = توقيع JPEG
  if (!profile && !REG_KINDS.includes(kind)) throw new HttpError(403, 'no_profile');
  if (profile && profile.status !== 'active' && profile.role !== 'admin' && !REG_KINDS.includes(kind)) throw new HttpError(403, 'account_not_active');
  await rateTake(env, 'upload', uid, 3600e3, 30, 'too_many_uploads');
  if (QUOTA.uploadDay[kind] && env.API_RATE_DISABLED !== '1') await rateTake(env, `up_${kind}`, uid, 86400e3, QUOTA.uploadDay[kind], 'too_many_uploads_day'); // سقف يومي لكل نوع صورة
  const id = newId(), size = b64ToBytes(m[1]).length;
  await F.run(env, [F.create(`files/${id}`, { id, owner: uid, kind, mime: 'image/jpeg', size, created_at: now(), data: m[1] })]);
  return 'fs:' + id;
}

/** التأكد إن كل الملفات المشار لها تخص المستخدم (يمنع الإشارة لملفات غيره) — بنقرا بيانات الوصول بس من غير الصورة */
export async function ownFiles(env, uid, refs) {
  const ids = [...new Set(refs.filter(Boolean).map((r) => String(r).slice(3)))];
  if (!ids.length) return;
  const rows = await F.getMany(env, 'files', ids, ['owner']);
  if (rows.some((r) => !r || r.owner !== uid)) throw new HttpError(400, 'bad_file');
}

export async function readFile(env, viewer, id) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw new HttpError(400, 'bad_id');
  const f = await F.get(env, `files/${id}`);
  if (!f) throw new HttpError(404, 'not_found');
  if (!(f.owner === viewer.uid || viewer.role === 'admin' || SHARED.includes(f.kind))) throw new HttpError(403, 'forbidden');
  return new Response(b64ToBytes(f.data), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
}

/**
 * M8: تنضيف الصور اليتيمة: ملفات اترفعت قبل ما الحساب يتسجّل (REG_KINDS) وصاحبها ما سجّلش خلال ageMs (افتراضي 3 أيام).
 * بنقرا created_at/owner بس (select) على دفعة صغيرة (الأقدم الأول)، وبنمسح الملف لو مفيش مستخدم بنفس owner. ملفات المستخدمين الموجودين ما بتتلمسش.
 * بتتنادى من sweepExpired (مرة كل ساعة كحد أقصى لكل isolate). بترجّع عدد الملفات اللي اتمسحت.
 */
export async function sweepOrphanFiles(env, { ageMs = 3 * 864e5, batch = 20 } = {}) {
  // مؤشر (sweep/files.cursor = created_at آخر ملف اتفحص): الدفعة بتكمّل من بعده، فملفات المستخدمين القدام (اللي بتفضل) ماتسدّش الطريق على اليتامى اللي وراها. لما نوصل للآخر بنبدأ من الأول.
  const st = await F.get(env, 'sweep/files'), from = Number(st?.cursor || 0);
  const old = await F.query(env, 'files', { range: [['created_at', '>', from], ['created_at', '<', now() - ageMs]], order: ['created_at', 'asc'], limit: batch, select: ['owner', 'created_at'] });
  if (!old.length) { if (from) await F.run(env, [F.set('sweep/files', { cursor: 0, at: now() })]); return 0; }
  const owners = [...new Set(old.map((f) => f.owner).filter(Boolean))];
  const found = await F.getMany(env, 'users', owners, ['role']);
  const alive = new Set(owners.filter((o, i) => found[i]));
  const dead = old.filter((f) => !f.owner || !alive.has(f.owner));
  await F.run(env, [F.set('sweep/files', { cursor: old[old.length - 1].created_at, at: now() }), ...dead.map((f) => F.del(`files/${f._id}`))]);
  return dead.length;
}
