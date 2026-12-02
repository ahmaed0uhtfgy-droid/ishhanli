// متى نظهر بانر «فعّل الإشعارات»؟ دالة نقية (من غير اعتماد على المتصفح) عشان تتختبر.
export const PUSH_DISMISS_MS = 3 * 864e5;
/** support: نتيجة pushSupport() ('default' بس هو اللي بيطلب إذن). الآيفون في Safari بيرجّع 'unsupported' (لازم تثبيت الأول) فشريط التثبيت هو اللي بيظهر. */
export function shouldShowPushBar({ support, status, role, dismissedAt = 0, now = Date.now() }) {
  if (support !== 'default') return false; // اتفعّل/اتمنع/مش مدعوم
  if (!(status === 'active' || role === 'admin')) return false; // الحسابات المعلّقة/الموقوفة مالهاش إشعارات
  if (dismissedAt && now - dismissedAt < PUSH_DISMISS_MS) return false;
  return true;
}
