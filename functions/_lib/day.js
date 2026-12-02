// يوم بتوقيت القاهرة (مع التوقيت الصيفي): بداية ونهاية اليوم بالميلي ثانية، من غير ما نفترض فرق ثابت.
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const offsetAt = (ms) => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000; };
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const midnight = (day) => { const utc = Date.parse(`${day}T00:00:00Z`); const first = utc - offsetAt(utc - 2 * 3600e3); return utc - offsetAt(first); };
/** { start, end } لليوم YYYY-MM-DD بتوقيت القاهرة: start شامل و end مش شامل */
export const cairoDayRange = (day) => ({ start: midnight(day), end: midnight(new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) });
/** اليوم (YYYY-MM-DD بتوقيت القاهرة) اللي فيه اللحظة دي */
export const cairoDayOf = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
