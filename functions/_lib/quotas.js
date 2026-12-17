// حدود الاستخدام لكل مستخدم (بتمنع حد يملّي كتابات Firestore بطلبات/رفعات كتير). كل الأرقام هنا في مكان واحد.
// المسارات اللي بتستخدمها: orders/create و orders/cancel (orders.js)، saveFile (files.js)، push/register (account.js).
export const QUOTA = {
  orderCreate: { hour: 4, day: 12, newAccountMs: 24 * 3600e3, newAccountFactor: 0.5 }, // الحساب الجديد (أقل من 24 ساعة) بياخد نص الحد
  customerCancel: { day: 5 },
  pushNewToken: { day: 3 },
  // رفعات الصور لكل نوع في اليوم: المستندات 3 (بطاقة/رخصة/...)، و«company» ليها 6 لأنها 3 مستندات مختلفة (سجل تجاري/بطاقة ضريبية/إثبات) بنفس النوع.
  // الأنواع اللي بتتكرر مع كل طلب (cargo/handover/payment/evidence) ليها سقف أعلى عشان الاستخدام العادي ما يتحجبش.
  uploadDay: { id: 3, idBack: 3, selfie: 3, license: 3, vehicle: 3, vehiclePhoto: 3, company: 6, payment: 12, cargo: 60, handover: 20, evidence: 10, blog: 50 },
};
const DAY = 86400e3, HOUR = 3600e3;
/** نوافذ إنشاء الطلبات للمستخدم ده: [[مدة، حد]، ...] */
export function orderCreateWindows(user, t) {
  const q = QUOTA.orderCreate, f = user?.createdAt && t - user.createdAt < q.newAccountMs ? q.newAccountFactor : 1;
  return [[HOUR, Math.max(1, Math.floor(q.hour * f))], [DAY, Math.max(1, Math.floor(q.day * f))]];
}
