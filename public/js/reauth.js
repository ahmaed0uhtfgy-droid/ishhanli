// إعادة تحقق الدخول قبل عمليات الفلوس (السحب): السيرفر بيرفض بـ recent_login_required لو آخر دخول أقدم من 10 دقايق.
// بنعمل reauthenticateWithCredential بالباسورد وبنجدّد التوكن (auth_time بيتحدّث). حسابات جوجل/الموبايل من غير باسورد: بنرجّع 'unsupported' والواجهة بتطلب خروج ودخول من جديد.
import { auth, EmailAuthProvider, reauthenticateWithCredential } from './firebase.js';
import { t } from './i18n.js';
import { promptDialog } from './ui.js';

/** 'ok' | 'cancel' | 'unsupported' — بترمي خطأ Firebase لو الباسورد غلط */
export async function reauthenticate() {
  const u = auth.currentUser;
  if (!u?.email || !(u.providerData || []).some((p) => p.providerId === 'password')) return 'unsupported';
  const pw = await promptDialog(t('reauth.prompt'), { required: true, type: 'password' });
  if (pw === null) return 'cancel';
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, pw));
  await u.getIdToken(true);
  return 'ok';
}
