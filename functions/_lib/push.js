// إشعارات Push عبر Firebase Cloud Messaging (مجاني، بدون كارت). اختيارية: لو `FIREBASE_SERVICE_ACCOUNT` مش متحط،
// كل الدوال هنا بتبقى no-op والمنصة بتشتغل عادي (بالتحديث الدوري).
// كل الإرسال بيتم في الخلفية (waitUntil) وما بيوقفش الطلب، وأي فشل بيتسجّل بس ومش بيكسّر العملية الأساسية.
import { F, hydrateOrder } from './db.js';
import { googleToken, serviceAccount } from './gauth.js';
import { haversineM, canServe } from './logic.js';
import { trustOf } from './trust.js';

// الإشعارات شغّالة تلقائياً مع حساب الخدمة (نفس المفتاح بتاع Firestore). PUSH_DISABLED=1 بيوقفها من غير ما يأثر على باقي الموقع.
export const pushEnabled = (env) => !!env.FIREBASE_SERVICE_ACCOUNT && String(env.PUSH_DISABLED ?? '') !== '1';
const accessToken = (env) => googleToken(env, 'https://www.googleapis.com/auth/firebase.messaging');

// رسالة data فقط (الـ Service Worker هو اللي بيعرض الإشعار) — مع أولوية عالية عشان توصل فوراً
async function sendOne(env, bearer, deviceToken, data) {
  const project = serviceAccount(env).project_id || env.FIREBASE_PROJECT_ID;
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: deviceToken, data, android: { priority: 'high' }, webpush: { headers: { Urgency: 'high', TTL: '300' } } } }),
  });
  if (r.ok) return 'ok';
  const txt = await r.text().catch(() => '');
  if (r.status === 404 || /UNREGISTERED|NOT_FOUND/.test(txt) || (r.status === 400 && /registration token/i.test(txt))) return 'gone'; // الجهاز مبقاش صالح
  console.error('fcm_send_failed', r.status, txt.slice(0, 200));
  return 'error';
}

// ---------- نصوص الإشعارات (عربي/إنجليزي حسب لغة المستخدم) ----------
const MSG = {
  auto_released: { ar: ['تم تحويل المبلغ للسواق', 'الطلب {no}: عدّت {hours} ساعة على التسليم من غير اعتراض فاتحوّل المبلغ للسواق تلقائياً. لو فيه مشكلة تواصل معانا.'], en: ['Payment released to the driver', 'Order {no}: {hours} hours passed after delivery without a dispute, so the payment was released to the driver automatically. Contact us if something is wrong.'] },
  admin_released: { ar: ['تم تحويل المبلغ للسواق', 'الطلب {no}: الإدارة حوّلت المبلغ للسواق بعد مراجعة التسليم. لو فيه مشكلة تواصل معانا.'], en: ['Payment released to the driver', 'Order {no}: the admin released the payment to the driver after reviewing the delivery. Contact us if something is wrong.'] },
  cod_collected: { ar: ['السواق استلم مبلغ التحصيل', 'الطلب {no}: السواق استلم {amount} جنيه من المستلم. هيتحوّل لك بعد ما السواق يسدّد للمنصة.'], en: ['The driver collected the payment', 'Order {no}: the driver collected {amount} EGP from the recipient. It will be transferred to you once the driver settles with the platform.'] },
  accepted_direct: { ar: ['السواق قبل طلبك', 'السواق {driver} قبل الطلب {no}. الدفع للسواق مباشرة عند الاستلام/التسليم (من غير دفع على المنصة).'], en: ['A driver accepted your order', 'Driver {driver} accepted order {no}. You pay the driver directly (no payment on the platform).'] },
  delivered_direct: { ar: ['تم تسليم طلبك', 'الطلب {no}: السواق أكّد التسليم وتم إكمال الطلب. تقدر تقيّمه من صفحة الطلب.'], en: ['Your order was delivered', 'Order {no}: the driver confirmed delivery and the order is complete. You can rate the driver on the order page.'] },
  direct_auto: { ar: ['اتكمّل الطلب تلقائياً', 'الطلب {no}: عدّت {hours} ساعة من الاستلام من غير تأكيد تسليم، فاتحسب مسلَّم واتكمّل.'], en: ['Order completed automatically', 'Order {no}: {hours} hours passed since pickup with no delivery confirmation, so it was marked delivered and completed.'] },
  direct_confirmed: { ar: ['العميل أكّد الاستلام', 'العميل أكّد استلام الطلب {no} واتكمّل.'], en: ['Customer confirmed receipt', 'The customer confirmed receiving order {no} and it is complete.'] },
  dispute_resolved_customer: { ar: ['تم حل النزاع', 'تم حل النزاع على الطلب {no}. المبلغ المسترد ليك: {amount} ج'], en: ['Dispute resolved', 'The dispute on order {no} was resolved. Your refund: {amount} EGP'] },
  dispute_resolved_driver: { ar: ['تم حل النزاع', 'تم حل النزاع على الطلب {no}. صافي مستحقاتك: {amount} ج'], en: ['Dispute resolved', 'The dispute on order {no} was resolved. Your net earnings: {amount} EGP'] },
  dispute_refund_paid: { ar: ['تم رد المبلغ', 'تم تحويل {amount} ج ليك بخصوص الطلب {no}'], en: ['Refund sent', '{amount} EGP was sent to you for order {no}'] },
  price_changed: { ar: ['السعر اتغيّر', 'الإدارة عدّلت سعر الطلب {no} ليبقى {price} ج'], en: ['Price changed', 'Support changed the price of order {no} to {price} EGP'] },
  offer_withdrawn: { ar: ['سواق سحب عرضه', 'سواق سحب عرض السعر على طلبك {no}'], en: ['A driver withdrew an offer', 'A driver withdrew their price offer on order {no}'] },
  rated: { ar: ['تقييم جديد', 'اتقيّمت {stars} نجوم على الطلب {no}'], en: ['New rating', 'You were rated {stars} stars on order {no}'] },
  customer_cancelled: { ar: ['العميل لغى الطلب', 'العميل لغى الطلب {no}. الطلب خرج من قايمتك.'], en: ['The customer cancelled the order', 'The customer cancelled order {no}. It is no longer on your list.'] },
  driver_withdrew: { ar: ['السواق اعتذر عن الطلب', 'الطلب {no} رجع ظاهر لسواقين تانيين. هنبلّغك أول ما سواق يقبله.'], en: ['The driver withdrew from the order', 'Order {no} is open to other drivers again. We will tell you as soon as one accepts it.'] },
  landmark_updated: { ar: ['العميل غيّر العلامة المميزة', 'الطلب {no}: العلامة المميزة بقت: {place}'], en: ['The customer changed the landmark', 'Order {no}: the landmark is now: {place}'] },
  order_cancelled_offer: { ar: ['الطلب اتلغى', 'العميل لغى الطلب {no} اللي بعتّله عرض سعر.'], en: ['The order was cancelled', 'The customer cancelled order {no}, which you sent a price offer for.'] },
  open_orders_nearby: { ar: ['فيه طلبات مفتوحة قريبة منك', 'فيه {n} طلب مفتوح قريب منك ويناسب عربيتك. افتح التطبيق وشوفهم.'], en: ['Open orders near you', 'There are {n} open orders near you that match your vehicle. Open the app to see them.'] },
  driver_waiting: { ar: ['السواق واقف مستنيك', 'السواق واقف مستنيك عند: {place} (الطلب {no}). اطلع له.'], en: ['Your driver is waiting', 'The driver is waiting for you at: {place} (order {no}). Please meet them.'] },
  driver_arrived: { ar: ['السواق وصل', 'السواق وصل نقطة الاستلام للطلب {no}. اطلع له.'], en: ['Your driver arrived', 'The driver reached the pickup point for order {no}. Please meet them.'] },
  noshow_claim: { ar: ['السواق بلّغ إنك مش موجود', 'الطلب {no} اتلغى: السواق وصل واستنى ومالقاش حد. لو عوّضته مباشرة سجّل ده من صفحة غراماتك، وإلا هتتفرض غرامة {amount} جنيه على حسابك بعد {hours} ساعة.'], en: ['The driver reports you were not there', 'Order {no} was cancelled: the driver arrived, waited and found no one. If you compensated them directly, record it on your fines page; otherwise a {amount} EGP fine is added to your account in {hours} hours.'] },
  cancel_claim: { ar: ['تعويض السواق على إلغاء الطلب', 'ألغيت الطلب {no} بعد ما السواق تحرّك. لو عوّضته مباشرة سجّل ده من صفحة غراماتك، وإلا هتتفرض غرامة {amount} جنيه على حسابك بعد {hours} ساعة.'], en: ['Driver compensation for cancelled order', 'You cancelled order {no} after the driver set off. If you compensated them directly, record it on your fines page; otherwise a {amount} EGP fine is added to your account in {hours} hours.'] },
  fine_declared: { ar: ['العميل بيقول إنه عوّضك', 'العميل سجّل إنه عوّضك على الطلب {no}. أكّد من صفحة تعويضاتك لو استلمت، وإلا اطلب تطبيق التعويض من المنصة.'], en: ['The customer says they compensated you', 'The customer recorded compensating you for order {no}. Confirm on your compensation page if you received it, otherwise ask the platform to apply it.'] },
  fine_applied: { ar: ['اتفرضت غرامة على حسابك', 'غرامة {amount} جنيه على حسابك (الطلب {no}). هتتحصّل مع سعر أول طلب جديد، وتقدر تعترض من صفحة غراماتك.'], en: ['A fine was added to your account', 'A {amount} EGP fine was added (order {no}). It will be collected with your next order’s price, and you can object from your fines page.'] },
  credit_granted: { ar: ['تعويض من المنصة', 'المنصة تنازلت عن {credit} جنيه من عمولتك تعويضاً عن الطلب {no}، وهتتخصم من المبلغ المطلوب منك.'], en: ['Platform compensation', 'The platform waived {credit} EGP of your commission for order {no}; it will be deducted from the amount you owe.'] },
  fine_cleared: { ar: ['اتشالت غرامة من حسابك', 'الإدارة شالت {amount} جنيه من غرامات حسابك.'], en: ['A fine was removed from your account', 'The admin removed {amount} EGP from your account fines.'] },
  fine_objection: { ar: ['اعتراض على غرامة', 'العميل {name} اعترض على غرامة {amount} جنيه. راجعه.'], en: ['Fine objection', 'Customer {name} objected to a {amount} EGP fine. Review it.'] },
  dc_limit_reached: { ar: ['حسابك اتوقف عن قبول طلبات جديدة', 'وصلت أرباحك لحد {limit} جنيه. سدّد رسوم المنصة ({due} جنيه) من صفحة «رسوم المنصة» وابعت إثبات التحويل، وبعد مراجعة الإدارة بتقدر تاخد طلبات تاني.'], en: ['Your account is paused from new orders', 'Your earnings reached {limit} EGP. Pay the platform fee ({due} EGP) from the “Platform fees” page and send the transfer proof; after admin review you can accept orders again.'] },
  cf_limit_reached: { ar: ['حساب الشركة اتوقف عن قبول طلبات جديدة', 'وصل عدّاد طلباتكم للحد ({limit} جنيه). سدّدوا رسوم الشركات ({due} جنيه) من صفحة «رسوم الشركة» وابعتوا إثبات التحويل، وبعد مراجعة الإدارة تقدروا تقبلوا طلبات تاني.'], en: ['Company account paused from new orders', 'Your orders counter reached the limit ({limit} EGP). Pay the company fee ({due} EGP) from the “Company fee” page and send the transfer proof; after admin review you can accept orders again.'] },
  cf_review: { ar: ['سداد رسوم شركة للمراجعة', 'الشركة {name} بعتت تحويل {amount} جنيه (رسوم الشركات). راجعه وأكّده.'], en: ['Company fee payment to review', 'Company {name} sent a transfer of {amount} EGP (company fee). Review and confirm it.'] },
  cf_paid: { ar: ['تم تأكيد سداد رسوم الشركة', 'الإدارة أكدت سداد {amount} جنيه. العدّاد اتصفّر وتقدروا تقبلوا طلبات جديدة.'], en: ['Company fee payment confirmed', 'The admin confirmed your payment of {amount} EGP. The counter was reset and you can accept new orders.'] },
  cf_rejected: { ar: ['تم رفض إثبات سداد رسوم الشركة', 'الإدارة رفضت إثبات السداد ({amount} جنيه). راجعوا السبب وابعتوا تحويل صحيح.'], en: ['Company fee proof rejected', 'The admin rejected your payment proof ({amount} EGP). Check the reason and send a valid transfer.'] },
  partner_link_request: { ar: ['طلب ربط من متجر', 'المتجر {merchant} (على موقع {site}) عايز يشتغل معاكم. راجعوا الطلب من صفحة «رسوم الشركة» ووافقوا أو ارفضوا.'], en: ['Store link request', 'The store {merchant} (on {site}) wants to work with you. Review the request on the “Company fee” page and accept or reject it.'] },
  cp_review: { ar: ['سداد باقة عميل للمراجعة', 'العميل {name} بعت تحويل {amount} جنيه (باقة الطلبات). راجعه وأكّده.'], en: ['New customer plan payment to review', 'Customer {name} sent a transfer of {amount} EGP (orders plan). Review and confirm it.'] },
  cp_paid: { ar: ['تم تأكيد سداد الباقة', 'الإدارة أكدت سداد {amount} جنيه. تقدر تعمل طلبات جديدة.'], en: ['Plan payment confirmed', 'The admin confirmed your payment of {amount} EGP. You can place new orders.'] },
  cp_rejected: { ar: ['تم رفض إثبات سداد الباقة', 'الإدارة رفضت إثبات السداد ({amount} جنيه). راجع السبب وابعت تحويل صحيح عشان تقدر تعمل طلبات.'], en: ['Plan payment proof rejected', 'The admin rejected your payment proof ({amount} EGP). Check the reason and send a valid transfer so you can place orders again.'] },
  dc_review: { ar: ['سداد عمولة جديد للمراجعة', 'السواق {name} بعت تحويل {amount} جنيه (عمولة المنصة). راجعه وأكّده.'], en: ['New commission payment to review', 'Driver {name} sent a transfer of {amount} EGP (platform commission). Review and confirm it.'] },
  dc_paid: { ar: ['تم تأكيد سداد العمولة', 'الإدارة أكدت سداد {amount} جنيه. حسابك شغّال وتقدر تقبل طلبات جديدة.'], en: ['Commission payment confirmed', 'The admin confirmed your payment of {amount} EGP. Your account is active and you can accept new orders.'] },
  dc_rejected: { ar: ['تم رفض إثبات سداد العمولة', 'الإدارة رفضت إثبات السداد ({amount} جنيه). راجع السبب وابعت تحويل صحيح عشان حسابك يرجع يقبل طلبات.'], en: ['Commission payment proof rejected', 'The admin rejected your payment proof ({amount} EGP). Check the reason and send a valid transfer so your account can accept orders again.'] },
  cod_paid: { ar: ['تم تأكيد سداد حسابك', 'الإدارة أكدت سداد {amount} جنيه من مبالغ الدفع عند الاستلام.'], en: ['Your settlement was confirmed', 'The admin confirmed your settlement of {amount} EGP for cash-on-delivery collections.'] },
  cod_payout: { ar: ['تم تحويل مبلغ التحصيل لك', 'الطلب {no}: تم تحويل {net} جنيه (مبلغ التحصيل بعد خصم العمولة) لك.'], en: ['Your collected amount was transferred', 'Order {no}: {net} EGP (collected amount after commission) was transferred to you.'] },
  trip_started: { ar: ['السواق بدأ الرحلة', 'السواق دخل كود البداية للطلب {no}. الرحلة بدأت وتقدر تتابع العدّاد في صفحة الطلب.'], en: ['The trip has started', 'The driver entered the start code for order {no}. Follow the timer on the order page.'] },
  trip_started_nocode: { ar: ['السواق بدأ الرحلة بدون كود', 'السواق بدأ الرحلة للطلب {no} من غير كود البداية. لو ده غلط راجع الطلب.'], en: ['Trip started without a code', 'The driver started order {no} without the start code. Check the order if this is wrong.'] },
  late_ask_pickup: { ar: ['السواق اتأخر عن ميعاد الاستلام', 'الطلب {no}: السواق عدّى ميعاد الاستلام + المدة المسموحة. افتح الطلب وقرر: سجّل نقطة تأخير أو سامحه.'], en: ['Driver missed the pickup time', 'Order {no}: the driver passed the pickup time plus the allowed delay. Open the order: record a late point or forgive.'] },
  late_ask_delivery: { ar: ['السواق اتأخر عن ميعاد التسليم', 'الطلب {no}: السواق عدّى ميعاد التسليم + المدة المسموحة. افتح الطلب وقرر: سجّل نقطة تأخير أو سامحه.'], en: ['Driver missed the delivery time', 'Order {no}: the driver passed the delivery time plus the allowed delay. Open the order: record a late point or forgive.'] },
  late_point: { ar: ['اتسجّلت عليك نقطة تأخير', 'العميل سجّل نقطة تأخير على الطلب {no}. شوف نقاطك في لوحة السواق.'], en: ['A late point was recorded', 'The customer recorded a late point on order {no}. See your points on the driver dashboard.'] },
  late_limit: { ar: ['سواق وصل لحد نقاط التأخير', 'السواق {name} وصل {n} نقاط تأخير. راجعه: حظر أو مسح النقاط.'], en: ['Driver reached the late-points limit', 'Driver {name} reached {n} late points. Review: ban or clear the points.'] },
  time_proposed: { ar: ['السواق اقترح تعديل المواعيد', 'السواق اقترح ميعاد جديد للطلب {no}. افتح الطلب ووافق أو ارفض.'], en: ['Driver proposed new times', 'The driver proposed new times for order {no}. Open it to accept or decline.'] },
  time_agreed: { ar: ['العميل وافق على المواعيد', 'العميل وافق على المواعيد الجديدة للطلب {no}.'], en: ['Customer accepted the times', 'The customer accepted the new times for order {no}.'] },
  time_rejected: { ar: ['العميل رفض المواعيد', 'العميل رفض المواعيد المقترحة للطلب {no}. تقدر تقترح غيرها.'], en: ['Customer declined the times', 'The customer declined the proposed times for order {no}. You can propose others.'] },
  late_delivery: { ar: ['الطلب اتأخر', 'الطلب {no} عدّى الوقت المتوقع للتسليم. افتح الطلب وراجعه.'], en: ['Order is late', 'Order {no} passed its expected delivery time. Open it to review.'] },
  stall_alert: { ar: ['السواق واقف', 'السواق واقف في مكانه من فترة في الطلب {no}. راجع الطلب.'], en: ['Driver has stopped', 'The driver has been stationary for a while on order {no}. Please check.'] },
  goods_mismatch: { ar: ['السواق رفض الاستلام', 'السواق رفض استلام الطلب {no} لأن الشحنة مش زي الوصف. تعويضه {amount} ج والباقي هيترد لك.'], en: ['Driver declined pickup', 'The driver declined order {no} because the cargo did not match the description. Compensation EGP {amount}; the rest will be refunded.'] },
  missing_report: { ar: ['بلاغ فقدان شحنة', 'عميل بلّغ إن الشحنة في الطلب {no} مفقودة. محفظة السواق اتجمّدت لحد القرار.'], en: ['Missing cargo report', 'A customer reported the cargo missing on order {no}. The driver wallet is frozen until a decision.'] },
  cancel_comp: { ar: ['تم إلغاء الطلب', 'العميل لغى الطلب {no}. تم إضافة {amount} ج تعويض لمحفظتك'], en: ['Order cancelled', 'The customer cancelled {no}. EGP {amount} compensation was added to your wallet'] },
  cancel_plain: { ar: ['تم إلغاء الطلب', 'العميل لغى الطلب {no}'], en: ['Order cancelled', 'The customer cancelled {no}'] },
  driver_cancelled_direct: { ar: ['السواق اعتذر عن الطلب', 'الطلب {no} رجع ظاهر لسواقين تانيين'], en: ['The driver withdrew', 'Order {no} is visible to other drivers again'] },
  driver_cancelled: { ar: ['السواق اعتذر عن الطلب', 'الطلب {no} رجع ظاهر لسواقين تانيين ومبلغك لسه محجوز'], en: ['The driver withdrew', 'Order {no} is visible to other drivers again and your payment is still held'] },
  report: { ar: ['بلاغ جديد', 'بلاغ من {name} على الطلب {no}'], en: ['New report', 'Report from {name} on order {no}'] },
  report_handled: { ar: ['تمت مراجعة بلاغك', 'الإدارة راجعت بلاغك على الطلب {no}'], en: ['Your report was reviewed', 'Support reviewed your report on order {no}'] },
  sos: { ar: ['استغاثة أثناء رحلة', '{name} ضغط زر الطوارئ في الطلب {no}. افتح لوحة الأدمن فوراً'], en: ['Emergency during a trip', '{name} pressed the emergency button on order {no}. Open the admin panel now'] },
  prepaid_open: { ar: ['تم تأكيد دفعك', 'طلبك {no} ظاهر للسواقين دلوقتي. لو ماحدش قبله هنرجّع لك فلوسك'], en: ['Payment confirmed', 'Order {no} is now visible to drivers. If nobody accepts it, you will be refunded'] },
  accepted_prepaid: { ar: ['سواق قبل طلبك', 'السواق {driver} قبل الطلب {no} وهيبدأ التنفيذ'], en: ['A driver accepted your order', 'Driver {driver} accepted {no} and will start'] },
  refund_due: { ar: ['طلب استرجاع جديد', 'الطلب {no}: {amount} ج محتاج تحويل للعميل'], en: ['New refund request', 'Order {no}: EGP {amount} to transfer back to the customer'] },
  refund_pending: { ar: ['تم تسجيل طلب الاسترجاع', 'هنحوّل {amount} ج على InstaPay قريباً ({no})'], en: ['Refund requested', 'We will transfer EGP {amount} back via InstaPay soon ({no})'] },
  refund_paid: { ar: ['تم رد المبلغ', 'تم تحويل {amount} ج ليك ({no})'], en: ['Refund sent', 'EGP {amount} was transferred to you ({no})'] },
  chat: { ar: ['رسالة من {name}', '{text}'], en: ['Message from {name}', '{text}'] },
  new_trip: { ar: ['طلب نقل ركاب جديد', 'من {from} إلى {to} — {n} ركاب — {price} ج'], en: ['New passenger trip', '{from} → {to} — {n} passengers — EGP {price}'] },
  heading_pickup_p: { ar: ['السواق في الطريق ليك', 'السواق بدأ الطريق لاستقبالكم ({no})'], en: ['Driver is on the way', 'The driver is heading to pick you up ({no})'] },
  picked_up_p: { ar: ['الرحلة بدأت', 'الركاب ركبوا — رحلة سعيدة ({no})'], en: ['Trip started', 'Passengers are on board ({no})'] },
  in_transit_p: { ar: ['في الطريق للوجهة', 'السواق بدأ الطريق للوجهة ({no})'], en: ['On the way', 'The driver is heading to the destination ({no})'] },
  delivered_p: { ar: ['وصلتوا الوجهة؟', 'اضغط «وصلت وجهتي» لتحويل المبلغ للسواق ({no})'], en: ['Have you arrived?', 'Tap “I arrived” to pay the driver ({no})'] },
  new_order: { ar: ['طلب نقل جديد', 'من {from} إلى {to} — {price} ج'], en: ['New delivery request', '{from} → {to} — EGP {price}'] },
  offer: { ar: ['عرض سعر جديد', 'سواق قدّم عرض {price} ج على طلبك {no}'], en: ['New price offer', 'A driver offered EGP {price} on order {no}'] },
  offer_accepted: { ar: ['تم قبول عرضك', 'العميل قبل عرضك ({price} ج) على الطلب {no} — استنى تأكيد الدفع'], en: ['Your offer was accepted', 'The customer accepted your EGP {price} offer on {no} — wait for payment confirmation'] },
  push_test: { ar: ['إشعار تجريبي', 'لو شايف الرسالة دي يبقى إشعارات جهازك شغالة'], en: ['Test notification', 'If you can read this, notifications work on your device'] },
  admin_advanced: { ar: ['الإدارة حدّثت حالة الطلب', 'الإدارة سجّلت تحديث حالة للطلب {no}'], en: ['Admin updated the order', 'Admin recorded a status update for order {no}'] },
  order_taken: { ar: ['الطلب اتاخد', 'الطلب {no} اتقبل من سواق تاني ومبقاش متاح'], en: ['Order taken', 'Order {no} was accepted by another driver and is no longer available'] },
  offer_rejected: { ar: ['تم اختيار سواق آخر', 'الطلب {no} اتاخد من سواق تاني'], en: ['Another driver was chosen', 'Order {no} went to another driver'] },
  accepted: { ar: ['سواق قبل طلبك', 'السواق {driver} قبل الطلب {no} — ادفع لتأكيد الحجز'], en: ['A driver accepted your order', 'Driver {driver} accepted {no} — pay to confirm the booking'] },
  handler_assigned: { ar: ['تم تحديد سواق الشحنة', 'السواق {name} (لوحة {plate}) هيستلم الطلب {no}'], en: ['Your shipment driver is set', 'Driver {name} (plate {plate}) will pick up {no}'] },
  proof: { ar: ['إثبات دفع جديد', 'الطلب {no} محتاج مراجعة'], en: ['New payment proof', 'Order {no} needs review'] },
  paid_driver: { ar: ['تم تأكيد الدفع — ابدأ التنفيذ', 'المبلغ محجوز للطلب {no}'], en: ['Payment confirmed — start the job', 'Funds are held for order {no}'] },
  paid_customer: { ar: ['تم تأكيد دفعك', 'المبلغ محجوز وهيبدأ السواق تنفيذ الطلب {no}'], en: ['Payment confirmed', 'Funds are held and the driver will start order {no}'] },
  payment_rejected: { ar: ['إثبات الدفع مرفوض', 'راجع سبب الرفض وارفع إثبات جديد للطلب {no}'], en: ['Payment proof rejected', 'Check the reason and upload a new proof for {no}'] },
  heading_pickup: { ar: ['السواق في الطريق', 'السواق بدأ الطريق لاستلام شحنتك ({no})'], en: ['Driver is on the way', 'The driver is heading to pick up your cargo ({no})'] },
  picked_up: { ar: ['تم استلام شحنتك', 'السواق استلم الشحنة {no}'], en: ['Cargo picked up', 'The driver picked up {no}'] },
  in_transit: { ar: ['شحنتك في الطريق', 'السواق بدأ الطريق للتسليم ({no})'], en: ['Your cargo is on the way', 'The driver is heading to the drop-off ({no})'] },
  delivered: { ar: ['وصلت شحنتك؟', 'راجع الصور واضغط «وصلت شحنتي» لتحويل المبلغ للسواق ({no})'], en: ['Has your cargo arrived?', 'Check the photos and tap “My shipment arrived” to pay the driver ({no})'] },
  completed: { ar: ['وصلت مستحقاتك', '+{net} ج في محفظتك من الطلب {no}'], en: ['You got paid', '+EGP {net} added to your wallet from {no}'] },
  dispute: { ar: ['تم فتح نزاع', 'فيه نزاع على الطلب {no}. المبلغ محجوز لحد قرار الإدارة'], en: ['A dispute was opened', 'There is a dispute on order {no}. Funds stay held until support decides'] },
  account_active: { ar: ['تم تفعيل حسابك', 'تقدر تستخدم المنصة دلوقتي'], en: ['Your account is active', 'You can now use the platform'] },
  account_rejected: { ar: ['تعذّر تفعيل حسابك', 'راجع السبب داخل التطبيق'], en: ['We could not activate your account', 'Open the app to see the reason'] },
  doc_rejected: { ar: ['مستند مرفوض', 'تم رفض {doc}. السبب: {reason}. ارفع بديل من التطبيق'], en: ['Document rejected', '{docEn} was rejected. Reason: {reason}. Upload a replacement in the app'] },
  doc_requested: { ar: ['مطلوب مستند', 'الإدارة طلبت منك {doc}. ارفعه من التطبيق'], en: ['Document requested', 'Support requested your {docEn}. Upload it in the app'] },
  driver_instant: { ar: ['سواق اتفعّل ولسه ما اتراجعش', '{name} رفع المستندات واتفعّل. راجعها'], en: ['Driver activated, not reviewed', '{name} uploaded documents and was activated. Review them'] },
  account_paused: { ar: ['تم إيقاف حسابك مؤقتاً', 'ارفع المستندات المطلوبة من التطبيق واستنى موافقة الإدارة'], en: ['Your account is paused', 'Upload the requested documents and wait for approval'] },
  driver_stopped_orders: { ar: ['سواق متوقف وعنده طلبات', '{name} اتوقف وعنده {n} طلب شغّال. اتصرّف'], en: ['Stopped driver has active orders', '{name} was stopped with {n} active order(s). Take action'] },
  order_cancelled_admin: { ar: ['تم إلغاء الطلب', 'الإدارة لغت الطلب {no}. لو دفعت، المبلغ هيرجعلك كامل'], en: ['Order cancelled', 'Support cancelled order {no}. Any payment will be refunded in full'] },
  doc_uploaded: { ar: ['مستند سواق جديد', '{name} رفع {doc} للمراجعة'], en: ['New driver document', '{name} uploaded {docEn} for review'] },
  withdrawal_paid: { ar: ['تم تحويل مبلغ السحب', 'تم تحويل {amount} ج'], en: ['Withdrawal sent', 'EGP {amount} was transferred'] },
  withdrawal_rejected: { ar: ['تم رفض طلب السحب', 'رجع المبلغ {amount} ج لمحفظتك'], en: ['Withdrawal rejected', 'EGP {amount} was returned to your wallet'] },
  quota_alert: { ar: ['تنبيه استهلاك Firestore', 'قراءات النهارده {reads} (الحد {limit}). راجع تاب المراقبة'], en: ['Firestore usage alert', 'Today’s reads: {reads} (limit {limit}). Check the Monitoring tab'] },
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
export const orderNo = (id) => '#' + String(id).slice(0, 6).toUpperCase();

/** يبعت إشعار لمجموعة مستخدمين. ما بيرميش أخطاء أبداً. بيرجّع عدد الإشعارات اللي اتبعتت. */
/** نص الإشعار جاهز للعرض بلغة معيّنة (بيستخدمه صندوق الإشعارات جوّه الموقع) */
export const renderMsg = (type, lang, vars = {}) => { const m = MSG[type]?.[lang === 'en' ? 'en' : 'ar']; return m ? { title: fill(m[0], vars), body: fill(m[1], vars) } : null; };

export async function notify(env, uids, type, vars = {}, { url = '/', tag } = {}) {
  try {
    if (!uids?.length || !MSG[type]) return 0;
    const ids = [...new Set(uids)].slice(0, 12);
    // صندوق الإشعارات جوّه الموقع (الجرس): بيتسجّل حتى لو إشعارات الجهاز مقفولة أو مش مدعومة. بيتكتب بالتوازي مع الإرسال (مش قبله) عشان الإشعار يوصل أسرع
    const at = Date.now(), inboxP = F.run(env, ids.map((uid) => F.create(`inbox/${crypto.randomUUID()}`, { uid, type, vars: JSON.stringify(vars), url, at, read: false }))).catch((e) => { console.error('inbox_failed', e?.message || e); });
    if (!pushEnabled(env)) { await inboxP; return 0; }
    // حد أقصى 30 جهاز في الإرسال الواحد (الخطة المجانية = 50 subrequest للطلب الكامل)
    const bearerP = accessToken(env); bearerP.catch(() => {}); // التوكن بيتجهّز أثناء قراءة الأجهزة
    const toks = (await F.query(env, 'push_tokens', { inn: { uid: ids } })).slice(0, 30);
    const users = await F.getMany(env, 'users', toks.map((t) => t.uid), ['lang']);
    const rows = toks.map((t, i) => ({ id: t._id, token: t.token, lang: users[i]?.lang })).filter((_, i) => users[i]);
    if (!rows.length) { await inboxP; return 0; }
    const bearer = await bearerP;
    const dead = []; let sent = 0;
    await Promise.all(rows.map(async (r) => {
      const m = MSG[type][r.lang === 'en' ? 'en' : 'ar'];
      const res = await sendOne(env, bearer, r.token, { title: fill(m[0], vars), body: fill(m[1], vars), url, tag: tag || type, type });
      if (res === 'ok') sent++; else if (res === 'gone') dead.push(r.id);
    }));
    await inboxP;
    if (dead.length) await F.run(env, dead.map((id) => F.del(`push_tokens/${id}`)));
    return sent;
  } catch (e) { console.error('push_failed', e?.message || e); return 0; }
}

export async function adminIds(env) {
  return (await F.query(env, 'users', { eq: { role: 'admin', status: 'active' }, limit: 20 })).map((r) => r.uid);
}

const PRESENCE_TTL_MS = 12 * 3600e3, LOC_FRESH_MS = 30 * 60e3;
const short = (s, n = 28) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s || '—'; };

const BONUS_KM = { new: 0, trusted: 2, pro: 4, elite: 6 }; // أولوية الإشعار: مستوى الثقة بيقرّب السواق "افتراضياً" بالكيلومترات

/**
 * طلب جديد: بنبعت إشعار للسواقين "المتاحين" اللي عربيتهم تناسب الطلب وفي نطاق الخدمة (زي أوبر).
 * الترتيب بالأقرب، مع أفضلية للمستويات العليا (نخبة = كأنه أقرب بـ 6 كم). باقي السواقين بيشوفوا الطلب في قائمة المتاح.
 */
/** سواق بقى «متاح» دلوقتي: لو فيه طلبات مفتوحة (آخر 24 ساعة) جوه نطاق الإرسال وتناسب عربيته نبعتله إشعار واحد بالعدد (مش إشعار لكل طلب) */
export async function notifyOpenNearby(env, uid, me, vehicleType, settings) {
  try {
    const since = Date.now() - 24 * 3600e3;
    const rows = (await F.query(env, 'orders', { eq: { status: 'open' }, limit: 30 })).filter((r) => r.created_at >= since).map(hydrateOrder);
    const n = rows.filter((o) => o.pickup && canServe(vehicleType, o) && haversineM(me, o.pickup) / 1000 <= settings.dispatchRadiusKm).length;
    return n > 0 ? await notify(env, [uid], 'open_orders_nearby', { n }, { url: '/#/driver', tag: 'open-nearby' }) : 0;
  } catch (e) { console.error('open_nearby_failed', e?.message || e); return 0; }
}
/** السواقين اللي الطلب بيتقترح عليهم (متاحين + عربيتهم تناسب + في النطاق)، الأقرب الأول. بيستخدمه الإرسال وإشعار "الطلب اتاخد" */
async function rankDrivers(env, o, settings, exclude = []) {
  const pres = (await F.query(env, 'driver_presence', { eq: { online: true }, limit: 300 })).filter((p) => p.seen_at > Date.now() - PRESENCE_TTL_MS); // "متاح" بيتنسي بعد 12 ساعة
  const us = await F.getMany(env, 'users', pres.map((p) => p.uid));
  const locFresh = (p) => Date.now() - (p.loc_at ?? p.seen_at ?? 0) < LOC_FRESH_MS; // موقع أقدم من 30 دقيقة = مجهول: السواق ممكن اتحرك والتطبيق مقفول، فنبعتله بدل ما نستبعده بموقع قديم
  const rows = pres.map((p, i) => ({ ...us[i], uid: p.uid, lat: locFresh(p) ? p.lat : null, lng: locFresh(p) ? p.lng : null })).filter((r, i) => us[i] && r.status === 'active' && r.role === 'driver' && !exclude.includes(r.uid));
  return rows
    .filter((r) => canServe(r.vehicle_type, o))
    .map((r) => { const km = r.lat == null ? Infinity : haversineM({ lat: r.lat, lng: r.lng }, o.pickup) / 1000; return { uid: r.uid, km, score: km - BONUS_KM[trustOf(r, settings).level] }; })
    .filter((r) => r.km === Infinity || r.km <= settings.dispatchRadiusKm)
    .sort((a, b) => (a.score === b.score ? 0 : a.score < b.score ? -1 : 1)).slice(0, settings.dispatchMaxDrivers);
}
export async function dispatchNewOrder(env, o, settings, exclude = []) { // exclude: سواقين مايتبلّغوش (مثلاً اللي لسه معتذر عن الطلب)
  try {
    if (!pushEnabled(env)) return 0;
    const ranked = await rankDrivers(env, o, settings, exclude);
    const trip = o.service === 'passengers';
    return await notify(env, ranked.map((r) => r.uid), trip ? 'new_trip' : 'new_order',
      { from: short(o.pickup.address), to: short(o.dropoff.address), price: o.price, n: o.passengers }, { url: `/#/order/${o.id}`, tag: 'order-' + o.id });
  } catch (e) { console.error('dispatch_failed', e?.message || e); return 0; }
}
/** سواق أخد الطلب: باقي السواقين المقترح عليهم الطلب يتبلّغوا إنه اتاخد (بنفس tag إشعار الطلب الجديد فبيستبدله على الجهاز) */
/** إشعار تجريبي لأجهزة المستخدم نفسه: بيرجّع سبب الفشل خطوة بخطوة (مفيش توكن / حساب الخدمة / رد FCM) بدل ما يتبلع في اللوج */
export async function testPush(env, uid) {
  if (!pushEnabled(env)) return { ok: false, step: 'server_disabled' };
  const toks = (await F.query(env, 'push_tokens', { eq: { uid }, limit: 10 })).slice(0, 5);
  if (!toks.length) return { ok: false, step: 'no_token' };
  let bearer; try { bearer = await accessToken(env); } catch (e) { return { ok: false, step: 'service_account', detail: String(e?.message || e).slice(0, 160) }; }
  const project = serviceAccount(env).project_id || env.FIREBASE_PROJECT_ID, m = MSG.push_test.ar, out = [], dead = [];
  await Promise.all(toks.map(async (t) => {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token: t.token, data: { title: m[0], body: m[1], url: '/', tag: 'push-test', type: 'push_test' }, android: { priority: 'high' }, webpush: { headers: { Urgency: 'high', TTL: '300' } } } }) });
      if (r.ok) { out.push({ ok: true }); return; }
      const txt = await r.text().catch(() => ''), gone = r.status === 404 || /UNREGISTERED|NOT_FOUND/.test(txt) || (r.status === 400 && /registration token/i.test(txt));
      if (gone) dead.push(t._id);
      out.push({ ok: false, status: r.status, gone, detail: txt.replace(/\s+/g, ' ').slice(0, 200) });
    } catch (e) { out.push({ ok: false, status: 0, detail: String(e?.message || e).slice(0, 120) }); }
  }));
  if (dead.length) await F.run(env, dead.map((id) => F.del(`push_tokens/${id}`)));
  const sent = out.filter((x) => x.ok).length;
  return { ok: sent > 0, step: sent > 0 ? 'sent' : out.some((x) => x.gone) ? 'token_gone' : 'fcm_error', tokens: toks.length, sent, ...(sent ? {} : { detail: out[0]?.detail, status: out[0]?.status }) };
}
export async function notifyOrderTaken(env, o, settings, exclude = []) {
  try {
    if (!pushEnabled(env) || !o.pickup) return 0;
    const ranked = await rankDrivers(env, o, settings, exclude);
    return await notify(env, ranked.map((r) => r.uid), 'order_taken', { no: orderNo(o.id) }, { url: '/#/driver', tag: 'order-' + o.id });
  } catch (e) { console.error('order_taken_failed', e?.message || e); return 0; }
}
