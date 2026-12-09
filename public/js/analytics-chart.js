// رسم لوحة البيانات (SVG) — منطق صافي من غير DOM عشان يتختبر. label(key) و aria نصوص جاهزة من الواجهة.
// اللون + شكل الخط (مش اللون لوحده) + نوع المحور
export const KEYS = [['orders', '#f5b800', '0', 'count'], ['completed', '#27ae60', '6 3', 'count'], ['cancelled', '#eb5757', '2 3', 'count'], ['customers', '#2f80ed', '8 0', 'count'], ['drivers', '#9b51e0', '4 3', 'count'], ['companies', '#2d9cdb', '10 3 2 3', 'count'], ['revenue', '#219653', '0', 'money'], ['commission', '#bb6bd9', '5 5', 'money']];
export const nf = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n * 10) / 10));
/** رسم متعدد المفاتيح بمحورين (عدد على اليسار، فلوس على اليمين). sel = [{key, type}] */
export function chartSvgStr(days, sel, label, aria) {
  const W = 700, H = 240, P = { l: 36, r: 44, t: 10, b: 24 }, iw = W - P.l - P.r, ih = H - P.t - P.b, n = days.length;
  const meta = Object.fromEntries(KEYS.map(([k, c, d, ax]) => [k, { c, d, ax }]));
  const mx = (ax) => Math.max(1, ...days.flatMap((d) => sel.filter((s) => meta[s.key].ax === ax).map((s) => d[s.key])));
  const M = { count: mx('count'), money: mx('money') }, x = (i) => P.l + (n === 1 ? iw / 2 : (i * iw) / (n - 1)), y = (v, ax) => P.t + ih - (v / M[ax]) * ih;
  const bars = sel.filter((s) => s.type === 'bar'), slot = Math.max(1.5, (iw / n - 2) / Math.max(1, bars.length));
  const barEls = bars.map((s, bi) => days.map((d, i) => { const m = meta[s.key], yy = y(d[s.key], m.ax); return `<rect x="${(x(i) - (slot * bars.length) / 2 + bi * slot).toFixed(1)}" y="${yy.toFixed(1)}" width="${(slot - 0.5).toFixed(1)}" height="${(P.t + ih - yy).toFixed(1)}" fill="${m.c}" opacity=".7"><title>${d.day} · ${label(s.key)}: ${d[s.key]}</title></rect>`; }).join('')).join('');
  const lineEls = sel.filter((s) => s.type === 'line').map((s) => { const m = meta[s.key]; return `<polyline fill="none" stroke="${m.c}" stroke-width="2" stroke-dasharray="${m.d}" points="${days.map((d, i) => `${x(i).toFixed(1)},${y(d[s.key], m.ax).toFixed(1)}`).join(' ')}"/>` + days.map((d, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(d[s.key], m.ax).toFixed(1)}" r="${n > 45 ? 1.2 : 2.4}" fill="${m.c}"><title>${d.day} · ${label(s.key)}: ${d[s.key]}</title></circle>`).join(''); }).join('');
  const hasMoney = sel.some((s) => meta[s.key].ax === 'money'), hasCount = sel.some((s) => meta[s.key].ax === 'count');
  const grid = [0, 0.5, 1].map((f) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(M.count * f, 'count').toFixed(1)}" y2="${y(M.count * f, 'count').toFixed(1)}" stroke="currentColor" opacity=".15"/>${hasCount ? `<text x="${P.l - 4}" y="${(y(M.count * f, 'count') + 3).toFixed(1)}" font-size="9" text-anchor="end" fill="currentColor" opacity=".8">${nf(M.count * f)}</text>` : ''}${hasMoney ? `<text x="${W - P.r + 4}" y="${(y(M.money * f, 'money') + 3).toFixed(1)}" font-size="9" fill="currentColor" opacity=".8">${nf(M.money * f)}</text>` : ''}`).join('');
  const lab = `<text x="${P.l}" y="${H - 6}" font-size="9" fill="currentColor" opacity=".7">${days[0].day.slice(5)}</text><text x="${W - P.r}" y="${H - 6}" font-size="9" text-anchor="end" fill="currentColor" opacity=".7">${days[n - 1].day.slice(5)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${aria}" style="direction:ltr;max-width:100%;color:inherit">${grid}${barEls}${lineEls}${lab}</svg>`;
}
