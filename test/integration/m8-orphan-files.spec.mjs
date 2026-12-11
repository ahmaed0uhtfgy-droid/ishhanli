// M8: ملفات اترفعت من حسابات ما اتسجّلتش (أقدم من 3 أيام) بتتمسح؛ ملفات المستخدمين الموجودين وأي حاجة حديثة لأ
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers/harness.mjs';
import { sweepOrphanFiles } from '../../functions/_lib/files.js';
let h; const DAY = 864e5;
const put = (id, owner, ageDays) => h.FS.put(`files/${id}`, { id, owner, kind: 'id', mime: 'image/jpeg', size: 4, data: '/9j/AAAA', created_at: Date.now() - ageDays * DAY });
beforeAll(async () => { h = await boot({}); h.user('realuser1', { role: 'customer' }); });
afterAll(() => h.restore());
describe('sweepOrphanFiles', () => {
  it('يتيم قديم = يتمسح. قديم لمستخدم موجود، ويتيم حديث، = يفضلوا', async () => {
    put('f_orphan_old', 'ghost0001', 5); put('f_real_old', 'realuser1', 30); put('f_orphan_new', 'ghost0002', 1);
    const n = await sweepOrphanFiles(h.env); expect(n).toBe(1);
    expect(h.FS.get('files/f_orphan_old')).toBeFalsy(); expect(h.FS.get('files/f_real_old')).toBeTruthy(); expect(h.FS.get('files/f_orphan_new')).toBeTruthy();
  });
  it('ملفات مستخدمين قدام كتير (أكتر من الدفعة) ما بتسدّش الطريق: اليتامى اللي وراهم بتتمسح على دفعات', async () => {
    for (let i = 0; i < 25; i++) put(`f_live_${String(i).padStart(2, '0')}`, 'realuser1', 100 + i); // أقدم من اليتامى
    for (let i = 0; i < 30; i++) put(`f_many_${String(i).padStart(2, '0')}`, `ghost${i + 100}`, 10 + i / 10);
    let total = 0, calls = 0; while (calls < 20) { calls++; const n = await sweepOrphanFiles(h.env, { batch: 20 }); total += n; if (total >= 30) break; }
    expect(total).toBe(30); expect(calls).toBeLessThanOrEqual(6);
    expect(h.FS.list('files').filter((f) => f.owner === 'realuser1').length).toBe(26); // ولا ملف لمستخدم موجود اتمسح
    expect(h.FS.list('files').some((f) => String(f.owner).startsWith('ghost'))).toBe(true); // اليتيم الحديث (f_orphan_new) لسه موجود
  });
  it('لما الدفعة تخلّص بتبدأ من الأول (المؤشر بيترجّع صفر) وبعدها مفيش حاجة تتمسح', async () => {
    for (let i = 0; i < 6; i++) await sweepOrphanFiles(h.env, { batch: 20 });
    expect(await sweepOrphanFiles(h.env, { batch: 20 })).toBe(0);
  });
});
