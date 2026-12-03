// قرار استطلاع الجرس: عدّادين رخاص (inbox/count = قراءتين على Firestore) بدل قراءة كل الإشعارات (61 قراءة). القايمة بتتجاب بس لو العدد اتغيّر. بيرجّع true لو جاب القايمة.
export async function inboxTick(apiFn, inbox, load) {
  const c = await apiFn('inbox/count', {});
  if (inbox.seen && c.unread === inbox.unread && c.total === inbox.total) return false;
  await load();
  return true;
}

// أنواع التغيير (من sync) اللي بتصاحب الإشعارات غالباً: لو ماتغيّرتش مابنسألش inbox/count (بيوفّر قراءات Firestore).
export const INBOX_KINDS = ['orders', 'users', 'wallet', 'withdrawals', 'refunds', 'disputes', 'dc'];
// دورة الجرس: أول مرة بتجيب القايمة مباشرة (من غير inbox/count زيادة)، وبعدها العدّادين بس.
export const inboxFetch = (apiFn, inbox, load) => (inbox.seen ? inboxTick(apiFn, inbox, load) : load());
