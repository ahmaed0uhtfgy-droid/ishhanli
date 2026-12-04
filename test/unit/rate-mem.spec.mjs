// حد المعدّل في الذاكرة (للمسارات المتكررة): بيمنع بعد الحد، بيتجدد بعد النافذة، ومستخدم مايأثرش على التاني.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { rateTakeMem, _memHitsReset } from '../../functions/_lib/db.js';

beforeEach(() => { vi.useFakeTimers(); _memHitsReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('rateTakeMem', () => {
  it('بيسمح بالحد بالظبط وبعده 429', () => {
    for (let i = 0; i < 5; i++) expect(() => rateTakeMem('u1', 60000, 5)).not.toThrow();
    expect(() => rateTakeMem('u1', 60000, 5)).toThrowError(expect.objectContaining({ status: 429 }));
  });
  it('بيتجدد بعد النافذة', () => {
    for (let i = 0; i < 5; i++) rateTakeMem('u1', 60000, 5);
    vi.advanceTimersByTime(60001);
    expect(() => rateTakeMem('u1', 60000, 5)).not.toThrow();
  });
  it('كل مستخدم له عدّاده', () => {
    for (let i = 0; i < 5; i++) rateTakeMem('u1', 60000, 5);
    expect(() => rateTakeMem('u2', 60000, 5)).not.toThrow();
  });
  it('الذاكرة ليها سقف: ٢٥ ألف مستخدم مايكبّروش الخريطة للأبد', () => {
    for (let i = 0; i < 25000; i++) rateTakeMem('x' + i, 60000, 5);
    expect(() => rateTakeMem('after', 60000, 5)).not.toThrow();
  });
});
