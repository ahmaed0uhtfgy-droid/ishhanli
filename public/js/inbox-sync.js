// قرار استطلاع الجرس: عدّادين رخاص (inbox/count = قراءتين على Firestore) بدل قراءة كل الإشعارات (61 قراءة). القايمة بتتجاب بس لو العدد اتغيّر. بيرجّع true لو جاب القايمة.
export async function inboxTick(apiFn, inbox, load) {
  const c = await apiFn('inbox/count', {});
  if (inbox.seen && c.unread === inbox.unread && c.total === inbox.total) return false;
  await load();
  return true;
}
